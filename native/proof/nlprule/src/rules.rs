//! Sets of grammatical error correction rules.

use crate::guard;
use crate::rule::info::{rule_id, RuleInfo, RuleInfos};
use crate::rule::priorities::Priorities;
use crate::rule::style::Repetitions;
use crate::types::*;
use crate::utils::codec;
use crate::{rule::id::Selector, rule::MatchSentence, rule::Rule, tokenizer::Tokenizer, Error};
use fs_err::File;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    io::{BufReader, Read, Write},
    iter::FromIterator,
    path::Path,
};

/// Language-dependent options for a rule set.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RulesLangOptions {
    /// Whether to allow errors while constructing the rules.
    pub allow_errors: bool,
    /// Grammar Rule selectors to use in this set.
    #[serde(default)]
    pub ids: Vec<Selector>,
    /// Grammar Rule selectors to ignore in this set.
    #[serde(default)]
    pub ignore_ids: Vec<Selector>,
}

impl Default for RulesLangOptions {
    fn default() -> Self {
        RulesLangOptions {
            allow_errors: true,
            ids: Vec::new(),
            ignore_ids: Vec::new(),
        }
    }
}

/// Which rules are used for a check.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CheckOptions {
    /// Whether the rules of the picky mode are used, which are about style more than about mistakes.
    pub is_picky: bool,
    /// IDs of rules which are not used. The ID of a match can have a word behind the ID of its rule: with it only the
    /// matches of this word are left out, without it all of them.
    pub disabled_rules: HashSet<String>,
    /// IDs of categories which are not used
    pub disabled_categories: HashSet<String>,
}

/// Everything the matches in a sentence depend on, besides the rules.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct SentenceKey {
    text: String,
    is_picky: bool,
    is_only_sentence: bool,
    prev_last_token: Option<String>,
    prev_numbered_list: bool,
}

/// The matches of a sentence as if it was the start of the text, before the options are used and overlapping ones are
/// removed.
type RawMatches = std::rc::Rc<Vec<(usize, Suggestion)>>;

/// Keeps the matches of the sentences which were checked last, so that a text with one changed sentence is checked in
/// the time of one sentence. A cache belongs to one set of rules.
#[derive(Default)]
pub struct SentenceCache {
    recent: HashMap<SentenceKey, RawMatches>,
    older: HashMap<SentenceKey, RawMatches>,
}

impl SentenceCache {
    /// The size at which the sentences not used since the last time are forgotten
    const SIZE: usize = 2000;

    fn get(&mut self, key: &SentenceKey) -> Option<RawMatches> {
        if let Some(matches) = self.recent.get(key) {
            return Some(matches.clone());
        }
        let (key, matches) = self.older.remove_entry(key)?;
        self.insert(key, matches.clone());
        Some(matches)
    }

    fn insert(&mut self, key: SentenceKey, matches: RawMatches) {
        if self.recent.len() >= Self::SIZE {
            self.older = std::mem::take(&mut self.recent);
        }
        self.recent.insert(key, matches);
    }
}

/// A set of grammatical error correction rules.
#[derive(Serialize, Deserialize, Default)]
pub struct Rules {
    /// Shared auxiliary data for the ported Java rule filters.
    pub(crate) filter_data: crate::rule::filter_data::FilterData,
    pub(crate) rules: Vec<Rule>,
    /// Language code of this rule set, used by the built-in Java-only rules
    /// (e.g. `UPPERCASE_SENTENCE_START`). Not serialized: set it with
    /// [Rules::with_lang] (built-ins degrade to language-independent
    /// behavior when unset).
    #[serde(skip)]
    pub(crate) builtin_lang: Option<String>,
    /// Codes of the variants of the language (e.g. `pt-PT` and `pt-BR`) with their own rules, the default one first.
    pub(crate) variants: Vec<String>,
    /// Shared morphological synthesizer used by rules to inflect lemmas in suggestions.
    pub(crate) synth: Option<std::sync::Arc<crate::rule::synthesizer::Synthesizer>>,
    /// Rule-level `<regexp>` rules (regex-on-sentence-text), applied per
    /// sentence like the pattern rules.
    #[serde(default)]
    pub(crate) regex_rules: Vec<crate::rule::regex_rule::RegexRuleDef>,
    /// Rules which replace words from lists
    pub(crate) replace_rules: Vec<crate::rule::replace::ReplaceRule>,
    /// Exceptions of the rules which are implemented in code
    pub(crate) exceptions: crate::rule::Exceptions,
    pub(crate) word_lists: crate::rule::WordLists,
    /// Rules which consist of a word list
    pub(crate) tables: Vec<crate::rule::tables::TableRule>,
    /// Decide which of two overlapping matches is kept
    pub(crate) priorities: Priorities,
    /// What is known about each rule besides its matches
    pub(crate) info: RuleInfos,
    /// Built when it is needed first
    #[serde(skip)]
    pub(crate) index: once_cell::sync::OnceCell<crate::rule::index::RuleIndex>,
    /// The phrases with words which are written with a capital letter in German, parsed when they are needed first
    #[serde(skip)]
    pub(crate) case_phrases: once_cell::sync::OnceCell<crate::rule::german::phrases::Phrases>,
}


