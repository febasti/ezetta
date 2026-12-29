//! Dutch compounds which are not in the dictionary. Port of LanguageTool's `CompoundAcceptor` and
//! `MorfologikDutchSpellerRule` (LGPL 2.1 or later).

use super::{capitalize, Spelling};
use crate::{
    tokenizer::{dutch::without_emphasis, tag::Tagger},
    types::Token,
    utils::dictionary::Dictionary,
};

// the lists a part of a compound is in, as bits
/// `no_s.txt`: starts with no "s" at their end
const NO_S: u8 = 1;
/// `needs_s.txt`
const NEEDS_S: u8 = 2;
/// `always_needs_s.txt`: endings of starts
const ALWAYS_NEEDS_S: u8 = 4;
/// `directions.txt`: starts of names of places
const DIRECTION: u8 = 8;
/// `always_needs_hyphen.txt`
const ALWAYS_NEEDS_HYPHEN: u8 = 16;
/// `part1_exceptions.txt`
const START_EXCEPTION: u8 = 32;
/// `part2_exceptions.txt`
const END_EXCEPTION: u8 = 64;
/// `acronym_exceptions.txt`: with their usual casing, and in uppercase with "#" in front
const ACRONYM: u8 = 128;

const MIN_START_LENGTH: usize = 3;
const MIN_END_LENGTH: usize = 4;
const MAX_WORD_LENGTH: usize = 35;

/// Vowels which can not be next to each other without a hyphen, as in "politie-eenheid"
const COLLIDING_VOWELS: &[&str] = &[
    "aa", "ae", "ai", "au", "ee", "ée", "ei", "éi", "eu", "éu", "ie", "ii", "ij", "oe", "oi", "oo", "ou", "ui", "uu",
];

fn collides(start: &str, end: &str) -> bool {
    let vowels: String = start.chars().last().into_iter().chain(end.chars().next()).collect();
    COLLIDING_VOWELS.contains(&vowels.to_lowercase().as_str())
}

/// All pairs of start and end of a word which are long enough.
fn splits(word: &str) -> impl Iterator<Item = (&str, &str)> {
    let count = word.chars().count();
    word.char_indices()
        .enumerate()
        .filter(move |(i, _)| *i >= MIN_START_LENGTH && i + MIN_END_LENGTH <= count)
        .map(move |(_, (index, _))| word.split_at(index))
}

/// Creates the dictionary of the parts from pairs of the name of a list and the part.
#[cfg(feature = "compile")]
pub(super) fn parts(lists: &[(String, String)]) -> Dictionary {
    let mut parts: std::collections::BTreeMap<String, u8> = Default::default();
    for (list, part) in lists {
        let flag = match list.as_str() {
            "no_s" => NO_S,
            "needs_s" => NEEDS_S,
            "always_needs_s" => ALWAYS_NEEDS_S,
            "directions" => DIRECTION,
            "always_needs_hyphen" => ALWAYS_NEEDS_HYPHEN,
            "part1_exceptions" => START_EXCEPTION,
            "part2_exceptions" => END_EXCEPTION,
            "acronym_exceptions" => {
                *parts.entry(format!("#{}", part.to_uppercase())).or_default() |= ACRONYM;
                ACRONYM
            }
            _ => panic!("unknown list of compounds: {}", list),
        };
        *parts.entry(part.clone()).or_default() |= flag;
    }
    // no value is zero, which separates words and values
    Dictionary::new(parts.into_iter().map(|(part, flags)| (part, vec![flags])))
}

impl Spelling {
    fn is_part(&self, part: &str, list: u8) -> bool {
        self.compound_parts.get(part).map_or(false, |value| value[0] & list != 0)
    }

    /// Whether the disambiguation found that the word is part of an English phrase.
    pub(super) fn is_english(token: &Token) -> bool {
        token.word().tags().iter().any(|reading| reading.pos().as_str() == "_english_ignore_")
    }

    /// `ignorePotentiallyMisspelledWord`, and words which `DutchTagger` marks as correct
    pub(super) fn accepts_dutch(&self, word: &str, tagger: &Tagger) -> bool {
        self.is_emphasized(word, tagger) || self.is_compound(word, tagger)
    }

