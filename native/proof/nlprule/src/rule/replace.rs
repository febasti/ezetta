//! Rules which replace the words and phrases of a list. Ports of `AbstractSimpleReplaceRule`,
//! `AbstractSimpleReplaceRule2`, `AbstractCheckCaseRule`, `AbstractSimpleReplaceLemmasRule` of Catalan and
//! `AbstractCompoundRule` of [LanguageTool](https://languagetool.org) (LGPL 2.1 or later).
//!
//! The rules and their lists are written by `build/replace_rules.py`.

use crate::{
    rule::synthesizer::Synthesizer,
    types::*,
    utils::{apply_to_first, dictionary::Dictionary, regex::Regex},
};
use serde::{Deserialize, Serialize};

const MAX_TOKENS_IN_PHRASE: usize = 20;
const MAX_TERMS_IN_COMPOUND: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(crate) enum Kind {
    /// Phrases of one or more words
    Phrases,
    /// Phrases with the wrong upper and lower case
    Case,
    /// Single words, and maybe other forms of them
    Words,
    /// All forms of words, the replacements get the same form
    Lemmas,
    /// Phrases which are written with a hyphen or as one word
    Compounds,
    /// Phrases which are written with other upper and lower case, `AbstractSpecificCaseRule`
    SpecificCase,
    /// Words with the exceptions of Ukrainian, see [super::ukrainian::replace]
    Ukrainian,
}

/// A rule without its list, see `replace_rules.py`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "compile", serde(deny_unknown_fields))]
pub(crate) struct Settings {
    kind: Kind,
    pub(crate) id: String,
    /// `$match` and `$suggestions` are replaced
    message: String,
    /// The code of the variant of the language if the rule is only for one
    #[serde(default)]
    pub(crate) variant: Option<String>,
    /// Whether the wrong text is added to the ID
    #[serde(default)]
    has_sub_ids: bool,
    #[serde(default)]
    is_case_sensitive: bool,
    /// Whether other forms of the words are wrong, too
    #[serde(default)]
    checks_lemmas: bool,
    #[serde(default)]
    ignores_tagged: bool,
    #[serde(default)]
    ignores_immunized: bool,
    #[serde(default)]
    ignores_spelling_exceptions: bool,
    #[serde(default)]
    ignores_english_phrases: bool,
    /// The start of tags of words which are ignored, or the whole tag after "="
    #[serde(default)]
    exceptions: Vec<String>,
    /// Only for compounds: `r` and `s` are doubled after a vowel
    #[serde(default)]
    doubles_consonants: bool,
    /// Only for compounds: the replacements have to be in the dictionary
    #[serde(default)]
    suggests_known_words: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct ReplaceRule {
    pub(crate) settings: Settings,
    /// Wrong text -> replacements, separated by "|". They can be followed by a tab and the message.
    ///
    /// For compounds, the value is like in the list: `+` for one word, `*` for a hyphen, `?` for one word in lowercase,
    /// `$` for all of them and `=` for one word or a hyphen.
    entries: Dictionary,
}

/// Reads the rules written by `replace_rules.py`.
#[cfg(feature = "compile")]
pub(crate) fn from_json(json: &str) -> Result<Vec<ReplaceRule>, serde_json::Error> {
    use std::collections::BTreeMap;

    let rules: Vec<serde_json::Map<String, serde_json::Value>> = serde_json::from_str(json)?;
    let parse = |mut rule: serde_json::Map<String, serde_json::Value>| {
        let entries: BTreeMap<String, String> = serde_json::from_value(rule.remove("entries").unwrap_or_default())?;
        Ok(ReplaceRule {
            settings: serde_json::from_value(rule.into())?,
            entries: Dictionary::new(entries.into_iter().map(|(wrong, right)| (wrong, right.into_bytes()))),
        })
    };
    rules.into_iter().map(parse).collect()
}

/// A match which can still be replaced by a longer one
struct Found {
    first: usize,
    last: usize,
    original: String,
    replacements: Vec<String>,
    message: Option<String>,
    id_text: String,
}

impl ReplaceRule {
    pub(crate) fn get(&self, text: &str) -> Option<String> {
        let value = self.entries.get(text)?;
        Some(String::from_utf8(value).expect("the values are valid UTF-8"))
    }