/// Port of `SameRuleGroupFilter.filter`: keeps the first one of overlapping matches of the same rule group.
fn keep_first_of_group(suggestions: &mut Vec<Suggestion>) {
    let rule_id = |suggestion: &Suggestion| {
        let source = suggestion.source();
        source.split('/').nth(1).unwrap_or(source).to_string()
    };
    suggestions.dedup_by(|next, kept| {
        let (next_span, kept_span) = (next.span().char(), kept.span().char());
        kept_span.start <= next_span.end && kept_span.end >= next_span.start && rule_id(next) == rule_id(kept)
    });
}

/// Port of `CleanOverlappingFilter.filter`.
fn clean_overlapping(suggestions: Vec<Suggestion>, priority_of: impl Fn(&Suggestion) -> isize) -> Vec<Suggestion> {
    let mut clean = Vec::new();
    let mut iter = suggestions.into_iter();
    let mut prev = match iter.next() {
        Some(first) => first,
        None => return clean,
    };
    let (mut prev_from, mut prev_to) =
        (prev.span().char().start, prev.span().char().end);

    for rule_match in iter {
        let (cur_from, cur_to) = (
            rule_match.span().char().start,
            rule_match.span().char().end,
        );
        if cur_from < prev_from {
            // cannot happen (the list is sorted); treat as non-overlapping
            clean.push(prev);
            prev = rule_match;
            let span = prev.span().char().clone();
            prev_from = span.start;
            prev_to = span.end;
            continue;
        }

        let mut is_duplicate_suggestion = false;
        if let (Some(suggestion), Some(prev_suggestion)) = (
            rule_match.replacements().first(),
            prev.replacements().first(),
        ) {
            let (pf, pt) = (prev_from, prev_to); let _ = pf;
            if !suggestion.is_empty() && !prev_suggestion.is_empty() {
                // juxtaposed errors adding a comma in the same place
                if cur_from == pt && prev_suggestion.ends_with(',') && suggestion.starts_with(", ") {
                    is_duplicate_suggestion = true;
                }
                // duplicate suggestion for the same position
                if suggestion.contains(' ')
                    && prev_suggestion.contains(' ')
                    && cur_from == pt + 1
                {
                    let parts: Vec<&str> = suggestion.split(' ').collect();
                    let parts_prev: Vec<&str> = prev_suggestion.split(' ').collect();
                    if parts_prev.len() > 1
                        && parts.len() > 1
                        && parts_prev[1] == parts[0]
                    {
                        is_duplicate_suggestion = true;
                    }
                }
            }
        }

        // no overlap (juxtaposed errors are kept)
        if cur_from >= prev_to && !is_duplicate_suggestion {
            clean.push(prev);
            prev = rule_match;
            let span = prev.span().char().clone();
            prev_from = span.start;
            prev_to = span.end;
            continue;
        }

        // overlapping: CleanOverlappingFilter semantics — language priority
        let mut cur_priority = priority_of(&rule_match);
        let mut prev_priority = priority_of(&prev);
        if cur_priority == prev_priority {
            // take the longest error:
            cur_priority = (cur_to - cur_from) as isize;
            prev_priority = (prev_to - prev_from) as isize;
        }
        if cur_priority == prev_priority {
            cur_priority += 1; // take the last one (LT: keep web UI results)
        }
        if cur_priority > prev_priority {
            prev = rule_match;
            let span = prev.span().char().clone();
            prev_from = span.start;
            prev_to = span.end;
        }
    }
    clean.push(prev);
    clean
}

impl Rules {
    /// Creates a new rule set from a path to a binary.
    ///
    /// # Errors
    /// - If the file can not be opened.
    /// - If the file content can not be deserialized to a rules set.
    pub fn new<P: AsRef<Path>>(p: P) -> Result<Self, Error> {
        let reader = BufReader::new(File::open(p.as_ref())?);
        codec::read(reader)
    }

    /// Creates a new rule set from a path to a binary, recording the language
    /// code so the built-in Java-only rules (`UPPERCASE_SENTENCE_START`, ...)
    /// can apply their language-specific behavior. The language is never
    /// serialized with the binary.
    pub fn with_lang<P: AsRef<Path>>(p: P, lang: &str) -> Result<Self, Error> {
        let mut rules = Self::new(p)?;
        rules.set_language(lang);
        Ok(rules)
    }

    /// Codes of the variants of the language (e.g. `pt-PT` and `pt-BR`), the default one first. Empty if there are no
    /// differences between them.
    pub fn variants(&self) -> &[String] {
        &self.variants
    }

