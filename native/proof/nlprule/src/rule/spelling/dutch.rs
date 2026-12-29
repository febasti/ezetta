//! Dutch compounds. Port of LanguageTool's `CompoundAcceptor` and `MorfologikDutchSpellerRule` (LGPL 2.1 or later).
//!
//! The first parts are not only those of LanguageTool's lists, but all which its dictionary has in many compounds,
//! because the vocabulary does not contain compounds which consist of known parts.

use super::{capitalize, is_mixed_case, search, search::Candidate, Spelling, FREQUENCY, IGNORED, PLAIN};
use crate::{
    tokenizer::{dutch::without_emphasis, tag::Tagger},
    utils::dictionary::Dictionary,
};

/// In the second byte of the value of a word: It can be the last part of a compound.
const COMPOUND_END: u8 = 1;

/// The part can be the start of a compound.
const START: u8 = 1;
/// The part ends with a hyphen, and any word can follow.
const HYPHEN_START: u8 = 2;
/// An abbreviation with its usual casing, which can be followed by a hyphen and any word.
const ABBREVIATION: u8 = 4;
/// An abbreviation in uppercase, which is usually written with other casing.
const WRONG_ABBREVIATION: u8 = 8;
/// The part can be in front of the name of a place.
const DIRECTION: u8 = 16;

const MIN_START_LENGTH: usize = 3;
const MIN_END_LENGTH: usize = 4;
const MAX_WORD_LENGTH: usize = 35;
/// Compounds which differ in one letter from a word with this frequency are more likely a mistake, like "helmaal".
const FREQUENT: u8 = 12;

/// Vowels which can not be next to each other without a hyphen, as in "politie-eenheid"
const COLLIDING_VOWELS: &[&str] = &[
    "aa", "ae", "ai", "au", "ee", "ée", "ei", "éi", "eu", "éu", "ie", "ii", "ij", "oe", "oi", "oo", "ou", "ui", "uu",
];
/// The letters which are tried to find similar words
const LETTERS: &str = "abcdefghijklmnopqrstuvwxyzéëï";

fn collides(start: &str, end: &str) -> bool {
    let vowels: String = start.chars().last().into_iter().chain(end.chars().next()).collect();
    COLLIDING_VOWELS.contains(&vowels.as_str())
}

/// All pairs of start and end of a word which are long enough.
fn splits(word: &str) -> impl Iterator<Item = (&str, &str)> {
    let count = word.chars().count();
    word.char_indices()
        .enumerate()
        .filter(move |(i, _)| *i >= MIN_START_LENGTH && i + MIN_END_LENGTH <= count)
        .map(move |(_, (index, _))| word.split_at(index))
}

/// Whether the lowercased word consists of one or more starts and a last part.
fn is_joined(word: &str, is_start: &impl Fn(&str) -> bool, is_last: &impl Fn(&str) -> bool) -> bool {
    word.chars().count() <= MAX_WORD_LENGTH
        && splits(word).any(|(start, end)| {
            is_start(start) && !collides(start, end) && (is_last(end) || is_joined(end, is_start, is_last))
        })
}

fn is_compound_end(value: &[u8]) -> bool {
    value.get(1).map_or(false, |flags| flags & COMPOUND_END != 0)
}

/// Creates the dictionary of the parts from pairs of the name of a list and the part.
#[cfg(feature = "compile")]
pub(super) fn parts(lists: &[(String, String)]) -> Dictionary {
    let mut parts: std::collections::BTreeMap<String, u8> = Default::default();
    for (list, part) in lists {
        let flag = match list.as_str() {
            "starts" => START,
            "hyphen_starts" => HYPHEN_START,
            "directions" => DIRECTION,
            "abbreviations" => {
                *parts.entry(part.to_uppercase()).or_default() |= WRONG_ABBREVIATION;
                ABBREVIATION
            }
            _ => panic!("unknown list of compounds: {}", list),
        };
        *parts.entry(part.clone()).or_default() |= flag;
    }
    // no value is zero, which separates words and values
    Dictionary::new(parts.into_iter().map(|(part, flags)| (part, vec![flags])))
}

