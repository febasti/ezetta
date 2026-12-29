//! The spell checker of the languages for which LanguageTool uses Hunspell. A port of `HunspellRule` and of
//! `SpellingCheckRule` of [LanguageTool](https://languagetool.org) (LGPL 2.1 or later), with an own implementation of
//! Hunspell, whose dictionaries are converted by `build/hunspell_dictionaries.py`.

mod compounds;
mod dictionary;
mod similarity;
mod suggestions;

use crate::{
    builtins::{is_email, is_spelling_ignored_token, is_url},
    types::*,
    utils::{dictionary::Dictionary, regex::Regex},
};
use dictionary::HunspellDictionary;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;

const SOFT_HYPHEN: char = '\u{ad}';
const MAX_WORD_LENGTH: usize = 200;
const MAX_TOKENS_IN_PHRASE: usize = 12;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct HunspellRule {
    id: String,
    dictionary: HunspellDictionary,
    /// Finds the words in a sentence
    words: Regex,
    /// Finds letters of the script of the language
    letters: Regex,
    /// Marks which are not relevant for the spelling
    removed_chars: String,
    /// Words and phrases which are accepted exactly as written
    ignored: Dictionary,
    prohibited: Dictionary,
}

/// `hunspell.json` in the build directory
#[cfg(feature = "compile")]
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Source {
    id: String,
    is_latin: bool,
    word_chars: String,
    removed_chars: String,
    ignored: Vec<String>,
    prohibited: Vec<String>,
    dictionary: HunspellDictionary,
}

#[cfg(feature = "compile")]
impl HunspellRule {
    /// Creates the rule from `hunspell.json` and the lines of `hunspell.txt`: a stem, a tab and the number of its flags,
    /// in ascending order.
    pub(crate) fn from_files(json: &str, stems: &str) -> Result<Self, serde_json::Error> {
        let mut source: Source = serde_json::from_str(json)?;
        let stems = stems.lines().filter_map(|line| line.split_once('\t'));
        source.dictionary.set_stems(stems.map(|(stem, class)| (stem, class.parse().expect("classes are numbers"))));
        let set = |words: Vec<String>| Dictionary::new(words.into_iter().map(|word| (word, vec![1])));
        let word_chars: String = source.word_chars.chars().map(|char| format!(r"\x{{{:x}}}", char as u32)).collect();
        Ok(HunspellRule {
            id: source.id,
            dictionary: source.dictionary,
            words: Regex::new(format!(r"[\p{{L}}\x{{ad}}{}]+", word_chars)),
            letters: Regex::new(if source.is_latin { r"\p{Latin}" } else { r"\p{L}" }.to_string()),
            removed_chars: format!("{}{}", source.removed_chars, SOFT_HYPHEN),
            ignored: set(source.ignored),
            prohibited: set(source.prohibited),
        })
    }
}

/// A word of the sentence, which can have other borders than the tokens
struct Word<'t> {
    text: &'t str,
    start: Position,
    /// Whether there is only one character between the previous word and this one
    is_adjacent: bool,
}

struct Match {
    start: Position,
    end: Position,
    replacements: Vec<String>,
}

impl HunspellRule {
    pub(crate) fn id(&self) -> &str {
        &self.id
    }

    /// `ignoreWord`
    fn is_ignored(&self, word: &str) -> bool {
        if word.chars().count() > MAX_WORD_LENGTH || self.letters.find_at(word, 0).is_none() {
            return true;
        }
        self.ignored.contains_key(word) || self.ignored.contains_key(without_dot(word))
    }

    fn is_prohibited(&self, word: &str) -> bool {
        self.prohibited.contains_key(without_dot(word))
    }