    /// Whether the word only has unusual accents or hyphens. Names have to start with an uppercase letter.
    fn is_emphasized(&self, word: &str, tagger: &Tagger) -> bool {
        let is_word = |part: &str| tagger.has_cased_tags(part);
        // the tagger also has readings for compounds which are no words
        let is_lower = word.to_lowercase() == word;
        without_emphasis(word, is_word).map_or(false, |plain| self.contains(&plain))
            && !(is_lower && tagger.is_known(&capitalize(word)))
    }

    /// Whether the word can be split into a start and an end which are often together.
    fn is_compound(&self, word: &str, tagger: &Tagger) -> bool {
        word.chars().count() <= MAX_WORD_LENGTH
            && splits(word).any(|(start, end)| start != end && self.are_joined(start, end, tagger))
    }

    /// `acceptCompound` with both parts
    fn are_joined(&self, start: &str, end: &str, tagger: &Tagger) -> bool {
        let lower = start.to_lowercase();
        let has_tag =
            |word: &str, prefix: &str| tagger.get_tags(word).any(|data| data.pos().as_str().starts_with(prefix));
        // the tagger also has readings for compounds which are no words, see `compound_starts` in `compile`
        let is_noun = |word: &str| self.contains(word) && has_tag(word, "ZNW") && !self.is_part(word, END_EXCEPTION);
        let is_correct = |part: &str| self.is_correct_part(part, tagger);

        let without_s = start.strip_suffix('s').filter(|without_s| {
            !self.is_part(without_s, START_EXCEPTION)
                && !self.is_part(start, ALWAYS_NEEDS_S | NO_S)
                && !start.contains('-')
        });
        if let Some(without_s) = without_s {
            let has_ending = lower.char_indices().any(|(index, _)| self.is_part(&lower[index..], ALWAYS_NEEDS_S));
            return if has_ending {
                is_noun(end) && self.contains(&lower[..lower.len() - 1]) && is_correct(end)
            } else {
                self.is_part(&lower, NEEDS_S) && is_noun(end) && is_correct(without_s) && is_correct(end)
            };
        }
        if self.is_part(start, DIRECTION) {
            has_tag(end, "ENM:LOC")
        } else if let Some(acronym) = start.strip_suffix('-') {
            (self.is_acronym(acronym) || self.is_part(&lower, ALWAYS_NEEDS_HYPHEN)) && is_correct(end)
        } else if let Some(end) = end.strip_prefix('-') {
            self.is_part(&lower, NO_S) && is_noun(end) && is_correct(start) && is_correct(end) && collides(start, end)
        } else {
            self.is_part(&lower, NO_S | START_EXCEPTION)
                && is_noun(end)
                && is_correct(start)
                && is_correct(end)
                && !collides(start, end)
        }
    }

    /// `acronymOk`, without the hyphen
    fn is_acronym(&self, text: &str) -> bool {
        if !(2..=4).contains(&text.len()) || !text.chars().all(|char| char.is_ascii_alphabetic()) {
            return false;
        }
        match text.chars().all(|char| char.is_ascii_uppercase()) {
            true => !self.compound_parts.contains_key(&format!("#{}", text)),
            false => self.is_part(text, ACRONYM),
        }
    }

    /// `spellingOk`
    fn is_correct_part(&self, part: &str, tagger: &Tagger) -> bool {
        let mut chars = part.chars();
        if !chars.next().map_or(false, |first| first.is_ascii_alphabetic())
            || !chars.all(|char| char.is_ascii_lowercase() || char == 'é')
        {
            return false;
        }
        let lower = part.to_lowercase();
        self.can_ignore(&lower)
            || !self.is_misspelled(&lower) && !self.is_prohibited(&lower)
            || self.is_compound(&lower, tagger)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parts_of_compounds() {
        let all: Vec<_> = splits("huisdeur").collect();
        assert_eq!(all, [("hui", "sdeur"), ("huis", "deur")]);
        assert!(collides("politie", "eenheid"));
        assert!(!collides("huis", "deur"));
    }
}