    fn has_prefix(&self, text: &str) -> bool {
        self.entries.root().map_or(false, |root| root.follow(text.as_bytes()).is_some())
    }

    /// The matches of the rule in the sentence.
    pub(crate) fn apply(&self, sentence: &Sentence, synthesizer: Option<&Synthesizer>) -> Vec<Suggestion> {
        let tokens = sentence.tokens();
        let matches = match self.settings.kind {
            Kind::Phrases | Kind::Case => self.phrases(tokens),
            Kind::Words => self.words(tokens),
            Kind::Lemmas => self.lemmas(tokens, synthesizer),
            Kind::Compounds => self.compounds(tokens, sentence.tagger()),
            Kind::SpecificCase => self.specific_case(tokens),
            Kind::Ukrainian => Vec::new(),
        };
        matches.into_iter().map(|found| self.suggestion(tokens, found)).collect()
    }

    fn suggestion(&self, tokens: &[Token], found: Found) -> Suggestion {
        let id = if self.settings.has_sub_ids {
            format!("{}{}", self.settings.id, to_id(&format!("_{}", found.id_text)))
        } else {
            self.settings.id.clone()
        };
        let message = found
            .message
            .unwrap_or_else(|| self.settings.message.clone())
            .replace("$match", &found.original)
            .replace("$suggestions", &found.replacements.join(", "));
        let span = Span::from_positions(tokens[found.first].span().start(), tokens[found.last].span().end());
        Suggestion::new(id, message, span, found.replacements)
    }

    fn is_exception(&self, token: &Token) -> bool {
        self.settings.ignores_immunized && has_mark(token, "_immunized")
            || self.settings.ignores_spelling_exceptions && has_mark(token, "_ignore_spelling")
            || token.word().tags().iter().any(|reading| {
                self.settings.exceptions.iter().any(|exception| match exception.strip_prefix('=') {
                    Some(tag) => reading.pos().as_str() == tag,
                    None => reading.pos().as_str().starts_with(exception.as_str()),
                })
            })
    }

    /// `AbstractSimpleReplaceRule2`
    fn phrases(&self, tokens: &[Token]) -> Vec<Found> {
        let checks_case = self.settings.kind == Kind::Case;
        let mut matches: Vec<Found> = Vec::new();
        let is_start = |token: &Token| is_punctuation_start(token.word().as_str());
        let sentence_start = tokens.iter().position(|token| !is_start(token)).unwrap_or(tokens.len());
        // the last word of a phrase with the right case
        let mut last_correct = None;

        for first in sentence_start..tokens.len() {
            if self.is_exception(&tokens[first]) {
                continue;
            }
            let mut original = String::new();
            for last in first..tokens.len().min(first + MAX_TOKENS_IN_PHRASE) {
                if last > first && tokens[last].has_space_before() {
                    original.push(' ');
                }
                original.push_str(tokens[last].word().as_str());
                let key = if self.settings.is_case_sensitive { original.clone() } else { original.to_lowercase() };
                if !self.has_prefix(&key) {
                    break;
                }
                let entry = match self.get(&key) {
                    Some(entry) => entry,
                    None => continue,
                };
                // keep only the longest match
                if matches.last().map_or(false, |other| other.first <= first && other.last >= last) {
                    continue;
                }
                let (replacements, message) = match entry.split_once('\t') {
                    Some((replacements, message)) => (replacements, Some(message.to_string())),
                    None => (entry.as_str(), None),
                };
                let replacements: Vec<&str> = replacements.split('|').collect();
                let has_camel_case =
                    replacements.iter().any(|replacement| is_camel_case(replacement.split(' ').next().unwrap_or("")));
                let is_first = first == sentence_start;
                if checks_case {
                    if last_correct.map_or(false, |correct| last <= correct) {
                        continue;
                    }
                    if original == replacements[0] || is_first && original == uppercase_first(replacements[0]) {
                        // a match in a correct phrase
                        if matches.last().map_or(false, |other| other.last >= first) {
                            matches.pop();
                        }
                        last_correct = Some(last);
                        continue;
                    }
                    if !has_camel_case && original == original.to_uppercase() {
                        last_correct = Some(last);
                        continue;
                    }
                }

                let is_capitalized = is_capitalized(original.split(' ').next().unwrap_or(""));
                let mut final_replacements: Vec<String> = Vec::new();
                for replacement in replacements {
                    let mut final_replacement = replacement.to_string();
                    if !has_camel_case && (is_first || is_capitalized && !checks_case) {
                        final_replacement = uppercase_first(replacement);
                    }
                    if !checks_case && is_all_uppercase(&original) {
                        final_replacement = replacement.to_uppercase();
                    }
                    if final_replacement == original {
                        // the original is correct
                        final_replacements.clear();
                        break;
                    }
                    if replacement != original && !final_replacements.contains(&final_replacement) {
                        final_replacements.push(final_replacement);
                    }
                }
                if final_replacements.is_empty()
                    || self.settings.ignores_english_phrases && is_in_english_phrase(tokens, first, last)
                {
                    continue;
                }
                if matches.last().map_or(false, |other| other.first >= first && other.last <= last) {
                    matches.pop();
                }
                matches.push(Found {
                    first,
                    last,
                    id_text: original.clone(),
                    original: original.clone(),
                    replacements: final_replacements,
                    message: message.filter(|message| !message.starts_with("http")),
                });
            }
        }
        matches
    }

