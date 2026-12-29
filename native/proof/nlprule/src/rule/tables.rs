//! The rules of LanguageTool which only consist of a list of words and one of its general classes, for all languages.
//!
//! `build/TableRuleExporter.java` writes the lists and options of all such rules of a language into `java_tables.txt` in
//! its build directory, from where they get into the rules file. The logic is a port of LanguageTool's
//! `AbstractSimpleReplaceRule2`, `AbstractSimpleReplaceRule`, `AbstractCompoundRule`, `WrongWordInContextRule`,
//! `AbstractWordCoherencyRule`, `AbstractSpecificCaseRule`, `OldSpellingRule`, `AbstractRepeatedWordsRule` and
//! `AbstractDashRule` (LGPL 2.1 or later).

use crate::builtins::parts_known;
use crate::guard;
use crate::rule::filter_data::SpellerDict;
use crate::rule::german::Immunization;
use crate::rule::grammar::SPECIAL_TAGS;
use crate::rule::message::{END, START};
use crate::rule::spelling::Spelling;
use crate::rule::synthesizer::Synthesizer;
use crate::rule::Exceptions;
use crate::tokenizer::{french, tag::Tagger};
use crate::types::*;
use crate::utils::{apply_to_first, dictionary::Dictionary, regex::Regex};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
enum Kind {
    /// Phrases of any number of words: `AbstractSimpleReplaceRule2`
    Phrases,
    /// Single words, also by their lemma: `AbstractSimpleReplaceRule`
    Words,
    /// Words which are written together or with a hyphen: `AbstractCompoundRule`
    Compounds,
    /// Similar words, told apart by other words in the sentence: `WrongWordInContextRule`
    Contexts,
    /// Different spellings of a word in the same text: `AbstractWordCoherencyRule`
    Coherency,
    /// Phrases with uppercase letters: `AbstractSpecificCaseRule`
    Case,
    /// Parts of the text between other characters than letters: `OldSpellingRule`
    Texts,
    /// Words with synonyms, which are better if the word is already in one of the last sentences:
    /// `AbstractRepeatedWordsRule`
    Repeated,
    /// Words with a dash in place of a hyphen: `AbstractDashRule`
    Dashes,
    /// Compounds with spaces between their parts: `SpaceInCompoundRule` of Dutch
    Spaces,
}

/// Two similar words with the words around them.
#[derive(Serialize, Deserialize, Debug)]
struct Context {
    words: [Regex; 2],
    contexts: [Regex; 2],
    /// The parts in which the words differ
    parts: [String; 2],
    explanations: [String; 2],
}

/// A rule with its list.
#[derive(Serialize, Deserialize, Debug)]
pub(crate) struct TableRule {
    kind: Kind,
    id: String,
    /// Names of options, see `TableRuleExporter.java`
    options: Vec<String>,
    messages: Vec<String>,
    /// A few words about all matches
    short: Option<String>,
    /// Words or phrases with the correct ones, which are separated by "|". For phrases, their own message can follow after a
    /// tab. For compounds, the value has the spellings in [JOINED] etc.
    entries: Dictionary,
    contexts: Vec<Context>,
    /// Only for [Kind::Texts]: texts in which nothing is wrong
    exceptions: Vec<String>,
    /// Only for [Kind::Texts]: a part of texts which are correct in the variant of the language
    #[serde(skip)]
    correct_part: Option<String>,
}

/// The language data which the rules need.
#[derive(Clone, Copy)]
pub(crate) struct Resources<'a> {
    pub language: &'a str,
    pub exceptions: &'a Exceptions,
    pub synthesizer: Option<&'a Synthesizer>,
    pub speller: Option<&'a SpellerDict>,
    pub spelling: Option<&'a Spelling>,
}

// spellings of compounds, as bits
const JOINED: u8 = 1;
const HYPHEN: u8 = 2;
/// The letters at the start of the parts become lowercase
const LOWERCASE: u8 = 4;
/// The key of a number in the list of compounds
const NUMBER: &str = "\\d+";
/// The most words and other tokens a compound can have, including the start of the sentence
const MAX_TERMS: usize = 5;
/// The most tokens of a phrase
const MAX_PHRASE_TOKENS: usize = 20;

fn uppercase_first(text: &str) -> String {
    apply_to_first(text, |first| first.to_uppercase().collect())
}

fn lowercase_first(text: &str) -> String {
    apply_to_first(text, |first| first.to_lowercase().collect())
}

fn starts_uppercase(text: &str) -> bool {
    text.chars().next().map_or(false, char::is_uppercase)
}

fn is_all_uppercase(text: &str) -> bool {
    !text.chars().any(char::is_lowercase)
}

fn is_capitalized(word: &str) -> bool {
    starts_uppercase(word) && !word.chars().skip(1).any(char::is_uppercase)
}

/// Whether the word is written like "iPhone".
fn is_camel_case(word: &str) -> bool {
    let rest = word.trim_start_matches(|char: char| char.is_ascii_lowercase());
    rest.len() < word.len() && rest.len() > 1 && starts_uppercase(rest) && rest.chars().all(|char| char.is_ascii_alphabetic())
}

