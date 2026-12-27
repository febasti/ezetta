//! Serializable data used by the Java-class runtime filters
//! ([crate::rule::filter_java]): speller dictionaries, multitoken
//! suggestion tables, confusion pairs and compound part lists.
//!
//! All of this is built at compile time from LanguageTool's resources and
//! stored once per language (on [crate::rules::Rules]), mirroring how LT
//! keeps these as static instances in the filter classes.

use super::compound;
use crate::utils::{automaton::Node, dictionary::Dictionary, regex::Regex, swiss};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Flags for the casings of a word in the vocabulary, before the frequency.
const LOWER: u8 = 0x80;
const FIRST_UPPER: u8 = 0x40;
/// Any other casings follow after the first byte of the value, separated by a tab, e.g. "iPhone".
const OTHER: u8 = 0x20;
const FREQUENCY: u8 = 0x1f;

/// Flags of a word which are stored in an optional second byte. The largest value is less than any character.
/// The word can be the last part of a compound.
pub(crate) const COMPOUND_END: u8 = 1;
/// The word is from one of LanguageTool's lists, so other words can be attached to it.
pub(crate) const LISTED: u8 = 2;
/// The word can be a part if an unknown compound is split.
pub(crate) const SPLIT_PART: u8 = 4;
const ALL_FLAGS: u8 = COMPOUND_END | LISTED | SPLIT_PART;

/// A speller vocabulary. Approximates LT's `MorfologikSpeller`.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
pub struct SpellerDict {
    /// Lowercased word -> casings and frequency,
    /// where frequency is morfologik's 0..=25 rank (higher = more frequent).
    words: Dictionary,
    /// Lowercased parts of compounds with their flags, see [compound]. Most such words are not in the vocabulary.
    compound_parts: Dictionary,
    /// Words which are wrong even if their parts are known.
    prohibited: Dictionary,
    prohibited_starts: Vec<String>,
    prohibited_ends: Vec<String>,
    /// Usual mistakes: what is written, and what it can stand for. They do not count as edits.
    replacement_pairs: Vec<(String, String)>,
    /// Corrections made by hand, separated by tabs.
    corrections: Dictionary,
    /// Regexes of words, with the regex of the part to replace, and its replacement.
    correction_patterns: Vec<(Regex, Regex, String)>,
    /// The variants of the language which have more words, only the used one after [SpellerDict::set_variant].
    variants: Vec<SpellerVariant>,
    /// Code of the variant which is used.
    #[serde(skip)]
    variant: Option<String>,
}

/// What a variant of the language has in addition to the vocabulary, in the same form.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
struct SpellerVariant {
    code: String,
    words: Dictionary,
    compound_parts: Dictionary,
    corrections: Dictionary,
}

/// A word of the vocabulary which is similar to a wrong word.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Similar {
    pub distance: usize,
    pub frequency: u8,
    pub word: String,
}

/// Uppercases the first character.
fn capitalize(word: &str) -> String {
    crate::utils::apply_to_first(word, |first| first.to_uppercase().collect())
}

/// The flags in the second byte of a value, and the other casings after it.
fn split_value(value: &[u8]) -> (u8, &[u8]) {
    match value.get(1) {
        Some(flags) if *flags <= ALL_FLAGS => (*flags, &value[2..]),
        _ => (0, &value[1..]),
    }
}

/// All casings and the frequency of a word.
fn unpack(lower: &str, value: &[u8]) -> (Vec<String>, u8) {
    let mut forms = Vec::new();
    if value[0] & LOWER != 0 {
        forms.push(lower.to_string());
    }
    if value[0] & FIRST_UPPER != 0 {
        forms.push(capitalize(lower));
    }
    if value[0] & OTHER != 0 {
        let others = std::str::from_utf8(split_value(value).1).expect("words are valid UTF-8");
        forms.extend(others.split('\t').map(|form| form.to_string()));
    }
    (forms, value[0] & FREQUENCY)
}

