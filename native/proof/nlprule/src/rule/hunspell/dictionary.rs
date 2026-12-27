//! Looks up words like [Hunspell](https://github.com/hunspell/hunspell): as stems with prefixes and suffixes. A port of
//! `HunspellImpl::spell`, `AffixMgr` and `AffEntry` (LGPL 2.1 or later).

use super::compounds::CompoundCheck;
use crate::utils::dictionary::{decode_number, Dictionary};
use serde::{Deserialize, Serialize};

pub(super) type Flag = u16;

/// Set by `build/hunspell_dictionaries.py`: only a form for words in uppercase
pub(super) const ONLY_UPPERCASE: Flag = 65511;
const MAX_WORD_BYTES: usize = 400;
/// Words with more places to break are too slow
const MAX_BREAKS: usize = 10;

/// The settings of the .aff file. Flags are 0 if they are not used.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "compile", serde(deny_unknown_fields))]
pub(super) struct Settings {
    pub needs_affix: Flag,
    pub forbidden: Flag,
    pub not_suggested: Flag,
    pub only_in_compound: Flag,
    pub compound: Flag,
    pub compound_start: Flag,
    pub compound_middle: Flag,
    pub compound_end: Flag,
    /// Affixes which are also possible inside of compounds
    pub compound_permitted: Flag,
    pub compound_forbidden: Flag,
    pub forces_uppercase: Flag,
    pub keeps_case: Flag,
    pub circumfix: Flag,
    pub checks_duplicates: bool,
    pub checks_replacements: bool,
    pub checks_case: bool,
    pub checks_triples: bool,
    pub simplifies_triples: bool,
    pub has_more_suffixes: bool,
    pub strips_all: bool,
    pub only_max_difference: bool,
    pub never_splits: bool,
    pub min_part_length: usize,
    pub max_parts: Option<usize>,
    pub max_compound_suggestions: usize,
    pub max_similar_suggestions: usize,
    pub max_difference: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "compile", serde(deny_unknown_fields))]
pub(super) struct Affix {
    pub flag: Flag,
    /// Whether prefixes and suffixes are possible together
    pub is_crossed: bool,
    pub strip: String,
    pub added: String,
    /// For each character at the start or end of the stem whether the listed ones are excluded, and these
    condition: Vec<(bool, String)>,
    pub flags: Vec<Flag>,
}

impl Affix {
    fn fits(&self, mut chars: impl Iterator<Item = char>) -> bool {
        self.condition.is_empty()
            || self.condition.iter().all(|(is_negated, listed)| {
                chars.next().map_or(false, |char| listed.contains(char) != *is_negated)
            })
    }

    /// The word with the prefix
    pub(super) fn add_prefix(&self, stem: &str) -> Option<String> {
        let rest = stem.strip_prefix(self.strip.as_str())?;
        Some([&self.added, rest].concat()).filter(|_| self.fits(stem.chars()))
    }

    /// The word with the suffix
    pub(super) fn add_suffix(&self, stem: &str) -> Option<String> {
        let rest = stem.strip_suffix(self.strip.as_str())?;
        Some([rest, &self.added].concat()).filter(|_| self.fits_end(stem))
    }

    /// Conditions of suffixes are for the last characters
    fn fits_end(&self, stem: &str) -> bool {
        let start = stem.char_indices().rev().nth(self.condition.len().saturating_sub(1)).map(|(index, _)| index);
        self.condition.is_empty() || start.map_or(false, |start| self.fits(stem[start..].chars()))
    }
}

/// Where in a compound a word is
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Place {
    Alone,
    Start,
    End,
}

/// An entry of the dictionary, or one of its homonyms
#[derive(Debug, Clone)]
pub(super) struct Stem<'d> {
    pub word: String,
    pub flags: &'d [Flag],
}

impl Stem<'_> {
    pub(super) fn is_same(&self, other: &Stem) -> bool {
        std::ptr::eq(self.flags, other.flags) && self.word == other.word
    }
}