/// `StringTools.toId`
fn to_id(text: &str, language: &str) -> String {
    let mut id = text.to_uppercase().trim().replace(' ', "_").replace('\'', "_Q_");
    if language == "de" {
        id = id.replace('Ä', "AE").replace('Ü', "UE").replace('Ö', "OE");
    }
    let is_kept = |char: char| char.is_ascii_uppercase() || ('\u{c0}'..='\u{de}').contains(&char) && char != '\u{d7}';
    id.chars().map(|char| if is_kept(char) { char } else { '_' }).collect()
}

fn text_of<'a>(token: &'a Token) -> &'a str {
    token.word().as_str()
}

fn is_immunized(token: &Token) -> bool {
    token.chunks().iter().any(|chunk| chunk == "_immunized")
}

fn span_of(first: &Token, last: &Token) -> Span {
    Span::from_positions(first.span().start(), last.span().end())
}

/// The first value for a node at the end of a key.
fn value_at(node: crate::utils::automaton::Node) -> Option<String> {
    let value = Dictionary::first(Dictionary::values(node)?);
    Some(String::from_utf8(value).expect("values are valid UTF-8"))
}

impl TableRule {
    fn has(&self, option: &str) -> bool {
        self.options.iter().any(|other| other == option)
    }

    /// Whether the rule is used for a variant of the language. Rules of only some variants have an option for each.
    pub(crate) fn is_used(&self, variant: Option<&str>) -> bool {
        let mut variants = self.options.iter().filter_map(|option| option.strip_prefix("variant=")).peekable();
        variants.peek().is_none() || variants.any(|other| Some(other) == variant)
    }

    /// Adapts the rule to the variant: "Geschoß" is only an old spelling where the "o" is short, not in Austria.
    pub(crate) fn set_variant(&mut self, code: &str) {
        if self.kind == Kind::Texts && code == "de-AT" {
            self.correct_part = Some("geschoß".to_string());
        }
    }

    fn get(&self, key: &str) -> Option<String> {
        self.entries.get(key).map(|value| String::from_utf8(value).expect("values are valid UTF-8"))
    }

    fn message(&self, matched: &str, suggestions: &[String]) -> String {
        let mut suggestions_text = suggestions.join(", ");
        if self.id == "NL_SIMPLE_REPLACE" {
            let marked = suggestions.iter().map(|text| format!("{}{}{}", START, text, END));
            suggestions_text = marked.collect::<Vec<_>>().join(", ");
        }
        let message = self.messages[0].replace("$match", matched).replace("$suggestions", &suggestions_text);
        message.replace("$suggestion", suggestions.first().map_or("", String::as_str))
    }

    /// The ID of the rule, or of the part of the rule for a text.
    fn id_for(&self, text: &str, language: &str) -> String {
        match self.has("sub_ids") {
            true => to_id(&format!("{}_{}", self.id, text), language),
            false => self.id.clone(),
        }
    }

    /// Applies the rule to a sentence. Does nothing for the kinds which need the whole text.
    fn apply(&self, sentence: &Sentence, tokens: &[&Token], resources: Resources) -> Vec<Suggestion> {
        match self.kind {
            Kind::Phrases => self.phrases(sentence, tokens, resources),
            Kind::Words => tokens.iter().filter_map(|token| self.word(token, resources)).collect(),
            Kind::Compounds => self.compounds(sentence, tokens, resources),
            Kind::Contexts => self.contexts.iter().filter_map(|context| self.context(context, tokens, resources)).collect(),
            Kind::Coherency | Kind::Repeated => Vec::new(),
            Kind::Dashes => self.dashes(sentence),
            Kind::Case => self.case(tokens),
            Kind::Texts => self.texts(sentence),
            Kind::Spaces => self.spaces(sentence, resources),
        }
    }

    fn phrases(&self, sentence: &Sentence, tokens: &[&Token], resources: Resources) -> Vec<Suggestion> {
        let is_punctuation = |token: &&&Token| {
            let text = text_of(token);
            text.chars().any(|char| char.is_ascii_digit())
                || text.chars().count() == 1 && !text.chars().all(char::is_alphabetic)
        };
        let ignores_case = self.has("CI");
        let sentence_start = tokens.iter().take_while(is_punctuation).count();
        // index of the last token of the last correct phrase
        let mut correct_end = None;
        let mut matches: Vec<(usize, usize, Suggestion)> = Vec::new();
        for start in sentence_start..tokens.len() {
            let mut hits = Vec::new();
            let mut node = self.entries.root();
            let mut has_space = false;
            for end in start..tokens.len().min(start + MAX_PHRASE_TOKENS) {
                if end > start && tokens[end].has_space_before() {
                    node = node.and_then(|node| node.follow(b" "));
                    has_space = true;
                }
                let text = text_of(tokens[end]);
                node = match ignores_case {
                    true => node.and_then(|node| node.follow(text.to_lowercase().as_bytes())),
                    false => node.and_then(|node| node.follow(text.as_bytes())),
                };
                match node {
                    Some(node) => hits.extend(value_at(node).map(|value| (!has_space, end, value))),
                    None => break,
                }
            }
            // phrases with spaces come first
            hits.sort_by_key(|(is_word, end, _)| (*is_word, *end));
            for (_, end, value) in hits {
                let span = span_of(tokens[start], tokens[end]);
                let offset = sentence.span().start().byte;
                let text = &sentence.text()[span.byte().start - offset..span.byte().end - offset];
                // a space which does not break is the same
                let text = &text.replace(|char: char| char == '\u{a0}' || char == '\u{202f}', " ");
                self.phrase(text, &value, (start, end), start == sentence_start, span, &mut correct_end, &mut matches, resources);
            }
        }
        matches.into_iter().map(|(_, _, suggestion)| suggestion).collect()
    }