    fn without_marks<'w>(&self, word: &'w str) -> Cow<'w, str> {
        if word.contains(|char| self.removed_chars.contains(char)) {
            word.chars().filter(|char| !self.removed_chars.contains(*char)).collect::<String>().into()
        } else {
            word.into()
        }
    }

    pub(crate) fn is_misspelled(&self, word: &str) -> bool {
        let word = &*self.without_marks(word);
        let is_symbol = word.chars().count() == 1 && !word.chars().all(char::is_alphabetic);
        let is_wrong = !is_symbol && word != "--" && !self.is_ignored(word) && !self.dictionary.spell(word);
        is_wrong || self.is_prohibited(word)
    }

    /// `calcSuggestions`
    fn suggest(&self, word: &str) -> Vec<String> {
        let word = &*self.without_marks(word);
        let clean = without_dot(word);
        let mut found = self.dictionary.suggest(clean);
        if clean.len() < word.len() {
            // LanguageTool mixes both lists
            let mut index = 1;
            for text in self.dictionary.suggest(word) {
                if !found.contains(&text) {
                    let shorter = text.char_indices().next_back().map_or("", |(end, _)| &text[..end]);
                    found.insert(index.min(found.len()), shorter.to_string());
                    index += 2;
                }
            }
        }
        let mut result: Vec<String> = Vec::new();
        for text in found {
            if !self.prohibited.contains_key(&text) && !result.contains(&text) {
                result.push(text);
            }
        }
        result
    }

    /// The text of the sentence with spaces instead of the words which are not checked
    fn checked_text(&self, sentence: &Sentence) -> String {
        let tokens = sentence.tokens();
        let mut is_accepted: Vec<bool> = tokens
            .iter()
            .map(|token| {
                let word = token.word().as_str();
                is_spelling_ignored_token(token) || is_url(word) || is_email(word)
            })
            .collect();
        for start in 0..tokens.len() {
            let mut phrase = String::new();
            for (i, token) in tokens.iter().enumerate().skip(start).take(MAX_TOKENS_IN_PHRASE) {
                if i > start && token.has_space_before() {
                    phrase.push(' ');
                }
                phrase.push_str(token.word().as_str());
                if i > start && self.ignored.contains_key(&phrase) {
                    is_accepted[start..=i].iter_mut().for_each(|is_accepted| *is_accepted = true);
                }
            }
        }

        let offset = sentence.span().start().byte;
        let mut text = sentence.text().to_string();
        let accepted = tokens.iter().zip(is_accepted).filter(|(_, is_accepted)| *is_accepted);
        for (token, _) in accepted.collect::<Vec<_>>().into_iter().rev() {
            let range = token.span().start().byte - offset..token.span().end().byte - offset;
            if text.get(range.clone()).is_some() {
                // the same number of bytes, the positions are calculated with the original text
                let spaces = " ".repeat(range.len());
                text.replace_range(range, &spaces);
            }
        }
        text
    }

    /// The mistakes in a sentence
    pub(crate) fn apply(&self, sentence: &Sentence) -> Vec<Suggestion> {
        let checked_text = self.checked_text(sentence);
        let mut words: Vec<Word> = Vec::new();
        let mut position = sentence.span().start();
        let mut index = 0;
        for found in self.words.find_iter(&checked_text) {
            let between = &sentence.text()[index..found.start()];
            position.byte += between.len();
            position.char += between.chars().count();
            words.push(Word {
                text: found.as_str(),
                start: position,
                is_adjacent: index > 0 && between.chars().count() == 1,
            });
            position.byte += found.as_str().len();
            position.char += found.as_str().chars().count();
            index = found.end();
        }

        // only the first one of overlapping matches is shown
        let is_free =
            |matches: &[Match], start: Position| matches.last().map_or(true, |last| last.end.byte <= start.byte);
        let mut matches: Vec<Match> = Vec::new();
        let mut previous_start = None;
        for (i, word) in words.iter().enumerate() {
            let text = word.text;
            if (self.is_ignored(&self.without_marks(text)) && !self.is_prohibited(text)) || !self.is_misspelled(text) {
                previous_start = Some(word.start);
                continue;
            }
            let mut clean = without_dot(text);
            let mut start = word.start;
            if let Some(rest) = clean.strip_prefix('-') {
                if !self.is_misspelled(rest) || rest.chars().all(|char| char == '-') {
                    continue;
                }
                clean = rest;
                start = after(start, "-");
            }
            let end = after(start, clean);
            let previous = if word.is_adjacent { words.get(i.wrapping_sub(1)) } else { None };
            if let (Some(previous), Some(previous_start)) = (previous, previous_start) {
                for replacement in self.other_splits(previous.text, text) {
                    // instead of the mistake in the previous word
                    if matches.last().map_or(false, |last| last.start == previous_start) {
                        matches.pop();
                    }
                    if is_free(&matches, previous_start) {
                        matches.push(Match { start: previous_start, end, replacements: vec![replacement] });
                    }
                }
            }
            if is_free(&matches, start) {
                let word = if start.byte > word.start.byte { &text[1..] } else { text };
                matches.push(Match { start, end, replacements: self.suggest(word) });
            }
            previous_start = Some(start);
        }

        let message = "Possible spelling mistake found.";
        matches
            .into_iter()
            .map(|found| {
                let span = Span::from_positions(found.start, found.end);
                Suggestion::new(self.id.clone(), message.to_string(), span, found.replacements)
            })
            .collect()
    }

    /// Correct words if the space is at another place, like "thank you" for "thanky ou" and "than kyou"
    fn other_splits(&self, previous: &str, word: &str) -> Vec<String> {
        let mut splits = Vec::new();
        let mut add = |first: &str, second: &str| {
            let second = without_dot(second);
            if !self.is_misspelled(first) && !self.is_misspelled(second) {
                splits.push(format!("{} {}", first, second).trim().to_string());
            }
        };
        if let Some((index, _)) = previous.char_indices().next_back() {
            add(&previous[..index], &[&previous[index..], word].concat());
        }
        if let Some(char) = word.chars().next() {
            add(&[previous, &word[..char.len_utf8()]].concat(), &word[char.len_utf8()..]);
        }
        splits
    }
}

fn without_dot(word: &str) -> &str {
    word.strip_suffix('.').unwrap_or(word)
}

fn after(start: Position, text: &str) -> Position {
    Position {
        byte: start.byte + text.len(),
        char: start.char + text.chars().count(),
    }
}

#[cfg(all(test, feature = "compile"))]
mod tests;