impl SpellerDict {
    /// Builds a dictionary from words, their frequencies and flags.
    ///
    /// With parts of compounds, words are left out if they consist of other words.
    #[cfg(any(feature = "compile", test))]
    pub(crate) fn new<'a>(
        words: impl Iterator<Item = (&'a str, u8, u8)>,
        compound_parts: &HashMap<String, u8>,
    ) -> Self {
        #[derive(Default)]
        struct Entry {
            value: u8,
            flags: u8,
            others: Vec<String>,
        }
        let mut entries: HashMap<String, Entry> = HashMap::new();
        for (word, frequency, flags) in words {
            let lower = word.to_lowercase();
            let is_lower = lower == word;
            let is_first_upper = !is_lower && capitalize(&lower) == word;
            let entry = entries.entry(lower).or_default();
            entry.value = entry.value & !FREQUENCY | frequency.max(entry.value & FREQUENCY);
            // words are only attached to words in uppercase
            entry.flags |= if is_lower { flags & !LISTED } else { flags };
            if is_lower {
                entry.value |= LOWER;
            } else if is_first_upper {
                entry.value |= FIRST_UPPER;
            } else {
                entry.value |= OTHER;
                entry.others.push(word.to_string());
            }
        }

        if !compound_parts.is_empty() {
            // all parts of a word which is left out are parts themselves
            let compounds: Vec<String> = entries
                .iter()
                .filter(|(word, entry)| {
                    entry.value == FIRST_UPPER
                        && entry.flags & SPLIT_PART == 0
                        && compound::is_compound(
                            word,
                            |part| compound_parts.get(part).copied().unwrap_or(0),
                            |part| entries.get(part).map_or(false, |entry| entry.flags & COMPOUND_END != 0),
                        )
                })
                .map(|(word, _)| word.clone())
                .collect();
            for word in compounds {
                entries.remove(&word);
            }
        }

        let values = entries.into_iter().map(|(word, entry)| {
            let mut value = vec![entry.value];
            if entry.flags != 0 {
                value.push(entry.flags);
            }
            value.extend(entry.others.join("\t").into_bytes());
            (word, value)
        });
        SpellerDict {
            words: Dictionary::new(values),
            compound_parts: Dictionary::new(compound_parts.iter().map(|(part, flags)| (part.clone(), vec![*flags]))),
            ..Default::default()
        }
    }

    /// Sets the parts of compounds without leaving out words.
    #[cfg(feature = "compile")]
    pub(crate) fn set_compound_parts(&mut self, parts: &HashMap<String, u8>) {
        self.compound_parts = Dictionary::new(parts.iter().map(|(part, flags)| (part.clone(), vec![*flags])));
    }

    /// Adds a variant of the language with its words and corrections.
    #[cfg(any(feature = "compile", test))]
    pub(crate) fn add_variant(&mut self, code: &str, words: SpellerDict) {
        self.variants.push(SpellerVariant {
            code: code.to_string(),
            words: words.words,
            compound_parts: words.compound_parts,
            corrections: words.corrections,
        });
    }

    /// Chooses the variant of the language, and removes what only the others have.
    pub(crate) fn set_variant(&mut self, code: &str) {
        self.variants.retain(|variant| variant.code == code);
        self.variant = Some(code.to_string());
    }

    /// The code of the variant which is used.
    pub(crate) fn variant(&self) -> Option<&str> {
        self.variant.as_deref()
    }

    /// Whether "ss" is written instead of "ß". Then the vocabulary has words in both spellings.
    pub(crate) fn is_swiss(&self) -> bool {
        self.variant() == Some(swiss::CODE)
    }

    /// The word as the variant spells it.
    pub(crate) fn written(&self, word: String) -> String {
        if self.is_swiss() { swiss::without_eszett(&word) } else { word }
    }

    /// The words of the variant if it has more.
    fn variant_data(&self) -> Option<&SpellerVariant> {
        self.variants.first().filter(|variant| Some(variant.code.as_str()) == self.variant())
    }

    /// The first result for a lowercase word in the vocabulary, for all words which the variant spells like this.
    fn find<T>(&self, lower: &str, check: impl Fn(&str, &[u8]) -> Option<T>) -> Option<T> {
        let find_in = |words: &Dictionary, lower: &str| check(lower, &words.get(lower)?);
        find_in(&self.words, lower)
            .or_else(|| find_in(&self.variant_data()?.words, lower))
            .or_else(|| {
                let spellings = if self.is_swiss() { swiss::with_eszett(lower) } else { Vec::new() };
                spellings.iter().find_map(|spelling| find_in(&self.words, spelling))
            })
    }