    /// Adds a match for a phrase from the list, if the text is not already correct.
    #[allow(clippy::too_many_arguments)]
    fn phrase(
        &self,
        text: &str,
        value: &str,
        (start, end): (usize, usize),
        is_sentence_start: bool,
        span: Span,
        correct_end: &mut Option<usize>,
        matches: &mut Vec<(usize, usize, Suggestion)>,
        resources: Resources,
    ) {
        // only the longest match is kept
        if matches.last().map_or(false, |(last_start, last_end, _)| *last_start <= start && *last_end >= end) {
            return;
        }
        let (suggestions, message) = match value.split_once('\t') {
            Some((suggestions, message)) => (suggestions, Some(message)),
            None => (value, None),
        };
        let suggestions: Vec<&str> = suggestions.split('|').collect();
        let first_word = |text: &str| text.split(' ').next().unwrap_or("").to_string();
        let is_camel_case = suggestions.iter().any(|suggestion| is_camel_case(&first_word(suggestion)));
        let checks_case = self.has("checks_case");
        if checks_case {
            if correct_end.map_or(false, |correct_end| end <= correct_end) {
                return;
            }
            let expected = suggestions[0];
            if text == expected || is_sentence_start && text == uppercase_first(expected) {
                // a part of a correct phrase is also correct
                if matches.last().map_or(false, |(_, last_end, _)| *last_end >= start) {
                    matches.pop();
                }
                *correct_end = Some(end);
                return;
            }
            let ignores_uppercase = self.has("ignores_short_uppercase") || text.chars().count() > 4;
            if !is_camel_case && text == text.to_uppercase() && ignores_uppercase {
                *correct_end = Some(end);
                return;
            }
        }

        let capitalizes = !is_camel_case && (is_sentence_start || !checks_case && is_capitalized(&first_word(text)));
        let mut replacements: Vec<String> = Vec::new();
        for suggestion in &suggestions {
            let replacement = if !checks_case && is_all_uppercase(text) {
                suggestion.to_uppercase()
            } else if capitalizes {
                uppercase_first(suggestion)
            } else {
                suggestion.to_string()
            };
            if replacement == text {
                // the text is correct
                replacements.clear();
                break;
            }
            if *suggestion != text && !replacements.contains(&replacement) {
                replacements.push(replacement);
            }
        }
        if replacements.is_empty() && self.has("has_suggestions") {
            return;
        }
        if matches.last().map_or(false, |(last_start, last_end, _)| *last_start >= start && *last_end <= end) {
            matches.pop();
        }
        let message = match message {
            Some(message) if !message.starts_with("http") => message.to_string(),
            _ => self.message(text, &replacements),
        };
        matches.push((start, end, Suggestion::new(self.id_for(text, resources.language), message, span, replacements)));
    }

    fn word(&self, token: &Token, resources: Resources) -> Option<Suggestion> {
        let text = text_of(token);
        let readings = token.word().tags().iter().filter(|data| !SPECIAL_TAGS.contains(&data.pos().as_str()));
        let clean = |word: &str| match self.has("case_sensitive") {
            true => word.to_string(),
            false => word.to_lowercase(),
        };
        let mut found: Vec<String> = Vec::new();
        if let Some(value) = self.get(text).or_else(|| self.get(&clean(text))) {
            found.extend(value.split('|').map(str::to_string));
        } else if self.has("lemmas") {
            for data in readings.clone() {
                let value = match self.get(&clean(data.lemma().as_str())) {
                    Some(value) => value,
                    None => continue,
                };
                for lemma in value.split('|') {
                    match resources.synthesizer.filter(|_| self.has("synthesizes")) {
                        Some(synthesizer) => {
                            found.extend(readings.clone().flat_map(|data| synthesizer.lookup(lemma, data.pos().as_str())))
                        }
                        None => found.push(lemma.to_string()),
                    }
                }
            }
        }
        if found.is_empty()
            || is_immunized(token)
            || token.chunks().iter().any(|chunk| chunk == "_ignore_spelling")
            || self.has("ignores_tagged") && readings.clone().next().is_some()
        {
            return None;
        }
        let adjusted = found.into_iter().map(|word| if is_all_uppercase(text) { word.to_uppercase() } else { word });
        let mut replacements: Vec<String> = adjusted.filter(|word| word != text).collect();
        if replacements.is_empty() {
            return None;
        }
        let message = self.message(text, &replacements);
        if !self.has("case_sensitive") && starts_uppercase(text) {
            replacements.iter_mut().for_each(|word| *word = uppercase_first(word));
        }
        Some(Suggestion::new(self.id_for(text, resources.language), message, token.span().clone(), replacements))
    }

