//! Splits German compounds into their parts as jWordSplitter does, with which LanguageTool looks into words it does not
//! know.
//! (jWordSplitter is by Daniel Naber and others, Apache License 2.0.)

use crate::utils::dictionary::Dictionary;
use serde::{Deserialize, Serialize};

const MIN_LENGTH: usize = 3;
/// In this order
const INTERFIXES: [&str; 3] = ["s-", "s", "-"];

/// The words LanguageTool splits compounds with
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub(crate) struct CompoundSplitter {
    /// In lowercase
    words: Dictionary,
    /// Lowercase words which would be split wrongly, each with the lengths of its parts in bytes
    exceptions: Dictionary,
}

impl CompoundSplitter {
    /// Reads lines like "word<tab>haus" and "exception<tab>buchungs|trick".
    #[cfg(feature = "compile")]
    pub fn from_text(text: &str) -> Self {
        let of_kind = |kind: &'static str| {
            text.lines().filter_map(|line| line.split_once('\t')).filter(move |line| line.0 == kind).map(|line| line.1)
        };
        let exceptions = of_kind("exception").map(|word| {
            // the last length is not needed, but marks the end
            let lengths = word.split('|').map(|part| part.len() as u8).chain(std::iter::once(0)).collect();
            (word.replace('|', ""), lengths)
        });
        CompoundSplitter {
            // the value only says that it is there
            words: Dictionary::new(of_kind("word").map(|word| (word.to_string(), vec![1]))),
            exceptions: Dictionary::new(exceptions),
        }
    }

    /// The parts of a word, with its casing; an "s" between parts belongs to the one before it. The word alone if it
    /// cannot be split.
    ///
    /// * `is_strict`: Whether all parts have to be known, not only one.
    pub fn split(&self, word: &str, is_strict: bool) -> Vec<String> {
        Splitter { data: self, is_strict }.parts(word)
    }
}

struct Splitter<'a> {
    data: &'a CompoundSplitter,
    is_strict: bool,
}

/// The place in the text after a number of characters
fn place(text: &str, chars: usize) -> usize {
    text.char_indices().nth(chars).map_or(text.len(), |(place, _)| place)
}

impl Splitter<'_> {
    fn parts(&self, word: &str) -> Vec<String> {
        let mut parts = match self.split(word, false) {
            Some(parts) => parts,
            None => return vec![word.to_string()],
        };
        if let [.., before, last] = parts.as_mut_slice() {
            // "Verkehr|samt"
            if matches!(last.as_str(), "samt" | "samts" | "samtes") {
                before.push('s');
                last.remove(0);
            }
        }
        for part in parts.iter_mut() {
            if part.starts_with('-') {
                part.remove(0);
            }
            if part.ends_with('-') {
                part.pop();
            }
        }
        while let Some(index) = parts.iter().rposition(|part| part == "s").filter(|index| *index > 0) {
            parts.remove(index);
            parts[index - 1].push('s');
        }
        parts
    }

    fn is_word(&self, part: &str) -> bool {
        part.chars().count() >= MIN_LENGTH && self.data.words.contains_key(&part.to_lowercase())
    }

    fn exception(&self, word: &str) -> Option<Vec<String>> {
        let lower = word.to_lowercase();
        let lengths = self.data.exceptions.get(&lower).filter(|_| lower.len() == word.len())?;
        let mut rest = word;
        let parts = lengths.iter().take_while(|length| **length > 0).map(|length| {
            let (part, after) = rest.split_at(*length as usize);
            rest = after;
            part.to_string()
        });
        Some(parts.collect())
    }

    fn split(&self, word: &str, can_end_with_interfix: bool) -> Option<Vec<String>> {
        if let Some(parts) = self.exception(word) {
            return Some(parts);
        }
        if self.is_word(word) {
            return Some(vec![word.to_string()]);
        }
        let interfix = INTERFIXES.iter().find_map(|interfix| {
            let stem = word.strip_suffix(interfix).or_else(|| word.strip_suffix(interfix.to_uppercase().as_str()))?;
            Some((stem, *interfix))
        });
        if let Some((stem, interfix)) = interfix.filter(|(stem, _)| can_end_with_interfix && self.is_word(stem)) {
            return Some(vec![stem.to_string(), interfix.to_string()]);
        }
        self.split_from_right(word).or_else(|| {
            let (stem, interfix) = interfix?;
            let mut parts = self.split_from_right(stem)?;
            parts.push(interfix.to_string());
            Some(parts)
        })
    }

    /// The split with the shortest known start
    fn split_from_right(&self, word: &str) -> Option<Vec<String>> {
        if let Some(parts) = self.exception(word) {
            return Some(parts);
        }
        let length = word.chars().count();
        let mut found = None;
        for start in (MIN_LENGTH..=length.saturating_sub(MIN_LENGTH)).rev() {
            let (left, right) = word.split_at(place(word, start));
            let both = |left: Vec<String>, right: Vec<String>| Some([left, right].concat());
            let alone = |part: &str| vec![part.to_string()];
            if !self.is_strict {
                if let Some(parts) = self.exception(right) {
                    return both(alone(left), parts);
                }
                if let Some(parts) = self.exception(left) {
                    return both(parts, alone(right));
                }
            }
            if self.is_word(right) {
                match self.split(left, true) {
                    Some(parts) => found = both(parts, alone(right)),
                    None if !self.is_strict => found = both(alone(left), alone(right)),
                    None => {}
                }
            } else if !self.is_strict && self.is_word(left) {
                found = both(alone(left), alone(right));
            }
        }
        found
    }
}

#[cfg(all(test, feature = "compile"))]
mod tests {
    use super::*;

    fn split(word: &str, is_strict: bool) -> Vec<String> {
        let words = ["haus", "tür", "schlüssel", "arbeit", "platz", "sport", "stereo", "verkehr", "samt"];
        let words: String = words.iter().map(|word| format!("word\t{}\n", word)).collect();
        CompoundSplitter::from_text(&(words + "exception\tbuchungs|trick")).split(word, is_strict)
    }

    #[test]
    fn splits_into_known_words() {
        assert_eq!(split("Haustürschlüssel", true), ["Haus", "tür", "schlüssel"]);
        assert_eq!(split("Arbeitsplatz", true), ["Arbeits", "platz"]);
        assert_eq!(split("Haus", true), ["Haus"]);
        assert_eq!(split("Verkehrsamt", true), ["Verkehrs", "amt"]);
        assert_eq!(split("Buchungstrick", true), ["Buchungs", "trick"]);
    }

    #[test]
    fn one_known_part_is_enough_if_it_is_not_strict() {
        assert_eq!(split("Stereotypisierung", true), ["Stereotypisierung"]);
        assert_eq!(split("Stereotypisierung", false), ["Stereo", "typisierung"]);
        assert_eq!(split("Ganzanderes", false), ["Ganzanderes"]);
    }
}
