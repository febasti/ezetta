//! The spell checker of the languages for which LanguageTool uses `MorfologikSpellerRule`. A port of that rule, of
//! `SpellingCheckRule`, `MorfologikSpeller` and `MorfologikMultiSpeller` of [LanguageTool](https://languagetool.org)
//! (LGPL 2.1 or later).
//!
//! The words and settings are written by `build/spelling.py`. Languages without them use the older speller in `builtins`.

mod dutch;
mod hunspell;
mod languages;
mod search;

use crate::{
    builtins::{is_email, is_spelling_ignored_token, is_url, uppercase_first_char},
    rule::synthesizer::Synthesizer,
    tokenizer::{dutch::with_plain_apostrophe, tag::Tagger},
    types::*,
    utils::{dictionary::Dictionary, regex::Regex},
};
use hunspell::Hunspell;
use once_cell::sync::Lazy;
use search::{Candidate, Options};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// Words which are used more often are not split into other words
const MAX_FREQUENCY_FOR_SPLITTING: u8 = 21;
const MAX_WORD_LENGTH: usize = 200;
/// Longer words are too slow
const MAX_LENGTH_FOR_SUGGESTIONS: usize = 50;
const MAX_TOKENS_IN_PHRASE: usize = 12;

/// The value of a word has one byte for each variant of the language: the frequency plus one if it is in the binary
/// dictionary, and these flags.
const FREQUENCY: u8 = 0x1f;
/// Always set, so that no byte is zero
const FILLER: u8 = 0x20;
/// In a plain list of words which are also used for suggestions
const PLAIN: u8 = 0x40;
/// In a list of words which are accepted, exactly as written
const IGNORED: u8 = 0x80;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "compile", serde(deny_unknown_fields))]
struct VariantSettings {
    id: String,
    options: Options,
    /// For the dictionaries of Hunspell, whose corrections are preferred to those of Morfologik
    #[serde(default)]
    hunspell: Option<Hunspell>,
}

/// The words of a language and which mistakes are likely
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Spelling {
    language: String,
    /// The settings of the variants in the same order as in [crate::rules::Rules], or one for a language without them
    variants: Vec<VariantSettings>,
    #[serde(skip)]
    variant: usize,
    /// Whether words which are known to the tagger are correct
    accepts_tagged: bool,
    /// Whether the words of ignored phrases are correct next to each other
    accepts_phrases: bool,
    words: Dictionary,
    prohibited: Dictionary,
    /// Correct words which are never suggested
    not_suggested: Dictionary,
    abbreviations: Dictionary,
    /// Prefixes after which a hyphen can be missing
    prefixes: Vec<String>,
    /// For each variant, words of the others with the word which is used instead
    dialects: Vec<Dictionary>,
    /// Corrections of words, separated by tabs. The first character of the word is "=" if there are no other ones, "+"
    /// if they are before the other ones, and "~" if this is also so for other casings of the word
    corrections: Dictionary,
    /// The parts of Dutch compounds, which are not in `words`
    compound_parts: Dictionary,
}

/// `spelling.json` in the build directory
#[cfg(feature = "compile")]
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Source {
    language: String,
    variants: Vec<VariantSettings>,
    accepts_tagged: bool,
    accepts_phrases: bool,
    prohibited: Vec<String>,
    #[serde(default)]
    not_suggested: Vec<String>,
    #[serde(default)]
    abbreviations: Vec<String>,
    #[serde(default)]
    prefixes: Vec<String>,
    #[serde(default)]
    dialects: Vec<Vec<(String, String)>>,
    #[serde(default)]
    corrections: Vec<(String, String)>,
    #[serde(default)]
    compound_parts: Vec<(String, String)>,
}