    fn compounds(&self, sentence: &Sentence, tokens: &[&Token], resources: Resources) -> Vec<Suggestion> {
        /// Replaces hyphens by spaces.
        fn normalize(text: &str) -> String {
            text.trim().replace(" - ", " ").replace('-', " ").split_whitespace().collect::<Vec<_>>().join(" ")
        }
        /// Replaces numbers by their key.
        fn with_number_keys(text: &str) -> String {
            let mut result = String::new();
            for char in text.chars() {
                if !char.is_ascii_digit() {
                    result.push(char);
                } else if !result.ends_with(NUMBER) {
                    result.push_str(NUMBER);
                }
            }
            result
        }

        let immunization = Immunization::with_exceptions(sentence, resources.exceptions, &self.id);
        let root = match self.entries.root() {
            Some(root) => root,
            None => return Vec::new(),
        };
        let mut matches: Vec<Suggestion> = Vec::new();
        let mut last_start = None;
        // `None` is the start of the sentence
        let mut window: VecDeque<Option<usize>> = VecDeque::new();
        window.push_back(None);
        // some steps more than tokens, so that each token gets to the front
        for next in 0..tokens.len() + MAX_TERMS {
            let is_sentence_start = window.front() == Some(&None);
            let words: Vec<usize> = window.iter().flatten().copied().filter(|index| *index < tokens.len()).collect();
            let clean = |text: &str| match is_sentence_start && self.has("lowercase_start") {
                true => lowercase_first(&normalize(text)),
                false => normalize(text),
            };
            let can_start = words.first().map_or(false, |index| {
                let first = clean(text_of(tokens[*index]));
                root.follow(first.as_bytes()).is_some() || root.follow(with_number_keys(&first).as_bytes()).is_some()
            });
            if can_start {
                let mut text = String::new();
                let candidates: Vec<(usize, String)> = words
                    .iter()
                    .map(|index| {
                        if tokens[*index].has_space_before() && !text.is_empty() {
                            text.push(' ');
                        }
                        text.push_str(text_of(tokens[*index]));
                        (*index, text.clone())
                    })
                    .collect();
                // the longest one first
                let found = candidates.iter().rev().find_map(|(last, text)| {
                    let key = clean(text);
                    let value = self.entries.get(&key).map(|value| value[0]);
                    let number_value = || {
                        let has_number = key.split(' ').any(|part| part.chars().all(|char| char.is_ascii_digit()));
                        self.entries.get(&with_number_keys(&key)).filter(|_| has_number).map(|_| HYPHEN)
                    };
                    Some((*last, text, value.or_else(number_value)?, key))
                });
                if let Some((last, text, spellings, key)) = found {
                    let span = span_of(tokens[words[0]], tokens[last]);
                    let replacements = self.compound_spellings(text, spellings, &key, resources, sentence.tagger());
                    if !replacements.is_empty() && !words.iter().any(|index| *index <= last && immunization.contains(*index)) {
                        let start = span.byte().start;
                        if last_start != Some(start) {
                            // a compound of one letter and a word only has a hyphen: "e-mail"
                            let has_letter = key.split(' ').next().map_or(false, |part| part.chars().count() == 1);
                            let has_uppercase_part = text.split(' ').any(|part| part != "-" && is_all_uppercase(part));
                            let message = match (spellings & JOINED != 0, spellings & HYPHEN != 0) {
                                _ if has_letter || has_uppercase_part => 0,
                                (true, false) => 1,
                                (false, true) => 0,
                                _ => 2,
                            };
                            let id = self.id_for(&key, resources.language);
                            matches.push(Suggestion::new(id, self.messages[message].clone(), span, replacements));
                        }
                        last_start = Some(start);
                    }
                }
            }
            if window.len() == MAX_TERMS {
                window.pop_front();
            }
            window.push_back(Some(next));
        }
        matches
    }

    /// The correct spellings of a compound, unless `text` is already one of them.
    fn compound_spellings(
        &self,
        text: &str,
        spellings: u8,
        key: &str,
        resources: Resources,
        tagger: &Tagger,
    ) -> Vec<String> {
        if spellings & HYPHEN != 0 && !text.contains(' ') {
            return Vec::new();
        }
        let hyphenated = text.replace(' ', "-");
        let mut replacements = Vec::new();
        if key.split(' ').next().map_or(false, |part| part.chars().count() == 1) {
            replacements.push(hyphenated);
        } else {
            if spellings & HYPHEN != 0 {
                replacements.push(hyphenated);
            }
            let has_uppercase_part =
                text.split(' ').any(|part| part != "-" && is_all_uppercase(part));
            if spellings & JOINED != 0 && !has_uppercase_part {
                let parts = text.split(|char| char == ' ' || char == '-').enumerate();
                let parts: Vec<String> = parts
                    .map(|(i, part)| match i > 0 && spellings & LOWERCASE != 0 {
                        true => lowercase_first(part),
                        false => part.to_string(),
                    })
                    .collect();
                replacements.push(parts.concat());
            }
        }
        let is_known = |word: &String| match (resources.spelling, resources.speller) {
            _ if !self.has("checks_spelling") => true,
            // the French rule only asks the tagger
            _ if resources.language == "fr" => !french::tags(tagger, word).is_empty(),
            (Some(spelling), _) => !spelling.is_misspelled(word) && !spelling.is_prohibited(word),
            (None, Some(speller)) => {
                !speller.is_prohibited(word) && (speller.is_known(word) || parts_known(word, speller))
            }
            (None, None) => true,
        };
        replacements
            .into_iter()
            .map(|word| {
                let parts: Vec<&str> = word.split('-').collect();
                let last = parts.len() - 1;
                let is_kept = |i: usize| !parts[i].is_empty() || i == 0 || i == last;
                (0..parts.len()).filter(|i| is_kept(*i)).map(|i| parts[i]).collect::<Vec<_>>().join("-")
            })
            .filter(|word| word != text && is_known(word))
            .collect()
    }

