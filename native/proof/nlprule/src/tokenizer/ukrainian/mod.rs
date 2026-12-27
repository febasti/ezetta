//! What LanguageTool does for Ukrainian in code instead of its dictionary and XML files: splitting into words, readings
//! of words which are not in the dictionary, and the first steps of the disambiguation.
//!
//! The logic is a port of LanguageTool's `org.languagetool.{tokenizers,tagging}.uk` and of the helpers in
//! `org.languagetool.rules.uk` (LGPL 2.1 or later).

mod compounds;
mod disambiguation;
mod inflections;
mod numeric_endings;
mod readings;
mod words;

pub(crate) use disambiguation::disambiguate;
pub(crate) use inflections::{adjective_inflections, noun_inflections, overlaps, Animacy, Inflection};
pub(crate) use readings::additional_readings;
pub(crate) use words::split;

use crate::utils::{dictionary::Dictionary, regex::Regex};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// A regular expression which has to match the whole text.
pub(crate) struct Pattern(Regex);

impl Pattern {
    pub fn new(pattern: &str) -> Self {
        // options have to be at the start
        let (options, pattern) = match pattern.strip_prefix("(?i)") {
            Some(rest) => ("(?i)", rest),
            None => ("", pattern),
        };
        Pattern(Regex::new(format!(r"{}\A(?:{})\z", options, pattern)))
    }

    pub fn matches(&self, text: &str) -> bool {
        self.0.is_match(text)
    }
}

/// A [Pattern] which is only compiled once.
macro_rules! pattern {
    ($pattern:expr) => {{
        static PATTERN: once_cell::sync::Lazy<crate::tokenizer::ukrainian::Pattern> =
            once_cell::sync::Lazy::new(|| crate::tokenizer::ukrainian::Pattern::new($pattern));
        &*PATTERN
    }};
}
pub(crate) use pattern;

/// A set of grammatical cases a word can govern, and of the infinitive.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) struct Cases(pub u8);

/// The names in the tags, in the order of the bits of [Cases].
pub(crate) const CASE_NAMES: [&str; 8] = [
    "v_naz", "v_rod", "v_dav", "v_zna", "v_oru", "v_mis", "v_kly", "v_inf",
];

impl Cases {
    pub fn of(name: &str) -> Self {
        CASE_NAMES
            .iter()
            .position(|case| *case == name)
            .map_or(Cases(0), |index| Cases(1 << index))
    }

    pub fn contains(self, name: &str) -> bool {
        self.0 & Cases::of(name).0 != 0
    }

    pub fn contains_any(self, names: &[&str]) -> bool {
        names.iter().any(|name| self.contains(name))
    }

    pub fn add(&mut self, other: Cases) {
        self.0 |= other.0;
    }

    pub fn is_empty(self) -> bool {
        self.0 == 0
    }

    pub fn names(self) -> impl Iterator<Item = &'static str> {
        CASE_NAMES.iter().copied().filter(move |name| self.contains(name))
    }
}

/// Lists from LanguageTool.
#[derive(Serialize, Deserialize, Clone, Default)]
pub(crate) struct UkrainianData {
    /// Lemma -> [Cases]
    government: Dictionary,
    /// Word -> lemma and pattern of the tag of readings which are too rare
    rare_readings: BTreeMap<String, Vec<(String, Regex)>>,
    /// Lemma -> lemmas which are not needed if there is this one
    duplicate_lemmas: BTreeMap<String, Vec<String>>,
    /// First parts of compounds which are not inflected -> additional tag
    prefixes: BTreeMap<String, String>,
    /// Prefixes which are written without a hyphen
    prefixes_without_hyphen: BTreeSet<String>,
    /// First parts of compounds which decide whether these are animate
    masters: BTreeSet<String>,
    /// Parts of compounds which do not decide whether these are animate
    followers: BTreeSet<String>,
    /// Pattern of names with numbers -> tags
    entities: Vec<(Regex, Vec<String>)>,
}