#[cfg(feature = "compile")]
impl Spelling {
    /// Creates the spell checker from `spelling.json` and the lines of `spelling.txt`: a word, a tab and for each variant
    /// two hexadecimal digits with its value, in ascending order.
    pub(crate) fn from_files(json: &str, words: &str) -> Result<Self, serde_json::Error> {
        let source: Source = serde_json::from_str(json)?;
        let set = |words: Vec<String>| Dictionary::new(words.into_iter().map(|word| (word, vec![1])));
        let entries = words.lines().filter_map(|line| {
            let (word, values) = line.split_once('\t')?;
            let values = values.as_bytes().chunks(2).map(|digits| {
                let digits = std::str::from_utf8(digits).ok()?;
                Some(u8::from_str_radix(digits, 16).ok()? | FILLER)
            });
            Some((word, values.collect::<Option<Vec<_>>>()?))
        });
        let entries: Vec<_> = entries.collect();
        let texts = |pairs: Vec<(String, String)>| {
            Dictionary::new(pairs.into_iter().map(|(wrong, correct)| (wrong, correct.into_bytes())))
        };
        Ok(Spelling {
            language: source.language,
            variants: source.variants,
            variant: 0,
            accepts_tagged: source.accepts_tagged,
            accepts_phrases: source.accepts_phrases,
            words: Dictionary::from_sorted(entries.into_iter()),
            prohibited: set(source.prohibited),
            not_suggested: set(source.not_suggested),
            abbreviations: set(source.abbreviations),
            prefixes: source.prefixes,
            dialects: source.dialects.into_iter().map(texts).collect(),
            corrections: texts(source.corrections),
            compound_parts: dutch::parts(&source.compound_parts),
        })
    }
}

/// A correction. Those which are not found by their distance have no weight.
#[derive(Debug, Clone, PartialEq)]
struct Replacement {
    text: String,
    weight: Option<i32>,
}

impl Replacement {
    fn new(text: impl Into<String>) -> Self {
        Replacement {
            text: text.into(),
            weight: None,
        }
    }
}

/// A match before it is converted to a [Suggestion]
#[derive(Debug)]
struct Match {
    start: Position,
    end: Position,
    is_dialect: bool,
    message: String,
    replacements: Vec<String>,
}

impl Spelling {
    /// Sets the variant of the language by its index
    pub(crate) fn set_variant(&mut self, variant: usize) {
        self.variant = variant.min(self.variants.len() - 1);
    }

    pub(crate) fn id(&self) -> &str {
        &self.variants[self.variant].id
    }

    pub(crate) fn language(&self) -> &str {
        &self.language
    }

    fn options(&self) -> &Options {
        &self.variants[self.variant].options
    }

    fn value(&self, word: &str) -> u8 {
        self.words.get(word).map_or(0, |value| value[self.variant])
    }

    /// Whether the word is in a dictionary exactly like this
    fn contains(&self, word: &str) -> bool {
        self.value(word) & (FREQUENCY | PLAIN) != 0
    }

    /// From 0 to 25
    fn frequency(&self, word: &str) -> u8 {
        let find = |word: &str| (self.value(word) & FREQUENCY).saturating_sub(1);
        match find(word) {
            0 => find(&word.to_lowercase()),
            frequency => frequency,
        }
    }

    pub(crate) fn is_misspelled(&self, word: &str) -> bool {
        let options = self.options();
        if self.language == "uk" && word.ends_with('-') {
            return !word.starts_with('-');
        }
        if let Some(plain) = Some(word).filter(|_| self.language == "nl").and_then(with_plain_apostrophe) {
            return self.is_misspelled(&plain);
        }
        let is_single_symbol = word.chars().count() == 1 && !word.chars().all(char::is_alphabetic);
        let is_accepted = word.is_empty()
            || word == "LanguageTool"
            || word == "LanguageTooler"
            || is_single_symbol
            || (options.ignores_numbers && word.chars().any(char::is_numeric))
            || (options.ignores_camel_case && is_camel_case(word))
            || (options.ignores_all_uppercase && is_all_uppercase(word))
            || self.contains(word);
        if is_accepted {
            return false;
        }
        let lower = word.to_lowercase();
        let is_other_casing = !is_mixed_case(word)
            && (self.contains(&lower) || (is_all_uppercase(word) && self.contains(&capitalize(&lower))));
        // `setCheckCompound`
        let is_compound = self.language == "en"
            && word.contains('-')
            && word.split('-').all(|part| part.is_empty() || !self.is_misspelled(part));
        !is_other_casing && !is_compound
    }