    fn context(&self, context: &Context, tokens: &[&Token], resources: Resources) -> Option<Suggestion> {
        let could_match = tokens.iter().any(|token| {
            let lower = text_of(token).to_lowercase();
            context.parts.iter().any(|part| lower.contains(&part.to_lowercase()))
        });
        if !could_match {
            return None;
        }
        let is_url = |token: &Token| token.word().tags().iter().any(|data| data.pos().as_str().contains("IS_URL"));
        let find = |regex: &Regex| tokens.iter().find(|token| !is_url(token) && regex.is_match(text_of(token)));
        // if there are both words, none of them is wrong
        let (wrong, token) = match (find(&context.words[0]), find(&context.words[1])) {
            (Some(token), None) => (0, token),
            (None, Some(token)) => (1, token),
            _ => return None,
        };
        let has_context = |regex: &Regex| {
            tokens.iter().any(|token| match self.has("lemmas") {
                true => token.word().tags().iter().any(|data| regex.is_match(data.lemma().as_str())),
                false => regex.is_match(text_of(token)),
            })
        };
        if has_context(&context.contexts[wrong]) || !has_context(&context.contexts[1 - wrong]) {
            return None;
        }
        let text = text_of(token);
        let replacement = replace_ignoring_case(text, &context.parts[wrong], &context.parts[1 - wrong]);
        let replacement = if is_all_uppercase(text) {
            replacement.to_uppercase()
        } else if starts_uppercase(text) {
            uppercase_first(&replacement)
        } else {
            replacement
        };
        let explanations = [&context.explanations[1 - wrong], &context.explanations[wrong]];
        let message = &self.messages[if explanations.iter().any(|text| text.is_empty()) { 0 } else { 1 }]
            .replace("<suggestion>", "\"")
            .replace("</suggestion>", "\"")
            .replace("$SUGGESTION", &replacement)
            .replace("$WRONGWORD", text)
            .replace("$EXPLANATION_SUGGESTION", explanations[0])
            .replace("$EXPLANATION_WRONGWORD", explanations[1]);
        let id = to_id(&format!("{}_{}_{}", self.id, text, replacement), resources.language);
        Some(Suggestion::new(id, message.clone(), token.span().clone(), vec![replacement]))
    }

    fn case(&self, tokens: &[&Token]) -> Vec<Suggestion> {
        let mut suggestions = Vec::new();
        for start in 0..tokens.len() {
            let mut node = self.entries.root();
            let mut text = String::new();
            for end in start..tokens.len() {
                if end > start {
                    node = node.and_then(|node| node.follow(b" "));
                    text.push(' ');
                }
                text.push_str(text_of(tokens[end]));
                node = node.and_then(|node| node.follow(text_of(tokens[end]).to_lowercase().as_bytes()));
                let expected = match node {
                    Some(node) => value_at(node),
                    None => break,
                };
                let expected = match expected {
                    Some(expected) if expected != text && !is_all_uppercase(&text) => expected,
                    _ => continue,
                };
                if start == 0 && !starts_uppercase(&expected) {
                    continue;
                }
                let message = &self.messages[if expected.split(' ').all(starts_uppercase) { 0 } else { 1 }];
                let span = span_of(tokens[start], tokens[end]);
                suggestions.push(Suggestion::new(self.id.clone(), message.clone(), span, vec![expected]));
            }
        }
        suggestions
    }

    fn texts(&self, sentence: &Sentence) -> Vec<Suggestion> {
        /// No names after these are corrected.
        const TITLES: [&str; 6] = ["Prof. ", "Herr ", "Frau ", "Hr. ", "Fr. ", "Dr. "];
        let is_letter = |char: char| char.is_ascii_alphabetic() || matches!(char, 'ö' | 'ä' | 'ü' | 'ß');
        let text = sentence.text();
        let mut suggestions = Vec::new();
        let mut previous = None;
        for (char_start, (start, char)) in text.char_indices().enumerate() {
            let is_start = previous.replace(char).map_or(true, |previous| !is_letter(previous));
            if !is_start || TITLES.iter().any(|title| text[..start].ends_with(title)) {
                continue;
            }
            let find = |rest: &str| {
                let mut found = None;
                let mut node = self.entries.root();
                for (position, char) in rest.char_indices() {
                    let end = position + char.len_utf8();
                    node = node.and_then(|node| node.follow(&rest.as_bytes()[position..end]));
                    let value = match node {
                        Some(node) => value_at(node),
                        None => break,
                    };
                    let is_end = rest[end..].chars().next().map_or(true, |next| !is_letter(next));
                    if let (Some(value), true) = (value, is_end) {
                        if !self.is_exception(text, start, start + end) {
                            found = Some((end, value));
                        }
                    }
                }
                found
            };
            let mut found = find(&text[start..]);
            if found.is_none() && start == 0 && starts_uppercase(text) {
                let uppercase = |value: String| value.split('|').map(uppercase_first).collect::<Vec<_>>().join("|");
                found = find(&lowercase_first(text)).map(|(end, value)| (end, uppercase(value)));
            }
            if let Some((length, value)) = found {
                let origin = sentence.span().start();
                let char_end = char_start + text[start..start + length].chars().count();
                let span = Span::new(
                    origin.byte + start..origin.byte + start + length,
                    origin.char + char_start..origin.char + char_end,
                );
                let replacements: Vec<String> = value.split('|').map(str::to_string).collect();
                let mut message = self.messages[0].clone();
                if replacements[0].replacen("ss", "ß", 1) == text[start..start + length] {
                    message += " Das Wort wird mit 'ss' geschrieben, wenn davor eine kurz gesprochene Silbe steht.";
                }
                suggestions.push(Suggestion::new(self.id.clone(), message, span, replacements));
            }
        }
        suggestions
    }