/// Removes the compounds which are accepted without being in the vocabulary.
#[cfg(feature = "compile")]
pub(super) fn remove_compounds(entries: &mut Vec<(&str, Vec<u8>)>, lists: &[(String, String)]) {
    use crate::{rule::filter_data::osa_distance, utils::automaton::build::FastHashMap};
    use rayon::prelude::*;
    /// More frequent compounds are kept because they are good corrections.
    const MAX_FREQUENCY: u8 = 5;

    let frequency = |value: &[u8]| (value[0] & FREQUENCY).saturating_sub(1);
    let starts: std::collections::HashSet<&str> =
        lists.iter().filter(|(list, _)| list == "starts").map(|(_, start)| start.as_str()).collect();
    let ends: std::collections::HashSet<&str> =
        entries.iter().filter(|(_, value)| is_compound_end(value)).map(|(word, _)| *word).collect();
    let words: std::collections::HashSet<&str> = entries.iter().map(|(word, _)| *word).collect();
    // the frequent words by all their forms with one letter less, which similar words have in common
    let shortened = |word: &str| -> Vec<String> {
        word.char_indices().map(|(i, char)| format!("{}{}", &word[..i], &word[i + char.len_utf8()..])).collect()
    };
    let mut frequent: FastHashMap<String, Vec<&str>> = Default::default();
    for (word, _) in entries.iter().filter(|(_, value)| frequency(value) >= FREQUENT) {
        for key in shortened(word).into_iter().chain(Some(word.to_string())) {
            frequent.entry(key).or_default().push(word);
        }
    }
    let is_like_frequent = |word: &str| {
        shortened(word)
            .into_iter()
            .chain(Some(word.to_string()))
            .filter_map(|key| frequent.get(&key))
            .flatten()
            .any(|other| osa_distance(word, other) == 1)
    };
    let is_kept: Vec<bool> = entries
        .par_iter()
        .map(|(word, value)| {
            word.to_lowercase() != *word
                || frequency(value) > MAX_FREQUENCY
                || words.contains(capitalize(word).as_str())
                || !is_joined(word, &|start| starts.contains(start), &|end| ends.contains(end))
                || is_like_frequent(word)
        })
        .collect();
    let mut is_kept = is_kept.into_iter();
    entries.retain(|_| is_kept.next().unwrap_or(true));
}

impl Spelling {
    fn part(&self, part: &str) -> u8 {
        self.compound_parts.get(part).map_or(0, |value| value[0])
    }

    fn is_end(&self, word: &str) -> bool {
        self.words.get(word).map_or(false, |value| is_compound_end(&value))
    }

    fn is_start(&self, part: &str) -> bool {
        self.part(part) & START != 0
    }

    /// Whether the word consists of parts which are often used in compounds.
    pub(super) fn is_dutch_compound(&self, word: &str) -> bool {
        let lower = word.to_lowercase();
        !is_mixed_case(word)
            && is_joined(&lower, &|part| self.is_start(part), &|part| self.is_end(part))
            // "sovjetsoldaten" is only correct in uppercase
            && !self.contains(&capitalize(&lower))
            && !self.is_like_frequent_word(&lower)
    }

    fn is_like_frequent_word(&self, word: &str) -> bool {
        let is_frequent = |word: String| self.value(&word) & FREQUENCY > FREQUENT;
        let chars: Vec<char> = word.chars().collect();
        let with = |start: usize, letters: &[char], end: usize| -> String {
            chars[..start].iter().chain(letters).chain(&chars[end..]).collect()
        };
        (0..=chars.len()).any(|i| {
            LETTERS.chars().any(|letter| {
                is_frequent(with(i, &[letter], i)) || i < chars.len() && is_frequent(with(i, &[letter], i + 1))
            }) || i < chars.len() && is_frequent(with(i, &[], i + 1))
                || i + 1 < chars.len() && is_frequent(with(i, &[chars[i + 1], chars[i]], i + 2))
        })
    }

