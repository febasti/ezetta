//! Creates the nlprule binaries from a *build directory*. Usage information in /build/README.md.

use fs::File;
use fs_err as fs;

use std::{
    io::{self, BufReader, BufWriter},
    num::ParseIntError,
    path::{Path, PathBuf},
    sync::Arc,
};

use crate::{
    rules::Rules,
    tokenizer::{
        chunk::Chunker, multiword::MultiwordTagger, sentences::SentenceSplitter, tag::Tagger,
        esperanto::EsperantoWords, ukrainian::UkrainianData, Tokenizer,
    },
    utils::codec,
};
use log::info;

use self::parse_structure::BuildInfo;
use thiserror::Error;

pub mod distill;
mod drop_audit;
mod impls;

/// Debug helper exposing failing rule XML.
mod parse_structure;
mod structure;
pub(crate) mod utils;
mod word_list;

/// Reads the models of OpenNLP (.json) or a chunker written by [write_chunker].
pub fn read_chunker(path: &Path) -> Result<Chunker, Error> {
    let reader = BufReader::new(File::open(path)?);
    if path.extension().map_or(false, |extension| extension == "json") {
        Ok(Chunker::from_json(reader)?)
    } else {
        Ok(codec::read(reader)?)
    }
}

pub fn write_chunker(chunker: &Chunker, path: &Path) -> Result<(), Error> {
    Ok(codec::write(BufWriter::new(File::create(path)?), chunker)?)
}

struct BuildFilePaths {
    lang_code_path: PathBuf,
    tag_paths: Vec<PathBuf>,
    tag_remove_paths: Vec<PathBuf>,
    chunker_path: PathBuf,
    disambiguation_path: PathBuf,
    grammar_path: PathBuf,
    java_rules_path: PathBuf,
    java_data_path: PathBuf,
    multiword_tag_path: PathBuf,
    global_multiword_path: PathBuf,
    common_words_path: PathBuf,
    srx_path: PathBuf,
    synth_dump_path: PathBuf,
    do_not_synthesize_path: PathBuf,
    speller_wordlist_path: PathBuf,
    multitoken_list_path: PathBuf,
    confusion_pairs_path: PathBuf,
    added_compound_path: PathBuf,
    simple_replace_path: PathBuf,
}

impl BuildFilePaths {
    fn new<P: AsRef<Path>>(build_dir: P) -> Self {
        let p = build_dir.as_ref();
        BuildFilePaths {
            lang_code_path: p.join("lang_code.txt"),
            tag_paths: vec![p.join("tags/output.dump"), p.join("tags/added.txt")],
            tag_remove_paths: vec![p.join("tags/removed.txt")],
            chunker_path: p.join("chunker.json"),
            disambiguation_path: p.join("disambiguation.xml"),
            grammar_path: p.join("grammar.xml"),
            java_rules_path: p.join("java_rules.xml"),
            java_data_path: p.join("java"),
            multiword_tag_path: p.join("tags/multiwords.txt"),
            global_multiword_path: p.join("tags/spelling_global.txt"),
            common_words_path: p.join("common.txt"),
            srx_path: p.join("segment.srx"),
            synth_dump_path: p.join("tags/synth.dump"),
            do_not_synthesize_path: p.join("tags/do-not-synthesize.txt"),
            speller_wordlist_path: p.join("filters/speller.txt"),
            multitoken_list_path: p.join("filters/multitoken.txt"),
            confusion_pairs_path: p.join("filters/confusion_pairs.txt"),
            added_compound_path: p.join("filters/added_compound.txt"),
            simple_replace_path: p.join("filters/replace.txt"),
        }
    }
}