    fn is_ignored_word(&self, token: &Token) -> bool {
        has_mark(token, "_immunized")
            || has_mark(token, "_ignore_spelling")
            || self.is_exception(token)
            || self.settings.ignores_tagged && crate::rule::spelling::is_tagged(token)
    }

    /// `AbstractSimpleReplaceRule`, no language with this rule synthesizes the replacements
    fn words(&self, tokens: &[Token]) -> Vec<Found> {
        let mut matches = Vec::new();
        for (i, token) in tokens.iter().enumerate().filter(|(_, token)| !self.is_ignored_word(token)) {
            let word = token.word().as_str();
            let replacements = self.word_replacements(token);
            if replacements.is_empty() {
                continue;
            }
            matches.push(Found {
                first: i,
                last: i,
                original: word.to_string(),
                id_text: word.to_string(),
                replacements,
                message: None,
            });
        }
        matches
    }

    /// The replacements of a word or its lemmas in the case of the word
    pub(crate) fn word_replacements(&self, token: &Token) -> Vec<String> {
        let word = token.word().as_str();
        let clean = |word: &str| {
            if self.settings.is_case_sensitive {
                word.to_string()
            } else {
                word.to_lowercase()
            }
        };
        let mut replacements: Vec<String> = Vec::new();
        let mut add = |entry: String| {
            for replacement in entry.split('|') {
                if !replacements.iter().any(|other| other == replacement) {
                    replacements.push(replacement.to_string());
                }
            }
        };
        if let Some(entry) = self.get(word).or_else(|| self.get(&clean(word))) {
            add(entry);
        } else if self.settings.checks_lemmas {
            let lemmas = token.word().tags().iter().map(|reading| reading.lemma().as_str());
            lemmas
                .filter(|lemma| self.entries.contains_key(lemma))
                .filter_map(|lemma| self.get(&clean(lemma)))
                .for_each(&mut add);
        }
        if is_all_uppercase(word) {
            replacements.iter_mut().for_each(|replacement| *replacement = replacement.to_uppercase());
        }
        replacements.retain(|replacement| replacement != word);
        self.adjust_case(word, &mut replacements);
        replacements
    }

    fn adjust_case(&self, word: &str, replacements: &mut [String]) {
        if !self.settings.is_case_sensitive && word.chars().next().map_or(false, char::is_uppercase) {
            replacements.iter_mut().for_each(|replacement| *replacement = uppercase_first(replacement));
        }
    }

    /// `AbstractSimpleReplaceLemmasRule`
    fn lemmas(&self, tokens: &[Token], synthesizer: Option<&Synthesizer>) -> Vec<Found> {
        let mut matches = Vec::new();
        for (i, token) in tokens.iter().enumerate().filter(|(_, token)| !self.is_ignored_word(token)) {
            let readings = token.word().tags();
            let (entry, reading) = match readings
                .iter()
                .find_map(|reading| Some((self.get(reading.lemma().as_str())?, reading)))
            {
                Some(found) => found,
                None => continue,
            };
            let mut replacements = Vec::new();
            for lemma in entry.split('|') {
                let tag = reading.pos().as_str();
                let forms = |tag: &str| {
                    synthesizer.map_or(Vec::new(), |synthesizer| synthesizer.synthesize_regex(lemma, &Regex::new(tag.into())))
                };
                let mut synthesized = forms(tag);
                if synthesized.is_empty() {
                    // try with another gender
                    synthesized = forms(&any_gender(tag));
                }
                if synthesized.is_empty() {
                    synthesized.push(lemma.to_string());
                }
                replacements.extend(synthesized);
            }
            self.adjust_case(token.word().as_str(), &mut replacements);
            matches.push(Found {
                first: i,
                last: i,
                original: token.word().as_str().to_string(),
                id_text: reading.lemma().as_str().to_string(),
                replacements,
                message: None,
            });
        }
        matches
    }