/// How a word was found
#[derive(Debug, Clone)]
pub(super) struct Found<'d> {
    pub stem: Stem<'d>,
    pub prefix: Option<&'d Affix>,
    pub suffix: Option<&'d Affix>,
}

impl Found<'_> {
    pub(super) fn has_affix_with(&self, flag: Flag) -> bool {
        self.prefix.iter().chain(&self.suffix).any(|affix| has(&affix.flags, flag))
    }
}

pub(super) fn has(flags: &[Flag], flag: Flag) -> bool {
    flag != 0 && flags.binary_search(&flag).is_ok()
}

/// What is known about a word besides whether it is correct
#[derive(Debug, Clone, Copy, Default)]
pub(super) struct Info {
    pub is_forbidden: bool,
    /// Whether the first letter was changed to uppercase, `SPELL_INITCAP`
    pub is_capitalized: bool,
    /// `SPELL_ORIGCAP`
    pub has_capitals: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct HunspellDictionary {
    pub settings: Settings,
    /// `TRY`, the characters which are inserted
    pub try_chars: Vec<char>,
    /// `KEY`, neighbouring keys of the keyboard, separated by "|"
    pub keyboard: Vec<char>,
    /// `MAP`, texts which are often confused
    pub related: Vec<Vec<String>>,
    /// `REP`, frequent mistakes with their correction, and whether they are only possible at the start or end
    pub replacements: Vec<(String, String, bool, bool)>,
    /// `COMPOUNDRULE`: flags, which can be followed by "*" or "?"
    pub compound_rules: Vec<Vec<(Flag, String)>>,
    input_conversions: Vec<(String, String)>,
    output_conversions: Vec<(String, String)>,
    ignored_chars: String,
    breaks: Vec<String>,
    /// In the order in which they are tried, all with the same text together
    prefixes: Vec<Affix>,
    suffixes: Vec<Affix>,
    /// All flags which affixes have, for further affixes or compounds
    flags_of_affixes: Vec<Flag>,
    /// The flags of a word and its homonyms
    classes: Vec<Vec<Vec<Flag>>>,
    /// The number of the class of each word
    #[serde(default)]
    stems: Dictionary,
}

impl HunspellDictionary {
    #[cfg(any(feature = "compile", test))]
    pub(super) fn set_stems<'s>(&mut self, stems: impl Iterator<Item = (&'s str, u32)>) {
        let encode = crate::utils::dictionary::build::encode_number;
        self.stems = Dictionary::from_sorted(stems.map(|(word, class)| (word, encode(class))));
    }

    pub(super) fn homonyms(&self, word: &str) -> &[Vec<Flag>] {
        self.stems.get(word).map_or(&[], |value| self.class(&value))
    }

    pub(super) fn stems(&self) -> &Dictionary {
        &self.stems
    }

    /// The flags of the homonyms for the value of a stem
    pub(super) fn class(&self, value: &[u8]) -> &[Vec<Flag>] {
        &self.classes[decode_number(value) as usize]
    }

    pub(super) fn has_compounds(&self) -> bool {
        self.settings.compound != 0 || self.settings.compound_start != 0 || !self.compound_rules.is_empty()
    }


    /// The suffixes at the end of the word, the shortest first
    pub(super) fn suffixes_of(&self, word: &str) -> Vec<&Affix> {
        affixes_of(&self.suffixes, word.bytes().rev(), |affix, i| affix.added.bytes().nth_back(i))
    }

    /// The prefixes at the start of the word, the shortest first
    pub(super) fn prefixes_of(&self, word: &str) -> Vec<&Affix> {
        affixes_of(&self.prefixes, word.bytes(), |affix, i| affix.added.as_bytes().get(i).copied())
    }

    /// The stem of a word if the prefix is removed
    fn without_prefix(&self, prefix: &Affix, word: &str) -> Option<String> {
        let rest = word.strip_prefix(prefix.added.as_str())?;
        let stem = [&prefix.strip, rest].concat();
        ((!rest.is_empty() || self.settings.strips_all) && prefix.fits(stem.chars())).then(|| stem)
    }

    fn without_suffix(&self, suffix: &Affix, word: &str) -> Option<String> {
        let rest = word.strip_suffix(suffix.added.as_str())?;
        let stem = [rest, &suffix.strip].concat();
        ((!rest.is_empty() || self.settings.strips_all) && suffix.fits_end(&stem)).then(|| stem)
    }

    /// `prefix_check`: a prefix, maybe together with a suffix
    pub(super) fn with_prefix<'d>(&'d self, word: &str, place: Place, needed: Flag) -> Option<Found<'d>> {
        let settings = &self.settings;
        for prefix in self.prefixes_of(word) {
            let is_possible = (place != Place::Alone || !has(&prefix.flags, settings.only_in_compound))
                && (place != Place::End || has(&prefix.flags, settings.compound_permitted));
            let stem = match self.without_prefix(prefix, word) {
                Some(stem) if is_possible => stem,
                _ => continue,
            };
            let fits = |flags: &&Vec<Flag>| {
                has(flags, prefix.flag)
                    && !has(&prefix.flags, settings.needs_affix)
                    && (needed == 0 || has(flags, needed) || has(&prefix.flags, needed))
            };
            if let Some(flags) = self.homonyms(&stem).iter().find(fits) {
                let stem = Stem { word: stem, flags };
                return Some(Found { stem, prefix: Some(prefix), suffix: None });
            }
            if prefix.is_crossed {
                let found = self.with_suffix(&stem, Some(prefix), true, 0, needed, place);
                if found.is_some() {
                    return found;
                }
            }
        }
        None
    }

    /// `suffix_check`: one suffix. If there is a prefix, it has to fit to it. `continued` is the flag of another suffix
    /// which was already removed.
    pub(super) fn with_suffix<'d>(
        &'d self,
        word: &str,
        prefix: Option<&'d Affix>,
        is_crossed: bool,
        continued: Flag,
        needed: Flag,
        place: Place,
    ) -> Option<Found<'d>> {
        let settings = &self.settings;
        let prefix_has = |flag: Flag| prefix.map_or(false, |prefix| has(&prefix.flags, flag));
        for suffix in self.suffixes_of(word) {
            let own_has = |flag: Flag| has(&suffix.flags, flag);
            let is_only_in_compound = own_has(settings.only_in_compound);
            let is_possible = (place != Place::Start || own_has(settings.compound_permitted))
                && prefix_has(settings.circumfix) == own_has(settings.circumfix)
                && (place != Place::Alone || !is_only_in_compound)
                && (continued != 0
                    || !own_has(settings.needs_affix)
                    || (prefix.is_some() && !prefix_has(settings.needs_affix)))
                && (place != Place::End || prefix.is_some() || suffix.added.is_empty() || !is_only_in_compound)
                && (continued == 0 || own_has(continued))
                && (!is_crossed || suffix.is_crossed);
            if !is_possible {
                continue;
            }
            let stem = match self.without_suffix(suffix, word) {
                Some(stem) => stem,
                None => continue,
            };
            let fits = |flags: &&Vec<Flag>| {
                (has(flags, suffix.flag) || prefix_has(suffix.flag))
                    && (!is_crossed
                        || prefix.map_or(false, |prefix| has(flags, prefix.flag) || own_has(prefix.flag)))
                    && (place != Place::Alone || !has(flags, settings.only_in_compound))
                    && (needed == 0 || has(flags, needed) || own_has(needed))
            };
            if let Some(flags) = self.homonyms(&stem).iter().find(fits) {
                let stem = Stem { word: stem, flags };
                return Some(Found { stem, prefix, suffix: Some(suffix) });
            }
        }
        None
    }

    /// `suffix_check_twosfx`
    pub(super) fn with_two_suffixes<'d>(
        &'d self,
        word: &str,
        prefix: Option<&'d Affix>,
        needed: Flag,
    ) -> Option<Found<'d>> {
        for suffix in self.suffixes_of(word) {
            if !has(&self.flags_of_affixes, suffix.flag) || (prefix.is_some() && !suffix.is_crossed) {
                continue;
            }
            if let Some(shorter) = self.without_suffix(suffix, word) {
                let rest = prefix.filter(|prefix| !has(&suffix.flags, prefix.flag));
                let found = self.with_suffix(&shorter, rest, rest.is_some(), suffix.flag, needed, Place::Alone);
                if found.is_some() {
                    return found;
                }
            }
        }
        None
    }

    /// `prefix_check_twosfx`
    pub(super) fn with_prefix_and_two_suffixes(&self, word: &str, needed: Flag) -> Option<Found> {
        let prefixes = if self.flags_of_affixes.is_empty() { Vec::new() } else { self.prefixes_of(word) };
        for prefix in prefixes {
            let stem = self.without_prefix(prefix, word).filter(|_| prefix.is_crossed);
            let found = stem.and_then(|stem| self.with_two_suffixes(&stem, Some(prefix), needed));
            if found.is_some() {
                return found;
            }
        }
        None
    }

    /// `affix_check`: a word with at least one affix
    pub(super) fn with_affixes(&self, word: &str, place: Place, needed: Flag) -> Option<Found> {
        let found = self
            .with_prefix(word, place, needed)
            .or_else(|| self.with_suffix(word, None, false, 0, needed, place));
        if self.flags_of_affixes.is_empty() {
            return found;
        }
        // Hunspell forgets the affixes in this case
        let stem = found
            .or_else(|| self.with_two_suffixes(word, None, needed))
            .or_else(|| self.with_prefix_and_two_suffixes(word, needed))
            .map(|found| found.stem)?;
        Some(Found { stem, prefix: None, suffix: None })
    }

    /// `checkword`: whether a word is correct exactly as written
    pub(super) fn check(&self, word: &str, info: &mut Info) -> Option<Stem> {
        let settings = &self.settings;
        let word = self.without_ignored(word);
        if word.is_empty() {
            return None;
        }
        let homonyms = self.homonyms(&word);
        if homonyms.first().map_or(false, |flags| has(flags, settings.forbidden)) {
            info.is_forbidden = true;
            return None;
        }
        let is_excluded = |flags: &[Flag], is_capitalized: bool| {
            has(flags, settings.only_in_compound) || (is_capitalized && has(flags, ONLY_UPPERCASE))
        };
        let is_capitalized = info.is_capitalized;
        let fits = |flags: &&Vec<Flag>| !has(flags, settings.needs_affix) && !is_excluded(flags, is_capitalized);
        if let Some(flags) = homonyms.iter().find(fits) {
            return Some(Stem { word, flags });
        }
        let found = self.with_affixes(&word, Place::Alone, 0).map(|found| found.stem);
        if let Some(stem) = found.filter(|stem| !is_excluded(stem.flags, is_capitalized)) {
            if has(stem.flags, settings.forbidden) {
                info.is_forbidden = true;
                return None;
            }
            return Some(stem);
        }
        if !self.has_compounds() {
            return None;
        }
        // compounds with more than two parts are often mistakes
        CompoundCheck::new(self, true, false, info.has_capitals).check(&word).or_else(|| {
            let stem = CompoundCheck::new(self, false, false, info.has_capitals).check(&word)?;
            let is_number = word.starts_with(|char: char| char.is_ascii_digit());
            (is_number || !self.has_simple_suggestion(&word)).then(|| stem)
        })
    }

    pub(super) fn without_ignored(&self, word: &str) -> String {
        word.chars().filter(|char| !self.ignored_chars.contains(*char)).collect()
    }

    /// `cleanword2`: without conversions, spaces at the start and dots at the end, and whether there were dots
    pub(super) fn clean(&self, word: &str) -> (String, bool) {
        let converted = convert(word, &self.input_conversions).unwrap_or_else(|| word.to_string());
        let word = self.without_ignored(&converted);
        let word = word.trim_start_matches(' ');
        let without_dots = word.trim_end_matches('.');
        (without_dots.to_string(), without_dots.len() < word.len())
    }

    pub(super) fn converted_output(&self, word: String) -> String {
        convert(&word, &self.output_conversions).unwrap_or(word)
    }

    /// Whether the word is correct, `HunspellImpl::spell`
    pub(super) fn spell(&self, word: &str) -> bool {
        self.spell_part(word, &mut Vec::new())
    }

    fn spell_part(&self, word: &str, seen: &mut Vec<String>) -> bool {
        if seen.iter().any(|other| other == word) {
            return false;
        }
        seen.push(word.to_string());
        let is_correct = self.spell_internal(word, seen);
        seen.pop();
        is_correct
    }

    fn spell_internal(&self, original: &str, seen: &mut Vec<String>) -> bool {
        if original.len() >= MAX_WORD_BYTES {
            return false;
        }
        let (mut word, has_dot) = self.clean(original);
        if word.is_empty() || is_number(&word) {
            return true;
        }
        let keeps_case = |stem: &Stem| has(stem.flags, self.settings.keeps_case);
        let casing = Casing::of(&word);
        let mut info = Info {
            has_capitals: casing != Casing::Lower,
            ..Info::default()
        };
        // abbreviations are in the dictionary with their dot
        let with_dot = |word: &str, info: &mut Info| {
            if has_dot { self.check(&format!("{}.", word), info) } else { None }
        };

        let mut is_correct = false;
        if casing != Casing::Initial {
            is_correct = self.check(&word, &mut info).or_else(|| with_dot(&word, &mut info)).is_some();
        }
        if casing == Casing::Upper && !is_correct {
            if let Some(index) = word.find('\'').filter(|index| index + 1 < word.len()) {
                // "SANT'ELIA"
                let lower = lowercase(&word);
                let parts = lower.split_at(index + 1);
                word = [parts.0, &capitalize(parts.1)].concat();
                is_correct = self.check(&word, &mut info).is_some();
                if !is_correct {
                    word = capitalize(&word);
                    is_correct = self.check(&word, &mut info).is_some();
                }
            }
        }
        if !is_correct && matches!(casing, Casing::Upper | Casing::Initial) {
            if casing == Casing::Upper {
                word = capitalize(&lowercase(&word));
            }
            let is_kept = |stem: &Stem| casing != Casing::Upper || !keeps_case(stem);
            info.is_capitalized = casing == Casing::Initial;
            is_correct = self.check(&word, &mut info).filter(is_kept).is_some();
            info.is_capitalized = false;
            if info.is_forbidden {
                return false;
            }
            if !is_correct {
                let lower = lowercase(&word);
                let mut found = self.check(&lower, &mut info).or_else(|| with_dot(&lower, &mut info));
                found = found.filter(|stem| !keeps_case(stem));
                if found.is_none() && has_dot {
                    info.is_capitalized = casing == Casing::Initial;
                    found = with_dot(&word, &mut info).filter(is_kept);
                    info.is_capitalized = false;
                }
                is_correct = found.is_some();
            }
        }
        is_correct || (!info.is_forbidden && self.spell_parts(&word, seen))
    }

    /// Whether the word consists of several correct ones with one of the `BREAK` texts between them
    fn spell_parts(&self, word: &str, seen: &mut Vec<String>) -> bool {
        let count: usize = self.breaks.iter().map(|text| word.matches(text.as_str()).count()).sum();
        if count >= MAX_BREAKS {
            return false;
        }
        for text in self.breaks.iter().filter(|text| text.chars().count() > 1) {
            let rest = text.strip_prefix('^').and_then(|text| word.strip_prefix(text));
            if rest.map_or(false, |rest| self.spell_part(rest, seen)) {
                return true;
            }
            let rest = text.strip_suffix('$').and_then(|text| word.strip_suffix(text));
            if rest.map_or(false, |rest| self.spell_part(rest, seen)) {
                return true;
            }
        }
        let is_inside = |index: &usize, text: &str| *index > 0 && index + text.len() < word.len();
        for is_second in [true, false] {
            for text in &self.breaks {
                let first = word.find(text.as_str()).filter(|index| is_inside(index, text));
                let mut index = match first {
                    Some(index) => index,
                    None => continue,
                };
                if is_second {
                    let second = word[index + 1..].find(text.as_str()).map(|found| index + 1 + found);
                    index = second.filter(|second| is_inside(second, text)).unwrap_or(index);
                }
                if self.spell_part(&word[index + text.len()..], seen) && self.spell_part(&word[..index], seen) {
                    return true;
                }
            }
        }
        false
    }
}