    /// Sets the code of the language, which can contain a variant (e.g. `pt-BR`). The rules and words of the other
    /// variants are removed, so this can only be done once.
    pub fn set_language(&mut self, code: &str) {
        self.builtin_lang = Some(match code.split_once('-') {
            Some((language, _)) if !self.variants.is_empty() => language.to_string(),
            _ => code.to_string(),
        });
        let variant = self.variants.iter().position(|variant| variant == code).unwrap_or(0);
        let is_used = |rule_variant: Option<u8>| rule_variant.map_or(true, |other| other as usize == variant);
        self.rules.retain(|rule| is_used(rule.variant));
        self.regex_rules.retain(|rule| is_used(rule.variant));
        if let Some(spelling) = &mut self.filter_data.spelling {
            spelling.set_variant(variant);
        }
        let variant_code = self.variants.get(variant);
        if let (Some(speller), Some(code)) = (&mut self.filter_data.speller, variant_code) {
            speller.set_variant(code);
        }
        self.replace_rules.retain(|rule| rule.settings.variant.is_none() || rule.settings.variant.as_ref() == variant_code);
        self.tables.retain(|table| table.is_used(variant_code.map(String::as_str)));
        for (table, code) in self.tables.iter_mut().filter_map(|table| Some((table, variant_code?))) {
            table.set_variant(code);
        }
        self.index = Default::default();
        if !self.variants.is_empty() {
            self.variants.swap(0, variant);
            self.variants.truncate(1);
        }
    }

    /// The code of the variant which is used.
    pub(crate) fn variant(&self) -> Option<&str> {
        self.variants.first().map(String::as_str)
    }

    /// Creates a new rules set from a reader.
    pub fn from_reader<R: Read>(reader: R) -> Result<Self, Error> {
        codec::read(reader)
    }

    /// Serializes this rules set to a writer.
    pub fn to_writer<W: Write>(&self, writer: W) -> Result<(), Error> {
        codec::write(writer, self)
    }

    /// Serializes this rules set without packing the dictionaries. The file is about twice as large, but loads many times
    /// faster, so it is a good way to store a downloaded file for the next start.
    pub fn to_writer_unpacked<W: Write>(&self, writer: W) -> Result<(), Error> {
        crate::utils::automaton::without_packing(|| codec::write(writer, self))
    }

    /// All rules ordered by priority.
    pub fn rules(&self) -> &[Rule] {
        &self.rules
    }

    /// The shared morphological synthesizer used by rules to inflect lemmas
    /// in suggestions, if this language has a synthesis dictionary.
    pub fn synthesizer(&self) -> Option<&std::sync::Arc<crate::rule::synthesizer::Synthesizer>> {
        self.synth.as_ref()
    }

    /// What is known about the rule of an ID, e.g. of a match.
    pub fn info(&self, id: &str) -> Option<&RuleInfo> {
        Some(self.info.find(id)?.1)
    }

    /// The rules which failed because of a mistake in them since the last call, on this thread. They have no matches.
    pub fn take_failed_rules() -> Vec<String> {
        guard::take_failed()
    }

    /// The priority over overlapping matches. At the picky level the rules for it come after all others.
    fn priority(&self, suggestion: &Suggestion) -> isize {
        const PICKY: isize = i32::MIN as isize + 10_000;
        let source = suggestion.source();
        let priority = self.info.priority(rule_id(source));
        let priority = priority.unwrap_or_else(|| self.priorities.of(self.builtin_lang.as_deref(), source));
        priority as isize + if suggestion.is_picky() { PICKY } else { 0 }
    }

    /// Adds what is not known where a rule in code makes its match.
    fn add_info(&self, suggestion: &mut Suggestion) {
        let info = self.info.find(rule_id(suggestion.source()));
        suggestion.set_picky(info.map_or(false, |(_, info)| info.is_picky));
        if suggestion.short().is_none() {
            let short = crate::rule::info::short_message(self.builtin_lang.as_deref(), suggestion);
            suggestion.set_short(short.map(str::to_string));
        }
        let message = crate::rule::message::finish(suggestion.message(), self.builtin_lang.as_deref());
        suggestion.set_message(message);
    }