    /// `AbstractSpecificCaseRule`
    fn specific_case(&self, tokens: &[Token]) -> Vec<Found> {
        let mut matches = Vec::new();
        for first in 0..tokens.len() {
            let mut original = String::new();
            for last in first..tokens.len() {
                if last > first {
                    original.push(' ');
                }
                original.push_str(tokens[last].word().as_str());
                let key = original.to_lowercase();
                if !self.has_prefix(&key) {
                    break;
                }
                let replacement = match self.get(&key) {
                    Some(replacement) if replacement != original && !is_all_uppercase(&original) => replacement,
                    _ => continue,
                };
                if first > 0 || replacement.starts_with(char::is_uppercase) {
                    matches.push(Found {
                        first,
                        last,
                        original: original.clone(),
                        id_text: original.clone(),
                        replacements: vec![replacement],
                        message: None,
                    });
                }
            }
        }
        matches
    }

    /// `AbstractCompoundRule`
    fn compounds(&self, tokens: &[Token], tagger: &crate::tokenizer::tag::Tagger) -> Vec<Found> {
        let mut matches: Vec<Found> = Vec::new();
        // immunized words are skipped as if they were not there
        let used: Vec<usize> = (0..tokens.len()).filter(|i| !has_mark(&tokens[*i], "_immunized")).collect();
        for start in 0..used.len() {
            // phrases with a lowercase first word can start with an uppercase letter at the start of the sentence, there
            // LanguageTool counts the start as one of the words
            let max_terms = if start == 0 { MAX_TERMS_IN_COMPOUND - 1 } else { MAX_TERMS_IN_COMPOUND };
            let mut text = String::new();
            let mut candidates = Vec::new();
            for i in used[start..].iter().copied().take(MAX_TERMS_IN_COMPOUND) {
                if i > used[start] && tokens[i].has_space_before() {
                    text.push(' ');
                }
                text.push_str(tokens[i].word().as_str());
                let mut key = normalize_compound(&text);
                if !self.has_prefix(&key) && !self.has_prefix(&lowercase_first(&key)) {
                    break;
                }
                if candidates.len() < max_terms || start == 0 {
                    if start == 0 && candidates.len() < max_terms && !self.entries.contains_key(&key) {
                        key = lowercase_first(&key);
                    }
                    candidates.push((i, key, text.clone()));
                }
            }
            // longer phrases first
            for (last, key, original) in candidates.into_iter().rev() {
                let mark = match self.entries.get(&key) {
                    Some(mark) => mark[0],
                    None => continue,
                };
                if let Some(found) = self.compound(tokens, used[start], last, &key, &original, mark, tagger) {
                    matches.push(found);
                }
                break;
            }
        }
        matches
    }

    #[allow(clippy::too_many_arguments)]
    fn compound(
        &self,
        tokens: &[Token],
        first: usize,
        last: usize,
        key: &str,
        original: &str,
        mark: u8,
        tagger: &crate::tokenizer::tag::Tagger,
    ) -> Option<Found> {
        let allows_hyphen = matches!(mark, b'*' | b'$' | b'=');
        if allows_hyphen && !original.contains(' ') {
            // it is already joined
            return None;
        }
        let with_hyphen = original.replace(' ', "-");
        let mut replacements = Vec::new();
        if allows_hyphen {
            replacements.push(with_hyphen.clone());
        }
        let has_uppercase_word = original.split(' ').any(|part| part != "-" && is_all_uppercase(part));
        if mark != b'*' && !has_uppercase_word {
            replacements.push(self.join_compound(original, matches!(mark, b'?' | b'$')));
        }
        if key.split(' ').next().map_or(false, |part| part.chars().count() == 1) {
            replacements = vec![with_hyphen];
        }
        let is_known = |text: &String| tagger.get_tags(text).next().is_some();
        for replacement in &mut replacements {
            while replacement.contains("--") {
                *replacement = replacement.replace("--", "-");
            }
        }
        replacements.retain(|replacement| {
            replacement != original && (!self.settings.suggests_known_words || is_known(replacement))
        });
        if replacements.is_empty() {
            return None;
        }
        Some(Found {
            first,
            last,
            original: original.to_string(),
            id_text: key.to_string(),
            replacements,
            message: None,
        })
    }

