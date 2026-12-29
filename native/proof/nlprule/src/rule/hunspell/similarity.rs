//! Corrections which have many letter sequences in common with the wrong word. A port of `SuggestMgr::ngsuggest` of
//! [Hunspell](https://github.com/hunspell/hunspell) (LGPL 2.1 or later), without phonetic tables.

use super::{
    dictionary::{has, lower, Affix, Casing, Flag, HunspellDictionary, ONLY_UPPERCASE},
    suggestions::MAX_SUGGESTIONS,
};
use crate::utils::{automaton::Node, dictionary::Dictionary};
use std::{cmp::Reverse, collections::BinaryHeap};

/// Stems which are inflected
const MAX_STEMS: usize = 100;
/// Forms of one stem
const MAX_FORMS: usize = 100;
/// Forms which are compared in detail
const MAX_GUESSES: usize = 200;
const MAX_LENGTH_DIFFERENCE: usize = 4;
/// Longer words are too slow
const MAX_WORD_LENGTH: usize = 50;

/// The score of words which only differ in their casing
const SAME_LETTERS: i32 = 2000;
const TOO_DIFFERENT: i32 = -1000;

/// How sequences are counted
#[derive(Clone, Copy, PartialEq)]
enum Count {
    Common,
    /// Missing sequences reduce the number
    Weighted,
}

/// `ngram`: the number of sequences of up to `max_length` characters of the first word which are also in the second one
fn common_sequences(max_length: usize, first: &[char], second: &[char], kind: Count) -> i32 {
    if second.is_empty() {
        return 0;
    }
    let mut score = 0;
    for length in 1..=max_length {
        let mut count = 0;
        let last = first.len().checked_sub(length);
        for (i, part) in first.windows(length).enumerate() {
            if second.windows(length).any(|other| other == part) {
                count += 1;
            } else if kind == Count::Weighted {
                count -= 1;
                if i == 0 || Some(i) == last {
                    count -= 1;
                }
            }
        }
        score += count;
        if count < 2 && kind != Count::Weighted {
            break;
        }
    }
    let difference = (second.len() as i32 - first.len() as i32).abs();
    score - (difference - 2).max(0)
}

/// `leftcommonsubstring`
fn common_start(first: &[char], second: &[char]) -> i32 {
    match (first.first(), second.first()) {
        (Some(one), Some(other)) if one == other || *one == lower(*other) => {
            1 + first[1..].iter().zip(&second[1..]).take_while(|(one, other)| one == other).count() as i32
        }
        _ => 0,
    }
}

/// `lcslen`: the length of the longest common subsequence
fn common_length(first: &[char], second: &[char]) -> i32 {
    let mut row = vec![0; second.len() + 1];
    for char in first {
        let mut diagonal = 0;
        for (i, other) in second.iter().enumerate() {
            let above = row[i + 1];
            row[i + 1] = if char == other { diagonal + 1 } else { above.max(row[i]) };
            diagonal = above;
        }
    }
    row[second.len()]
}

/// `commoncharacterpositions`: whether any character is at the same position, and whether two are swapped
fn common_positions(first: &[char], second: &[char]) -> (bool, bool) {
    let differences: Vec<usize> = (0..first.len().min(second.len())).filter(|i| first[*i] != second[*i]).collect();
    let is_swap = match differences[..] {
        [one, other] => first.len() == second.len() && first[one] == second[other] && first[other] == second[one],
        _ => false,
    };
    (differences.len() < first.len().min(second.len()), is_swap)
}

/// For each character of a word the positions where it is, as bits
struct Positions([(char, u64); 256]);

impl Positions {
    fn new(word: &[char]) -> Self {
        let mut positions = Positions([('\0', 0); 256]);
        for (i, char) in word.iter().enumerate() {
            let index = positions.index(*char);
            positions.0[index].0 = *char;
            positions.0[index].1 |= 1 << i;
        }
        positions
    }

    fn index(&self, char: char) -> usize {
        let mut index = char as usize % self.0.len();
        while self.0[index].1 != 0 && self.0[index].0 != char {
            index = (index + 1) % self.0.len();
        }
        index
    }

    fn of(&self, char: char) -> u64 {
        self.0[self.index(char)].1
    }
}

/// What the start of a stem has in common with the word, as positions in the word
#[derive(Clone, Copy, Default)]
struct Common {
    length: usize,
    /// Where the last one, two or three characters start
    last: [u64; 3],
    /// Where any one, two or three characters start
    all: [u64; 3],
    /// See [common_start]
    start: i32,
}

impl Common {
    fn with(mut self, char: char, word: &[char], positions: &Positions) -> Self {
        let lower_char = lower(char);
        let single = positions.of(lower_char);
        self.last = [single, self.last[0] & single >> 1, self.last[1] & single >> 2];
        for (all, last) in self.all.iter_mut().zip(self.last) {
            *all |= last;
        }
        if self.start as usize == self.length {
            let is_same = word.get(self.length).map_or(false, |other| *other == char || (self.length == 0 && *other == lower_char));
            self.start += is_same as i32;
        }
        self.length += 1;
        self
    }