    pub(crate) fn is_prohibited(&self, word: &str) -> bool {
        self.prohibited.contains_key(word)
    }

    fn is_ignored(&self, word: &str) -> bool {
        let contains = |word: &str| self.value(word) & IGNORED != 0;
        contains(word) || (!is_mixed_case(word) && contains(&word.to_lowercase()))
    }

    /// `ignoreWord`
    fn can_ignore(&self, word: &str) -> bool {
        let has_other_script = matches!(self.language.as_str(), "be" | "el" | "ru" | "uk");
        let has_letter = word.chars().any(|char| is_latin(char) || (has_other_script && char.is_alphabetic()));
        let is_short = matches!(self.language.as_str(), "en" | "ga") && word.chars().count() <= 1;
        if is_short || word.chars().count() > MAX_WORD_LENGTH || !has_letter {
            return true;
        }
        match word.strip_suffix('.') {
            Some(without_dot) if self.value(word) & IGNORED == 0 => self.is_ignored(without_dot),
            _ => self.is_ignored(word),
        }
    }

    /// Correct words with one change, also if the word is correct, `findSimilarWords`
    pub(crate) fn similar_words(&self, word: &str) -> Vec<String> {
        let frequency = |value: &[u8]| (value[self.variant] & FREQUENCY).checked_sub(1);
        let found = search::similar_words(&self.words, self.options(), frequency, word, 1);
        found.into_iter().map(|candidate| candidate.word).collect()
    }

    /// The best words with one change, `getSuggestions` of `MorfologikMultiSpeller`
    pub(crate) fn close_words(&self, word: &str) -> Vec<String> {
        self.weighted(word, 1).into_iter().map(|candidate| candidate.word).collect()
    }

    /// The corrections of a word on its own, `getSpellingSuggestions`
    pub(crate) fn corrections(&self, word: &str, tagger: &Tagger) -> Vec<String> {
        if self.is_misspelled(word) && !self.can_ignore(word) {
            self.suggest(word, tagger)
        } else {
            Vec::new()
        }
    }

    /// Splits the word into two correct ones, `replaceRunOnWordCandidates`
    fn split(&self, word: &str, contains: impl Fn(&str) -> bool) -> Vec<Candidate> {
        let mut candidates = Vec::new();
        for (index, _) in word.char_indices().skip(1) {
            let (start, end) = word.split_at(index);
            let is_end = contains(end) || (is_capitalized(end) && contains(&end.to_lowercase()));
            let is_start =
                || contains(start) || (start.starts_with(char::is_uppercase) && contains(&start.to_lowercase()));
            if is_end && is_start() {
                candidates.push(Candidate {
                    word: format!("{} {}", start, end),
                    weight: search::weight(1, 0),
                });
            }
        }
        candidates
    }

    /// The most similar words, the best first, `getWeightedSuggestionsFromDefaultDicts`
    fn weighted(&self, word: &str, max_distance: usize) -> Vec<Candidate> {
        if let Some(plain) = Some(word).filter(|_| self.language == "nl").and_then(with_plain_apostrophe) {
            return self.weighted(&plain, max_distance);
        }
        let mut similar = Vec::new();
        if word.chars().count() < MAX_LENGTH_FOR_SUGGESTIONS {
            let frequency = |value: &[u8]| {
                let value = value[self.variant];
                (value & FREQUENCY).checked_sub(1).or(if value & PLAIN != 0 { Some(0) } else { None })
            };
            similar = search::similar_words(&self.words, self.options(), frequency, word, max_distance);
        }

        // first the binary dictionary, then the plain lists
        let mut result: Vec<Candidate> = Vec::new();
        let mut seen = HashSet::new();
        for flags in [FREQUENCY, PLAIN] {
            let contains = |word: &str| self.value(word) & flags != 0;
            // there are no corrections for a correct word
            if contains(word) {
                continue;
            }
            let mut found: Vec<_> = similar.iter().filter(|candidate| contains(&candidate.word)).cloned().collect();
            // the dictionary of Dutch has "runon-words=false"
            if self.language != "nl" {
                found.extend(self.split(word, contains));
            }
            for candidate in with_casing_of(word, found) {
                if seen.insert(candidate.word.clone()) && candidate.word != word {
                    result.push(candidate);
                }
            }
        }
        result.sort_by_key(|candidate| candidate.weight);
        result
    }