    /// Sets the usual mistakes, one per line as wrong and right text, separated by a tab.
    #[cfg(feature = "compile")]
    pub(crate) fn set_replacement_pairs(&mut self, text: &str) {
        let pairs = text.lines().filter_map(|line| line.split_once('\t'));
        self.replacement_pairs = pairs.map(|(from, to)| (from.to_string(), to.to_string())).collect();
    }

    /// Sets the corrections made by hand, see `build/german_corrections.py`.
    #[cfg(feature = "compile")]
    pub(crate) fn set_corrections(&mut self, text: &str) {
        let words = text.lines().filter_map(|line| line.strip_prefix('=')?.split_once('\t'));
        self.corrections = Dictionary::new(words.map(|(word, corrections)| (word.to_string(), corrections.into())));
        let patterns = text.lines().filter_map(|line| line.strip_prefix('~'));
        self.correction_patterns = patterns
            .filter_map(|line| {
                let mut fields = line.split('\t');
                let word = Regex::new(format!("^(?:{})$", fields.next()?));
                Some((word, Regex::new(fields.next()?.to_string()), fields.next()?.to_string()))
            })
            .collect();
    }

    /// Sets words which are always wrong. `start.*` and `.*end` stand for all words with this start or end.
    #[cfg(any(feature = "compile", test))]
    pub(crate) fn prohibit<'a>(&mut self, lines: impl Iterator<Item = &'a str>) {
        let mut words = Vec::new();
        for line in lines {
            if let Some(start) = line.strip_suffix(".*") {
                self.prohibited_starts.push(start.to_string());
            } else if let Some(end) = line.strip_prefix(".*") {
                self.prohibited_ends.push(end.to_string());
            } else {
                words.push((line.to_string(), vec![1]));
            }
        }
        self.prohibited = Dictionary::new(words);
    }

    /// Whether the word is always wrong.
    pub fn is_prohibited(&self, word: &str) -> bool {
        self.prohibited.contains_key(word)
            || self.prohibited_starts.iter().any(|start| word.starts_with(start.as_str()))
            || self.prohibited_ends.iter().any(|end| word.ends_with(end.as_str()))
    }

    /// Whether there are no words.
    pub fn is_empty(&self) -> bool {
        self.words.is_empty()
    }

    /// The flags of a word in the vocabulary if it can have this casing.
    fn flags(&self, word: &str) -> Option<u8> {
        let lower = word.to_lowercase();
        let is_lower = lower == word;
        let is_first_upper = !is_lower && capitalize(&lower) == word;
        let is_upper = !is_lower && word.to_uppercase() == word;
        self.find(&lower, |lower, value| {
            let has_casing = value[0] & LOWER != 0 && (is_lower || is_first_upper || is_upper)
                || value[0] & FIRST_UPPER != 0 && (is_first_upper || is_upper)
                || value[0] & OTHER != 0
                    && unpack(lower, value).0.into_iter().any(|form| form == word || self.written(form) == word);
            Some(split_value(value).0).filter(|_| has_casing)
        })
    }

    /// Whether the word is spelled correctly. Lowercase words can also be written with uppercase letters.
    pub fn is_known(&self, word: &str) -> bool {
        self.flags(word).is_some() || self.is_compound(word)
    }

    fn is_compound(&self, word: &str) -> bool {
        if self.compound_parts.is_empty() || !word.chars().next().map_or(false, |first| first.is_uppercase()) {
            return false;
        }
        let lower = word.to_lowercase();
        (capitalize(&lower) == word || word.to_uppercase() == word)
            && compound::is_compound(&lower, |part| self.compound_flags(part), |part| self.is_compound_end(part))
    }

    /// The flags of a lowercased part of compounds, see [compound].
    pub(crate) fn compound_flags(&self, part: &str) -> u8 {
        let flags = |parts: &Dictionary, part: &str| parts.get(part).map_or(0, |value| value[0]);
        let mut all = flags(&self.compound_parts, part);
        if let Some(variant) = self.variant_data() {
            all |= flags(&variant.compound_parts, part);
        }
        if self.is_swiss() {
            all |= swiss::with_eszett(part).iter().fold(0, |all, part| all | flags(&self.compound_parts, part));
        }
        all
    }

    fn is_compound_end(&self, part: &str) -> bool {
        self.has_flag(part, COMPOUND_END)
    }

    /// Whether unknown compounds can have this lowercased part.
    pub(crate) fn is_split_part(&self, part: &str) -> bool {
        self.has_flag(part, SPLIT_PART)
    }

    fn has_flag(&self, lower: &str, flag: u8) -> bool {
        self.find(lower, |_, value| Some(()).filter(|_| split_value(value).0 & flag != 0)).is_some()
    }

    /// The length of the longest start of the word which is in one of LanguageTool's lists.
    pub(crate) fn listed_start(&self, word: &str) -> usize {
        let is_listed = |end: &usize| self.flags(&word[..*end]).map_or(false, |flags| flags & LISTED != 0);
        let ends = word.char_indices().map(|(end, _)| end).skip(1).chain(Some(word.len()));
        ends.collect::<Vec<_>>().into_iter().rev().find(is_listed).unwrap_or(0)
    }

    /// How often the word is used, from 0 to 25. Compounds which are not in the vocabulary are rare.
    pub(crate) fn frequency(&self, word: &str) -> u8 {
        self.find(&word.to_lowercase(), |_, value| Some(value[0] & FREQUENCY)).unwrap_or(0)
    }

    /// Corrections which were made by hand for this word.
    pub(crate) fn corrections(&self, word: &str) -> Vec<String> {
        let of_variant = self.variant_data().and_then(|variant| variant.corrections.get(word));
        if let Some(corrections) = of_variant.or_else(|| self.corrections.get(word)) {
            let corrections = String::from_utf8(corrections).expect("words are valid UTF-8");
            return corrections.split('\t').map(|word| word.to_string()).collect();
        }
        let matching = self
            .correction_patterns
            .iter()
            .find(|(pattern, ..)| pattern.is_match(word));
        matching.map_or_else(Vec::new, |(_, wrong, right)| {
            let captures = wrong.captures(word);
            let part = captures.as_ref().and_then(|captures| captures.get(0));
            part.map(|part| format!("{}{}{}", &word[..part.start()], right, &word[part.end()..])).into_iter().collect()
        })
    }

    /// Finds corrections of a wrong word, the best first.
    pub fn suggest(&self, word: &str, max_distance: usize) -> Vec<String> {
        Self::ranked(self.search(word, max_distance, false))
    }

    /// Finds similar words, in no special order.
    pub(crate) fn similar(&self, word: &str, max_distance: usize) -> Vec<Similar> {
        let found = self.search(word, max_distance, false).into_iter();
        found.map(|(distance, frequency, word)| Similar { distance, frequency, word }).collect()
    }

    /// Finds words within `max_distance` Damerau-Levenshtein (OSA) edits of
    /// `word`. Ordered like morfologik's `Speller`: by edit distance, then by
    /// descending dictionary frequency; ties are in alphabetical order.
    pub fn find_similar(&self, word: &str, max_distance: usize) -> Vec<String> {
        self.find_similar_opt(word, max_distance, false)
    }

    /// Like [SpellerDict::find_similar] with morfologik's `ignore-diacritics`
    /// option: comparisons run on diacritics-stripped forms.
    pub fn find_similar_ignoring_diacritics(
        &self,
        word: &str,
        max_distance: usize,
    ) -> Vec<String> {
        self.find_similar_opt(word, max_distance, true)
    }

    fn find_similar_opt(
        &self,
        word: &str,
        max_distance: usize,
        ignore_diacritics: bool,
    ) -> Vec<String> {
        Self::ranked(self.search(word, max_distance, ignore_diacritics))
    }

    /// Sorts by ascending distance, then by descending frequency.
    fn ranked(mut found: Vec<(usize, u8, String)>) -> Vec<String> {
        found.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.cmp(&a.1)));
        let mut forms: Vec<String> = Vec::new();
        for (_, _, form) in found {
            if !forms.contains(&form) {
                forms.push(form);
            }
        }
        forms
    }

    fn search(
        &self,
        word: &str,
        max_distance: usize,
        ignore_diacritics: bool,
    ) -> Vec<(usize, u8, String)> {
        let lower = word.to_lowercase();
        let word = if ignore_diacritics {
            remove_diacritics(&lower)
        } else {
            lower
        };
        let mut search = SimilarSearch {
            word: word.chars().collect(),
            max_distance,
            ignore_diacritics,
            key: Vec::new(),
            char_start: 0,
            chars: Vec::new(),
            rows: vec![(0..=word.chars().count()).collect()],
            pairs: Vec::new(),
            found: Vec::new(),
        };
        for (wrong, right) in self.replacement_pairs.iter().filter(|_| !ignore_diacritics) {
            let wrong: Vec<char> = wrong.to_lowercase().chars().collect();
            let right: Vec<char> = right.to_lowercase().chars().collect();
            let ends: Vec<usize> =
                (wrong.len()..=search.word.len()).filter(|end| search.word[..*end].ends_with(&wrong)).collect();
            if !ends.is_empty() && wrong != right {
                search.pairs.push((wrong.len(), right, ends));
            }
        }
        if let Some(root) = self.words.root() {
            search.visit(root);
        }
        if let Some(root) = self.variant_data().and_then(|variant| variant.words.root()) {
            search.visit(root);
        }
        search.found
    }
}

