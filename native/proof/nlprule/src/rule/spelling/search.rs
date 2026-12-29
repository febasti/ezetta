//! Finds similar words like `Speller` of [Morfologik](https://github.com/morfologik/morfologik-stemming) (BSD license),
//! with replacement pairs, equivalent characters and frequencies, and in the same order.

use crate::utils::{automaton::Node, dictionary::Dictionary};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// The length in characters up to which words are supported
const MAX_WORD_LENGTH: usize = 120;
const MAX_REPLACEMENT_LEVEL: usize = 6;
const MAX_REPLACED_WORDS: usize = 14;
/// The distance is multiplied with this, so that the frequency only decides between words with the same distance
const FREQUENCIES: i32 = 26;

/// The base letters of U+00C0 to U+024F and of U+1E00 to U+1EFF in lowercase, "." for letters without diacritic
const LATIN_BASES: &str = "aaaaaa.ceeeeiiii.nooooo..uuuuy..aaaaaa.ceeeeiiii.nooooo..uuuuy.yaaaaaaccccccccdd..eeeeeeeeeegggggggghh..iiiiiiiii...jjkk.llllll....nnnnnn...oooooo..rrrrrrsssssssstttt..uuuuuuuuuuuuwwyyyzzzzzz.................................oo.............uu............................aaiioouuuuuuuuuu.aaaa....ggkkoooo..j...gg..nnaa....aaaaeeeeiiiioooorrrruuuusstt..hh......aaeeooooooooyy............................";
const LATIN_ADDITIONAL_BASES: &str = "aabbbbbbccddddddddddeeeeeeeeeeffgghhhhhhhhhhiiiikkkkkkllllllllmmmmmmnnnnnnnnoooooooopppprrrrrrrrssssssssssttttttttuuuuuuuuuuvvvvwwwwwwwwwwxxxxyyzzzzzzhtwy......aaaaaaaaaaaaaaaaaaaaaaaaeeeeeeeeeeeeeeeeiiiioooooooooooooooooooooooouuuuuuuuuuuuuuyyyyyyyy......";

/// The lowercase letter without its diacritics
pub(crate) fn base_letter(char: char) -> char {
    let code = char as usize;
    let base = match code {
        0xc0..=0x24f => LATIN_BASES.as_bytes()[code - 0xc0],
        0x1e00..=0x1eff => LATIN_ADDITIONAL_BASES.as_bytes()[code - 0x1e00],
        _ => b'.',
    };
    if base != b'.' {
        return base as char;
    }
    match lowercase(char) {
        'ά' => 'α',
        'έ' => 'ε',
        'ή' => 'η',
        'ί' | 'ϊ' | 'ΐ' => 'ι',
        'ό' => 'ο',
        'ύ' | 'ϋ' | 'ΰ' => 'υ',
        'ώ' => 'ω',
        'ѐ' | 'ё' => 'е',
        'ѓ' => 'г',
        'ї' => 'і',
        'й' | 'ѝ' => 'и',
        'ќ' => 'к',
        'ў' => 'у',
        lower => lower,
    }
}

/// The position of a letter in KOI8-R
fn koi8(char: char) -> usize {
    const LETTERS: &str = "ёЁюабцдефгхийклмнопярстужвьызшэщчъЮАБЦДЕФГХИЙКЛМНОПЯРСТУЖВЬЫЗШЭЩЧЪ";
    if char.is_ascii() {
        char as usize
    } else {
        LETTERS.chars().position(|letter| letter == char).map_or(char as usize, |index| 0x80 + index)
    }
}

fn lowercase(char: char) -> char {
    char.to_lowercase().next().unwrap_or(char)
}

/// The properties of a dictionary which are relevant for the search, see its `.info` file
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(from = "OptionsSource", into = "OptionsSource")]
pub(crate) struct Options {
    source: OptionsSource,
    /// Characters which are the same as the key
    equivalent: HashMap<char, Vec<char>>,
    /// Replacement pairs by their result, if that is one or two characters
    to_one: HashMap<char, Vec<Vec<char>>>,
    to_two: HashMap<[char; 2], Vec<Vec<char>>>,
    /// All other replacement pairs
    to_many: Vec<(String, Vec<String>)>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "compile", serde(deny_unknown_fields))]
pub(crate) struct OptionsSource {
    pub(super) ignores_all_uppercase: bool,
    pub(super) ignores_camel_case: bool,
    pub(super) ignores_numbers: bool,
    pub(super) ignores_diacritics: bool,
    /// Whether the dictionary has the encoding KOI8-R, so that its words are in a different order
    #[serde(default)]
    is_koi8: bool,
    /// Pairs like "b v,v b"
    equivalent_chars: String,
    /// Pairs like "x ch,ch x"
    replacement_pairs: String,
}

