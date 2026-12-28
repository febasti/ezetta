//! The corrections of [Hunspell](https://github.com/hunspell/hunspell) with a single change, in the same order. A port
//! of `SuggestMgr::suggest` (LGPL 2.1 or later). The words which are similar by their n-grams are not ported.

use crate::utils::{automaton::Node, dictionary::Dictionary};
use serde::{Deserialize, Serialize};

const MAX_SUGGESTIONS: usize = 15;
const MAX_CHAR_DISTANCE: usize = 4;

/// The settings of the `.aff` file which are relevant for corrections
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "compile", serde(deny_unknown_fields))]
pub(super) struct Hunspell {
    /// `TRY`, the characters which are inserted
    try_chars: Vec<char>,
    /// `KEY`, neighbouring keys of the keyboard, separated by "|"
    keyboard: Vec<char>,
    /// `MAP`, characters which are often confused
    related: Vec<Vec<char>>,
    /// `REP`, frequent mistakes
    replacements: Vec<(String, String)>,
}

struct Suggestions<'a, F> {
    is_correct: &'a F,
    found: Vec<String>,
}

impl<F: Fn(&str) -> bool> Suggestions<'_, F> {
    fn test(&mut self, candidate: String) {
        if self.found.len() < MAX_SUGGESTIONS && !self.found.contains(&candidate) && (self.is_correct)(&candidate) {
            self.found.push(candidate);
        }
    }

    fn test_chars(&mut self, candidate: &[char]) {
        self.test(candidate.iter().collect());
    }
}

impl Hunspell {
    /// The corrections of a word. `words` has to contain at least all words for which `is_correct` is true.
    pub(super) fn suggest(&self, word: &str, words: &Dictionary, is_correct: impl Fn(&str) -> bool) -> Vec<String> {
        let mut suggestions = Suggestions {
            is_correct: &is_correct,
            found: Vec::new(),
        };
        let lower = word.to_lowercase();
        self.collect(word, words, &mut suggestions);
        if lower != word {
            self.collect(&lower, words, &mut suggestions);
        }
        suggestions.found
    }

    fn collect(&self, word: &str, words: &Dictionary, suggestions: &mut Suggestions<impl Fn(&str) -> bool>) {
        let mut chars: Vec<char> = word.chars().collect();
        let length = chars.len();
        suggestions.test(word.to_uppercase());

        for (from, to) in &self.replacements {
            for (index, _) in word.match_indices(from.as_str()) {
                suggestions.test(format!("{}{}{}", &word[..index], to, &word[index + from.len()..]));
            }
        }
        if let Some(root) = words.root() {
            self.related_words(root, &chars, &mut String::new(), suggestions);
        }
        for i in 1..length {
            chars.swap(i - 1, i);
            suggestions.test_chars(&chars);
            chars.swap(i - 1, i);
        }
        // two swaps in short words: ahev -> have, owudl -> would
        if length == 4 || length == 5 {
            let mut swapped = chars.clone();
            swapped.swap(0, 1);
            swapped.swap(length - 2, length - 1);
            suggestions.test_chars(&swapped);
            if length == 5 {
                swapped = chars.clone();
                swapped.swap(1, 2);
                swapped.swap(3, 4);
                suggestions.test_chars(&swapped);
            }
        }
        for first in 0..length {
            for second in 0..length {
                let distance = if first > second { first - second } else { second - first };
                if (2..=MAX_CHAR_DISTANCE).contains(&distance) {
                    chars.swap(first, second);
                    suggestions.test_chars(&chars);
                    chars.swap(first, second);
                }
            }
        }
        self.neighbouring_keys(&mut chars, suggestions);
        for i in (0..length).rev().filter(|_| length > 1) {
            let removed = chars.remove(i);
            suggestions.test_chars(&chars);
            chars.insert(i, removed);
        }
        for inserted in &self.try_chars {
            for i in (0..=length).rev() {
                chars.insert(i, *inserted);
                suggestions.test_chars(&chars);
                chars.remove(i);
            }
        }
        for from in 0..length {
            for to in from + 2..length.min(from + MAX_CHAR_DISTANCE) {
                let mut moved = chars.clone();
                moved[from..=to].rotate_left(1);
                suggestions.test_chars(&moved);
            }
        }
        for from in (0..length).rev() {
            for distance in (2..MAX_CHAR_DISTANCE).filter(|distance| *distance <= from) {
                let mut moved = chars.clone();
                moved[from - distance..=from].rotate_right(1);
                suggestions.test_chars(&moved);
            }
        }
        for replacement in &self.try_chars {
            for i in (0..length).rev() {
                let original = std::mem::replace(&mut chars[i], *replacement);
                suggestions.test_chars(&chars);
                chars[i] = original;
            }
        }
        self.without_doubled_pair(&chars, suggestions);
    }

