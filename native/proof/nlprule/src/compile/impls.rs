use crate::utils::finite_regex::matching_texts;
use bimap::BiMap;
use fs_err::File;
use log::warn;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    hash::{Hash, Hasher},
    io::{self, BufRead, BufReader},
    path::Path,
};

use crate::{
    rule::{
        disambiguation::PosFilter,
        engine::{
            composition::{GraphId, Matcher, PosMatcher, TextMatcher},
            Engine,
        },
        grammar::{PosTagSelector, SynthesizerPart},
        id::Category,
        post_filter::PostFilter,
        DisambiguationRule, Rule,
    },
    rules::{Rules, RulesLangOptions},
    tokenizer::{
        chunk,
        multiword::{MultiwordList, MultiwordOptions, MultiwordTagger},
        tag::{Tagger, TaggerLangOptions},
        Tokenizer, TokenizerLangOptions,
    },
    types::*,
    utils::{
        codec::{BitMask, Shared},
        dictionary::{Direction, Inflections},
        regex::Regex,
    },
};

use super::{parse_structure::BuildInfo, word_list::WordList, Error};
use rayon::prelude::*;

impl Tagger {
    /// Reads files, without those that do not exist.
    fn read_files<P: AsRef<Path>>(paths: &[P]) -> io::Result<Vec<String>> {
        let existing = paths.iter().filter(|path| path.as_ref().exists());
        existing.map(|path| fs_err::read_to_string(path.as_ref())).collect()
    }

    /// Word, lemma and tag of each line.
    fn parse_lines<'t>(
        texts: &'t [String],
        removed_texts: &[String],
        splits_tags: bool,
    ) -> Vec<(&'t str, &'t str, &'t str)> {
        let removed: HashSet<&str> = removed_texts
            .iter()
            .flat_map(|text| text.lines())
            .map(|line| line.trim())
            .filter(|line| !line.starts_with('#'))
            .collect();

        let parse = |line: &'t str, separators: &[char]| {
            // comments may be indented
            let line = line.trim_start();
            if line.starts_with('#') || line.is_empty() || removed.contains(line) {
                return Vec::new();
            }
            let mut parts = line.split(separators);
            match (parts.next(), parts.next(), parts.next()) {
                (Some(word), Some(lemma), Some(tags)) if splits_tags => {
                    tags.split('+').map(|tag| (word, lemma, tag)).collect()
                }
                (Some(word), Some(lemma), Some(tag)) => vec![(word, lemma, tag)],
                _ => {
                    // tolerate malformed lines (e.g. word without tag)
                    log::warn!("skipping malformed dictionary line: {:?}", line);
                    Vec::new()
                }
            }
        };
        let mut lines = Vec::new();
        for text in texts {
            // some lists of LanguageTool declare other separators
            let separators = text.lines().filter_map(declared_separators).last().unwrap_or_else(|| vec!['\t']);
            // the parallel iterator does not remove "\r"
            let parsed = text.par_lines().flat_map_iter(|line| parse(line.trim_end_matches('\r'), &separators));
            lines.par_extend(parsed);
        }
        lines
    }

    /// Creates a tagger from raw files.
    ///
    /// # Arguments
    /// * `paths`: Paths to files where each line contains the word, lemma and tag, respectively,
    /// separated by tabs, to be added to the tagger.
    /// * `remove_paths`: Paths to files where each line contains the word, lemma and tag, respectively,
    /// separated by tabs, to be removed from the tagger if present in the files from `paths`.
    ///
    /// * `splits_tags`: Whether a line can have several tags, separated by `+`.
    /// * `rule_tags`: Tags which only rules add to words.
    /// * `compound_starts`: First parts of compounds, which are only stored if their readings do not follow from the
    /// last part.
    ///
    /// Also returns all known words, sorted. The words do not have IDs yet, see [BuildInfo::word_ids].
    pub(in crate::compile) fn from_dumps<S1: AsRef<Path>, S2: AsRef<Path>>(
        paths: &[S1],
        remove_paths: &[S2],
        common_words: &HashSet<String>,
        lang_options: TaggerLangOptions,
        splits_tags: bool,
        rule_tags: &HashSet<String>,
        compound_starts: &HashSet<String>,
    ) -> std::io::Result<(Self, WordList)> {
        let texts = Tagger::read_files(paths)?;
        let mut lines = Tagger::parse_lines(&texts, &Tagger::read_files(remove_paths)?, splits_tags);
        // some exported dictionaries contain inflection-only rows with
        // an empty surface form (e.g. crh); LT's loader ignores them
        // the tags with "0" of the Catalan dictionary are only for the Valencian variant
        lines.retain(|(word, _, tag)| !word.is_empty() && !(tag.starts_with('0') && tag.len() > 1));
        // the readings of a word have to keep their order
        lines.par_sort_by(|(word, _, _), (other_word, _, _)| word.cmp(other_word));

        let mut tag_store: HashSet<&str> = lines.iter().map(|(_, _, tag)| *tag).collect();
        // add language specific special tags
        tag_store.extend(lang_options.extra_tags.iter().map(|x| x.as_str()));
        tag_store.extend(rule_tags.iter().map(|x| x.as_str()));

        let punctuation = "!\"#$%&\\'()*+,-./:;<=>?@[\\]^_`{|}~";
        let mut words: Vec<&str> = lines.iter().map(|(word, _, _)| *word).collect();
        words.dedup();
        let lemmas: HashSet<&str> = lines.par_iter().map(|(_, lemma, _)| *lemma).collect();
        words.extend(lemmas);
        words.extend((0..punctuation.len()).map(|i| &punctuation[i..(i + 1)]));
        words.extend(common_words.iter().map(|word| word.as_str()));
        let words = WordList::new(words);

        // tag store ids should be consistent across runs
        let mut tag_store: Vec<String> = tag_store
            .into_iter()
            .map(|t| t.to_string())
            .collect();
        tag_store.sort_unstable();

        // Arabic stemming: the merged postags produced at runtime by
        // `ar_stem::additional_tags` need ids in the tag store - add the
        // closure of the flag operations to the dictionary tags
        if lang_options.arabic_stemming {
            let base: Vec<String> = tag_store
                .iter()
                .map(|t| t.to_string())
                .collect();
            let expanded = crate::tokenizer::ar_stem::expand_tag_closure(base, 4);
            log::info!(
                "Arabic stemming: tag store expanded from {} to {} tags",
                tag_store.len(),
                expanded.len()
            );
            tag_store = expanded;
            tag_store.sort_unstable();
            tag_store.dedup();
        }

        // add special part of speech tags, they must have ids starting from zero.
        // remove them first: if e.g. "UNKNOWN" is already a regular tag, naively
        // inserting would create a duplicate entry and break the BiMap (ids would
        // no longer be dense)
        let specials: Vec<_> = SpecialPos::iter().collect::<Vec<_>>();
        tag_store.retain(|tag| !specials.iter().any(|s| s == tag));
        for (i, special_pos) in SpecialPos::iter().enumerate() {
            tag_store.insert(i, special_pos.to_string());
        }

        let tag_store: BiMap<_, _> = tag_store
            .iter()
            .enumerate()
            .map(|(i, x)| (x.to_string(), PosIdInt::from_value_unchecked(i as u16)))
            .collect();

        let tag_ids: HashMap<&str, u16> = tag_store.iter().map(|(tag, id)| (tag.as_str(), id.value())).collect();
        let entries: Vec<_> = lines.par_iter().map(|(word, lemma, tag)| (*word, *lemma, tag_ids[tag])).collect();
        drop(lines);

        let readings = if lang_options.has_paradigms {
            Inflections::with_paradigms(&entries, Direction::FormsToLemmas)
        } else {
            Inflections::with_compounds(&entries, compound_starts, super::compound_tags(&tag_ids), false)
        };
        let tagger = Tagger {
            readings,
            word_ids: Default::default(),
            tag_store,
            lang_options,
            ukrainian: None,
            esperanto: None,
            english: None,
            splitter: None,
            is_swiss: false,
        };
        Ok((tagger, words))
    }
}