/// A search for all keys with a restricted Damerau-Levenshtein distance of at most `max_distance`.
///
/// The table of distances is filled along each path through the dictionary, so work for equal starts of words is only
/// done once, and a path is left as soon as all distances are too large.
struct SimilarSearch {
    word: Vec<char>,
    max_distance: usize,
    ignore_diacritics: bool,
    /// The current path.
    key: Vec<u8>,
    /// Where the last, possibly incomplete character of the path starts.
    char_start: usize,
    chars: Vec<char>,
    /// For the start of the path up to each character, the distances to each start of the word.
    rows: Vec<Vec<usize>>,
    /// Usual mistakes in the word: number of wrong characters, right characters, and all ends of the wrong ones.
    pairs: Vec<(usize, Vec<char>, Vec<usize>)>,
    /// Distance, frequency and form.
    found: Vec<(usize, u8, String)>,
}

impl SimilarSearch {
    fn visit(&mut self, node: Node) {
        if let Some(values) = Dictionary::values(node) {
            let distance = self.rows[self.chars.len()][self.word.len()];
            if distance <= self.max_distance && self.chars != self.word {
                let key = std::str::from_utf8(&self.key).expect("keys are valid UTF-8");
                let (forms, frequency) = unpack(key, &Dictionary::first(values));
                for form in forms {
                    self.found.push((distance, frequency, form));
                }
            }
        }

        for (byte, target) in node {
            // the separator has the lowest value, its target are the values
            let target = match target {
                Some(target) if byte != 0 => target,
                _ => continue,
            };
            self.key.push(byte);
            match std::str::from_utf8(&self.key[self.char_start..]) {
                Ok(char) => {
                    let char = char.chars().next().expect("there is at least one byte");
                    let char = if self.ignore_diacritics {
                        remove_diacritic(char)
                    } else {
                        char
                    };
                    let char_start = self.char_start;
                    if self.push(char) {
                        self.char_start = self.key.len();
                        self.visit(target);
                        self.char_start = char_start;
                    }
                    self.chars.pop();
                }
                // the character is not complete yet
                Err(_) => self.visit(target),
            }
            self.key.pop();
        }
    }