    /// The corrections with one change if this is a dictionary of Hunspell, like `Hunspell::suggest`
    fn hunspell_corrections(&self, word: &str) -> Vec<String> {
        let hunspell = match &self.variants[self.variant].hunspell {
            Some(hunspell) if word.chars().count() < MAX_LENGTH_FOR_SUGGESTIONS => hunspell,
            _ => return Vec::new(),
        };
        let is_correct = |word: &str| self.contains(word) && !self.is_prohibited(word);
        let found = hunspell.suggest(word, &self.words, is_correct).into_iter().map(|text| {
            if is_all_uppercase(word) {
                text.to_uppercase()
            } else if word.starts_with(char::is_uppercase) {
                uppercase_first_char(&text)
            } else {
                text
            }
        });
        let mut seen = HashSet::new();
        found.filter(|text| text != word && seen.insert(text.clone())).collect()
    }

    /// `calcSpellerSuggestions`
    fn suggest(&self, word: &str, tagger: &Tagger) -> Vec<String> {
        let only = self.curated('=', word);
        if !only.is_empty() {
            return only;
        }
        let length = word.chars().count();
        let corrections = self.hunspell_corrections(word);
        if !corrections.is_empty() {
            return corrections;
        }
        let mut found = self.weighted(word, 1);
        let only_casing_differs =
            found.first().map_or(false, |candidate| candidate.word.to_lowercase() == word.to_lowercase());
        if length >= 3 && (only_casing_differs || found.is_empty()) {
            found.extend(self.weighted(word, 2));
            if length >= 5 && found.is_empty() {
                found.extend(self.weighted(word, 3));
            }
        }

        let hyphenated = if found.is_empty() { self.with_corrected_part(word) } else { Vec::new() };
        // "Michael s" to "Michael's"
        for index in 0..found.len() {
            let name = found[index].word.strip_suffix(" s").map(String::from);
            let is_name = |name: &String| tagger.get_tags(name).any(|reading| reading.pos().as_str() == "NNP");
            if let Some(name) = name.filter(|name| self.language == "en" && name.len() > 1 && is_name(name)) {
                let weight = found[index].weight;
                found.remove(index);
                found.insert(0, Candidate { word: name.clone(), weight });
                found.insert(0, Candidate { word: format!("{}'s", name), weight });
                break;
            }
        }

        let first = hyphenated.into_iter().chain(self.first_replacements(word, tagger)).map(Replacement::new);
        let found = found.into_iter().map(|candidate| Replacement {
            text: candidate.word,
            weight: Some(candidate.weight),
        });
        let mut seen = HashSet::new();
        let replacements = first
            .chain(found)
            .filter(|replacement| {
                !self.is_prohibited(&replacement.text)
                    && !self.not_suggested.contains_key(&replacement.text.to_lowercase())
                    && seen.insert(replacement.text.clone())
            })
            .collect();
        let ordered = self.order(replacements, word, tagger);
        ordered.into_iter().map(|replacement| replacement.text).collect()
    }

    /// The words which are part of one of the phrases
    fn words_in_phrases(&self, tokens: &[Token]) -> Vec<bool> {
        let mut is_in_phrase = vec![false; tokens.len()];
        if !self.accepts_phrases {
            return is_in_phrase;
        }
        for start in 0..tokens.len() {
            let mut phrase = String::new();
            for (i, token) in tokens.iter().enumerate().skip(start).take(MAX_TOKENS_IN_PHRASE) {
                if i > start && token.has_space_before() {
                    phrase.push(' ');
                }
                phrase.push_str(token.word().as_str());
                if i > start && self.value(&phrase) & IGNORED != 0 {
                    is_in_phrase[start..=i].iter_mut().for_each(|is_in_phrase| *is_in_phrase = true);
                }
            }
        }
        is_in_phrase
    }