/// The separators in a line like `#separatorRegExp=[\t;]`
fn declared_separators(line: &str) -> Option<Vec<char>> {
    let declared = line.trim().strip_prefix("#separatorRegExp=")?;
    let declared = declared.trim_start_matches('[').trim_end_matches(']');
    let separators: Vec<_> = declared.replace("\\t", "\t").chars().filter(|char| *char != '\\').collect();
    (!separators.is_empty()).then(|| separators)
}

impl MultiwordTagger {
    /// Reads the phrases like `MultiWordChunker` of LanguageTool.
    pub(in crate::compile) fn from_dumps(phrases: &Path, ignored: &Path, language: &str) -> Result<Self, io::Error> {
        let mut lists = Vec::new();
        for options in MultiwordOptions::of(language) {
            let path = if options.is_global { ignored } else { phrases };
            if !path.exists() {
                continue;
            }
            let mut separators = vec!['\t'];
            let mut entries = Vec::new();
            for line in BufReader::new(File::open(path)?).lines() {
                let line = line?;
                if let Some(declared) = declared_separators(&line) {
                    separators = declared;
                }
                let line = line.split('#').next().unwrap_or("").trim();
                if line.is_empty() {
                    continue;
                }
                match (line.split_once(&separators[..]), options.tag) {
                    (None, Some(tag)) => entries.push((line.to_string(), tag.to_string())),
                    (Some((phrase, tag)), None) => entries.push((phrase.to_string(), tag.trim().to_string())),
                    _ => log::warn!("skipping malformed multiword line: {:?}", line),
                }
            }
            lists.push(MultiwordList::new(entries, options));
        }

        Ok(MultiwordTagger::new(lists, language))
    }
}

impl TextMatcher {
    pub(in crate::compile) fn new(matcher: Matcher, info: &mut BuildInfo) -> Self {
        // can not cache a matcher that depends on the graph
        let set = match &matcher.matcher {
            either::Right(regex) if matcher.graph_id().is_none() => {
                let mut hasher = DefaultHasher::default();
                regex.hash(&mut hasher);
                matcher.negate.hash(&mut hasher);
                matcher.empty_always_false.hash(&mut hasher);
                let matcher_hash = hasher.finish();

                let words = match info.matched_words().get(&matcher_hash) {
                    Some(words) => words.clone(),
                    None => {
                        let words = Self::matching_words(&matcher, regex, info);
                        info.matched_words().insert(matcher_hash, words.clone());
                        words
                    }
                };
                words.map(|words| Shared::new(info.assign_ids(&words)))
            }
            _ => None,
        };

        TextMatcher { matcher, set }
    }

    /// Indices of all known words which match, `None` if there are too many.
    fn matching_words(matcher: &Matcher, regex: &Regex, info: &BuildInfo) -> Option<Vec<u32>> {
        // there are some regexes which match lots of strings
        // this cutoff is pretty arbitrary but without any threshold the size of some sets blows up
        // the vast majority of regexes matches less than 100 strings from manual inspection
        const MAX_WORDS: usize = 100;

        let is_match = |word: &str| matcher.is_match(word, None, None);

        // a regex which only matches a few texts can be looked up instead of matching every word against the regex
        if let Some(literals) = matching_texts(regex.as_str()).filter(|_| !matcher.negate) {
            let mut words: Vec<_> = literals
                .iter()
                .flat_map(|word| info.words_ignoring_case(word))
                .filter(|index| is_match(info.words().get(*index)))
                .collect();
            words.sort_unstable();
            words.dedup();
            return Some(words).filter(|words| words.len() <= MAX_WORDS);
        }

        if !matcher.negate {
            if let Some(words) = info.words().matching(regex.as_str(), MAX_WORDS, is_match) {
                return words;
            }
        }
        info.words().filter(MAX_WORDS, is_match)
    }
}