    fn table_resources(&self) -> crate::rule::tables::Resources<'_> {
        crate::rule::tables::Resources {
            language: self.builtin_lang.as_deref().unwrap_or(""),
            exceptions: &self.exceptions,
            synthesizer: self.synth.as_deref(),
            speller: self.filter_data.speller.as_ref(),
            spelling: self.filter_data.spelling.as_ref(),
        }
    }

    /// Whether the options leave a match out.
    fn is_disabled(&self, suggestion: &Suggestion, options: &CheckOptions) -> bool {
        if suggestion.is_picky() && !options.is_picky {
            return true;
        }
        if options.disabled_rules.is_empty() && options.disabled_categories.is_empty() {
            return false;
        }
        let id = rule_id(suggestion.source());
        let known = self.info.find(id);
        options.disabled_rules.contains(id)
            || known.map_or(false, |(id, info)| {
                options.disabled_rules.contains(id) || options.disabled_categories.contains(&info.category)
            })
    }

    /// The shared filter data (speller, multitoken tables, ...) if any.
    pub fn filter_data(&self) -> &crate::rule::filter_data::FilterData {
        &self.filter_data
    }

    #[allow(dead_code)] // used in compile module
    pub(crate) fn remove_examples(&mut self) {
        for rule in &mut self.rules {
            rule.examples = Vec::new();
        }
    }

    /// All rules ordered by priority (mutable).
    pub fn rules_mut(&mut self) -> &mut [Rule] {
        self.index = Default::default();
        &mut self.rules
    }

    /// Returns an iterator over all rules matching the selector.
    pub fn select<'a>(&'a self, selector: &'a Selector) -> RulesIter<'a> {
        RulesIter {
            inner: self.rules.iter(),
            selector: Some(selector),
        }
    }

    /// Returns an iterator over all rules matching the selector (mutable).
    pub fn select_mut<'a>(&'a mut self, selector: &'a Selector) -> RulesIterMut<'a> {
        RulesIterMut {
            inner: self.rules.iter_mut(),
            selector: Some(selector),
        }
    }

    /// Enable or disable every rule whose id (e.g. `CATEGORY/GROUP/N` or
    /// `CATEGORY/RULE_ID`) matches the selector — pattern rules and
    /// rule-level `<regexp>` rules. Used to activate `default="off"`
    /// rules on demand (task-3 probe: an explicit activation must fire a
    /// rule that stays silent by default).
    pub fn set_enabled_matching(&mut self, selector: &Selector, enabled: bool) -> usize {
        let mut n = 0;
        for rule in self.rules.iter_mut() {
            if selector.is_match(rule.id()) {
                rule.enabled = enabled;
                n += 1;
            }
        }
        for rule in self.regex_rules.iter_mut() {
            // sources look like `CATEGORY/GROUP/N`; parse manually into an
            // Index (id.rs has no FromStr for it)
            let parts: Vec<&str> = rule.source.split('/').collect();
            if parts.len() == 3 {
                if let Ok(index) = parts[2].parse::<usize>() {
                    let idx = crate::rule::id::Category::new(parts[0])
                        .join(parts[1])
                        .join(index);
                    if selector.is_match(&idx) {
                        rule.enabled = enabled;
                        n += 1;
                    }
                }
            }
        }
        n
    }

    /// Compute the suggestions for the given sentence by checking all rules.
    /// Builtin rules that are Java classes in LT (no XML): duplicated words,
    /// doubled punctuation and sentence-start casing.
    /// Inventory of the loaded rules for the coverage audit tool
    /// (`scripts/coverage_audit.py`): every pattern rule with its source and
    /// enabled flag, the rule-level `<regexp>` rules, and the builtin ids
    /// applicable for this language.
    #[cfg(any(feature = "compile", feature = "bin"))]
    pub fn dump_rules(&self) -> serde_json::Value {
        let pattern: Vec<serde_json::Value> = self
            .rules
            .iter()
            .map(|r| {
                serde_json::json!({
                    "source": r.id().to_string(),
                    "enabled": r.enabled(),
                })
            })
            .collect();
        let regex: Vec<String> = self
            .regex_rules
            .iter()
            .map(|r| r.source.clone())
            .collect();
        let builtins =
            crate::builtins::builtin_ids(self.builtin_lang.as_deref(), &self.filter_data);
        serde_json::json!({ "pattern": pattern, "regex": regex, "builtins": builtins })
    }

    fn builtin_suggestions(
        &self,
        sentence: &Sentence,
        ctx: &crate::builtins::TextRuleContext,
    ) -> Vec<Suggestion> {
        let language = self.builtin_lang.as_deref();
        // the casing rule before the speller: of two matches of one word with the same priority the later one is kept,
        // and the corrections of a misspelled word at the start of a sentence have a capital letter too
        let mut out =
            guard::run("UPPERCASE_SENTENCE_START", || crate::builtins::uppercase_sentence_start(sentence, language, ctx));
        let mut add = |name, rule: &dyn Fn() -> Vec<Suggestion>| out.extend(guard::run(name, rule));
        let spelling = self.filter_data.spelling.as_ref();
        add("the speller", &|| {
            spelling.map_or(Vec::new(), |spelling| spelling.apply(sentence, self.synth.as_deref()))
        });
        add("the speller", &|| self.filter_data.hunspell.iter().flat_map(|hunspell| hunspell.apply(sentence)).collect());
        add("the speller", &|| {
            crate::builtins::morfologik_spelling(sentence, language, self.filter_data.speller.as_ref())
        });
        if language == Some("km") {
            add("KM_SPACE_BEFORE_CONJUNCTION", &|| crate::builtins::khmer_space_before(sentence));
        }
        // text-level families ported from LT 6.5 (task-4)
        add("DOUBLE_PUNCTUATION", &|| crate::builtins::double_punctuation(sentence, language));
        add("WHITESPACE_RULE", &|| crate::builtins::multiple_whitespace(sentence, language));
        add("COMMA_PARENTHESIS_WHITESPACE", &|| crate::builtins::comma_parenthesis_whitespace(sentence, language));
        add("UNPAIRED_BRACKETS", &|| crate::builtins::unpaired_brackets(sentence, language));
        add("the rules for punctuation", &|| crate::rule::text::apply(sentence, language));
        if let (Some("de"), Some(synthesizer), Some(speller)) = (
            self.builtin_lang.as_deref(),
            self.synth.as_deref(),
            self.filter_data.speller.as_ref(),
        ) {
            let resources = crate::rule::german::Resources {
                exceptions: &self.exceptions,
                word_lists: &self.word_lists,
                case_phrases: self.case_phrases.get_or_init(|| {
                    let phrases = self.word_lists.get("case_phrases");
                    crate::rule::german::phrases::Phrases::new(phrases.unwrap_or(&Default::default()))
                }),
                synthesizer,
                speller,
            };
            add("the German rules", &|| crate::rule::german::apply(sentence, resources));
        }
        if self.builtin_lang.as_deref() == Some("ru") {
            add("RU_VERB_CONJUGATION", &|| crate::rule::russian::verb_conjugation(sentence));
        }
        if self.builtin_lang.as_deref() == Some("uk") {
            add("the Ukrainian rules", &|| {
                crate::rule::ukrainian::apply(sentence, &self.replace_rules, spelling, self.synth.as_deref())
            });
        }
        if let Some(rule) = crate::rule::units::rule_for(language, self.variant()) {
            out.extend(guard::run(rule.id(), || rule.apply(sentence)));
        }
        out.extend(crate::rule::tables::apply(&self.tables, sentence, self.table_resources()));
        out.extend(crate::builtins::br_topo(
            sentence,
            self.builtin_lang.as_deref(),
        ));
        let tokens: Vec<_> = sentence.iter().collect();
        // SimpleReplaceRule phrase table (nl): case-sensitive multiword
        // lookup with sub-rule ids derived from the wrong phrase
        if let Some(table) = self.filter_data.simple_replace.as_ref() {
            for (i, token) in tokens.iter().enumerate() {
                let candidates = match table.by_first_word.get(token.word().as_str()) {
                    Some(c) => c,
                    None => continue,
                };
                for (wrong, corrects) in candidates {
                    let words: Vec<&str> = wrong.split_whitespace().collect();
                    if words.len() > tokens.len() - i {
                        continue;
                    }
                    let matches = words.iter().enumerate().all(|(k, w)| {
                        tokens[i + k].word().as_str() == *w
                            && (k == 0 || tokens[i + k].has_space_before())
                    });
                    if !matches {
                        continue;
                    }
                    let span =
                        Span::from_positions(tokens[i].span().start(), tokens[i + words.len() - 1].span().end());
                    let sub_id = if table.sub_ids {
                        format!(
                            "{}_{}",
                            table.prefix,
                            wrong
                                .to_uppercase()
                                .chars()
                                .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                                .collect::<String>()
                        )
                    } else {
                        table.prefix.clone()
                    };
                    out.push(Suggestion::new(
                        sub_id,
                        format!("Possible mistake: did you mean \"{}\"?", corrects[0]),
                        span,
                        corrects.clone(),
                    ));
                    break;
                }
            }
        }
        for rule in &self.replace_rules {
            out.extend(guard::run("the lists of words", || rule.apply(sentence, self.synth.as_deref())));
        }
        out.extend(guard::run("WORD_REPEAT_RULE", || crate::builtins::word_repeat(sentence, language)));
        out
    }

    pub fn apply(&self, sentence: &Sentence) -> Vec<Suggestion> {
        let context = crate::builtins::TextRuleContext::default();
        let (mut cache, mut repetitions) = (SentenceCache::default(), Repetitions::default());
        let options = CheckOptions::default();
        self.without_overlaps(self.apply_with_context(sentence, &context, &options, &mut cache, &mut repetitions))
    }

    /// Like [Rules::apply], but with matches which overlap and with the text-level context of the built-in rules
    /// (position of this sentence within the checked text).
    fn apply_with_context(
        &self,
        sentence: &Sentence,
        ctx: &crate::builtins::TextRuleContext,
        options: &CheckOptions,
        cache: &mut SentenceCache,
        repetitions: &mut Repetitions,
    ) -> Vec<Suggestion> {
        let start = sentence.span().start();
        let key = SentenceKey {
            text: sentence.text().to_string(),
            is_picky: options.is_picky,
            is_only_sentence: ctx.is_only_sentence,
            prev_last_token: ctx.prev_last_token.clone(),
            prev_numbered_list: ctx.prev_numbered_list,
        };
        let raw = cache.get(&key).unwrap_or_else(|| {
            let matches = self.raw_matches(sentence, ctx, options.is_picky);
            let relative = matches.into_iter().map(|(rule, suggestion)| (rule, suggestion.lshift(start)));
            let matches = std::rc::Rc::new(relative.collect::<Vec<_>>());
            cache.insert(key, matches.clone());
            matches
        });
        let is_in_sentence = |suggestion: &&Suggestion| sentence.span().byte().contains(&suggestion.span().byte().start);
        let of_text = ctx.text_suggestions.iter().filter(is_in_sentence).cloned();
        let mut repeated = Vec::new();
        for (rule, suggestion) in raw.iter() {
            if let Some(repetition) = self.rules.get(*rule).and_then(|rule| rule.repetition) {
                repeated.push((*rule, repetition, suggestion.clone().rshift(start)));
            }
        }
        repeated.sort_by_key(|(_, _, suggestion)| suggestion.span().char().start);
        // two rules of a group which match at the same place are one match
        let mut ends: HashMap<String, usize> = HashMap::new();
        repeated.retain(|(_, _, suggestion)| {
            let span = suggestion.span().char();
            let is_other = ends.get(rule_id(suggestion.source())).map_or(true, |end| span.start > *end);
            if is_other {
                ends.insert(rule_id(suggestion.source()).to_string(), span.end);
            }
            is_other
        });
        repeated.retain(|(_, repetition, suggestion)| {
            repetitions.add(rule_id(suggestion.source()), *repetition, sentence, suggestion)
        });
        repetitions.end_sentence(sentence);
        // those of the whole text are before the others at the same place
        let mut output: Vec<(usize, Suggestion)> = of_text
            .map(|suggestion| (self.rules.len(), suggestion))
            .chain(
                raw.iter()
                    .filter(|(rule, _)| self.rules.get(*rule).map_or(true, |rule| rule.repetition.is_none()))
                    .map(|(rule, suggestion)| (*rule, suggestion.clone().rshift(start))),
            )
            .chain(repeated.into_iter().map(|(rule, _, suggestion)| (rule, suggestion)))
            .filter(|(_, suggestion)| !self.is_disabled(suggestion, options))
            .collect();

        let n_pattern_rules = self.rules.len();
        output.sort_by(|(ia, a), (ib, b)| {
            a.span()
                .char()
                .start
                .cmp(&b.span().char().start)
                // tiers preserve the validated cross-family outcomes:
                // text-level built-ins first (a pattern or speller match at
                // the same span replaces them, as on the server), then
                // rule-level <regexp> rules, then pattern rules ascending
                // (grammar order) — among pattern rules the later rule
                // survives an equal-span tie like LT's stable sort does.
                .then_with(|| {
                    let rank = |i: usize| {
                        if i < n_pattern_rules {
                            2
                        } else if i >= n_pattern_rules + 1_000_000 {
                            1
                        } else {
                            0
                        }
                    };
                    rank(*ia)
                        .cmp(&rank(*ib))
                        .then_with(|| ia.cmp(ib))
                })
        });

        // Port of LT's CleanOverlappingFilter (the HTTP server always runs
        // with it): walk the position-sorted matches, drop overlapping ones -
        // ties resolved by longer match, then by the later match in list
        // order (LT appends the text-level built-ins after the sentence
        // rules, so with an exactly equal span the later rule - or the
        // built-in - wins, e.g. nl keeps IETS_KLEINS over GEURIGS_GURIGS).
        let mut suggestions: Vec<_> = output
            .into_iter()
            .map(|(_, suggestion)| suggestion)
            .collect();

        keep_first_of_group(&mut suggestions);
        suggestions
    }

    fn without_overlaps(&self, suggestions: Vec<Suggestion>) -> Vec<Suggestion> {
        clean_overlapping(suggestions, |suggestion| self.priority(suggestion))
    }

    /// The matches of all rules in a sentence with the number of the rule, which decides about their order.
    fn raw_matches(
        &self,
        sentence: &Sentence,
        ctx: &crate::builtins::TextRuleContext,
        is_picky: bool,
    ) -> Vec<(usize, Suggestion)> {
        let plain_sentence = sentence;
        let sentence = MatchSentence::new(sentence);
        let raw_sentence = once_cell::unsync::OnceCell::new();
        let raw_match_sentence = once_cell::unsync::OnceCell::new();
        let get_raw_sentence =
            || raw_match_sentence.get_or_init(|| MatchSentence::new(raw_sentence.get_or_init(|| plain_sentence.before_disambiguation())));

        let index = self.index.get_or_init(|| {
            crate::rule::index::RuleIndex::new(self.rules.iter().map(|rule| &rule.engine), false)
        });
        // one after the other: a sentence is too little work for threads, and every thread
        // needs its own cache for every pattern
        let mut output: Vec<(usize, Suggestion)> = index
            .candidates(&sentence)
            .iter()
            .map(|i| (*i as usize, &self.rules[*i as usize]))
            .filter(|(_, rule)| rule.enabled() && (is_picky || !rule.is_picky))
            .flat_map(|(i, rule)| {
                let sentence = if rule.uses_raw_tags { get_raw_sentence() } else { &sentence };
                let apply = || rule.apply_with_synth(sentence, self.synth.as_deref(), Some(&self.filter_data));
                let matches: Vec<Suggestion> = guard::run_named(|| rule.id().to_string(), || apply().collect());
                matches.into_iter().map(move |mut suggestion| {
                    suggestion.set_picky(rule.is_picky);
                    (i, suggestion)
                })
            })
            .collect();

        for (i, suggestion) in self.builtin_suggestions(plain_sentence, ctx)
            .into_iter()
            .enumerate()
            .map(|(j, sugg)| (self.rules.len() + j, sugg))
        {
            let mut suggestion = suggestion;
            self.add_info(&mut suggestion);
            output.push((i, suggestion));
        }

        // rule-level <regexp> rules (regex-on-sentence-text); indices after
        // the built-ins so pattern rules and built-ins keep winning equal-
        // span ties, mirroring LT's text-level-rule ordering
        for (i, suggestion) in self
            .regex_rules
            .iter()
            .filter(|rule| rule.enabled && (is_picky || !rule.is_picky))
            .flat_map(|rule| {
                let apply = || rule.apply(plain_sentence.text(), plain_sentence.span().start());
                guard::run(&rule.source, apply).into_iter().map(move |mut suggestion| {
                    suggestion.set_picky(rule.is_picky);
                    suggestion
                })
            })
            .enumerate()
            .map(|(k, sugg)| (self.rules.len() + 1_000_000 + k, sugg))
        {
            output.push((i, suggestion));
        }

        for (_, suggestion) in output.iter_mut() {
            let finish = |text: &str| crate::rule::message::finish(text, self.builtin_lang.as_deref());
            suggestion.set_message(finish(suggestion.message()));
            suggestion.set_short(suggestion.short().map(finish));
        }

        if self.filter_data.speller.as_ref().map_or(false, |speller| speller.is_swiss()) {
            for (_, suggestion) in output.iter_mut() {
                let replacements = suggestion.replacements().iter();
                suggestion.set_replacements(replacements.map(|text| crate::utils::swiss::without_eszett(text)).collect());
            }
        }

        output
    }

    /// Compute the suggestions for a text by checking all rules which are on by default.
    pub fn suggest(&self, text: &str, tokenizer: &Tokenizer) -> Vec<Suggestion> {
        self.check(text, tokenizer, &CheckOptions::default(), &mut SentenceCache::default())
    }

    /// Compute the suggestions for a text by checking the rules which the options allow.
    pub fn check(
        &self,
        text: &str,
        tokenizer: &Tokenizer,
        options: &CheckOptions,
        cache: &mut SentenceCache,
    ) -> Vec<Suggestion> {
        if text.is_empty() {
            return Vec::new();
        }

        use crate::rule::post_filter::PostFilter;

        // rule group id -> rule IDs to check, for rules carrying
        // SuppressIfAnyRuleMatchesFilter (runs here because it needs the
        // whole rule set and the tokenizer)
        let suppress_specs: std::collections::HashMap<String, Vec<String>> = self
            .rules
            .iter()
            .filter_map(|rule| {
                if let Some(PostFilter::SuppressIfAny { rule_ids }) = &rule.post_filter {
                    Some((
                        rule.id.to_string().split('/').nth(1)?.to_string(),
                        rule_ids.clone(),
                    ))
                } else {
                    None
                }
            })
            .collect();

        let mut suggestions = Vec::new();

        // get suggestions sentence by sentence, carrying the text-level state
        // LT's text-level built-in rules see (previous sentence's last token,
        // numbered-list detection)
        let sentences: Vec<_> = tokenizer.pipe(text).collect();
        let text_suggestions = std::rc::Rc::new({
            let mut matches = crate::rule::tables::apply_to_text(&self.tables, &sentences, self.table_resources());
            matches.iter_mut().for_each(|suggestion| self.add_info(suggestion));
            matches
        });
        let mut prev_last_token: Option<String> = None;
        let mut prev_numbered_list = false;
        let mut repetitions = Repetitions::default();

        // LT `SentenceWhitespaceRule` (id WHITESPACE_RULE, every language):
        // a run of >=3 spaces after the last token of a sentence — at the
        // end of the text or before the next sentence — is flagged from
        // the second space on. Sentence text excludes trailing whitespace
        // (tokenizer.rs contract), so this pass runs at text level.
        let language = self.builtin_lang.as_deref();
        let has_text_rules = crate::rule::text::is_supported(language);
        let mut ws_text: Vec<Suggestion> = Vec::new();
        for (i, sentence) in sentences.iter().enumerate().filter(|_| !has_text_rules) {
            // token-based boundaries: the sentence slice may include
            // trailing whitespace itself (tokenizer contract is undefined)
            let last_tok_end = sentence
                .iter()
                .last()
                .map(|t| t.span().byte().end)
                .unwrap_or(sentence.span().byte().start);
            let next_start = sentences
                .get(i + 1)
                .and_then(|s| s.iter().next().map(|t| t.span().byte().start))
                .unwrap_or(text.len());
            let tail = &text[last_tok_end.min(text.len())..next_start.min(text.len())];
            let n = tail.bytes().take_while(|b| *b == b' ').count();
            if n >= 3 {
                let cs_start = sentence
                    .iter()
                    .last()
                    .map(|t| t.span().char().end)
                    .unwrap_or(0);
                ws_text.push(Suggestion::new(
                    "WHITESPACE_RULE".to_string(),
                    "Trailing whitespace.".to_string(),
                    Span::new((last_tok_end + 1)..(last_tok_end + n), (cs_start + 1)..(cs_start + n - 1)),
                    vec![String::new()],
                ));
            }
        }

        for (i, sentence) in sentences.iter().enumerate() {
            let ctx = crate::builtins::TextRuleContext {
                is_only_sentence: sentences.len() == 1,
                prev_last_token: prev_last_token.clone(),
                prev_numbered_list,
                text_suggestions: text_suggestions.clone(),
            };

            let mut sentence_suggestions = self.apply_with_context(sentence, &ctx, options, cache, &mut repetitions);

            if !suppress_specs.is_empty() {
                sentence_suggestions.retain(|suggestion| {
                    let group = suggestion
                        .source()
                        .split('/')
                        .nth(1)
                        .unwrap_or(suggestion.source())
                        .to_string();
                    let rule_ids = match suppress_specs.get(&group) {
                        Some(ids) => ids,
                        None => return true,
                    };

                    let sent_start = sentence.span().byte().start;
                    let from = suggestion.span().byte().start - sent_start;
                    let to = suggestion.span().byte().end - sent_start;
                    let sentence_text = sentence.text();

                    // LT: suppress if ANY replacement makes one of the
                    // listed rules match the re-analyzed sentence (first
                    // sentence) overlapping the original span
                    for replacement in suggestion.replacements() {
                        let new_sentence = format!(
                            "{}{}{}",
                            &sentence_text[..from],
                            replacement,
                            &sentence_text[to..]
                        );
                        if let Some(new_first) = tokenizer.pipe(&new_sentence).next() {
                            let mut repetitions = Repetitions::default();
                            for other in self.apply_with_context(&new_first, &ctx, options, cache, &mut repetitions) {
                                if !rule_ids
                                    .iter()
                                    .any(|id| {
                                        other.source().split('/').nth(1) == Some(id.as_str())
                                    })
                                {
                                    continue;
                                }
                                let (ofrom, oto) = (
                                    other.span().byte().start,
                                    other.span().byte().end,
                                );
                                if ofrom <= to && oto >= from {
                                    return false;
                                }
                            }
                        }
                    }
                    true
                });
            }

            suggestions.extend(sentence_suggestions);

            prev_last_token = crate::builtins::last_significant_token(sentence);
            prev_numbered_list = crate::builtins::is_numbered_list_item(sentence.text());
            let _ = i;
        }

        if !has_text_rules {
            suggestions = self.without_overlaps(suggestions);
        }
        suggestions.extend(ws_text);
        if has_text_rules {
            let mut matches = crate::rule::text::apply_to_text(&sentences, language);
            matches.extend(crate::rule::style::apply_to_text(&sentences, language));
            matches.iter_mut().for_each(|suggestion| self.add_info(suggestion));
            matches.retain(|suggestion| !self.is_disabled(suggestion, options));
            // the overlaps of all matches are looked at once: a match which gives way to another can take a third with it
            suggestions.splice(0..0, matches);
            suggestions.sort_by_key(|suggestion| suggestion.span().char().start);
            suggestions = self.without_overlaps(suggestions);
        }
        suggestions
    }

    /// Correct a text by first tokenizing, then finding all suggestions and choosing the first replacement of each suggestion.
    pub fn correct(&self, text: &str, tokenizer: &Tokenizer) -> String {
        let suggestions = self.suggest(text, tokenizer);
        apply_suggestions(text, &suggestions)
    }
}