#[derive(Error, Debug)]
#[allow(missing_docs)]
pub enum Error {
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Serialization(#[from] bincode::Error),
    #[error(transparent)]
    NlpruleError(#[from] crate::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error(transparent)]
    Srx(#[from] roxmltree::Error),
    #[error("language options do not exist for '{lang_code}'")]
    LanguageOptionsDoNotExist { lang_code: String },
    #[error(transparent)]
    RegexSyntax(#[from] regex_syntax::ast::Error),
    #[error("regex compilation error: {0}")]
    Regex(Box<dyn std::error::Error + Send + Sync + 'static>),
    #[error("unexpected condition: {0}")]
    Unexpected(String),
    #[error("feature not implemented: {0}")]
    Unimplemented(String),
    #[error(transparent)]
    ParseError(#[from] ParseIntError),
    #[error("unknown error: {0}")]
    Other(#[from] Box<dyn std::error::Error + Send + Sync + 'static>),
}

/// Compiles the binaries from a build directory.
///
/// The examples of the rules are only needed to test the rules, so they are only included if requested.
pub fn compile(
    build_dir: impl AsRef<Path>,
    keep_examples: bool,
    rules_dest: impl io::Write,
    tokenizer_dest: impl io::Write,
) -> Result<(), Error> {
    let paths = BuildFilePaths::new(&build_dir);

    let lang_code = fs::read_to_string(&paths.lang_code_path)?;

    info!(
        "Reading common words from {}.",
        paths.common_words_path.display()
    );
    let common_words = fs::read_to_string(&paths.common_words_path)?
        .lines()
        .map(|x| x.to_string())
        .collect();

    let mut tokenizer_lang_options = utils::tokenizer_lang_options(&lang_code).ok_or_else(|| {
        Error::LanguageOptionsDoNotExist {
            lang_code: lang_code.clone(),
        }
    })?;

    tokenizer_lang_options.language = lang_code.trim().to_string();

    let rules_lang_options =
        utils::rules_lang_options(&lang_code).ok_or_else(|| Error::LanguageOptionsDoNotExist {
            lang_code: lang_code.clone(),
        })?;

    let tagger_lang_options =
        utils::tagger_lang_options(&lang_code).ok_or_else(|| Error::LanguageOptionsDoNotExist {
            lang_code: lang_code.clone(),
        })?;

    let multiword_tagger = MultiwordTagger::from_dumps(
        &paths.multiword_tag_path,
        &paths.global_multiword_path,
        lang_code.trim(),
    )?;
    let mut rule_tags = multiword_tagger.tags();
    rule_tags.extend(added_tags(&fs::read_to_string(&paths.disambiguation_path)?));
    let esperanto = match lang_code.trim() {
        "eo" => Some(EsperantoWords::from_dir(&paths.java_data_path)?),
        _ => None,
    };
    rule_tags.extend(esperanto.iter().flat_map(|words| words.tags()));

    // the synthesizer is used to inflect lemmas in suggestions. It is built from the synth dictionary dump and the manual
    // addition / removal lists
    let synth_kind = match lang_code.trim() {
        "de" => crate::rule::synthesizer::SynthesizerKind::German,
        "ca" => crate::rule::synthesizer::SynthesizerKind::Catalan,
        "en" => crate::rule::synthesizer::SynthesizerKind::English,
        "pl" => crate::rule::synthesizer::SynthesizerKind::Polish,
        "fr" => crate::rule::synthesizer::SynthesizerKind::French,
        "es" => crate::rule::synthesizer::SynthesizerKind::Spanish,
        "ar" => crate::rule::synthesizer::SynthesizerKind::Arabic,
        _ => crate::rule::synthesizer::SynthesizerKind::Default,
    };
    let manual_synth_paths = [
        paths.tag_paths[1].clone(),
        paths.tag_remove_paths[0].clone(),
        paths.do_not_synthesize_path.clone(),
    ];

    // in these languages only the corrections of the grammar rules need other forms of a word, so the dictionary is
    // created after them
    let only_needed_forms = matches!(lang_code.trim(), "be" | "el" | "lt" | "ru" | "sk" | "sl" | "sr");

    // the compounds of other languages are only looked up by the speller
    let compound_starts: std::collections::HashSet<String> = if lang_code.trim() == "nl" {
        let starts = fs::read_to_string(paths.speller_wordlist_path.with_file_name("compound_starts.txt"))?;
        starts.lines().map(|start| start.to_string()).collect()
    } else {
        Default::default()
    };

    let has_paradigms = tagger_lang_options.has_paradigms;
    info!("Creating tagger and morphological synthesizer.");
    let (tagger, synthesizer) = rayon::join(
        || {
            // readings which LanguageTool makes from its lists of words
            let expanded = paths.tag_paths[1].with_file_name("expanded.txt");
            let mut tag_paths = paths.tag_paths.clone();
            tag_paths.extend(Some(expanded).filter(|path| path.exists()));
            Tagger::from_dumps(
                &tag_paths,
                &paths.tag_remove_paths,
                &common_words,
                tagger_lang_options,
                // only the Polish dictionary has several tags in one entry, in the others "+" is a part of tags
                lang_code.trim() == "pl",
                &rule_tags,
                &compound_starts,
            )
        },
        || {
            // no Dutch rule asks for forms of names and the like
            let is_dutch = lang_code.trim() == "nl";
            let is_needed = |tag: &str| {
                !only_needed_forms && (!is_dutch || ["WKW", "BNW", "ZNW"].iter().any(|start| tag.starts_with(start)))
            };
            crate::rule::synthesizer::from_dumps(
                &paths.synth_dump_path,
                &manual_synth_paths,
                synth_kind,
                is_needed,
                &compound_starts,
                has_paradigms,
            )
        },
    );
    let (mut tagger, words) = tagger?;
    tagger.esperanto = esperanto.map(Box::new);
    if let Ok(words) = fs::read_to_string(paths.speller_wordlist_path.with_file_name("splitter.txt")) {
        tagger.splitter = Some(Box::new(crate::tokenizer::splitter::CompoundSplitter::from_text(&words)));
    }
    if let Ok(words) = fs::read_to_string(paths.speller_wordlist_path.with_file_name("english_words.txt")) {
        tagger.english = Some(Box::new(crate::tokenizer::english::EnglishWords::from_text(&words)));
    }
    if lang_code.trim() == "uk" {
        tagger.ukrainian = Some(Box::new(UkrainianData::from_dir(&paths.java_data_path)?));
    }

    let mut build_info = BuildInfo::new(Arc::new(tagger), words);
    build_info.set_lang(lang_code.clone());

    // auxiliary data for the ported Java rule filters
    let filter_data = build_filter_data(&BuildFilePaths::new(&build_dir), lang_code.trim());

    if synthesizer.is_empty() {
        info!(
            "No synthesis dictionary found at {}. `match` elements with a `postag` \
             will fall back to the plain token text.",
            paths.synth_dump_path.display()
        );
    } else {
        info!("Built morphological synthesizer.");
    }

    build_info.set_synthesizer(Some(Arc::new(synthesizer)));
    let small_chunker_path = paths.chunker_path.with_extension("bin");
    let chunker = if small_chunker_path.exists() {
        info!("{} exists. Using it as the chunker.", small_chunker_path.display());
        Some(read_chunker(&small_chunker_path)?)
    } else if paths.chunker_path.exists() {
        info!("{} exists. Building chunker.", paths.chunker_path.display());
        Some(read_chunker(&paths.chunker_path)?)
    } else {
        None
    };
    info!("Creating tokenizer.");
    let mut tokenizer = Tokenizer::from_xml(
        &paths.disambiguation_path,
        &mut build_info,
        chunker,
        Some(multiword_tagger).filter(|tagger| !tagger.is_empty()),
        SentenceSplitter::from_srx(&fs::read_to_string(&paths.srx_path)?, lang_code.trim())?,
        tokenizer_lang_options,
    )?;
    build_info.set_lang(lang_code.clone());
    info!("Creating grammar rules.");
    let mut rules = Rules::from_xml(&paths.grammar_path, &mut build_info, rules_lang_options, filter_data);
    if only_needed_forms {
        let is_needed = rules.synthesized_tags(build_info.tagger());
        let synthesizer =
            crate::rule::synthesizer::from_dumps(
                &paths.synth_dump_path,
                &manual_synth_paths,
                synth_kind,
                is_needed,
                &compound_starts,
                has_paradigms,
            );
        rules.synth = Some(Arc::new(synthesizer)).filter(|synthesizer| !synthesizer.is_empty());
    }
    if lang_code.trim() == "de" {
        rules.read_exceptions(&paths.java_rules_path, &mut build_info);
        let word_lists = paths.java_rules_path.with_file_name("java_lists.txt");
        rules.read_word_lists(&fs::read_to_string(word_lists)?);
        // the parts of compounds are part of the speller
        let compounds = fs::read_to_string(paths.speller_wordlist_path.with_file_name("compounds.txt"))?;
        let is_part = |line: &str| line.starts_with("starts\t") || line.starts_with("middles\t");
        rules.read_word_lists(&compounds.lines().filter(|line| !is_part(line)).collect::<Vec<_>>().join("\n"));
        let words = paths.speller_wordlist_path.with_file_name("speller_words.txt");
        rules.read_word_lists(&fs::read_to_string(words)?);
    }
    if let Ok(lines) = fs::read_to_string(paths.grammar_path.with_file_name("rule_info.txt")) {
        let priorities = fs::read_to_string(paths.grammar_path.with_file_name("rule_priorities.txt"))?;
        rules.info = crate::rule::info::RuleInfos::from_lines(&lines, &priorities);
        rules.read_short_messages(&lines);
    }
    if let Ok(lines) = fs::read_to_string(paths.grammar_path.with_file_name("priorities.txt")) {
        rules.priorities = crate::rule::priorities::Priorities::from_lines(&lines);
    }
    let replace_rules_path = paths.grammar_path.with_file_name("replace_rules.json");
    if replace_rules_path.exists() {
        rules.replace_rules = crate::rule::replace::from_json(&fs::read_to_string(replace_rules_path)?)?;
    }
    let tables_path = paths.java_rules_path.with_file_name("java_tables.txt");
    if tables_path.exists() {
        rules.read_tables(&fs::read_to_string(tables_path)?);
        if lang_code.trim() != "de" {
            rules.read_exceptions(&paths.java_rules_path, &mut build_info);
            let tables = &rules.tables;
            rules.exceptions.retain(|id, _| tables.iter().any(|table| table.id() == id));
        }
    }
    if !keep_examples {
        rules.remove_examples();
        tokenizer.remove_examples();
    }
    rules.to_writer(rules_dest)?;

    // the words get their IDs while the rules are built
    let mut tagger = (**build_info.tagger()).clone();
    tagger.word_ids = build_info.word_ids();
    tokenizer.set_tagger(Arc::new(tagger));
    tokenizer.to_writer(tokenizer_dest)?;

    Ok(())
}

/// The tags of the last parts of compounds: nouns in Dutch
pub(crate) fn compound_tags(tag_ids: &std::collections::HashMap<&str, u16>) -> Vec<u16> {
    let mut tags: Vec<u16> = tag_ids.iter().filter(|(tag, _)| tag.starts_with("ZNW")).map(|(_, id)| *id).collect();
    tags.sort_unstable();
    tags
}

/// The tags which the disambiguation rules give to words
fn added_tags(disambiguation: &str) -> Vec<String> {
    let regex = crate::utils::regex::Regex::new(r#"<wd\b[^>]*?\bpos="([^"]*)"|<disambig\s+postag="([^"]*)"\s*/?>"#.into());
    regex
        .captures_iter(disambiguation)
        .filter_map(|captures| Some(captures.get(1).or_else(|| captures.get(2))?.as_str().trim().to_string()))
        .map(|tag| {
            tag.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&amp;", "&")
        })
        .filter(|tag| !tag.is_empty())
        .collect()
}

/// Builds the [FilterData] (speller, multitoken table, confusion pairs,
/// compound parts) from the optional `filters/` files of the build dir.
fn build_filter_data(
    paths: &BuildFilePaths,
    lang_code: &str,
) -> crate::rule::filter_data::FilterData {
    use crate::rule::{
        compound::{MIDDLE, START},
        filter_data::*,
    };
    use std::collections::{BTreeMap, HashMap};

    let mut data = FilterData {
        multitoken_speller_check: matches!(lang_code, "en" | "de" | "pt" | "nl"),
        ..Default::default()
    };

    // the spell checker, or for other languages only a list of words
    let read_speller = |name: &str| {
        let path = paths.speller_wordlist_path.with_file_name(name);
        Some((fs::read_to_string(path.with_extension("json")).ok()?, fs::read_to_string(path.with_extension("txt")).ok()?))
    };
    if let Some((settings, stems)) = read_speller("hunspell") {
        let hunspell = crate::rule::hunspell::HunspellRule::from_files(&settings, &stems);
        data.hunspell = Some(hunspell.expect("hunspell.json is valid"));
    } else if let Some((settings, words)) = read_speller("spelling") {
        let spelling = crate::rule::spelling::Spelling::from_files(&settings, &words);
        data.spelling = Some(spelling.expect("spelling.json is valid"));
    } else if paths.speller_wordlist_path.exists() {
        let text = fs::read_to_string(&paths.speller_wordlist_path).unwrap_or_default();
        let read = |name: &str| {
            fs::read_to_string(paths.speller_wordlist_path.with_file_name(name)).unwrap_or_default()
        };
        // word, frequency (0..=25 like in Morfologik), flags for compounds
        fn read_word(line: &str) -> Option<(&str, u8, u8)> {
            let mut fields = line.split('\t');
            let (word, frequency) = (fields.next()?, fields.next()?.parse().ok()?);
            let flags = fields.next().unwrap_or_default().chars().map(|flag| match flag {
                'e' => COMPOUND_END,
                'l' => LISTED,
                _ => panic!("unknown flag of {}", word),
            });
            Some((word, frequency, flags.fold(0, |all, flag| all | flag)))
        }
        let read_parts = |text: &str| {
            let mut compound_parts: HashMap<String, u8> = HashMap::new();
            for (list, part) in text.lines().filter_map(|line| line.split_once('\t')) {
                match list {
                    "starts" => *compound_parts.entry(part.to_lowercase()).or_default() |= START,
                    "middles" => *compound_parts.entry(part.to_lowercase()).or_default() |= MIDDLE,
                    _ => {}
                }
            }
            compound_parts
        };
        let mut speller = SpellerDict::new(text.lines().filter_map(read_word), &read_parts(&read("compounds.txt")));
        speller.set_replacement_pairs(&read("replacement_pairs.txt"));
        speller.set_corrections(&read("corrections.txt"));
        speller.prohibit(read("prohibit.txt").lines());
        // code of the variant, kind and the same fields as in the file for this kind
        let variants = read("speller_variants.txt");
        let mut codes: Vec<&str> = variants.lines().filter_map(|line| line.split('\t').next()).collect();
        codes.dedup();
        for code in codes {
            let of_kind = |kind: &str| {
                let start = format!("{}\t{}\t", code, kind);
                variants.lines().filter_map(|line| line.strip_prefix(start.as_str())).collect::<Vec<_>>()
            };
            let words = of_kind("word");
            let parts = read_parts(&of_kind("part").join("\n"));
            // the words may consist of parts, but they are few
            let mut variant = SpellerDict::new(words.iter().filter_map(|line| read_word(line)), &HashMap::new());
            variant.set_compound_parts(&parts);
            variant.set_corrections(&of_kind("correction").join("\n"));
            speller.add_variant(code, variant);
        }
        data.speller = Some(speller);
    }

    // multitoken suggestion list
    if paths.multitoken_list_path.exists() {
        let text = fs::read_to_string(&paths.multitoken_list_path).unwrap_or_default();
        let mut entries = Vec::new();
        for line in text.lines() {
            let line = line.split('#').next().unwrap_or("").trim().to_string();
            if line.is_empty() {
                continue;
            }
            let key = MultitokenSuggester::normalize_key(&line);
            if !key.contains(' ') {
                // one-token suggestions are provided by other rules
                continue;
            }
            entries.push((key, line));
        }
        data.multitoken = Some(MultitokenSuggester::new(&entries));
    }

    // confusion pairs: wrong;correct;POSTAG
    if paths.confusion_pairs_path.exists() {
        let text = fs::read_to_string(&paths.confusion_pairs_path).unwrap_or_default();
        let mut map: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let parts: Vec<&str> = line.split(';').collect();
            if parts.len() != 3 {
                continue;
            }
            map.entry(parts[0].trim().to_lowercase())
                .or_default()
                .push((parts[1].trim().to_string(), parts[2].trim().to_string()));
        }
        data.confusion_pairs = Some(map);
    }

    // German added compounds: part1;part2
    if paths.added_compound_path.exists() {
        let text = fs::read_to_string(&paths.added_compound_path).unwrap_or_default();
        let mut map: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for line in text.lines() {
            let line = line.split('#').next().unwrap_or("").trim();
            if line.is_empty() {
                continue;
            }
            let parts: Vec<&str> = line.split(';').collect();
            if parts.len() != 2 {
                continue;
            }
            map.entry(parts[0].trim().to_lowercase())
                .or_default()
                .push(parts[1].trim().to_lowercase());
        }
        data.added_compound = Some(map);
    }

    // English contractions (ContractionSpellingRule, an older
    // AbstractSimpleReplaceRule without sub-rule ids, case-sensitive)
    let contractions_path = paths.simple_replace_path.parent().unwrap().join("contractions.txt");
    let has_tables = paths.java_rules_path.with_file_name("java_tables.txt").exists();
    if lang_code.trim() == "en" && contractions_path.exists() && !has_tables {
        let text = fs::read_to_string(&contractions_path).unwrap_or_default();
        let mut table = crate::rule::filter_data::SimpleReplaceTable {
            prefix: "EN_CONTRACTION_SPELLING".to_string(),
            sub_ids: false,
            by_first_word: Default::default(),
        };
        for line in text.lines() {
            let line = line.split('#').next().unwrap_or("").trim().to_string();
            if line.is_empty() || !line.contains('=') {
                continue;
            }
            let (wrong, correct) = line.split_once('=').unwrap();
            let wrong = wrong.trim();
            let corrects: Vec<String> = correct
                .split('|')
                .map(|c| c.trim().to_string())
                .filter(|c| !c.is_empty())
                .collect();
            if wrong.is_empty() || corrects.is_empty() {
                continue;
            }
            table
                .by_first_word
                .entry(wrong.to_string())
                .or_default()
                .push((wrong.to_string(), corrects));
        }
        data.simple_replace = Some(table);
    }

    // SimpleReplaceRule phrase table (nl: rules/nl/replace.txt, 66k lines -
    // too large to compile as per-entry grammar rules, loaded as a lookup
    // table like LT's dictionary-backed rule)
    if paths.simple_replace_path.exists() && !has_tables {
        let text = fs::read_to_string(&paths.simple_replace_path).unwrap_or_default();
        let mut table = crate::rule::filter_data::SimpleReplaceTable {
            prefix: format!("{}_SIMPLE_REPLACE", lang_code.trim().to_uppercase()),
            // only Dutch's AbstractSimpleReplaceRule2 assigns per-entry
            // sub-rule ids; ar's older rule reports the plain id
            sub_ids: lang_code.trim() == "nl",
            by_first_word: Default::default(),
        };
        let mut n = 0usize;
        for line in text.lines() {
            let line = line.split('#').next().unwrap_or("").trim().to_string();
            if line.is_empty() || !line.contains('=') {
                continue;
            }
            let (wrong, correct) = line.split_once('=').unwrap();
            let wrong = wrong.trim();
            let corrects: Vec<String> = correct
                .split('|')
                .map(|c| c.trim().to_string())
                .filter(|c| !c.is_empty())
                .collect();
            if wrong.is_empty() || corrects.is_empty() {
                continue;
            }
            if let Some(first) = wrong.split_whitespace().next() {
                table
                    .by_first_word
                    .entry(first.to_string())
                    .or_default()
                    .push((wrong.to_string(), corrects));
                n += 1;
            }
        }
        info!("Loaded {} simple-replace phrases.", n);
        data.simple_replace = Some(table);
    }

    data
}