/// The affixes whose bytes are at the start of `bytes`, if they are sorted by these
fn affixes_of(
    affixes: &[Affix],
    bytes: impl Iterator<Item = u8>,
    byte_at: impl Fn(&Affix, usize) -> Option<u8>,
) -> Vec<&Affix> {
    let mut found = Vec::new();
    // those which have the same first bytes
    let mut same = affixes;
    for (i, byte) in bytes.map(Some).chain(Some(None)).enumerate() {
        let complete = same.partition_point(|affix| byte_at(affix, i).is_none());
        found.extend(&same[..complete]);
        same = &same[same.partition_point(|affix| byte_at(affix, i) < byte)..];
        same = &same[..same.partition_point(|affix| byte_at(affix, i) <= byte)];
        if same.is_empty() || byte.is_none() {
            break;
        }
    }
    found
}

/// Numbers with separators inside, like "1.000,50"
fn is_number(word: &str) -> bool {
    let is_separator = |char: char| matches!(char, ',' | '.' | '-');
    let mut previous = '-';
    for char in word.chars() {
        if !char.is_ascii_digit() && !(is_separator(char) && !is_separator(previous)) {
            return false;
        }
        previous = char;
    }
    !is_separator(previous)
}

/// Replaces the longest text at each position, or returns `None` if there is none
fn convert(word: &str, conversions: &[(String, String)]) -> Option<String> {
    if !conversions.iter().any(|(from, _)| word.contains(from.as_str())) {
        return None;
    }
    let mut converted = String::new();
    let mut rest = word;
    while let Some(char) = rest.chars().next() {
        let longest = conversions.iter().filter(|(from, _)| rest.starts_with(from.as_str())).max_by_key(|(from, _)| from.len());
        match longest {
            Some((from, to)) => {
                converted.push_str(to);
                rest = &rest[from.len()..];
            }
            None => {
                converted.push(char);
                rest = &rest[char.len_utf8()..];
            }
        }
    }
    Some(converted)
}