    /// Compounds written with a space, wherever they stand in the text with no ASCII letter next to them.
    fn spaces(&self, sentence: &Sentence, resources: Resources) -> Vec<Suggestion> {
        let text = sentence.text();
        let origin = sentence.span().start();
        let mut suggestions = Vec::new();
        let mut previous = None;
        for (char_start, (start, char)) in text.char_indices().enumerate() {
            if previous.replace(char).map_or(false, |previous| previous.is_ascii_alphabetic()) {
                continue;
            }
            let mut node = self.entries.root();
            for (count, (position, char)) in text[start..].char_indices().enumerate() {
                let end = start + position + char.len_utf8();
                node = node.and_then(|node| node.follow(&text.as_bytes()[start + position..end]));
                let value = match node {
                    Some(node) => value_at(node),
                    None => break,
                };
                let is_end = text[end..].chars().next().map_or(true, |next| !next.is_ascii_alphabetic());
                if let Some((compound, message)) = value.as_deref().filter(|_| is_end).and_then(|it| it.split_once('\t')) {
                    let span = Span::new(
                        origin.byte + start..origin.byte + end,
                        origin.char + char_start..origin.char + char_start + count + 1,
                    );
                    let id = self.id_for(&text[start..end], resources.language);
                    suggestions.push(Suggestion::new(id, message.to_string(), span, vec![compound.to_string()]));
                }
            }
        }
        suggestions
    }

    /// Whether an exception starts at the start of a match or ends at its end.
    fn is_exception(&self, text: &str, start: usize, end: usize) -> bool {
        if self.correct_part.as_ref().map_or(false, |part| text[start..end].to_lowercase().contains(part.as_str())) {
            return true;
        }
        self.exceptions.iter().any(|exception| {
            let is_same = |part: Option<&str>| part.map_or(false, |part| part.to_lowercase() == exception.to_lowercase());
            is_same(text.get(start..start + exception.len()))
                || end.checked_sub(exception.len()).map_or(false, |start| is_same(text.get(start..end)))
        })
    }

    /// The other spellings of words which already occurred in the text.
    fn coherency(&self, sentences: &[Sentence]) -> Vec<Suggestion> {
        // spelling which should not occur anymore -> the other one
        let mut unexpected: HashMap<String, String> = HashMap::new();
        let mut suggestions = Vec::new();
        for token in sentences.iter().flat_map(|sentence| sentence.iter()) {
            let text = text_of(token);
            let mut lemmas: Vec<&str> = Vec::new();
            for data in token.word().tags().iter() {
                let lemma = if matches!(data.pos().as_str(), "" | "UNKNOWN") { text } else { data.lemma().as_str() };
                if !lemmas.contains(&lemma) {
                    lemmas.push(lemma);
                }
            }
            if lemmas.is_empty() {
                lemmas.push(text);
            }
            for lemma in lemmas {
                if let Some(other) = unexpected.get(lemma) {
                    let mut replacement = replace_ignoring_case(text, lemma, other);
                    if starts_uppercase(text) {
                        replacement = uppercase_first(&replacement);
                    }
                    if replacement.to_lowercase() != text.to_lowercase() {
                        let message = self.message(lemma, &[other.clone()]);
                        suggestions.push(Suggestion::new(self.id.clone(), message, token.span().clone(), vec![replacement]));
                    }
                    break;
                } else if let Some(others) = self.get(lemma) {
                    unexpected.extend(others.split('|').map(|other| (other.to_string(), lemma.to_string())));
                }
            }
        }
        suggestions
    }
}

/// The most words between two occurrences of the same word
const MAX_DISTANCE: usize = 150;