    /// The mistakes in a sentence
    pub(crate) fn apply(&self, sentence: &Sentence, synthesizer: Option<&Synthesizer>) -> Vec<Suggestion> {
        let tokens = sentence.tokens();
        let is_in_phrase = self.words_in_phrases(tokens);
        let mut matches: Vec<Match> = Vec::new();
        let mut is_first_word = true;

        for (i, token) in tokens.iter().enumerate() {
            let word = token.word().as_str();
            let is_punctuation = is_punctuation_mark(word);
            let can_ignore = is_in_phrase[i]
                || is_spelling_ignored_token(token)
                || is_url(word)
                || is_email(word)
                || (self.accepts_tagged && is_tagged(token) && !self.is_prohibited(word))
                || self.is_ignored_token(tokens, i)
                || self.can_ignore(word);
            if !can_ignore {
                for (offset, part) in self.parts(word) {
                    let found = self.check_word(tokens, i, (offset, part), &mut matches, sentence, synthesizer);
                    matches.extend(found);
                }
                if is_first_word && i + 1 < tokens.len() {
                    if let Some(first) = matches.first_mut() {
                        capitalize_lowercase(&mut first.replacements);
                    }
                }
            }
            is_first_word &= is_punctuation;
        }

        let id = self.id();
        matches
            .into_iter()
            .map(|found| {
                let id = if found.is_dialect { format!("{}_DIALECT", id) } else { id.to_string() };
                let mut seen = HashSet::new();
                let replacements = found.replacements.into_iter().filter(|text| seen.insert(text.clone())).collect();
                Suggestion::new(id, found.message, Span::from_positions(found.start, found.end), replacements)
            })
            .collect()
    }

    fn check_word(
        &self,
        tokens: &[Token],
        i: usize,
        (offset, word): (usize, &str),
        matches: &mut Vec<Match>,
        sentence: &Sentence,
        synthesizer: Option<&Synthesizer>,
    ) -> Option<Match> {
        let tagger = sentence.tagger();
        // the reading of a token has another apostrophe than its text, see `EnglishTagger`
        let has_typographic_apostrophe = self.language == "en" && word.chars().count() > 1 && word.contains('’');
        if has_typographic_apostrophe && !self.is_misspelled(&word.replace('’', "'")) {
            return None;
        }
        let text = tokens[i].word().as_str();
        let (mut start, mut end) = (tokens[i].span().start(), tokens[i].span().end());
        if word.len() < text.len() {
            let characters_before = text[..offset].chars().count();
            let characters = word.chars().count();
            // the word can have other apostrophes than the text, with another number of bytes
            let original = sentence.slice(start.byte, end.byte);
            if original.chars().count() == text.chars().count() {
                let bytes = |count: usize| original.chars().take(count).map(char::len_utf8).sum::<usize>();
                end.byte = start.byte + bytes(characters_before + characters);
                start.byte += bytes(characters_before);
            } else {
                start.byte += offset;
                end.byte = start.byte + word.len();
            }
            start.char += characters_before;
            end.char = start.char + characters;
        }
        let found = Match {
            start,
            end,
            is_dialect: false,
            message: "Possible spelling mistake found.".to_string(),
            replacements: Vec::new(),
        };
        if self.language == "pl" {
            return self.check_polish_word(word, found, tagger);
        }
        if !self.is_misspelled(word) && !self.is_prohibited(word) {
            if self.needs_tag() {
                return Some(Match {
                    start: tokens[i].span().start(),
                    end: tokens[i].span().end(),
                    is_dialect: false,
                    message: "Possible spelling mistake found.".to_string(),
                    replacements: Vec::new(),
                });
            }
            return None;
        }
        if self.language == "nl" && (Self::is_english(&tokens[i]) || self.accepts_dutch(word, tagger)) {
            return None;
        }
        // this was already corrected together with the previous word
        if matches.last().map_or(false, |last| last.end.byte > start.byte) {
            return None;
        }
        let found = self.find_correction(tokens, i, word, found, matches, tagger);
        match self.language.as_str() {
            "pt" => self.adapt_portuguese(found, &tokens[i], tagger, synthesizer),
            "en" => Some(self.adapt_english(found, word, synthesizer)),
            _ => Some(found),
        }
    }