impl PosMatcher {
    pub(in crate::compile) fn new(matcher: Matcher, info: &mut BuildInfo) -> Self {
        let tag_store = info.tagger().tag_store();
        let mask = (0..tag_store.len()).map(|id| {
            let tag = tag_store.get_by_right(&PosIdInt::from_value_unchecked(id as u16));
            matcher.is_match(tag.expect("ids are dense"), None, None)
        });

        PosMatcher {
            is_not_sentence_end: matcher.negate && !matcher.is_match("SENT_END", None, None),
            mask: Shared::new(BitMask::new(mask)),
        }
    }
}

/// The variants of a language with their own rules, the default one first
fn variants(grammar_path: &Path) -> Vec<String> {
    let entries = std::fs::read_dir(grammar_path.with_file_name("variants")).into_iter().flatten().flatten();
    let mut variants: Vec<_> = entries.filter_map(|entry| entry.file_name().into_string().ok()).collect();
    // like `getDefaultLanguageVariant` of LanguageTool
    const DEFAULTS: &[&str] = &["de-DE", "en-US", "nl-NL", "pt-PT"];
    // the order of the dictionaries in `build/spelling.py`
    const OTHERS: &[&str] = &["en-GB", "en-CA", "en-AU"];
    variants.sort_by_key(|variant| {
        let index = OTHERS.iter().position(|other| other == variant);
        (!DEFAULTS.contains(&variant.as_str()), index, variant.clone())
    });
    variants
}

impl Rules {
    /// Whether the corrections of the rules can have forms with a tag, see `PosTagSelector::target_pos_tag`
    pub(in crate::compile) fn synthesized_tags(&self, tagger: &Tagger) -> impl Fn(&str) -> bool {
        let mut exact = HashSet::new();
        let mut patterns = HashSet::new();
        let suggesters = self.rules.iter().flat_map(|rule| rule.suggesters.iter().chain(Some(&rule.message)));
        for part in suggesters.flat_map(|suggester| &suggester.parts) {
            let selector = match part {
                SynthesizerPart::Match(part) => part.postag.as_ref(),
                SynthesizerPart::Text(_) => None,
            };
            match selector {
                Some(PosTagSelector::Exact(tag)) => {
                    exact.insert(tag.clone());
                }
                Some(PosTagSelector::Regex { regex, raw, replace, .. }) => {
                    let tags = tagger.tag_store().iter().map(|(tag, _)| tag).filter(|tag| regex.is_match(tag));
                    patterns.extend(tags.map(|tag| match replace {
                        Some(replace) => regex.replace_all(tag, replace),
                        None => tag.clone(),
                    }));
                    patterns.insert(raw.clone());
                }
                None => {}
            }
        }
        let patterns: Vec<_> = patterns
            .into_iter()
            .map(|pattern| Regex::new(format!("^(?:{})$", pattern)))
            .filter(|regex| regex.try_compile().is_ok())
            .collect();
        move |tag| exact.contains(tag) || patterns.iter().any(|pattern| pattern.is_match(tag))
    }