impl TableRule {
    /// Words which are already in one of the last sentences.
    fn repeated(&self, sentences: &[Sentence], resources: Resources) -> Vec<Suggestion> {
        let mut suggestions = Vec::new();
        let mut position = 0;
        // lemma -> position of the last occurrence
        let mut seen: HashMap<String, usize> = HashMap::new();
        for sentence in sentences {
            let tokens = sentence.tokens();
            if !tokens.last().map_or(false, |token| matches!(text_of(token), "." | "!" | "?")) {
                continue;
            }
            let immunization = Immunization::with_exceptions(sentence, resources.exceptions, &self.id);
            let mut is_start = true;
            let mut of_sentence: Vec<&str> = Vec::new();
            for (i, token) in tokens.iter().enumerate() {
                if immunization.contains(i + 1) {
                    continue;
                }
                position += 1;
                let text = text_of(token);
                let has_case = text.chars().any(|char| char.is_uppercase() || char.is_lowercase());
                let is_exception = is_all_uppercase(text)
                    || is_capitalized(text) && !is_start
                    || token.word().tags().iter().any(|data| {
                        data.pos().as_str().starts_with(if resources.language == "de" { "EIG:" } else { "NNP" })
                    });
                is_start &= text.chars().count() == 1 && !has_case && !text.chars().all(char::is_alphanumeric);
                if is_exception {
                    continue;
                }
                for data in token.word().tags().iter() {
                    let (lemma, tag) = (data.lemma().as_str(), data.pos().as_str());
                    let last = seen.get(lemma).filter(|last| position - **last <= MAX_DISTANCE);
                    if last.is_none() || of_sentence.contains(&lemma) {
                        continue;
                    }
                    let entry = self.get(lemma).unwrap_or_default();
                    let (condition, synonyms) = entry.split_once('\t').unwrap_or(("", &entry));
                    let mut conditions = condition.split('/').filter(|pattern| !pattern.is_empty());
                    let is_match = |pattern: &str, text: &str| Regex::new(format!("^(?:{})$", pattern)).is_match(text);
                    if !conditions.next().map_or(true, |pattern| is_match(pattern, tag))
                        || !conditions.next().map_or(true, |chunk| token.chunks().iter().any(|other| is_match(chunk, other)))
                    {
                        continue;
                    }
                    let mut replacements: Vec<String> = Vec::new();
                    for synonym in synonyms.split('|') {
                        let forms = resources.synthesizer.map(|synthesizer| synthesizer.synthesize_reading(synonym, tag, tag));
                        let forms = forms.filter(|forms| !forms.is_empty()).unwrap_or_else(|| vec![synonym.to_string()]);
                        let forms = forms.into_iter().map(|form| if is_capitalized(text) { uppercase_first(&form) } else { form });
                        for form in forms {
                            if !replacements.contains(&form) {
                                replacements.push(form);
                            }
                        }
                    }
                    let id = to_id(&format!("{}_{}", self.id, lemma), resources.language);
                    suggestions.push(Suggestion::new(id, self.messages[0].clone(), token.span().clone(), replacements));
                    break;
                }
                for data in token.word().tags().iter() {
                    let lemma = data.lemma().as_str();
                    if self.entries.get(lemma).is_some() {
                        seen.insert(lemma.to_string(), position);
                        of_sentence.push(lemma);
                    }
                }
            }
        }
        suggestions
    }

    /// Words with one of the dashes in place of a hyphen, with spaces around it or not.
    fn dashes(&self, sentence: &Sentence) -> Vec<Suggestion> {
        let text = sentence.text();
        let mut suggestions = Vec::new();
        for dash in ["–", "—", " – ", " — "].iter().filter(|dash| text.contains(**dash)) {
            let is_letter = |char: Option<char>| char.map_or(false, |char| char.is_ascii_alphabetic());
            for (start, _) in text.char_indices().filter(|(start, _)| !is_letter(text[..*start].chars().next_back())) {
                let mut node = self.entries.root();
                let mut end = start;
                let mut found = None;
                while let Some(current) = node {
                    let rest = &text[end..];
                    let next = match rest.chars().next() {
                        Some(next) => next,
                        None => break,
                    };
                    let (length, letter) = match rest.starts_with(dash) {
                        true => (dash.len(), "-"),
                        false => (next.len_utf8(), &rest[..next.len_utf8()]),
                    };
                    node = current.follow(letter.as_bytes());
                    end += length;
                    if node.map_or(false, |node| value_at(node).is_some()) && !is_letter(text[end..].chars().next()) {
                        found = Some(end);
                    }
                }
                if let Some(end) = found.filter(|end| text[start..*end].contains(dash)) {
                    let place = |byte: usize| {
                        let origin = sentence.span().start();
                        Position { byte: origin.byte + byte, char: origin.char + text[..byte].chars().count() }
                    };
                    let span = Span::from_positions(place(start), place(end));
                    let replacement = text[start..end].replace(dash, "-");
                    suggestions.push(Suggestion::new(self.id.clone(), self.messages[0].clone(), span, vec![replacement]));
                }
            }
        }
        suggestions
    }

    fn with_short(&self, mut suggestions: Vec<Suggestion>) -> Vec<Suggestion> {
        suggestions.iter_mut().for_each(|suggestion| suggestion.set_short(self.short.clone()));
        suggestions
    }
}

/// Replaces the first occurrence of `part`.
fn replace_ignoring_case(text: &str, part: &str, replacement: &str) -> String {
    let (lower_text, lower_part) = (text.to_lowercase(), part.to_lowercase());
    match lower_text.find(&lower_part) {
        // the lowercase characters could have another length
        Some(start) if lower_text.len() == text.len() && lower_part.len() == part.len() => {
            format!("{}{}{}", &text[..start], replacement, &text[start + part.len()..])
        }
        _ => text.to_string(),
    }
}