    /// The same as [common_sequences] with sequences of up to three characters
    fn score(&self, word_length: usize) -> i32 {
        let mut score = self.start - (self.length as i32 - word_length as i32 - 2).max(0);
        for all in self.all {
            let count = all.count_ones() as i32;
            score += count;
            if count < 2 {
                break;
            }
        }
        score
    }

    /// The highest score of stems which start like this
    fn max_score(&self, word_length: usize) -> i32 {
        let rest = (word_length + MAX_LENGTH_DIFFERENCE - self.length) as i32;
        let max_start = if self.start as usize == self.length { self.start + rest } else { self.start };
        self.all.iter().map(|all| all.count_ones() as i32 + rest).sum::<i32>() + max_start
    }
}

/// Finds the stems with the most common sequences
struct StemSearch<'s> {
    word: &'s [char],
    positions: Positions,
    /// Whether a stem with this class can be suggested, for each homonym
    is_possible: &'s dyn Fn(&str, &[u8]) -> Vec<usize>,
    path: Vec<u8>,
    /// Scores of the best stems, the worst one first
    best: BinaryHeap<Reverse<i32>>,
    stems: Vec<(String, usize, i32)>,
}

impl StemSearch<'_> {
    fn min_score(&self) -> i32 {
        match self.best.peek() {
            Some(Reverse(score)) if self.best.len() >= MAX_STEMS => *score,
            _ => i32::MIN,
        }
    }

    /// `bits` are those of an incomplete character, for which `missing` bytes are missing
    fn visit(&mut self, node: Node, common: Common, bits: u32, missing: u32) {
        for (byte, target) in node {
            let target = match target {
                Some(target) => target,
                None => continue,
            };
            if byte == 0 {
                self.add(target, &common);
                continue;
            }
            let (bits, missing) = match byte {
                0..=0x7f => (byte as u32, 0),
                0x80..=0xbf => (bits << 6 | (byte & 0x3f) as u32, missing - 1),
                0xc0..=0xdf => ((byte & 0x1f) as u32, 1),
                0xe0..=0xef => ((byte & 0x0f) as u32, 2),
                _ => ((byte & 0x07) as u32, 3),
            };
            let mut next = common;
            if missing == 0 {
                next = common.with(char::from_u32(bits).unwrap_or('\0'), self.word, &self.positions);
                let is_too_long = next.length > self.word.len() + MAX_LENGTH_DIFFERENCE;
                if is_too_long || next.max_score(self.word.len()) <= self.min_score() {
                    continue;
                }
            }
            self.path.push(byte);
            self.visit(target, next, bits, missing);
            self.path.pop();
        }
    }

    fn add(&mut self, values: Node, common: &Common) {
        let score = common.score(self.word.len());
        if common.length + MAX_LENGTH_DIFFERENCE < self.word.len() || score <= self.min_score() {
            return;
        }
        let stem = std::str::from_utf8(&self.path).expect("stems are valid UTF-8").to_string();
        for i in (self.is_possible)(&stem, &Dictionary::first(values)) {
            if score > self.min_score() {
                self.best.push(Reverse(score));
                if self.best.len() > MAX_STEMS {
                    self.best.pop();
                }
                self.stems.push((stem.clone(), i, score));
            }
        }
    }
}

impl HunspellDictionary {
    /// Adds similar words. `casing` is the one of the original word, which is in lowercase here.
    pub(super) fn add_similar_words(&self, word: &str, casing: Casing, found: &mut Vec<String>) {
        let settings = &self.settings;
        let word_chars: Vec<char> = word.chars().collect();
        if settings.max_similar_suggestions == 0 || word_chars.len() > MAX_WORD_LENGTH {
            return;
        }
        let guesses = self.similar_forms(word, &word_chars, casing);

        let old_count = found.len();
        let max_count = MAX_SUGGESTIONS.min(old_count + settings.max_similar_suggestions);
        let mut is_last = false;
        for (guess, score) in guesses {
            if found.len() >= max_count || (is_last && score <= 1000) {
                continue;
            }
            if score > 1000 {
                is_last = true;
            } else if score < -100 {
                is_last = true;
                if found.len() > old_count || settings.only_max_difference {
                    continue;
                }
            }
            let is_new = !found.iter().any(|other| guess.contains(other.as_str()));
            if is_new && (found.is_empty() || self.is_suggested_word(&guess)) {
                found.push(guess);
            }
        }
    }