/// `get_captype_utf8`
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Casing {
    Lower,
    Initial,
    Upper,
    /// "OpenOffice", with a capital at the start
    MixedInitial,
    Mixed,
}

impl Casing {
    pub(super) fn of(word: &str) -> Self {
        let is_capital = |char: char| char != lower(char);
        let count = word.chars().count();
        let capitals = word.chars().filter(|char| is_capital(*char)).count();
        let neutral = word.chars().filter(|char| upper(*char) == lower(*char)).count();
        let is_initial = word.chars().next().map_or(false, is_capital);
        match capitals {
            0 => Casing::Lower,
            1 if is_initial => Casing::Initial,
            _ if capitals + neutral == count => Casing::Upper,
            _ if is_initial => Casing::MixedInitial,
            _ => Casing::Mixed,
        }
    }
}

/// Only for characters where this is one other character
pub(super) fn lower(char: char) -> char {
    let mut changed = char.to_lowercase();
    changed.next().filter(|_| changed.next().is_none()).unwrap_or(char)
}

pub(super) fn upper(char: char) -> char {
    let mut changed = char.to_uppercase();
    changed.next().filter(|_| changed.next().is_none()).unwrap_or(char)
}

pub(super) fn lowercase(word: &str) -> String {
    word.chars().map(lower).collect()
}

pub(super) fn uppercase(word: &str) -> String {
    word.chars().map(upper).collect()
}

pub(super) fn capitalize(word: &str) -> String {
    word.chars().enumerate().map(|(i, char)| if i == 0 { upper(char) } else { char }).collect()
}

pub(super) fn uncapitalize(word: &str) -> String {
    word.chars().enumerate().map(|(i, char)| if i == 0 { lower(char) } else { char }).collect()
}