    pub(in crate::compile) fn from_xml<P: AsRef<Path>>(
        path: P,
        build_info: &mut BuildInfo,
        options: RulesLangOptions,
        filter_data: crate::rule::filter_data::FilterData,
    ) -> Self {
        let path = path.as_ref();
        let variants = variants(path);
        // the rules of all variants of the language, then those of each variant, like LanguageTool
        let mut files = vec![(path.to_path_buf(), None)];
        // what is read from another file, as the exceptions of Java's rules, stands alone
        let has_more_files = path.ends_with("grammar.xml");
        if has_more_files {
            files.push((path.with_file_name("style.xml"), None));
        }
        for (i, variant) in variants.iter().enumerate().filter(|_| has_more_files) {
            for name in &["grammar.xml", "style.xml"] {
                files.push((path.with_file_name("variants").join(variant).join(name), Some(i as u8)));
            }
        }
        let mut rules = Vec::new();
        let mut regex_rules: Vec<crate::rule::regex_rule::RegexRuleDef> = Vec::new();
        let mut unifications = None;
        for (i, (file, variant)) in files.iter().enumerate().filter(|(_, (file, _))| file.exists()) {
            // of the other files, only the rules which are on by default are used
            let is_main_file = i == 0;
            let (mut file_rules, file_regex_rules) = super::parse_structure::read_rules(file);
            // the kinds of agreement are defined once for a language, in its first file
            for (rule, _, _) in file_rules.iter_mut().flatten() {
                match &rule.unifications {
                    Some(own) if !own.is_empty() => unifications = rule.unifications.clone(),
                    _ => rule.unifications = unifications.clone(),
                }
            }
            rules.extend(file_rules.into_iter().map(|rule| (rule, *variant, is_main_file)));
            let used = file_regex_rules.into_iter().filter(|rule| is_main_file || rule.enabled);
            regex_rules.extend(used.map(|rule| crate::rule::regex_rule::RegexRuleDef { variant: *variant, ..rule }));
        }
        if std::env::var("NLPRULE_NO_REGEX_RULES").is_ok() {
            regex_rules = Vec::new();
        }
        let mut errors: HashMap<String, usize> = HashMap::new();
        let mut incomplete_rules: HashSet<String> = HashSet::new();

        let mut rules: Vec<Rule> = rules
            .into_iter()
            .filter_map(|(rule, variant, is_main_file)| match rule {
                Ok((rule_structure, group, category)) => {
                    let category = category.expect("grammar rules must have category");
                    let is_enabled = !super::structure::is_off(&rule_structure, group.as_ref(), &category);
                    let repetition = super::structure::repetition(&rule_structure, group.as_ref());
                    // LanguageTool forgets the tags of rules for repeated phrases
                    let is_picky =
                        repetition.is_none() && super::structure::is_picky(&rule_structure, group.as_ref(), &category);
                    if !is_enabled && !is_main_file {
                        return None;
                    }
                    let id = Category::new(category.id.as_str());

                    let id = if let Some(group) = &group {
                        // LT reports the sub-rule id when the rule inside a
                        // group has its own id, otherwise the group id
                        match rule_structure.id.as_ref() {
                            Some(sub_id) => id.join(sub_id.as_str()).join(0),
                            None => id.join(group.id.as_str()).join(group.n),
                        }
                    } else {
                        id.join(
                            rule_structure
                                .id
                                .as_ref()
                                .expect("ID must be set if not in group."),
                        )
                        .join(0)
                    };

                    let name = rule_structure.name.as_ref().map_or_else(
                        || {
                            let group = group.as_ref().expect("must have group if name not set");
                            group.name.clone()
                        },
                        |x| x.clone(),
                    );

                    let rid_for_errors = rule_structure
                        .id
                        .clone()
                        .or_else(|| group.as_ref().map(|g| g.id.clone()))
                        .unwrap_or_default();
                    match Rule::from_rule_structure(rule_structure, build_info) {
                        Ok(mut rule) => {
                            if (options.ids.is_empty()
                                || options.ids.iter().any(|x| x.is_match(&id)))
                                && !options.ignore_ids.iter().any(|x| x.is_match(&id))
                            {
                                rule.id = id;
                                rule.name = name;
                                rule.category_name = category.name;
                                rule.category_type = category.kind;
                                rule.enabled = is_enabled;
                                rule.is_picky = is_picky;
                                rule.repetition = repetition;
                                rule.variant = variant;
                                Some(rule)
                            } else {
                                None
                            }
                        }
                        Err(x) => {
                            incomplete_rules.insert(rid_for_errors.clone());
                            *errors.entry(format!("[Rule:{}] {}", rid_for_errors, x)).or_insert(0) += 1;
                            None
                        }
                    }
                }
                Err(x) => {
                    *errors.entry(format!("[Structure] {}", x)).or_insert(0) += 1;
                    None
                }
            })
            .collect();

        // Whether these rules match is not known if a part of the others is missing
        rules.retain(|rule| match &rule.post_filter {
            Some(PostFilter::SuppressIfAny { rule_ids }) => !rule_ids.iter().any(|id| incomplete_rules.contains(id)),
            _ => true,
        });

        // regex rules in a group with pattern rules are read with those, unless one of them could not be
        let ids: HashSet<String> = rules.iter().map(|rule| rule.id.to_string()).collect();
        regex_rules.retain(|rule| !ids.contains(&rule.source) || incomplete_rules.contains(&rule.source));

        if !errors.is_empty() {
            let mut errors: Vec<(String, usize)> = errors.into_iter().collect();
            errors.sort_by_key(|x| -(x.1 as i32));

            warn!(
                "Errors constructing Rules: {:#?}",
                &errors
                    .iter()
                    .map(|(message, number)| format!("{} (n={})", message, number))
                    .collect::<Vec<_>>()
            );
        }

        Rules {
            rules,
            synth: build_info.synthesizer().cloned(),
            filter_data,
            builtin_lang: None,
            variants,
            regex_rules,
            replace_rules: Vec::new(),
            exceptions: Default::default(),
            word_lists: Default::default(),
            tables: Default::default(),
            priorities: Default::default(),
            info: Default::default(),
            index: Default::default(),
            case_phrases: Default::default(),
        }
    }

    /// Reads the rules written by `build/TableRuleExporter.java`. They replace those which `make_build_dirs.py` made from
    /// the same lists.
    pub(in crate::compile) fn read_tables(&mut self, text: &str) {
        self.tables = crate::rule::tables::TableRule::read(text);
        let tables = &self.tables;
        self.rules.retain(|rule| {
            let id = rule.id.to_string();
            let category = id.split('/').next().unwrap_or_default();
            !tables.iter().any(|table| table.id() == category)
        });
    }

    /// Reads the word lists of the rules which are implemented in code, written by `build/JavaRuleExporter.java`.
    /// Adds the short messages of the rules in XML from `rule_info.txt`. Those of a group are the same for its rules, and
    /// the ones of rules without any come from LanguageTool.
    pub(in crate::compile) fn read_short_messages(&mut self, lines: &str) {
        let mut messages: HashMap<(&str, &str), &str> = HashMap::new();
        for columns in lines.lines().map(|line| line.split('\t').collect::<Vec<_>>()) {
            for number in [columns[1], ""] {
                messages.entry((columns[0], number)).or_insert(columns[9]);
            }
        }
        let find = |source: &str| {
            let mut parts = source.split('/').skip(1);
            let (id, index) = (parts.next()?, parts.next()?.parse::<usize>().ok()?);
            let number = (index + 1).to_string();
            let message = messages.get(&(id, number.as_str())).or_else(|| messages.get(&(id, "")))?;
            Some(message.to_string()).filter(|message| !message.is_empty())
        };
        for rule in &mut self.rules {
            rule.short = find(&rule.id.to_string());
        }
        for rule in &mut self.regex_rules {
            rule.short = find(&rule.source);
        }
    }