    /// `getRuleMatches` of `MorfologikSpellerRule`
    fn find_correction(
        &self,
        tokens: &[Token],
        i: usize,
        word: &str,
        mut found: Match,
        matches: &mut Vec<Match>,
        tagger: &Tagger,
    ) -> Match {
        // `HunspellRule` only looks at single words
        if self.variants[self.variant].hunspell.is_some() {
            found.replacements = self.suggest(word, tagger);
            return found;
        }
        let mut before = String::new();
        let mut after = String::new();

        // spaces at the wrong place: "thanky ou", "than kyou", "g oing"
        if i > 0 && tokens[i].has_space_before() {
            let previous = tokens[i - 1].word().as_str();
            if let Some(split) = self.wrong_split(previous, word, previous) {
                found.start = tokens[i - 1].span().start();
                if split.moves_space && matches.last().map_or(false, |last| last.start == found.start) {
                    matches.pop();
                }
                found.replacements = split.replacements;
                if self.is_misspelled(previous) {
                    return found;
                }
                before = format!("{} ", previous);
            }
        }
        let next = tokens.get(i + 1).filter(|next| found.replacements.is_empty() && next.has_space_before());
        if let Some(next) = next {
            let next_word = next.word().as_str();
            if let Some(split) = self.wrong_split(word, next_word, next_word) {
                found.end = next.span().end();
                found.replacements = split.replacements;
                if self.is_misspelled(next_word) {
                    return found;
                }
                after = format!(" {}", next_word);
            }
        }

        // numbers and bullets in front of a word: "22do"
        static NUMBER_OR_BULLET: Lazy<Regex> =
            Lazy::new(|| Regex::new(r"\A(\d[.,\d]*|\P{L}+)(.*)\z".to_string()));
        static EXCEPTION: Lazy<Regex> = Lazy::new(|| Regex::new(r"\A[\p{C}\-$%&].*\z".to_string()));
        let mut clean_word = word;
        let parts = NUMBER_OR_BULLET.captures(word).filter(|_| !EXCEPTION.is_match(word));
        if let Some(number) = parts.and_then(|parts| parts.get(1).map(|part| part.as_str().len())) {
            let (number, rest) = word.split_at(number);
            if (!self.is_misspelled(rest) || self.is_ignored(rest)) && !self.is_prohibited(rest) {
                found.replacements.push(format!("{} {}", number, rest));
                return found;
            }
            before = format!("{} ", number);
            clean_word = rest;
        }

        let replacements = self.suggest(clean_word, tagger).into_iter();
        found.replacements.extend(replacements.map(|text| format!("{}{}{}", before, text, after)));
        found
    }

    /// Whether the space between two words is at the wrong place or superfluous. `other` is the one of them which can be
    /// correct.
    fn wrong_split(&self, first: &str, second: &str, other: &str) -> Option<WrongSplit> {
        let other_frequency = self.frequency(other);
        let has_digit = other.chars().any(|char| char.is_ascii_digit());
        if other.is_empty() || has_digit || other_frequency >= MAX_FREQUENCY_FOR_SPLITTING {
            return None;
        }
        let is_correct = |word: &str| !self.is_misspelled(word);
        let mut split = WrongSplit {
            replacements: Vec::new(),
            moves_space: false,
        };

        let (index, _) = first.char_indices().last()?;
        let moved_right = (&first[..index], format!("{}{}", &first[index..], second));
        if moved_right.0.chars().count() > 1
            && moved_right.1.chars().count() > 2
            && is_correct(moved_right.0)
            && is_correct(&moved_right.1)
            && self.frequency(moved_right.0) + self.frequency(&moved_right.1) > other_frequency
        {
            split.replacements.push(format!("{} {}", moved_right.0, moved_right.1));
            split.moves_space = true;
        }

        let index = second.chars().next()?.len_utf8();
        let moved_left = (format!("{}{}", first, &second[..index]), &second[index..]);
        if moved_left.1.chars().count() > 2
            && is_correct(&moved_left.0)
            && is_correct(moved_left.1)
            && (!split.replacements.is_empty()
                || self.frequency(&moved_left.0) + self.frequency(moved_left.1) > other_frequency)
        {
            split.replacements.push(format!("{} {}", moved_left.0, moved_left.1));
            split.moves_space = true;
        }

        let joined = format!("{}{}", first, second);
        if second == second.to_lowercase()
            && is_correct(&joined)
            && (!split.replacements.is_empty() || self.frequency(&joined) >= other_frequency)
        {
            split.replacements.push(joined);
        }
        Some(split).filter(|split| !split.replacements.is_empty())
    }
}