impl From<Options> for OptionsSource {
    fn from(options: Options) -> Self {
        options.source
    }
}

impl From<OptionsSource> for Options {
    fn from(source: OptionsSource) -> Self {
        fn pairs(text: &str) -> impl Iterator<Item = (&str, &str)> {
            text.split(',').filter_map(|pair| {
                let mut parts = pair.split_whitespace();
                Some((parts.next()?, parts.next()?))
            })
        }

        let mut options = Options::default();
        for (from, to) in pairs(&source.equivalent_chars) {
            if let (Some(from), Some(to)) = (from.chars().next(), to.chars().next()) {
                options.equivalent.entry(from).or_default().push(to);
            }
        }
        for (from, to) in pairs(&source.replacement_pairs) {
            let from_chars = from.chars().collect();
            let to_chars: Vec<char> = to.chars().collect();
            match to_chars[..] {
                [char] => options.to_one.entry(char).or_default().push(from_chars),
                [first, second] => options.to_two.entry([first, second]).or_default().push(from_chars),
                _ => match options.to_many.iter_mut().find(|(other, _)| other == from) {
                    Some((_, replacements)) => replacements.push(to.to_string()),
                    None => options.to_many.push((from.to_string(), vec![to.to_string()])),
                },
            }
        }
        options.source = source;
        options
    }
}

impl std::ops::Deref for Options {
    type Target = OptionsSource;

    fn deref(&self) -> &OptionsSource {
        &self.source
    }
}

impl Options {
    /// The word with the longer replacements in all combinations, `getAllReplacements`
    fn replaced_words(&self, word: &str, from: usize, level: usize) -> Vec<String> {
        if level > MAX_REPLACEMENT_LEVEL {
            return vec![word.to_string()];
        }
        let first = self
            .to_many
            .iter()
            .filter_map(|(key, replacements)| Some((word.get(from..)?.find(key.as_str())? + from, key, replacements)))
            .min_by_key(|(index, key, _)| (*index, std::cmp::Reverse(key.len())));
        let (index, key, replacements) = match first {
            Some(first) => first,
            None => return vec![word.to_string()],
        };

        let end = index + key.len();
        let mut words = self.replaced_words(word, end, level + 1);
        for replacement in replacements {
            // the text is already replaced
            let mut occurrences = word.match_indices(replacement.as_str()).map(|(other, _)| other);
            let is_there = replacement.len() > key.len()
                && occurrences
                    .find(|other| other + replacement.len() > from)
                    .map_or(false, |other| other == index || other + replacement.len() == index + 1);
            if !is_there {
                let replaced = format!("{}{}{}", &word[..index], replacement, &word[end..]);
                words.extend(self.replaced_words(&replaced, index + replacement.len(), level + 1));
            }
        }
        words
    }
}

/// A similar word
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Candidate {
    pub(super) word: String,
    /// Distance and frequency, lower is better
    pub(super) weight: i32,
}

/// The weight of a word with this distance
pub(super) fn weight(distance: i32, frequency: u8) -> i32 {
    distance * FREQUENCIES + FREQUENCIES - 1 - frequency as i32
}

/// The words with at most `max_distance` changes, the best first.
///
/// `frequency` returns the frequency of a word, or `None` if it is not in the dictionary; it is called with the value of
/// the word.
pub(super) fn similar_words(
    words: &Dictionary,
    options: &Options,
    frequency: impl Fn(&[u8]) -> Option<u8>,
    word: &str,
    max_distance: usize,
) -> Vec<Candidate> {
    let length = word.chars().count();
    let root = match words.root() {
        Some(root) if (1..MAX_WORD_LENGTH).contains(&length) => root,
        _ => return Vec::new(),
    };
    let find = |word: &str| words.get(word).and_then(|value| frequency(&value));

    let mut found: Vec<Candidate> = Vec::new();
    let replaced_words =
        if length > 1 { options.replaced_words(word, 0, 0) } else { vec![word.to_string()] };
    for replaced in replaced_words.iter().filter(|_| length > 1) {
        let lower = replaced.to_lowercase();
        let mut casings = vec![replaced.clone()];
        if find(replaced).is_none() {
            casings = vec![lower.clone(), replaced.to_uppercase()];
            if lower.chars().count() > 1 {
                casings.push(crate::utils::apply_to_first(&lower, |first| first.to_uppercase().collect()));
            }
        }
        for casing in casings {
            if let Some(frequency) = find(&casing) {
                found.push(Candidate {
                    word: casing,
                    weight: weight(0, frequency),
                });
            }
        }
    }

    let mut search = Search {
        options,
        frequency: &frequency,
        max_distance: 0,
        table: Table::new(max_distance),
        word: Vec::new(),
        word_bases: Vec::new(),
        candidate: Vec::new(),
        candidate_base: ' ',
        found,
    };
    for (i, replaced) in replaced_words.iter().take(MAX_REPLACED_WORDS).enumerate() {
        search.word = replaced.chars().collect();
        search.word_bases = search.word.iter().map(|char| base_letter(*char)).collect();
        let length = search.word.len();
        if length < 4 && i > 0 {
            break;
        }
        search.max_distance = if length <= max_distance { length as i32 - 1 } else { max_distance as i32 };
        search.visit(root, 0, 0, 0, None);
    }

    let mut found = search.found;
    if options.is_koi8 {
        found.sort_by_cached_key(|candidate| (candidate.weight, candidate.word.chars().map(koi8).collect::<Vec<_>>()));
    } else {
        found.sort_by_key(|candidate| candidate.weight);
    }
    let mut seen = std::collections::HashSet::new();
    found.retain(|candidate| candidate.word != word && seen.insert(candidate.word.clone()));
    found
}