    pub(in crate::compile) fn read_word_lists(&mut self, lines: &str) {
        for (name, word) in lines.lines().filter_map(|line| line.split_once('\t')) {
            let list = self.word_lists.entry(name.to_string()).or_default();
            list.insert(word.to_string());
        }
    }

    /// Reads the exceptions of the rules which are implemented in code, written by `build/JavaRuleExporter.java`.
    pub(in crate::compile) fn read_exceptions<P: AsRef<Path>>(&mut self, path: P, build_info: &mut BuildInfo) {
        let options = RulesLangOptions::default();
        let rules = Rules::from_xml(path, build_info, options, Default::default());
        for rule in rules.rules {
            if let crate::rule::engine::Engine::Token(engine) = rule.engine {
                // category/rule/number
                let id = rule.id.to_string();
                let id = id.split('/').nth(1).unwrap_or_default().to_string();
                self.exceptions.entry(id).or_default().extend(engine.antipatterns);
            }
        }
    }
}

impl Tokenizer {
    pub(in crate::compile) fn from_xml<P: AsRef<Path>>(
        path: P,
        build_info: &mut BuildInfo,
        chunker: Option<chunk::Chunker>,
        multiword_tagger: Option<MultiwordTagger>,
        sentencizer: crate::tokenizer::sentences::SentenceSplitter,
        lang_options: TokenizerLangOptions,
    ) -> Result<Self, Error> {
        let mut rules = super::parse_structure::read_disambiguation_rules(path.as_ref());
        // the rules some languages share come after their own ones
        let global_path = path.as_ref().with_file_name("disambiguation-global.xml");
        if global_path.exists() {
            rules.extend(super::parse_structure::read_disambiguation_rules(global_path));
        }
        let mut errors: Vec<String> = Vec::new();

        let rules: Vec<_> = rules
            .into_iter()
            .filter_map(|x| match x {
                Ok((rule_structure, group, _)) => {
                    let id = Category::new("DISAMBIGUATION");

                    let id = if let Some(group) = &group {
                        id.join(group.id.as_str()).join(group.n)
                    } else {
                        id.join(
                            rule_structure
                                .id
                                .as_ref()
                                .expect("ID must be set if not in group."),
                        )
                        .join(0)
                    };

                    match DisambiguationRule::from_rule_structure(rule_structure, build_info) {
                        Ok(mut rule) => {
                            if (lang_options.ids.is_empty()
                                    || lang_options.ids.iter().any(|x| x.is_match(&id)))
                                && !lang_options.ignore_ids.iter().any(|x| x.is_match(&id))
                            {
                                rule.id = id;

                                Some(rule)
                            } else {
                                None
                            }
                        }
                        Err(x) => {
                            errors.push(format!("[Rule:{}] {}", id, x));
                            None
                        }
                    }
                }
                Err(x) => {
                    errors.push(format!("[Structure] {}", x));
                    None
                }
            })
            .collect();

        if !errors.is_empty() {
            if lang_options.allow_errors {
                warn!("Errors constructing Disambiguator: {:#?}", errors)
            } else {
                return Err(Error::Unexpected(format!("Errors constructing Disambiguator: {:?}", errors)));
            }
        }

        let cjk = match lang_options.cjk_segmentation.as_deref() {
            Some("jieba") => Some(crate::tokenizer::cjk::CjkSegmenter::Jieba),
            Some("lindera") => Some(crate::tokenizer::cjk::CjkSegmenter::Lindera),
            None => None,
            x => panic!("unknown cjk_segmentation value {:?}", x),
        };

        Ok(Tokenizer {
            tagger: build_info.tagger().clone(),
            sentencizer,
            chunker,
            multiword_tagger,
            rules,
            cjk,
            index: Default::default(),
            lang_options,
        })
    }
}

#[derive(Deserialize)]
struct ModelData {
    outcome_labels: Vec<String>,
    pmap: DefaultHashMap<String, ContextData>,
}

#[derive(Serialize, Deserialize)]
pub(in crate::compile) struct ContextData {
    parameters: Vec<f32>,
    outcomes: Vec<usize>,
}

impl ModelData {
    /// Converts a model of OpenNLP.
    fn into_model(self) -> chunk::Model {
        let mut features: Vec<_> = self.pmap.into_iter().collect();
        features.sort_by(|first, second| first.0.cmp(&second.0));
        let features = features.into_iter().map(|(feature, data)| {
            let outcomes = data.outcomes.into_iter().map(|outcome| outcome as u8);
            (chunk::hash(&[&feature]), outcomes.zip(data.parameters).collect())
        });
        chunk::Model::new(self.outcome_labels, features.collect(), false)
    }
}

impl chunk::Chunker {
    pub(in crate::compile) fn from_json<R: std::io::Read>(
        reader: R,
    ) -> Result<chunk::Chunker, serde_json::Error> {
        #[derive(Deserialize)]
        struct ChunkData {
            token_model: ModelData,
            pos_model: ModelData,
            pos_tagdict: DefaultHashMap<String, Vec<String>>,
            chunk_model: ModelData,
        }

        let data: ChunkData = serde_json::from_reader(reader)?;
        let pos_model = data.pos_model.into_model();
        let tag_index = |tag: &String| pos_model.outcome_labels.iter().position(|label| label == tag);
        let mut words: Vec<(u64, Vec<u8>)> = data
            .pos_tagdict
            .iter()
            .map(|(word, tags)| (chunk::hash(&[word]), tags.iter().filter_map(tag_index).map(|tag| tag as u8).collect()))
            .collect();
        words.sort();
        let (dictionary, _) = chunk::Table::new(&words);
        Ok(chunk::Chunker {
            token_model: chunk::MaxentTokenizer { model: data.token_model.into_model() },
            pos_model: chunk::MaxentPosTagger { model: pos_model, dictionary },
            chunk_model: chunk::MaxentChunker { model: data.chunk_model.into_model() },
        })
    }
}