/// Applies all rules to a sentence.
pub(crate) fn apply(rules: &[TableRule], sentence: &Sentence, resources: Resources) -> Vec<Suggestion> {
    if rules.is_empty() {
        return Vec::new();
    }
    let tokens: Vec<&Token> = sentence.iter().collect();
    let apply = |rule: &TableRule| guard::run(&rule.id, || rule.with_short(rule.apply(sentence, &tokens, resources)));
    rules.iter().flat_map(apply).collect()
}

/// Applies the rules which need the whole text.
pub(crate) fn apply_to_text(rules: &[TableRule], sentences: &[Sentence], resources: Resources) -> Vec<Suggestion> {
    let apply = |rule: &TableRule| {
        guard::run(&rule.id, || match rule.kind {
            Kind::Coherency => rule.with_short(rule.coherency(sentences)),
            Kind::Repeated => rule.with_short(rule.repeated(sentences, resources)),
            _ => Vec::new(),
        })
    };
    rules.iter().flat_map(apply).collect()
}

#[cfg(feature = "compile")]
mod build {
    use super::*;

    impl TableRule {
        pub(crate) fn id(&self) -> &str {
            &self.id
        }

        /// Reads `java_tables.txt`.
        pub(crate) fn read(text: &str) -> Vec<TableRule> {
            let mut rules: Vec<TableRule> = Vec::new();
            let mut entries: Vec<Vec<(String, Vec<u8>)>> = Vec::new();
            for line in text.lines() {
                let columns: Vec<&str> = line.split('\t').collect();
                match (columns[0], rules.last_mut()) {
                    ("#rule", _) => {
                        let kind = match columns[1] {
                            "phrases" => Kind::Phrases,
                            "words" => Kind::Words,
                            "compounds" => Kind::Compounds,
                            "contexts" => Kind::Contexts,
                            "coherency" => Kind::Coherency,
                            "case" => Kind::Case,
                            "texts" => Kind::Texts,
                            "repeated" => Kind::Repeated,
                            "dashes" => Kind::Dashes,
                            "spaces" => Kind::Spaces,
                            other => panic!("unknown kind of rule: {}", other),
                        };
                        rules.push(TableRule {
                            kind,
                            id: columns[2].to_string(),
                            options: columns[3].split_whitespace().map(str::to_string).collect(),
                            messages: Vec::new(),
                            short: None,
                            entries: Dictionary::default(),
                            contexts: Vec::new(),
                            exceptions: Vec::new(),
                            correct_part: None,
                        });
                        entries.push(Vec::new());
                    }
                    ("#message", Some(rule)) => rule.messages.push(columns[1].to_string()),
                    ("#short", Some(rule)) => rule.short = Some(columns[1].to_string()),
                    (_, Some(rule)) if rule.kind == Kind::Contexts => rule.contexts.push(Context::read(&columns)),
                    (key, Some(rule)) => {
                        let value = &line[key.len() + 1..];
                        if value.is_empty() {
                            rule.exceptions.push(key.to_string());
                            continue;
                        }
                        let bits = |name: &str, bit: u8| if value.split(' ').any(|other| other == name) { bit } else { 0 };
                        let value = match rule.kind {
                            Kind::Compounds => {
                                vec![bits("joined", JOINED) | bits("hyphen", HYPHEN) | bits("lowercase", LOWERCASE)]
                            }
                            _ => value.as_bytes().to_vec(),
                        };
                        entries.last_mut().unwrap().push((key.to_string(), value));
                    }
                    (_, None) => panic!("the file has to start with a rule"),
                }
            }
            for (rule, entries) in rules.iter_mut().zip(entries) {
                rule.entries = Dictionary::new(entries);
            }
            rules
        }
    }

    impl Context {
        fn read(columns: &[&str]) -> Context {
            let regex = |column: usize| {
                Regex::from_java_regex(columns[column], false, true).expect("LanguageTool has valid expressions")
            };
            let text = |column: usize| columns.get(column).copied().unwrap_or("").to_string();
            Context {
                words: [regex(0), regex(1)],
                contexts: [regex(2), regex(3)],
                parts: [text(4), text(5)],
                explanations: [text(6), text(7)],
            }
        }
    }
}

#[cfg(all(test, feature = "compile"))]
mod tests {
    use super::*;

    #[test]
    fn ids() {
        assert_eq!(to_id("DE_SIMPLE_REPLACE_Grüße an's Haus", "de"), "DE_SIMPLE_REPLACE_GRUESSE_AN_Q_S_HAUS");
    }

    #[test]
    fn letters() {
        assert!(is_camel_case("iPhone"));
        assert!(!is_camel_case("Phone") && !is_camel_case("phone") && !is_camel_case("iP"));
        assert!(is_capitalized("Phone") && !is_capitalized("PHone"));
        assert_eq!(replace_ignoring_case("Prescribed", "prescr", "proscr"), "proscribed");
    }

    #[test]
    fn reads_tables() {
        let rules = TableRule::read("#rule\tcompounds\tX\tsub_ids\n#message\ta\nlunch time\tjoined \n\\d+ year\thyphen ");
        assert_eq!(rules.len(), 1);
        assert_eq!(rules[0].entries.get("lunch time"), Some(vec![JOINED]));
        assert!(rules[0].has("sub_ids"));
    }
}