/// `HMatrix`: the distances of the starts of both words, only near the diagonal
struct Table {
    distances: Vec<i32>,
    max_distance: i32,
}

impl Table {
    const ROW_LENGTH: usize = MAX_WORD_LENGTH + 2;

    fn new(max_distance: usize) -> Self {
        let size = Self::ROW_LENGTH * (2 * max_distance + 3);
        let mut distances = vec![0; size];
        for i in 0..Self::ROW_LENGTH - max_distance - 1 {
            distances[i] = max_distance as i32 + 1;
            distances[size - i - 1] = max_distance as i32 + 1;
        }
        for i in 0..max_distance + 2 {
            distances[i * Self::ROW_LENGTH] = (max_distance + 1 - i) as i32;
            distances[(i + max_distance + 1) * Self::ROW_LENGTH + i] = i as i32;
        }
        Table {
            distances,
            max_distance: max_distance as i32,
        }
    }

    fn index(&self, i: i32, j: i32) -> usize {
        ((j - i + self.max_distance + 1) * Self::ROW_LENGTH as i32 + j) as usize
    }

    fn get(&self, i: i32, j: i32) -> i32 {
        self.distances[self.index(i, j)]
    }

    fn set(&mut self, i: i32, j: i32, distance: i32) {
        let index = self.index(i, j);
        self.distances[index] = distance;
    }
}

/// The last replacement by one character: the end of the replaced text, the text and the character
type LastReplacement = Option<(usize, Vec<char>, char)>;

struct Search<'a, F> {
    options: &'a Options,
    frequency: &'a F,
    max_distance: i32,
    table: Table,
    word: Vec<char>,
    word_bases: Vec<char>,
    /// The current path through the dictionary
    candidate: Vec<char>,
    /// The base letter of the last character of the path
    candidate_base: char,
    found: Vec<Candidate>,
}