/// Correct a text by applying suggestions to it.
/// In the case of multiple possible replacements, always chooses the first one.
pub fn apply_suggestions(text: &str, suggestions: &[Suggestion]) -> String {
    let mut offset: isize = 0;
    let mut chars: Vec<_> = text.chars().collect();

    for suggestion in suggestions {
        let replacement: Vec<_> = match suggestion.replacements().first() {
            Some(replacement) => replacement.chars().collect(),
            None => continue,
        };
        chars.splice(
            (suggestion.span().char().start as isize + offset) as usize
                ..(suggestion.span().char().end as isize + offset) as usize,
            replacement.iter().cloned(),
        );
        offset = offset + replacement.len() as isize - suggestion.span().char().len() as isize;
    }

    chars.into_iter().collect()
}

/// An iterator over references to rules.
pub struct RulesIter<'a> {
    selector: Option<&'a Selector>,
    inner: std::slice::Iter<'a, Rule>,
}

impl<'a> Iterator for RulesIter<'a> {
    type Item = &'a Rule;
    fn next(&mut self) -> Option<Self::Item> {
        let selector = self.selector.as_ref();

        self.inner
            .find(|rule| selector.map_or(true, |s| s.is_match(rule.id())))
    }
}

/// An iterator over mutable references to rules.
pub struct RulesIterMut<'a> {
    selector: Option<&'a Selector>,
    inner: std::slice::IterMut<'a, Rule>,
}

impl<'a> Iterator for RulesIterMut<'a> {
    type Item = &'a mut Rule;
    fn next(&mut self) -> Option<Self::Item> {
        let selector = self.selector.as_ref();

        self.inner
            .find(|rule| selector.map_or(true, |s| s.is_match(rule.id())))
    }
}

impl IntoIterator for Rules {
    type Item = Rule;
    type IntoIter = std::vec::IntoIter<Rule>;
    fn into_iter(self) -> Self::IntoIter {
        self.rules.into_iter()
    }
}

impl<R> FromIterator<R> for Rules
where
    R: Into<Rule>,
{
    fn from_iter<I: IntoIterator<Item = R>>(iter: I) -> Self {
        let rules: Vec<Rule> = iter.into_iter().map(|x| x.into()).collect();
        Self {
            rules,
            synth: None,
            filter_data: Default::default(),
            builtin_lang: None,
            variants: Vec::new(),
            regex_rules: Vec::new(),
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
}