    /// The most similar words with their scores, the best first
    fn similar_forms(&self, word: &str, word_chars: &[char], casing: Casing) -> Vec<(String, i32)> {
        let length = word_chars.len();
        let suffixes: Vec<_> = self.suffixes_of(word).into_iter().filter(|affix| affix.added.len() < word.len()).collect();
        let prefixes: Vec<_> = self.prefixes_of(word).into_iter().filter(|affix| affix.added.len() < word.len()).collect();

        // words with some wrong letters
        let mut threshold = 0;
        for offset in 1..4 {
            let mut changed = word_chars.to_vec();
            changed.iter_mut().skip(offset).step_by(4).for_each(|char| *char = '*');
            threshold += common_sequences(length, word_chars, &changed, Count::Common);
        }
        threshold = threshold / 3 - 1;

        let mut guesses: Vec<(String, i32)> = Vec::new();
        for (stem, flags) in self.similar_stems(word_chars, casing) {
            for form in self.forms(&stem, flags, &prefixes, &suffixes) {
                let form_chars: Vec<char> = form.chars().collect();
                let form_lower: Vec<char> = form_chars.iter().copied().map(lower).collect();
                let score = common_sequences(length, word_chars, &form_lower, Count::Common)
                    + common_start(word_chars, &form_chars);
                if score > threshold {
                    guesses.push((form, score));
                }
            }
        }
        guesses.sort_by_key(|(_, score)| Reverse(*score));
        guesses.truncate(MAX_GUESSES);

        let factor = self.settings.max_difference.map_or(1.0, |max| (10.0 - max as f64) / 5.0);
        for (guess, score) in &mut guesses {
            let guess: Vec<char> = guess.chars().map(lower).collect();
            let common = common_length(word_chars, &guess);
            if guess.len() == length && common as usize == length {
                *score += SAME_LETTERS;
                break;
            }
            let weighted = common_sequences(2, word_chars, &guess, Count::Weighted)
                + common_sequences(2, &guess, word_chars, Count::Weighted);
            let (has_common_position, is_swap) = common_positions(word_chars, &guess);
            *score = 2 * common - (length as i32 - guess.len() as i32).abs()
                + common_start(word_chars, &guess)
                + has_common_position as i32
                + if is_swap { 10 } else { 0 }
                + common_sequences(4, word_chars, &guess, Count::Common)
                + weighted
                + if (weighted as f64) < (length + guess.len()) as f64 * factor { TOO_DIFFERENT } else { 0 };
        }
        guesses.sort_by_key(|(_, score)| Reverse(*score));
        guesses
    }

    /// The stems with the most common sequences, in the order of the dictionary
    fn similar_stems(&self, word: &[char], casing: Casing) -> Vec<(String, &[Flag])> {
        let settings = &self.settings;
        let excluded = [settings.forbidden, ONLY_UPPERCASE, settings.not_suggested, settings.only_in_compound];
        let is_possible = |stem: &str, class: &[u8]| {
            let is_name = casing == Casing::Lower && Casing::of(stem) == Casing::Initial;
            let is_excluded = |flags: &[Flag]| is_name || excluded.iter().any(|flag| has(flags, *flag));
            self.class(class).iter().enumerate().filter(|(_, flags)| !is_excluded(flags)).map(|(i, _)| i).collect()
        };
        let mut search = StemSearch {
            word,
            positions: Positions::new(word),
            is_possible: &is_possible,
            path: Vec::new(),
            best: BinaryHeap::new(),
            stems: Vec::new(),
        };
        if let Some(root) = self.stems().root() {
            search.visit(root, Common::default(), 0, 0);
        }
        let mut stems = search.stems;
        stems.sort_by_key(|(_, _, score)| Reverse(*score));
        stems.truncate(MAX_STEMS);
        stems.into_iter().map(|(stem, i, _)| {
            let flags = self.homonyms(&stem)[i].as_slice();
            (stem, flags)
        })
        .collect()
    }

    /// `expand_rootword`: the forms of a stem with affixes which the wrong word also has
    fn forms(&self, stem: &str, flags: &[Flag], prefixes: &[&Affix], suffixes: &[&Affix]) -> Vec<String> {
        let settings = &self.settings;
        let is_possible = |affix: &&&Affix| {
            let excluded = [settings.needs_affix, settings.circumfix, settings.only_in_compound];
            has(flags, affix.flag) && !excluded.iter().any(|flag| has(&affix.flags, *flag))
        };
        let mut forms = Vec::new();
        if !has(flags, settings.needs_affix) && !has(flags, settings.only_in_compound) {
            forms.push(stem.to_string());
        }
        let mut crossed = Vec::new();
        for suffix in suffixes.iter().filter(is_possible) {
            if let Some(form) = suffix.add_suffix(stem) {
                if suffix.is_crossed {
                    crossed.push(form.clone());
                }
                forms.push(form);
            }
        }
        for form in crossed {
            let fitting = prefixes.iter().filter(|prefix| prefix.is_crossed && has(flags, prefix.flag));
            forms.extend(fitting.filter_map(|prefix| prefix.add_prefix(&form)));
        }
        forms.extend(prefixes.iter().filter(is_possible).filter_map(|prefix| prefix.add_prefix(stem)));
        forms.truncate(MAX_FORMS);
        forms
    }
}