impl<F: Fn(&[u8]) -> Option<u8>> Search<'_, F> {
    /// `findRepl`, `depth` is the row in the table and `index` the position in the word
    fn visit(&mut self, node: Node, depth: i32, index: usize, bytes: u32, last: LastReplacement) {
        // `bytes` are those of an incomplete character, most of the time there are none
        for (byte, target) in node {
            let target = match target {
                Some(target) if byte != 0 => target,
                _ => continue,
            };
            let bytes = bytes << 8 | byte as u32;
            match decode(bytes) {
                Some(char) => {
                    self.candidate.push(char);
                    if self.candidate.len() < MAX_WORD_LENGTH {
                        self.visit_char(target, depth, index, &last);
                    }
                    self.candidate.pop();
                }
                None => self.visit(target, depth, index, bytes, last.clone()),
            }
        }
    }

    fn visit_char(&mut self, node: Node, depth: i32, index: usize, last: &LastReplacement) {
        self.candidate_base = base_letter(self.candidate[self.candidate.len() - 1]);
        let word_length = self.word.len() as i32;
        let is_end = (word_length - 1 - index as i32).abs() <= self.max_distance;
        let frequency = if is_end {
            Dictionary::values(node).and_then(|values| (self.frequency)(&Dictionary::first(values)))
        } else {
            None
        };

        if let Some(length) = self.match_to_two(index, last) {
            if let Some(frequency) = frequency {
                let distance = self.table.get(depth - 1, depth - 1);
                self.add(distance, word_length - 1 - (index + length) as i32 + 2, frequency);
            }
            let previous = self.table.get(depth, depth);
            let distance = self.table.get(depth - 1, depth - 1);
            self.table.set(depth, depth, distance);
            self.visit(node, depth, index + length - 1, 0, last.clone());
            self.table.set(depth, depth, previous);
            self.restore_base();
        }

        if let Some(length) = self.match_to_one(index) {
            if let Some(frequency) = frequency {
                let distance = self.table.get(depth, depth);
                self.add(distance, word_length - (index + length) as i32, frequency);
            }
            let source = self.word[index..index + length].to_vec();
            let target = self.candidate[self.candidate.len() - 1];
            self.visit(node, depth, index + length, 0, Some((index + length, source, target)));
            self.restore_base();
        }

        if self.fill_row(depth, index) <= self.max_distance {
            if let Some(frequency) = frequency {
                let row = word_length - 1 - (index as i32 - depth);
                let distance = self.fill_cell(row, depth, word_length as usize - 1);
                self.add(distance, 0, frequency);
            }
            self.visit(node, depth + 1, index + 1, 0, last.clone());
        }
    }

    fn restore_base(&mut self) {
        self.candidate_base = base_letter(self.candidate[self.candidate.len() - 1]);
    }

    /// Adds the current path if it is similar enough, where `rest` characters of the word are left
    fn add(&mut self, distance: i32, rest: i32, frequency: u8) {
        if distance <= self.max_distance && distance + rest.abs() <= self.max_distance {
            self.found.push(Candidate {
                word: self.candidate.iter().collect(),
                weight: weight(distance + rest.abs(), frequency),
            });
        }
    }

    /// `cuted`: the lowest distance in the new row of the table
    fn fill_row(&mut self, depth: i32, index: usize) -> i32 {
        let offset = index as i32 - depth;
        let first = (depth - self.max_distance).max(0);
        let last = (self.word.len() as i32 - 1 - offset).min(depth + self.max_distance);
        let mut lowest = self.max_distance + 1;
        for i in first..=last {
            lowest = lowest.min(self.fill_cell(i, depth, (i + offset) as usize));
        }
        lowest
    }

    /// `ed`
    fn fill_cell(&mut self, i: i32, j: i32, index: usize) -> i32 {
        let last = self.candidate.len() - 1;
        let distance = if self.is_equal(index) {
            self.table.get(i, j)
        } else {
            let is_swapped = index > 0
                && last > 0
                && self.word[index] == self.candidate[last - 1]
                && self.word[index - 1] == self.candidate[last];
            let before = if is_swapped { self.table.get(i - 1, j - 1) } else { self.table.get(i, j) };
            1 + before.min(self.table.get(i + 1, j)).min(self.table.get(i, j + 1))
        };
        self.table.set(i + 1, j + 1, distance);
        distance
    }

    /// Whether a character of the word is the same as the last one of the path
    fn is_equal(&self, index: usize) -> bool {
        let (word_char, candidate_char) = (self.word[index], self.candidate[self.candidate.len() - 1]);
        word_char == candidate_char
            || (self.options.ignores_diacritics && self.word_bases[index] == self.candidate_base)
            || self.options.equivalent.get(&word_char).map_or(false, |chars| chars.contains(&candidate_char))
    }

    /// `matchAnyToOne`: the length of the text in the word which can be replaced with the last character
    fn match_to_one(&self, index: usize) -> Option<usize> {
        let sources = self.options.to_one.get(&self.candidate[self.candidate.len() - 1])?;
        let rest = self.word.get(index..)?;
        sources.iter().find(|source| rest.starts_with(source)).map(Vec::len)
    }

    /// `matchAnyToTwo`: the length of the text in the word which can be replaced with the last two characters
    fn match_to_two(&self, index: usize, last: &LastReplacement) -> Option<usize> {
        let count = self.candidate.len();
        if count < 2 || index == 0 {
            return None;
        }
        let target = [self.candidate[count - 2], self.candidate[count - 1]];
        let sources = self.options.to_two.get(&target)?;
        let rest = self.word.get(index - 1..)?;
        for source in sources {
            if source.len() == 2 && rest.starts_with(&target) {
                return None;
            }
            // not back to what was replaced just before
            let is_reversed = last.as_ref().map_or(false, |(end, last_source, last_target)| {
                index - 1 < *end && source[..] == [*last_target] && last_source[..] == target
            });
            if rest.starts_with(source) && !is_reversed {
                return Some(source.len());
            }
        }
        None
    }
}

/// The character with these bytes in UTF-8 if it is complete
fn decode(bytes: u32) -> Option<char> {
    if bytes < 0x80 {
        return Some(bytes as u8 as char);
    }
    let bytes = bytes.to_be_bytes();
    let start = bytes.iter().position(|byte| *byte != 0)?;
    std::str::from_utf8(&bytes[start..]).ok()?.chars().next()
}