impl PosFilter {
    pub(in crate::compile) fn new(matcher: PosMatcher) -> Self {
        PosFilter { matcher }
    }
}

impl Regex {
    pub(crate) fn from_java_regex(
        java_regex_str: &str,
        full_match: bool,
        case_sensitive: bool,
    ) -> Result<Self, Error> {
        let regex_string =
            super::utils::from_java_regex(java_regex_str, case_sensitive, full_match)?;

        let regex = Regex::new(regex_string);
        if let Err(error) = regex.try_compile() {
            return Err(Error::Regex(error));
        }

        Ok(regex)
    }
}

impl Engine {
    pub(in crate::compile) fn to_graph_id(&self, id: usize) -> Result<GraphId, Error> {
        let mut id = GraphId(id);

        let map = match &self {
            Engine::Token(engine) => &engine.composition.id_to_idx,
            Engine::Text(_, id_to_idx) => &id_to_idx,
        };

        // ideally this should throw an error but LT is more lenient than nlprule
        if map.get(id).is_none() {
            let count = map.0.len();
            id = GraphId(
                count
                    .checked_sub(1)
                    .ok_or_else(|| Error::Unexpected("graph is empty".into()))?,
            );
        }

        Ok(id)
    }
}

mod composition {
    use super::*;
    use crate::{
        rule::engine::composition::{
            AndAtom, Atom, Composition, FalseAtom, GraphId, GraphIndices, NotAtom, OffsetAtom, OrAtom, Part,
            Quantifier, TrueAtom,
        },
        utils::regex::Regex,
    };

    impl Atom {
        fn iter_mut<'a>(&'a mut self) -> Box<dyn Iterator<Item = &'a mut Atom> + 'a> {
            match self {
                Atom::ChunkAtom(_)
                | Atom::SpaceBeforeAtom(_)
                | Atom::TextAtom(_)
                | Atom::WordDataAtom(_)
                | Atom::FalseAtom(_)
                | Atom::TrueAtom(_) => Box::new(std::iter::once(self)),
                Atom::AndAtom(x) => Box::new(x.atoms.iter_mut()),
                Atom::OrAtom(x) => Box::new(x.atoms.iter_mut()),
                Atom::NotAtom(x) => x.atom.iter_mut(),
                Atom::OffsetAtom(x) => x.atom.iter_mut(),
                Atom::SentEndAtom(_) => Box::new(std::iter::once(self)),
            }
        }

        pub(in crate::compile) fn mut_graph_ids(&mut self) -> Vec<&mut GraphId> {
            let mut ids = Vec::new();

            for atom in self.iter_mut() {
                let id = match atom {
                    Atom::ChunkAtom(atom) => atom.matcher.mut_graph_id(),
                    Atom::TextAtom(atom) => atom.matcher.matcher.mut_graph_id(),
                    Atom::WordDataAtom(atom) => atom
                        .matcher
                        .inflect_matcher
                        .as_mut()
                        .and_then(|x| x.matcher.mut_graph_id()),
                    _ => {
                        continue;
                    }
                };

                if let Some(id) = id {
                    ids.push(id);
                }
            }

            ids
        }
    }

    impl Matcher {
        pub(in crate::compile) fn new_regex(
            regex: Regex,
            negate: bool,
            empty_always_false: bool,
        ) -> Self {
            Matcher {
                matcher: either::Right(Shared::new(regex)),
                negate,
                case_sensitive: true, // handled by regex, should maybe be an option
                empty_always_false,
                sub_transform: None,
            }
        }

        pub(in crate::compile) fn new_string(
            string_or_idx: either::Either<String, GraphId>,
            negate: bool,
            case_sensitive: bool,
            empty_always_false: bool,
        ) -> Self {
            Matcher {
                matcher: either::Left(string_or_idx),
                negate,
                case_sensitive,
                empty_always_false,
                sub_transform: None,
            }
        }

        pub(in crate::compile) fn graph_id(&self) -> Option<GraphId> {
            if let either::Left(either::Right(id)) = &self.matcher {
                Some(*id)
            } else {
                None
            }
        }

        pub(in crate::compile) fn mut_graph_id(&mut self) -> Option<&mut GraphId> {
            if let either::Left(either::Right(id)) = &mut self.matcher {
                Some(id)
            } else {
                None
            }
        }
    }

    impl Quantifier {
        pub(in crate::compile) fn new(min: usize, max: usize) -> Self {
            assert!(max >= min);
            Quantifier { min, max }
        }
    }

    impl AndAtom {
        pub(in crate::compile) fn and(atoms: Vec<Atom>) -> Atom {
            let mut atoms: Vec<_> = atoms
                .into_iter()
                .filter(|x| !matches!(x, Atom::TrueAtom { .. }))
                .collect();

            if atoms.is_empty() {
                (TrueAtom {}).into()
            } else if atoms.len() == 1 {
                atoms.remove(0)
            } else {
                (AndAtom { atoms }).into()
            }
        }
    }

    impl OrAtom {
        pub(in crate::compile) fn or(atoms: Vec<Atom>) -> Atom {
            let mut atoms: Vec<_> = atoms
                .into_iter()
                .filter(|x| !matches!(x, Atom::FalseAtom { .. }))
                .collect();

            if atoms.is_empty() {
                (FalseAtom {}).into()
            } else if atoms.len() == 1 {
                atoms.remove(0)
            } else {
                (OrAtom { atoms }).into()
            }
        }
    }

    impl NotAtom {
        pub(in crate::compile) fn not(atom: Atom) -> Atom {
            match atom {
                Atom::TrueAtom { .. } => FalseAtom::default().into(),
                Atom::FalseAtom { .. } => TrueAtom::default().into(),
                x => (NotAtom { atom: Box::new(x) }).into(),
            }
        }
    }

    impl OffsetAtom {
        pub(in crate::compile) fn new(atom: Atom, offset: isize) -> Self {
            OffsetAtom {
                atom: Box::new(atom),
                offset,
            }
        }
    }

    impl Composition {
        pub(in crate::compile) fn new(mut parts: Vec<Part>) -> Result<Self, Error> {
            let mut id_to_idx = GraphIndices(vec![0]);

            // LanguageTool only leaves out an optional token if one of the next tokens matches, so the last one of a
            // pattern has to be there (`matchFrom` of `AbstractPatternRulePerformer`)
            if let Some(last) = parts.last_mut().filter(|last| last.visible) {
                last.quantifier.min = last.quantifier.min.max(1);
            }

            for (i, part) in parts.iter().enumerate() {
                if part.visible {
                    id_to_idx.0.push(i + 1);
                }
            }

            for (i, part) in parts.iter_mut().enumerate() {
                let exceptions = part.previous.iter_mut().chain(&mut part.next);
                for id in exceptions.chain(Some(&mut part.atom)).flat_map(|atom| atom.mut_graph_ids()) {
                    loop {
                        let index = id_to_idx.get(*id).ok_or_else(|| {
                            Error::Unexpected(format!("id must exist in graph: {:?}", id))
                        })?;

                        // ideally this should throw an error but LT is more lenient than nlprule
                        if index > i {
                            *id = GraphId(id.0 - 1);
                        } else {
                            break;
                        }
                    }
                }
            }

            Ok(Composition {
                parts: parts.into_iter().map(Shared::new).collect(),
                id_to_idx,
            })
        }
    }
}