    fn join_compound(&self, text: &str, lowercases_parts: bool) -> String {
        let mut joined = String::new();
        for part in text.replace('-', " ").split(' ') {
            let ends_with_vowel = joined.to_lowercase().ends_with(|char| "aeiou".contains(char));
            let part = if lowercases_parts && !joined.is_empty() { lowercase_first(part) } else { part.to_string() };
            if self.settings.doubles_consonants && ends_with_vowel && part.len() > 1 {
                joined.extend(part.chars().next().filter(|char| "rsRS".contains(*char)));
            }
            joined.push_str(&part);
        }
        joined
    }
}

pub(crate) fn has_mark(token: &Token, mark: &str) -> bool {
    token.chunks().iter().any(|chunk| chunk == mark)
}

/// Whether the match is a part of several English words, `isRuleMatchException` of `SimpleReplaceAnglicism`
fn is_in_english_phrase(tokens: &[Token], first: usize, last: usize) -> bool {
    let is_english = |i: usize| {
        let readings = tokens.get(i).map_or(&[][..], |token| token.word().tags());
        readings.iter().any(|reading| reading.pos().as_str() == "_english_ignore_")
    };
    is_english(first) && first > 0 && is_english(first - 1) || is_english(last) && is_english(last + 1)
}

/// The tag with any gender, only for Catalan
fn any_gender(tag: &str) -> String {
    let chars: Vec<char> = tag.chars().collect();
    let is_gender = |i: usize| {
        matches!(chars[i], 'M' | 'F' | 'C') && chars.get(i + 1).map_or(false, |number| matches!(number, 'S' | 'P'))
    };
    (0..chars.len()).map(|i| if is_gender(i) { '.' } else { chars[i] }).collect()
}

fn normalize_compound(text: &str) -> String {
    let mut text = text.trim().replace(" - ", " ").replace('-', " ");
    // a hyphen at the start or end stays a space, so it is no part of a compound
    while text.contains("  ") {
        text = text.replace("  ", " ");
    }
    text
}

/// `StringTools.toId`
pub(crate) fn to_id(text: &str) -> String {
    let text = text.to_uppercase().replace('\'', "_Q_");
    let is_kept = |char: char| {
        char.is_ascii_uppercase() || ('\u{c0}'..='\u{de}').contains(&char) && char != '\u{d7}'
    };
    text.chars().map(|char| if is_kept(char) { char } else { '_' }).collect()
}

fn is_punctuation_start(word: &str) -> bool {
    let mut chars = word.chars();
    let has_one_char = chars.next().is_some() && chars.next().is_none();
    word.chars().any(|char| char.is_ascii_digit()) || has_one_char && !word.chars().all(char::is_alphabetic)
}

fn is_all_uppercase(text: &str) -> bool {
    !text.chars().any(char::is_lowercase)
}

fn is_capitalized(word: &str) -> bool {
    let mut chars = word.chars();
    chars.next().map_or(false, char::is_uppercase) && !chars.any(|char| char.is_alphabetic() && !char.is_lowercase())
}

fn is_camel_case(word: &str) -> bool {
    let rest = word.trim_start_matches(|char: char| char.is_ascii_lowercase());
    rest.len() < word.len()
        && rest.len() > 1
        && rest.starts_with(|char: char| char.is_ascii_uppercase())
        && rest.chars().all(|char| char.is_ascii_alphabetic())
}

fn uppercase_first(text: &str) -> String {
    apply_to_first(text, |char| char.to_uppercase().collect())
}

fn lowercase_first(text: &str) -> String {
    apply_to_first(text, |char| char.to_lowercase().collect())
}