    /// `map_related`: all combinations of related characters, only along the words of the dictionary
    fn related_words(
        &self,
        node: Node,
        rest: &[char],
        start: &mut String,
        suggestions: &mut Suggestions<impl Fn(&str) -> bool>,
    ) {
        let (char, rest) = match rest.split_first() {
            Some((char, rest)) => (*char, rest),
            None => return suggestions.test(start.clone()),
        };
        let mut related: Vec<char> =
            self.related.iter().filter(|chars| chars.contains(&char)).flatten().copied().collect();
        if related.is_empty() {
            related.push(char);
        }
        for other in related {
            let length = start.len();
            start.push(other);
            if let Some(next) = node.follow(start[length..].as_bytes()) {
                self.related_words(next, rest, start, suggestions);
            }
            start.truncate(length);
        }
    }

    /// `badcharkey`
    fn neighbouring_keys(&self, chars: &mut [char], suggestions: &mut Suggestions<impl Fn(&str) -> bool>) {
        for i in 0..chars.len() {
            let original = chars[i];
            chars[i] = original.to_uppercase().next().unwrap_or(original);
            if chars[i] != original {
                suggestions.test_chars(chars);
            }
            for (key, _) in self.keyboard.iter().enumerate().filter(|(_, char)| **char == original) {
                let neighbours = [key.checked_sub(1), Some(key + 1)];
                for neighbour in neighbours.iter().flatten().filter_map(|key| self.keyboard.get(*key)) {
                    if *neighbour != '|' {
                        chars[i] = *neighbour;
                        suggestions.test_chars(chars);
                    }
                }
            }
            chars[i] = original;
        }
    }

    /// `doubletwochars`: vacacation -> vacation
    fn without_doubled_pair(&self, chars: &[char], suggestions: &mut Suggestions<impl Fn(&str) -> bool>) {
        let mut repeated = 0;
        for i in 2..chars.len() {
            if chars[i] != chars[i - 2] {
                repeated = 0;
                continue;
            }
            repeated += 1;
            if repeated == 3 || (repeated == 2 && i >= 4) {
                let mut shorter = chars.to_vec();
                shorter.drain(i - 1..=i);
                suggestions.test_chars(&shorter);
                repeated = 0;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn suggest(word: &str) -> Vec<String> {
        let hunspell = Hunspell {
            try_chars: "aeiou".chars().collect(),
            keyboard: "qwerty|asdf".chars().collect(),
            related: vec![vec!['e', 'é']],
            replacements: vec![("andén".to_string(), "plataforma".to_string())],
        };
        let correct = ["café", "casa", "caso", "plataforma", "vacacion"];
        let words = Dictionary::new(correct.iter().map(|word| (word.to_string(), vec![1])));
        hunspell.suggest(word, &words, |word| correct.contains(&word))
    }

    #[test]
    fn corrections_with_one_change() {
        assert_eq!(suggest("cafe"), ["café"]);
        assert_eq!(suggest("andén"), ["plataforma"]);
        assert_eq!(suggest("csaa"), ["casa"]);
        assert_eq!(suggest("Casx"), ["casa", "caso"]);
        assert_eq!(suggest("vacacacion"), ["vacacion"]);
        assert!(suggest("xyz").is_empty());
    }
}