    /// Adds a row for one more character. Returns whether longer paths can still be similar enough.
    fn push(&mut self, char: char) -> bool {
        self.chars.push(char);
        let count = self.chars.len();
        if self.rows.len() == count {
            self.rows.push(vec![0; self.word.len() + 1]);
        }
        let max_distance = self.max_distance;
        let (before, row) = self.rows.split_at_mut(count);
        let previous = &before[count - 1];
        let row = &mut row[0];

        row[0] = count;
        for i in 1..=self.word.len() {
            let cost = (self.word[i - 1] != char) as usize;
            let mut distance = (row[i - 1] + 1)
                .min(previous[i] + 1)
                .min(previous[i - 1] + cost);
            // swapped characters
            if i > 1
                && count > 1
                && self.word[i - 2] == char
                && self.word[i - 1] == self.chars[count - 2]
            {
                distance = distance.min(before[count - 2][i - 2] + 1);
            }
            row[i] = distance;
        }
        for (wrong_count, right, ends) in &self.pairs {
            if !self.chars.ends_with(right) {
                continue;
            }
            for end in ends {
                let distance = self.rows[count - right.len()][end - wrong_count];
                if distance < self.rows[count][*end] {
                    self.rows[count][*end] = distance;
                    // characters after it
                    for i in end + 1..=self.word.len() {
                        self.rows[count][i] = self.rows[count][i].min(self.rows[count][i - 1] + 1);
                    }
                }
            }
        }
        // the next row can also continue from the previous one, with swapped characters or a usual mistake
        let previous_max = if self.pairs.is_empty() { max_distance } else { max_distance + 1 };
        self.rows[count].iter().any(|distance| *distance <= max_distance)
            || self.rows[count - 1].iter().any(|distance| *distance < previous_max)
    }
}

