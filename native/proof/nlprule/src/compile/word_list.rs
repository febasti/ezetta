//! All known words of a language, and a fast search for the words which match a regex.
//!
//! Some languages have many million words (Portuguese has all verbs with all of their pronouns), so the words are stored
//! in one text instead of a string for each of them.

use super::utils::wider_regex;
use crate::utils::parallelism::MaybeParallelIterator;
use regex_automata::{
    hybrid::{dfa::DFA, LazyStateID},
    util::syntax,
    Anchored, Input,
};
use rayon::prelude::*;
use std::ops::Range;

/// Different words in ascending order. The first one is always the empty string.
#[derive(Hash)]
pub struct WordList {
    text: String,
    ends: Vec<u32>,
}

impl WordList {
    /// `words` do not have to be sorted.
    pub fn new(mut words: Vec<&str>) -> Self {
        words.push("");
        words.par_sort_unstable();
        words.dedup();
        let mut text = String::with_capacity(words.iter().map(|word| word.len()).sum());
        let mut ends = Vec::with_capacity(words.len());
        for word in words {
            text.push_str(word);
            ends.push(text.len() as u32);
        }
        WordList { text, ends }
    }

    pub fn len(&self) -> u32 {
        self.ends.len() as u32
    }

    pub fn get(&self, index: u32) -> &str {
        let start = index.checked_sub(1).map_or(0, |previous| self.ends[previous as usize]);
        &self.text[start as usize..self.ends[index as usize] as usize]
    }

    /// The index of the word.
    pub fn find(&self, word: &str) -> Option<u32> {
        let index = self.first_after(0..self.len(), |other| other < word);
        (index < self.len() && self.get(index) == word).then(|| index)
    }

    /// The first index in the range for which the condition is false. It has to be true for all words before.
    fn first_after(&self, range: Range<u32>, condition: impl Fn(&str) -> bool) -> u32 {
        // the wanted word is often near the start
        let mut start = range.start;
        let mut step = 1;
        while start + step <= range.end && condition(self.get(start + step - 1)) {
            start += step;
            step *= 2;
        }
        let mut end = range.end.min(start + step);
        while start < end {
            let middle = start + (end - start) / 2;
            if condition(self.get(middle)) {
                start = middle + 1;
            } else {
                end = middle;
            }
        }
        start
    }

    /// The indices of all words for which the condition is true, `None` if there are more than `limit`.
    pub fn filter(&self, limit: usize, condition: impl Fn(&str) -> bool + Sync + Send) -> Option<Vec<u32>> {
        // matching stops after this many words if there are too many matches already
        const CHUNK_SIZE: u32 = 1 << 16;

        let mut found = Vec::new();
        let mut start = 0;
        while start < self.len() {
            let end = self.len().min(start + CHUNK_SIZE);
            let indices = (start..end).into_maybe_par_iter();
            found.extend(indices.filter(|index| condition(self.get(*index))).collect::<Vec<u32>>());
            if found.len() > limit {
                return None;
            }
            start = end;
        }
        Some(found)
    }

    /// The indices of all words which match the regex as a whole and for which the condition is true. `Some(None)` if
    /// there are more than `limit`, `None` if the regex is too complex. The condition has to check the regex again,
    /// because it can be simplified here so that it matches more words.
    ///
    /// Reads the words like a tree: if no word with some start can match, all of these words are skipped at once.
    pub fn matching(
        &self,
        regex: &str,
        limit: usize,
        condition: impl Fn(&str) -> bool,
    ) -> Option<Option<Vec<u32>>> {
        /// The simplified regex does not help if it matches more words for which the condition is false
        const MAX_REJECTED: usize = 100_000;

        let (pattern, ignores_case) = wider_regex(regex)?;
        let dfa = DFA::builder()
            .syntax(syntax::Config::new().case_insensitive(ignores_case))
            .configure(DFA::config().cache_capacity(1 << 24).skip_cache_capacity_check(true))
            .build(&pattern)
            .ok()?;
        let mut cache = dfa.create_cache();
        // the states after each byte of the current word
        let mut states: Vec<LazyStateID> = Vec::new();
        let mut found = Vec::new();
        let mut rejected = 0;
        let mut previous = "";
        let mut index = 0;
        while index < self.len() {
            let word = self.get(index);
            let common = previous.bytes().zip(word.bytes()).take_while(|(left, right)| left == right).count();
            let clears = cache.clear_count();
            if states.is_empty() {
                let input = Input::new(word).anchored(Anchored::Yes);
                states.push(dfa.start_state_forward(&mut cache, &input).ok()?);
            }
            states.truncate(common + 1);
            let mut dead_after = None;
            for (position, byte) in word.bytes().enumerate().skip(states.len() - 1) {
                let state = dfa.next_state(&mut cache, states[position], byte).ok()?;
                if state.is_dead() {
                    dead_after = Some(position + 1);
                    break;
                }
                states.push(state);
            }
            if cache.clear_count() != clears {
                // the states are not valid any more
                states.clear();
                previous = "";
                if clears > 100 {
                    return None;
                }
                continue;
            }
            if let Some(length) = dead_after {
                let start = &word.as_bytes()[..length];
                index = self.first_after(index..self.len(), |other| other.as_bytes().starts_with(start));
                previous = word;
                continue;
            }
            let end = dfa.next_eoi_state(&mut cache, states[word.len()]).ok()?;
            if end.is_match() {
                if condition(word) {
                    found.push(index);
                } else {
                    rejected += 1;
                }
                if found.len() > limit {
                    return Some(None);
                }
                if rejected > MAX_REJECTED {
                    return None;
                }
            }
            previous = word;
            index += 1;
        }
        Some(Some(found))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matching_words() {
        let list = WordList::new(vec!["so", "Haus", "Häuser", "Hof", "haus", "Haustür", "ä", "ö", "Hau"]);
        assert_eq!(list.get(0), "");
        assert_eq!(list.find("Hof").map(|index| list.get(index)), Some("Hof"));
        assert_eq!(list.find("Hofs"), None);
        for pattern in &[
            "H.*",
            "h(?:au|äu).*(?i)",
            ".*s.*",
            "",
            "[^H]*",
            "H.f|ö",
            r"(?=.{3}$)(?!\p{Lu}u)\p{L}+",
            r"Ha?+\w*?\b",
        ] {
            let regex = match pattern.strip_suffix("(?i)") {
                Some(pattern) => format!("^(?:{})$(?i)", pattern),
                None => format!("^(?:{})$", pattern),
            };
            let compiled = crate::utils::regex::Regex::new(regex.clone());
            let expected = list.filter(100, |word| compiled.is_match(word));
            assert_eq!(list.matching(&regex, 100, |word| compiled.is_match(word)), Some(expected), "{}", regex);
        }
        assert_eq!(list.matching("^(?:.*)$", 3, |_| true), Some(None));
    }
}