pub(in crate::compile) mod filters {
    use super::Error;
    use std::collections::HashMap;

    use crate::{filter::*, rule::engine::Engine, utils::regex::Regex};

    trait FromArgs: Sized {
        fn from_args(args: HashMap<String, String>, engine: &Engine) -> Result<Self, Error>;
    }

    impl FromArgs for NoDisambiguationEnglishPartialPosTagFilter {
        fn from_args(args: HashMap<String, String>, engine: &Engine) -> Result<Self, Error> {
            if args.contains_key("negate_postag") {
                panic!("negate_postag not supported in NoDisambiguationEnglishPartialPosTagFilter");
            }

            Ok(NoDisambiguationEnglishPartialPosTagFilter {
                id: engine.to_graph_id(args
                    .get("no")
                    .ok_or_else(|| {
                        Error::Unexpected(
                            "NoDisambiguationEnglishPartialPosTagFilter must have `no` argument"
                                .into(),
                        )
                    })?
                    .parse::<usize>()?)?,
                regexp: Regex::from_java_regex(
                    &args.get("regexp").ok_or_else(|| {
                        Error::Unexpected(
                        "NoDisambiguationEnglishPartialPosTagFilter must have `regexp` argument"
                            .into(),
                    )
                    })?,
                    true,
                    true,
                )?,
                postag_regexp: Regex::from_java_regex(
                    &args.get("postag_regexp").ok_or_else(|| {
                        Error::Unexpected(
                        "NoDisambiguationEnglishPartialPosTagFilter must have `postag_regexp` argument"
                            .into(),
                    )
                    })?,
                    true,
                    true,
                )?,
                negate_postag: args.get("negate_postag").map_or(false, |x| x == "yes"),
            })
        }
    }

    pub(in crate::compile) fn get_filter(
        name: &str,
        args: HashMap<String, String>,
        engine: &Engine,
    ) -> Result<Filter, Error> {
        match name {
            "NoDisambiguationEnglishPartialPosTagFilter"
            | "NoDisambiguationRussianPartialPosTagFilter"
            | "NoDisambiguationIrishPartialPosTagFilter"
            | "NoDisambiguationPortuguesePartialPosTagFilter" => {
                Ok(NoDisambiguationEnglishPartialPosTagFilter::from_args(args, engine)?.into())
            }
            "IsEnglishWordFilter" => {
                let mut ids = Vec::new();
                for pos in args
                    .get("formPositions")
                    .ok_or_else(|| {
                        Error::Unexpected("IsEnglishWordFilter must have `formPositions` argument".into())
                    })?
                    .split(',')
                {
                    ids.push(engine.to_graph_id(pos.trim().parse::<usize>().map_err(|_| {
                        Error::Unexpected("invalid formPositions in IsEnglishWordFilter".into())
                    })?)?);
                }
                let kinds = args.get("postags").map_or(Ok(Vec::new()), |tags| {
                    let kind = |tag: &str| match tag.trim() {
                        "VB" => Ok(crate::tokenizer::english::EnglishKind::Verb),
                        "VB[PD]" => Ok(crate::tokenizer::english::EnglishKind::FiniteVerb),
                        _ => Err(Error::Unexpected(format!("unknown tag in IsEnglishWordFilter: {}", tag))),
                    };
                    tags.split(',').map(kind).collect()
                })?;
                Ok(crate::filter::Filter::IsEnglishWordFilter(
                    crate::filter::IsEnglishWordFilter { ids, kinds },
                ))
            }
            _ => Err(Error::Unexpected(format!("unsupported filter {}", name))),
        }
    }
}

#[cfg(test)]
mod matching_tests {
    use super::*;
    use crate::{rule::MatchSentence, tokenizer::sentences::SentenceSplitter};
    use std::sync::Arc;