/// Restricted Damerau-Levenshtein (optimal string alignment) distance.
pub fn osa_distance(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let (n, m) = (a.len(), b.len());

    if n == 0 {
        return m;
    }
    if m == 0 {
        return n;
    }

    let mut prev_prev = vec![0usize; m + 1];
    let mut prev: Vec<usize> = (0..=m).collect();
    let mut curr = vec![0usize; m + 1];

    for i in 1..=n {
        curr[0] = i;
        for j in 1..=m {
            let cost = if a[i - 1] == b[j - 1] { 0 } else { 1 };
            let mut d = (curr[j - 1] + 1).min(prev[j] + 1).min(prev[j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                d = d.min(prev_prev[j - 2] + 1);
            }
            curr[j] = d;
        }
        prev_prev.copy_from_slice(&prev);
        prev.copy_from_slice(&curr);
    }

    prev[m]
}

/// Plain Levenshtein distance (as used by `MultitokenSpeller`).
pub fn levenshtein(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let (n, m) = (a.len(), b.len());

    if n == 0 {
        return m;
    }
    if m == 0 {
        return n;
    }

    let mut prev: Vec<usize> = (0..=m).collect();
    let mut curr = vec![0usize; m + 1];

    for i in 1..=n {
        curr[0] = i;
        for j in 1..=m {
            let cost = if a[i - 1] == b[j - 1] { 0 } else { 1 };
            curr[j] = (curr[j - 1] + 1).min(prev[j] + 1).min(prev[j - 1] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }

    prev[m]
}

/// Mirrors LT's `MultitokenSpeller`: a naive multiword speller that provides
/// suggestions for multitoken expressions from word lists.
///
/// The entries are normalized keys with the original lines as values.
#[derive(Serialize, Deserialize, Default, Debug)]
#[serde(transparent)]
pub struct MultitokenSuggester(Dictionary);

/// Marks a line which is its key with the first character of each word in uppercase.
const TITLE_CASE: u8 = 1;

/// Uppercases the first character of each word.
fn title_case(key: &str) -> String {
    let words: Vec<_> = key.split(' ').map(capitalize).collect();
    words.join(" ")
}

impl MultitokenSuggester {
    /// Builds a suggester from pairs of normalized key and original line.
    #[cfg(any(feature = "compile", test))]
    pub(crate) fn new(lines: &[(String, String)]) -> Self {
        let entries = lines.iter().map(|(key, line)| {
            if title_case(key) == *line {
                (key.clone(), vec![TITLE_CASE])
            } else {
                (key.clone(), line.clone().into_bytes())
            }
        });
        MultitokenSuggester(Dictionary::new(entries))
    }

    /// Whether there are no entries.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Calls the function with each normalized key that starts with the same character and its original lines, in
    /// ascending order, until it returns `false`.
    pub(crate) fn for_each_similar(
        &self,
        normalized: &str,
        mut visit: impl FnMut(&str, &[String]) -> bool,
    ) {
        let first = match normalized.chars().next() {
            Some(first) => first,
            None => return,
        };
        let mut current: Option<(String, Vec<String>)> = None;
        let mut stopped = false;
        self.0.for_each_entry(&first.to_string(), |rest, value| {
            let key = format!("{}{}", first, rest);
            let line = match value {
                [TITLE_CASE] => title_case(&key),
                line => String::from_utf8_lossy(line).into_owned(),
            };
            match &mut current {
                Some((current_key, lines)) if *current_key == key => lines.push(line),
                _ => {
                    let previous = current.replace((key, vec![line]));
                    stopped = previous.map_or(false, |(key, lines)| !visit(&key, &lines));
                }
            }
            !stopped
        });
        if let (Some((key, lines)), false) = (current, stopped) {
            visit(&key, &lines);
        }
    }

    /// Normalization used for keys: lowercase, remove diacritics, `-` -> space.
    pub fn normalize_key(word: &str) -> String {
        remove_diacritics(&word.to_lowercase()).replace('-', " ")
    }
}

/// Removes common Latin diacritics (mirrors `StringTools.removeDiacritics`
/// closely enough for key normalization).
pub fn remove_diacritics(s: &str) -> String {
    s.chars().map(remove_diacritic).collect()
}

/// Removes the diacritic of a character. Characters with a diacritic also become lowercase.
fn remove_diacritic(char: char) -> char {
    match char {
        'á' | 'à' | 'â' | 'ä' | 'ã' | 'ā' | 'Á' | 'À' | 'Â' | 'Ä' | 'Ã' => 'a',
        'é' | 'è' | 'ê' | 'ë' | 'ē' | 'É' | 'È' | 'Ê' | 'Ë' => 'e',
        'í' | 'ì' | 'î' | 'ï' | 'ī' | 'Í' | 'Ì' | 'Î' | 'Ï' => 'i',
        'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ō' | 'Ó' | 'Ò' | 'Ô' | 'Ö' | 'Õ' => 'o',
        'ú' | 'ù' | 'û' | 'ü' | 'ū' | 'Ú' | 'Ù' | 'Û' | 'Ü' => 'u',
        'ý' | 'ÿ' | 'Ý' => 'y',
        'ñ' | 'Ñ' => 'n',
        'ç' | 'Ç' => 'c',
        'š' | 'Š' => 's',
        'ž' | 'Ž' => 'z',
        _ => char,
    }
}

/// Whether the string contains any character with a diacritic.
pub fn has_diacritics(s: &str) -> bool {
    let lower = s.to_lowercase();
    lower != remove_diacritics(&lower)
}

/// All auxiliary data the Java filters need, built per language at compile time.
#[derive(Serialize, Deserialize, Default)]
pub struct FilterData {
    pub speller: Option<SpellerDict>,
    /// The spell checker of the languages which use Morfologik, instead of `speller`
    pub(crate) spelling: Option<super::spelling::Spelling>,
    /// The spell checker of the languages which use Hunspell, instead of `speller`
    pub(crate) hunspell: Option<super::hunspell::HunspellRule>,
    pub multitoken: Option<MultitokenSuggester>,
    /// `wrong-form` (lowercased) -> `[(correct form, postag)]`
    pub confusion_pairs: Option<HashMap<String, Vec<(String, String)>>>,
    /// German `addedCompound.txt`: part1 (lowercase) -> [part2 (lowercase)]
    pub added_compound: Option<HashMap<String, Vec<String>>>,
    /// Whether the MultitokenSpellerFilter should additionally check the
    /// plain speller (LT does this for en/de/pt/nl).
    #[serde(default)]
    pub multitoken_speller_check: bool,
    /// LT `AbstractSimpleReplaceRule2` table (`filters/replace.txt`):
    /// phrase-level `wrong=correct` pairs, matched case-sensitively with
    /// sub-rule ids derived from the wrong phrase (e.g.
    /// `NL_SIMPLE_REPLACE_DUR`).
    #[serde(default)]
    pub simple_replace: Option<SimpleReplaceTable>,
}

/// Wrong phrases indexed by their first word, with the id prefix the
/// language's SimpleReplaceRule uses (`NL_SIMPLE_REPLACE` for nl).
fn default_true() -> bool { true }

#[derive(Serialize, Deserialize, Debug, Default, Clone)]
pub struct SimpleReplaceTable {
    pub prefix: String,
    /// Whether sub-rule ids get the wrong-phrase suffix (nl's
    /// AbstractSimpleReplaceRule2 does, en's older one does not)
    #[serde(default = "default_true")]
    pub sub_ids: bool,
    /// first word of the wrong phrase -> [(wrong phrase, correct phrases)]
    pub by_first_word: HashMap<String, Vec<(String, Vec<String>)>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_words() {
        let words = [("Haus", 1), ("iPhone", 2), ("NATO", 3), ("gehen", 4), ("Weg", 1), ("weg", 9)];
        let speller = SpellerDict::new(words.iter().map(|(word, frequency)| (*word, *frequency, 0)), &HashMap::new());
        for word in ["Haus", "HAUS", "iPhone", "NATO", "gehen", "Gehen", "weg", "Weg"].iter() {
            assert!(speller.is_known(word), "{}", word);
        }
        for word in ["haus", "Iphone", "nato", "gEhen", "hau", "Hausweg", ""].iter() {
            assert!(!speller.is_known(word), "{}", word);
        }
        assert_eq!(speller.find_similar("weeg", 1), ["weg", "Weg"]);
    }

    #[test]
    fn compounds() {
        let words = ["Haus", "Tür", "Schlüssel", "Haustür", "Haustürschlüssel", "Hausschuh"];
        let parts = ["haus", "tür"].iter().map(|part| (part.to_string(), compound::START | compound::MIDDLE)).collect();
        let speller = SpellerDict::new(words.iter().map(|word| (*word, 0, COMPOUND_END)), &parts);
        assert!(speller.words.contains_key("hausschuh"));
        assert!(!speller.words.contains_key("haustür") && !speller.words.contains_key("haustürschlüssel"));
        for word in words.iter().chain(&["Hausschlüssel", "HAUSTÜR"]) {
            assert!(speller.is_known(word), "{}", word);
        }
        for word in ["hausschlüssel", "Schlüsseltür", "HausTür"].iter() {
            assert!(!speller.is_known(word), "{}", word);
        }
    }

    #[test]
    fn usual_mistakes() {
        let words = [("Straße", 0), ("Straßen", 9), ("Stress", 9)];
        let mut speller =
            SpellerDict::new(words.iter().map(|(word, frequency)| (*word, *frequency, 0)), &HashMap::new());
        speller.replacement_pairs = vec![("ss".to_string(), "ß".to_string())];
        assert_eq!(speller.suggest("Strasse", 2), ["Straße", "Straßen", "Stress"]);
    }

    #[test]
    fn flags_and_other_casings() {
        let speller = SpellerDict::new([("iPhone", 3, LISTED), ("IPhone", 1, 0)].iter().copied(), &HashMap::new());
        assert!(speller.is_known("iPhone") && speller.is_known("IPhone") && !speller.is_known("iphone"));
        assert_eq!(speller.listed_start("iPhonehülle"), "iPhone".len());
    }

    #[test]
    fn similar_words() {
        let words = [
            ("Haus", 1),
            ("Häuser", 2),
            ("Maus", 9),
            ("iPhone", 2),
            ("NATO", 3),
            ("über", 3),
            ("the", 20),
            ("toe", 1),
        ];
        let speller = SpellerDict::new(words.iter().map(|(word, frequency)| (*word, *frequency, 0)), &HashMap::new());
        assert_eq!(speller.find_similar("Hauss", 1), ["Haus"]);
        assert_eq!(speller.find_similar("aus", 1), ["Maus", "Haus"]);
        assert_eq!(speller.find_similar("teh", 1), ["the"]);
        assert_eq!(speller.find_similar("natoo", 1), ["NATO"]);
        assert_eq!(speller.find_similar("ihpone", 1), ["iPhone"]);
        assert_eq!(speller.find_similar("uber", 1), ["über"]);
        assert!(speller.find_similar_ignoring_diacritics("uber", 1).is_empty());
        assert_eq!(speller.find_similar_ignoring_diacritics("hauserr", 1), ["Häuser"]);

        // the same as comparing with every word
        for word in ["hsua", "huaser", "thoe", "nat", "ünter", "pihon"].iter() {
            for max_distance in 1..=3 {
                let mut expected: Vec<_> = words
                    .iter()
                    .map(|(other, _)| other.to_string())
                    .filter(|other| osa_distance(word, &other.to_lowercase()) <= max_distance)
                    .collect();
                let mut found = speller.find_similar(word, max_distance);
                expected.sort();
                found.sort();
                assert_eq!(found, expected);
            }
        }
    }

    #[test]
    fn multitoken_lines() {
        let line = |line: &str| (MultitokenSuggester::normalize_key(line), line.to_string());
        let lines = [line("New York"), line("new york"), line("São Paulo"), line("Ad-hoc x")];
        let suggester = MultitokenSuggester::new(&lines);
        let mut found = Vec::new();
        suggester.for_each_similar("nxx", |key, lines| {
            found.push((key.to_string(), lines.to_vec()));
            true
        });
        assert_eq!(
            found,
            [("new york".to_string(), vec!["New York".to_string(), "new york".to_string()])]
        );
    }
}