impl UkrainianData {
    fn government_of(&self, lemma: &str) -> Option<Cases> {
        if lemma == "згідно з" {
            return Some(Cases::of("v_oru"));
        }
        self.government
            .get(lemma)
            .or_else(|| self.government.get(&verb_of_participle(lemma)?))
            .map(|cases| Cases(cases[0]))
    }
}

/// The infinitive of an adverbial participle, for the regular ones: "читаючи" -> "читати".
fn verb_of_participle(lemma: &str) -> Option<String> {
    let (stem, reflexive) = match lemma.strip_suffix("сь") {
        Some(stem) => (stem, "ся"),
        None => (lemma, ""),
    };
    let stem = if let Some(stem) = stem.strip_suffix("вши") {
        stem.to_string()
    } else if let Some(stem) = stem.strip_suffix("ши") {
        stem.to_string()
    } else if let Some(stem) = stem.strip_suffix("уючи") {
        format!("{}ува", stem)
    } else if let Some(stem) = stem.strip_suffix("юючи") {
        format!("{}юва", stem)
    } else if let Some(stem) = stem.strip_suffix("ючи") {
        stem.to_string()
    } else if let Some(stem) = stem.strip_suffix("лячи").or_else(|| stem.strip_suffix("ячи")) {
        format!("{}и", stem)
    } else {
        return None;
    };
    Some(format!("{}ти{}", stem, reflexive))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Reading {
    pub lemma: String,
    pub tag: String,
}

impl Reading {
    pub fn new(lemma: impl Into<String>, tag: impl Into<String>) -> Self {
        Reading {
            lemma: lemma.into(),
            tag: tag.into(),
        }
    }

    pub fn has_tag(&self, pattern: &Pattern) -> bool {
        pattern.matches(&self.tag)
    }
}

/// Questions about the readings of a word, named like in LanguageTool's `PosTagHelper` and `LemmaHelper`.
pub(crate) trait Readings {
    fn readings(&self) -> &[Reading];

    fn has_tag(&self, pattern: &Pattern) -> bool {
        self.readings().iter().any(|reading| reading.has_tag(pattern))
    }

    fn has_tag_part(&self, part: &str) -> bool {
        self.readings().iter().any(|reading| reading.tag.contains(part))
    }

    fn has_tag_start(&self, start: &str) -> bool {
        self.readings().iter().any(|reading| reading.tag.starts_with(start))
    }

    /// Whether there are readings and all of them match.
    fn has_only_tags(&self, pattern: &Pattern) -> bool {
        !self.readings().is_empty() && self.readings().iter().all(|reading| reading.has_tag(pattern))
    }

    fn has_only_tags_with_part(&self, part: &str) -> bool {
        !self.readings().is_empty() && self.readings().iter().all(|reading| reading.tag.contains(part))
    }

    fn has_lemma(&self, lemmas: &[&str]) -> bool {
        self.readings().iter().any(|reading| lemmas.contains(&reading.lemma.as_str()))
    }

    fn has_lemma_matching(&self, lemma: &Pattern) -> bool {
        self.readings().iter().any(|reading| lemma.matches(&reading.lemma))
    }

    fn has_lemma_with_tag(&self, lemmas: &[&str], tag: &Pattern) -> bool {
        self.readings()
            .iter()
            .any(|reading| lemmas.contains(&reading.lemma.as_str()) && reading.has_tag(tag))
    }

    fn has_lemma_matching_with_tag(&self, lemma: &Pattern, tag: &Pattern) -> bool {
        self.readings().iter().any(|reading| lemma.matches(&reading.lemma) && reading.has_tag(tag))
    }

    fn filtered(&self, tag: &Pattern) -> Vec<Reading> {
        self.readings().iter().filter(|reading| reading.has_tag(tag)).cloned().collect()
    }

    /// Which cases the word governs, using the readings with a matching tag.
    fn government(&self, data: &UkrainianData, tag: &Pattern) -> Cases {
        let mut cases = custom_government(self);
        for reading in self.readings() {
            if reading.has_tag(tag) {
                if let Some(governed) = data.government_of(&reading.lemma) {
                    cases.add(governed);
                }
            }
            if reading.tag.contains("adjp:pasv") {
                cases.add(Cases::of("v_oru"));
            }
        }
        cases
    }
}

fn custom_government<R: Readings + ?Sized>(word: &R) -> Cases {
    let is_infinitive = word.has_lemma_with_tag(&["мати"], pattern!("verb:imperf:(futr|past|pres).*"))
        || word.has_lemma_with_tag(&["бути"], pattern!("verb:imperf:(futr|past:n|pres:s:3).*"))
        || word.has_lemma_with_tag(
            &[
                "вимагатися", "випадати", "випасти", "личити", "належати", "тягнути", "щастити", "плануватися",
                "рекомендуватися", "пропонуватися", "сподобатися", "прийтися", "удатися", "годитися", "доводитися",
            ],
            pattern!("verb.*(pres:s:3|futr:s:3|past:n).*"),
        )
        || word.has_lemma_with_tag(&["належить"], pattern!("verb:imperf:inf.*"));
    if is_infinitive {
        Cases::of("v_inf")
    } else if word.has_lemma_matching_with_tag(
        pattern!("(по)?більшати|(по)?меншати"),
        pattern!("verb.*(inf|pres:s:3|futr:s:3|past:n).*"),
    ) {
        Cases::of("v_rod")
    } else {
        Cases::default()
    }
}

impl Readings for [Reading] {
    fn readings(&self) -> &[Reading] {
        self
    }
}

impl Readings for Vec<Reading> {
    fn readings(&self) -> &[Reading] {
        self
    }
}

/// Characters which are part of the text but not of the word: soft hyphens and accents.
pub(crate) fn is_ignored(char: char) -> bool {
    matches!(char, '\u{AD}' | '\u{301}')
}

fn is_dash(char: char) -> bool {
    matches!(char, '-' | '\u{2013}')
}

pub(crate) fn is_all_uppercase(word: &str) -> bool {
    word.chars()
        .all(|char| is_dash(char) || char == '\'' || is_ignored(char) || char.is_uppercase())
}

/// Whether each part of a word with hyphens starts with an uppercase letter which only lowercase ones follow.
pub(crate) fn is_capitalized(word: &str) -> bool {
    let chars: Vec<char> = word.chars().filter(|char| !is_ignored(*char)).collect();
    if chars.len() < 2 || !chars[0].is_uppercase() {
        return false;
    }
    if chars[0].is_ascii_uppercase() && chars[1].is_lowercase() {
        return true;
    }
    let mut after_dash = false;
    for (i, char) in chars.iter().enumerate().skip(1) {
        if is_dash(*char) {
            if i + 2 == chars.len() && chars[i + 1].is_ascii_digit() {
                return true;
            }
            after_dash = true;
            continue;
        }
        if *char != '\'' && after_dash != char.is_uppercase() {
            return false;
        }
        after_dash = false;
    }
    true
}

/// Writes each part of a word with hyphens with an uppercase first letter.
fn capitalize_name(word: &str) -> String {
    let mut after_dash = true;
    let mut result = String::with_capacity(word.len());
    for char in word.chars() {
        if after_dash {
            result.extend(char.to_uppercase());
        } else {
            result.extend(char.to_lowercase());
        }
        after_dash = is_dash(char);
    }
    result
}

fn uppercase_first(text: &str) -> String {
    crate::utils::apply_to_first(text, |first| first.to_uppercase().collect())
}

fn starts_uppercase(text: &str) -> bool {
    text.starts_with(char::is_uppercase)
}

/// Adds a part to a tag which does not contain it yet.
fn with_part(tag: &str, part: &str) -> String {
    if part.is_empty() || tag.contains(part) {
        tag.to_string()
    } else {
        format!("{}{}", tag, part)
    }
}

#[cfg(feature = "compile")]
mod build {
    use super::*;
    use std::{fs, io, path::Path};

    fn lines(text: &str) -> impl Iterator<Item = &str> {
        text.lines()
            .filter(|line| !line.starts_with('#'))
            .map(|line| line.split('#').next().unwrap_or("").trim())
            .filter(|line| !line.is_empty())
    }

    fn full_regex(pattern: &str) -> Regex {
        Regex::new(format!(r"\A(?:{})\z", pattern))
    }

    impl UkrainianData {
        /// Reads the lists from a directory with copies of LanguageTool's files.
        pub(crate) fn from_dir(directory: &Path) -> io::Result<Self> {
            let read = |name: &str| fs::read_to_string(directory.join(name));
            let set = |name: &str| -> io::Result<BTreeSet<String>> {
                Ok(lines(&read(name)?).map(str::to_string).collect())
            };

            let mut data = UkrainianData {
                masters: set("dash_left_master.txt")?,
                followers: set("dash_follower.txt")?,
                ..Default::default()
            };

            for line in lines(&read("disambig_remove.txt")?) {
                if let Some((word, matchers)) = line.split_once(' ') {
                    let matchers = matchers.split('|').filter_map(|matcher| matcher.trim().split_once(' '));
                    let matchers = matchers.map(|(lemma, tag)| (lemma.to_string(), full_regex(tag))).collect();
                    data.rare_readings.insert(word.to_string(), matchers);
                }
            }
            for line in lines(&read("disambig_dups.txt")?) {
                let mut lemmas = line.split(' ').map(str::to_string);
                if let Some(lemma) = lemmas.next() {
                    data.duplicate_lemmas.insert(lemma, lemmas.collect());
                }
            }
            for line in lines(&read("dash_prefixes.txt")?) {
                let (prefix, tag) = line.split_once(' ').unwrap_or((line, ""));
                data.prefixes.insert(prefix.to_string(), tag.to_string());
            }
            data.prefixes_without_hyphen = set("dash_prefixes_invalid.txt")?;
            for line in lines(&read("entities.txt")?) {
                let mut parts = line.split(|char| matches!(char, ' ' | '|'));
                let pattern = parts.next().unwrap_or("");
                let tags = parts.filter(|tag| !tag.is_empty()).map(str::to_string).collect();
                data.entities.push((full_regex(pattern), tags));
            }

            let mut government: BTreeMap<String, Cases> = BTreeMap::new();
            for line in lines(&read("case_government.txt")?) {
                if let Some((lemma, cases)) = line.split_once(' ') {
                    let governed = government.entry(lemma.to_string()).or_default();
                    cases.split(':').for_each(|case| governed.add(Cases::of(case)));
                }
            }
            data.government = dictionary(&government);

            // most participles are found with their verb, so only the others are stored
            let mut participles: BTreeMap<String, Cases> = BTreeMap::new();
            for line in lines(&read("derivats.txt")?) {
                if let Some((participle, verbs)) = line.split_once(' ') {
                    let governed = participles.entry(participle.to_string()).or_default();
                    for verb in verbs.split(':') {
                        governed.add(government.get(verb).copied().unwrap_or_default());
                    }
                }
            }
            for (participle, cases) in participles {
                if data.government_of(&participle) != Some(cases) {
                    government.insert(participle, cases);
                }
            }
            data.government = dictionary(&government);
            Ok(data)
        }
    }

    fn dictionary(government: &BTreeMap<String, Cases>) -> Dictionary {
        Dictionary::new(government.iter().map(|(lemma, cases)| (lemma.clone(), vec![cases.0])))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn casing() {
        for word in ["Київ", "Івано-Франківськ", "П'ятниця", "Android", "Союз-2"] {
            assert!(is_capitalized(word), "{}", word);
        }
        for word in ["київ", "КИЇВ", "Івано-франківськ", "К"] {
            assert!(!is_capitalized(word), "{}", word);
        }
        assert_eq!(capitalize_name("ІВАНО-ФРАНКІВСЬК"), "Івано-Франківськ");
    }

    #[test]
    fn verbs_of_participles() {
        for (participle, verb) in [
            ("читаючи", "читати"),
            ("малювавши", "малювати"),
            ("друкуючи", "друкувати"),
            ("сміявшись", "сміятися"),
            ("роблячи", "робити"),
        ] {
            assert_eq!(verb_of_participle(participle).as_deref(), Some(verb));
        }
    }
}