    /// `ignorePotentiallyMisspelledWord`, and words which `DutchTagger` marks as correct
    pub(super) fn accepts_dutch(&self, word: &str, tagger: &Tagger) -> bool {
        is_emphasized(word, tagger) || self.is_hyphenated_compound(word, tagger)
    }

    /// Whether the word is a compound which needs a hyphen, like "IRA-akkoord" or "Noord-Frankrijk".
    fn is_hyphenated_compound(&self, word: &str, tagger: &Tagger) -> bool {
        if word.chars().count() > MAX_WORD_LENGTH {
            return false;
        }
        let has_tag =
            |word: &str, start: &str| tagger.get_tags(word).any(|data| data.pos().as_str().starts_with(start));
        let is_word = |part: &str| {
            let mut chars = part.chars();
            chars.next().map_or(false, |first| first.is_ascii_alphabetic())
                && chars.all(|char| char.is_ascii_lowercase() || char == 'é')
                && !self.is_misspelled(&part.to_lowercase())
        };
        word.match_indices('-').any(|(index, _)| {
            let (start, end) = (&word[..index], &word[index + 1..]);
            let start_with_hyphen = &word[..=index];
            if end.chars().count() < MIN_START_LENGTH {
                return false;
            }
            if self.part(start_with_hyphen) & DIRECTION != 0 {
                return has_tag(end, "ENM:LOC");
            }
            let lower = start.to_lowercase();
            let is_acronym = (2..=4).contains(&start.len()) && start.chars().all(|char| char.is_ascii_uppercase());
            let is_start = if is_acronym {
                self.part(start) & WRONG_ABBREVIATION == 0
            } else {
                self.part(start) & ABBREVIATION != 0
                    || self.part(&start_with_hyphen.to_lowercase()) & HYPHEN_START != 0
            };
            is_start && is_word(end)
                || self.is_start(&lower) && collides(&lower, end) && is_word(start) && is_word(end) && has_tag(end, "ZNW")
        })
    }

    /// Corrections of a compound with one change in one of its parts, because most compounds are not in the vocabulary.
    pub(super) fn similar_compounds(&self, word: &str) -> Vec<Candidate> {
        let lower = word.to_lowercase();
        let mut candidates: Vec<Candidate> = Vec::new();
        if lower.chars().count() > MAX_WORD_LENGTH {
            return candidates;
        }
        let end_frequency = |value: &[u8]| {
            let is_word = value[0] & (FREQUENCY | PLAIN | IGNORED) != 0;
            Some(0).filter(|_| is_word && is_compound_end(value))
        };
        let start_frequency = |value: &[u8]| Some(0).filter(|_| value[0] & START != 0);
        let mut add = |start: &str, end: &str| {
            let text = format!("{}{}", start, end);
            if !self.is_misspelled(&text) && candidates.iter().all(|candidate| candidate.word != text) {
                candidates.push(Candidate { word: text, weight: search::weight(1, 0) });
            }
        };
        for (start, end) in splits(&lower) {
            if self.is_start(start) {
                for similar in search::similar_words(&self.words, self.options(), end_frequency, end, 1) {
                    add(start, &similar.word);
                }
            }
            if self.is_end(end) {
                for similar in search::similar_words(&self.compound_parts, self.options(), start_frequency, start, 1) {
                    add(&similar.word, end);
                }
            }
        }
        candidates
    }
}

/// Whether the word only has unusual accents. Names have to start with an uppercase letter.
fn is_emphasized(word: &str, tagger: &Tagger) -> bool {
    let is_lower = word.to_lowercase() == word;
    without_emphasis(word).map_or(false, |plain| tagger.get_tags(&plain).next().is_some())
        && !(is_lower && tagger.is_known(&capitalize(word)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compounds() {
        let is_start = |part: &str| ["politie", "huis", "stads"].contains(&part);
        let is_last = |part: &str| ["deur", "eenheid"].contains(&part);
        for word in ["huisdeur", "stadshuisdeur"] {
            assert!(is_joined(word, &is_start, &is_last), "{}", word);
        }
        for word in ["politieeenheid", "deurhuis", "huis"] {
            assert!(!is_joined(word, &is_start, &is_last), "{}", word);
        }
    }
}