    /// What a pattern matches in the text, in a language without a dictionary.
    fn matches(pattern: &str, text: &str) -> Vec<String> {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let number = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let folder = std::env::temp_dir().join(format!("ezetta-proof-test-{}-{}", std::process::id(), number));
        fs_err::create_dir_all(&folder).unwrap();
        let pattern = if pattern.contains("<pattern") { pattern.into() } else { format!("<pattern>{}</pattern>", pattern) };
        let rules = format!(
            "<rules lang=\"xx\"><category id=\"C\" name=\"c\"><rule id=\"R\" name=\"r\">{}<message>m</message>\
             <example correction=\"\"><marker>a</marker></example></rule></category></rules>",
            pattern
        );
        fs_err::write(folder.join("grammar.xml"), rules).unwrap();
        fs_err::write(folder.join("disambiguation.xml"), "<rules lang=\"xx\"></rules>").unwrap();

        let words = WordList::new(vec!["a", "b", "c", "d", "x", "y"]);
        let mut info = BuildInfo::new(Arc::new(Tagger::default()), words);
        let options = RulesLangOptions::default();
        let rules = Rules::from_xml(folder.join("grammar.xml"), &mut info, options, Default::default());
        let sentences = SentenceSplitter::default();
        let options = TokenizerLangOptions::default();
        let path = folder.join("disambiguation.xml");
        let tokenizer = Tokenizer::from_xml(path, &mut info, None, None, sentences, options).unwrap();
        fs_err::remove_dir_all(&folder).unwrap();

        assert_eq!(rules.rules.len(), 1);
        let sentence = tokenizer.pipe(text).next().unwrap();
        let sentence = MatchSentence::new(&sentence);
        let found = rules.rules[0].apply(&sentence);
        found.map(|suggestion| text[suggestion.span().byte().clone()].to_string()).collect()
    }

    /// The answers are those of LanguageTool.
    #[track_caller]
    fn check(pattern: &str, answers: &[(&str, &str)]) {
        for (text, expected) in answers {
            assert_eq!(matches(pattern, text).join("|"), *expected, "{} in {}", pattern, text);
        }
    }

    #[test]
    fn words_which_can_be_left_out() {
        let optional = "<token>a</token><token min=\"0\">b</token>";
        check(optional, &[("a b", "a b"), ("a c", ""), ("a", "")]);
        check("<token min=\"0\">b</token><token>a</token>", &[("c a", "a"), ("b a", "b a")]);
        let two = "<token>a</token><token min=\"0\">b</token><token min=\"0\">d</token>";
        check(two, &[("a", ""), ("a b", ""), ("a d", "a d"), ("a b d", "a b d")]);
        let with_gap = "<token>a</token><token min=\"0\" skip=\"2\">b</token><token>c</token>";
        check(with_gap, &[("a x c", ""), ("a c", "a c"), ("a b x c", "a b x c")]);
    }

    #[test]
    fn words_which_can_be_there_several_times() {
        // as many as there are, none is given back
        let before_the_same = "<token>a</token><token min=\"0\" max=\"2\">b</token><token>b</token>";
        check(before_the_same, &[("a b", "a b"), ("a b b", "a b"), ("a b b b", "a b")]);
        let any = "<token>a</token><token min=\"1\" max=\"3\"/><token>c</token>";
        check(any, &[("a x c", "a x c"), ("a x x x c", "a x x x c"), ("a x c x", "")]);
        // the token is there `min` times, and the last one of them up to `max` times
        let at_least = "<token>a</token><token min=\"3\">b</token>";
        check(at_least, &[("a b b", ""), ("a b b b", "a b b b"), ("a b b b b", "a b b b")]);
        let between = "<token>a</token><token min=\"2\" max=\"3\">b</token><token>c</token>";
        check(between, &[("a b c", ""), ("a b b c", "a b b c"), ("a b b b b c", "a b b b b c")]);
    }

    #[test]
    fn exceptions_for_the_next_word() {
        let gap = "<token skip=\"-1\">a<exception scope=\"next\">x</exception></token><token>c</token>";
        check(gap, &[("a y c", "a y c"), ("a x c", ""), ("a c x", "a c")]);
        let no_gap = "<token>a</token><token>b<exception scope=\"next\">x</exception></token>";
        check(no_gap, &[("a b x", ""), ("a b y", "a b")]);
        // while a gap is open, only the exceptions of the word before it count
        let behind_a_gap = "<token skip=\"2\">a</token><token>b<exception scope=\"next\">x</exception></token>";
        check(behind_a_gap, &[("a b x", "a b"), ("a y b x", "a y b")]);
    }

    #[test]
    fn the_first_of_several_conditions_has_the_exceptions_and_the_gap() {
        let first = "<token>a</token><and><token>b<exception scope=\"next\">x</exception></token><token>b</token></and>";
        check(first, &[("a b x", ""), ("a b y", "a b")]);
        let second = "<token>a</token><and><token>b</token><token>b<exception scope=\"next\">x</exception></token></and>";
        check(second, &[("a b x", "a b"), ("a b y", "a b")]);
        let gap = "<token>a</token><and><token skip=\"2\">b</token><token>b</token></and><token>c</token>";
        check(gap, &[("a b c", "a b c"), ("a b x c", "a b x c")]);
    }

    #[test]
    fn a_reference_can_have_an_ending() {
        let pattern = "<token regexp=\"yes\">[ab]</token><token>c</token><token><match no=\"0\"/>x</token>";
        check(pattern, &[("a c ax", "a c ax"), ("b c ax", ""), ("a c a", "")]);
        let except = format!("<antipattern>{}</antipattern><pattern><token>c</token></pattern>", pattern);
        check(&except, &[("a c ax", ""), ("b c ax", "c")]);
    }
}