struct WrongSplit {
    replacements: Vec<String>,
    /// Whether the first replacement still has two words
    moves_space: bool,
}

/// Writes suggestions in uppercase like the word, the last part of `getSuggestions` of `MorfologikSpeller`
fn with_casing_of(word: &str, candidates: Vec<Candidate>) -> Vec<Candidate> {
    let change: fn(&str) -> String = if is_all_uppercase(word) {
        |text| text.to_uppercase()
    } else if word.starts_with(char::is_uppercase) {
        uppercase_first_char
    } else {
        return candidates;
    };
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for mut candidate in candidates {
        let changed = change(&candidate.word);
        if changed != word && !is_mixed_case(&candidate.word) {
            candidate.word = changed;
        }
        if seen.insert(candidate.word.clone()) {
            result.push(candidate);
        }
    }
    result
}

fn capitalize_lowercase(replacements: &mut [String]) {
    for replacement in replacements {
        if *replacement == replacement.to_lowercase() {
            *replacement = uppercase_first_char(replacement);
        }
    }
}

fn capitalize(word: &str) -> String {
    crate::utils::apply_to_first(word, |first| first.to_uppercase().collect())
}

/// Whether the tagger knows the word
pub(crate) fn is_tagged(token: &Token) -> bool {
    token.word().tags().iter().any(|reading| {
        let pos = reading.pos();
        !matches!(pos.as_str(), "" | "UNKNOWN" | "SENT_END")
    })
}

fn is_punctuation_mark(word: &str) -> bool {
    static PUNCTUATION: Lazy<Regex> = Lazy::new(|| Regex::new(r"\A[\p{P}']\z".to_string()));
    PUNCTUATION.is_match(word)
}

fn is_latin(char: char) -> bool {
    matches!(char, 'A'..='Z' | 'a'..='z' | 'ª' | 'º' | 'À'..='Ö' | 'Ø'..='ö' | 'ø'..='\u{2b8}' | '\u{1e00}'..='\u{1eff}'
        | '\u{fb00}'..='\u{fb06}' | '\u{2c60}'..='\u{2c7f}' | '\u{a722}'..='\u{a787}')
}

/// Without any lowercase letters, also without any letters
fn is_all_uppercase(word: &str) -> bool {
    !word.chars().any(char::is_lowercase)
}

fn is_all_lowercase(word: &str) -> bool {
    !word.chars().any(|char| char.is_alphabetic() && !char.is_lowercase())
}

fn is_capitalized(word: &str) -> bool {
    let mut chars = word.chars();
    chars.next().map_or(false, char::is_uppercase) && is_all_lowercase(chars.as_str())
}

fn is_mixed_case(word: &str) -> bool {
    !is_all_uppercase(word) && !is_capitalized(word) && !is_all_lowercase(word)
}

/// Like "McDonald"
fn is_camel_case(word: &str) -> bool {
    let mut chars = word.chars();
    is_mixed_case(word)
        && chars.next().map_or(false, char::is_uppercase)
        && chars.next().map_or(true, char::is_lowercase)
}

/// Without uppercase letters and diacritics
fn normalized(text: &str) -> String {
    text.chars().map(search::base_letter).collect()
}
