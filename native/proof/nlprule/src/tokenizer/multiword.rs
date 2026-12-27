//! Tags phrases of a list (e.g. names of cities) which consist of several words.
//! A port of `MultiWordChunker` of [LanguageTool](https://languagetool.org) (LGPL 2.1 or later).

use crate::types::*;
use crate::utils::dictionary::Dictionary;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;

const MAX_TOKENS: usize = 20;
/// Phrases with this tag are only ignored by the speller
const NO_TAG: &str = "_NONE_";
/// Is only used for a single word if it has no other reading
const LOW_PRIORITY_TAG: &str = "NPCN000";

/// How the phrases of a list are used, like the language sets up its chunkers.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub(crate) struct MultiwordOptions {
    first_capitalized: bool,
    all_uppercase: bool,
    titlecase: bool,
    ignore_spelling: bool,
    /// Whether all words get the tag `<TAG>`, not only the first one (`MultiWordChunker2`)
    marks_all_words: bool,
    /// The tag of all phrases, `None` if the list has tags
    #[serde(skip)]
    #[allow(dead_code)] // used in compile module
    pub(crate) tag: Option<&'static str>,
    /// Whether it is the list for all languages
    #[serde(skip)]
    #[allow(dead_code)] // used in compile module
    pub(crate) is_global: bool,
}

#[allow(dead_code)] // used in compile module
impl MultiwordOptions {
    /// The lists of a language in the order they are applied
    pub(crate) fn of(language: &str) -> Vec<Self> {
        let global = |tag, ignore_spelling| MultiwordOptions {
            all_uppercase: true,
            ignore_spelling,
            tag: Some(tag),
            is_global: true,
            ..Default::default()
        };
        let own = MultiwordOptions {
            first_capitalized: true,
            all_uppercase: true,
            ..Default::default()
        };
        match language {
            "fr" => vec![global(NO_TAG, true), own],
            "es" | "ca" => vec![global(LOW_PRIORITY_TAG, false), own],
            "pt" => vec![
                MultiwordOptions { titlecase: true, ..global(LOW_PRIORITY_TAG, true) },
                MultiwordOptions { titlecase: true, ignore_spelling: true, ..own },
            ],
            "nl" | "de" => vec![
                global(NO_TAG, true),
                MultiwordOptions { ignore_spelling: true, tag: Some(NO_TAG), ..own },
            ],
            "en" => vec![
                MultiwordOptions { first_capitalized: true, ..global(NO_TAG, true) },
                MultiwordOptions { ignore_spelling: true, ..own },
            ],
            "uk" => vec![MultiwordOptions { first_capitalized: true, marks_all_words: true, ..Default::default() }],
            _ => vec![MultiwordOptions::default()],
        }
    }
}

/// Phrases, sorted by their lowercase form
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(from = "StoredList", into = "StoredList")]
pub(crate) struct MultiwordList {
    text: String,
    /// The end of each phrase in the text
    ends: Vec<u32>,
    /// The index of the tag of each phrase
    tags: Vec<u16>,
    tag_names: Vec<String>,
    options: MultiwordOptions,
}

/// How a list is stored in a file: as a dictionary, which takes less space than the text.
#[derive(Serialize, Deserialize)]
struct StoredList {
    /// Lowercase phrase -> its number among those with this form (one byte), the index of its tag (two bytes) and the
    /// phrase, which is empty if each word starts with an uppercase letter, and "=" if it is lowercase
    phrases: Dictionary,
    tag_names: Vec<String>,
    options: MultiwordOptions,
}

/// Ends the phrase in a value of [StoredList]
const PHRASE_END: u8 = 0;

fn stored_phrase<'p>(phrase: &'p str, lowercase: &str) -> &'p str {
    if phrase == lowercase {
        "="
    } else if phrase == title_case(lowercase, |_| false) {
        ""
    } else {
        phrase
    }
}

impl From<MultiwordList> for StoredList {
    fn from(list: MultiwordList) -> Self {
        let mut last = String::new();
        let mut number = 0;
        let entries = (0..list.ends.len()).map(|index| {
            let phrase = list.phrase(index);
            let key: String = lowercase(phrase).collect();
            number = if key == last { number + 1 } else { 0 };
            last = key.clone();
            let mut value = vec![number];
            value.extend(&list.tags[index].to_be_bytes());
            value.extend(stored_phrase(phrase, &key).bytes());
            value.push(PHRASE_END);
            (key, value)
        });
        StoredList {
            phrases: Dictionary::new(entries.collect::<Vec<_>>()),
            tag_names: list.tag_names,
            options: list.options,
        }
    }
}

impl From<StoredList> for MultiwordList {
    fn from(stored: StoredList) -> Self {
        let mut list = MultiwordList {
            text: String::new(),
            ends: Vec::new(),
            tags: Vec::new(),
            tag_names: stored.tag_names,
            options: stored.options,
        };
        stored.phrases.for_each_entry("", |key, value| {
            match &value[3..value.len() - 1] {
                b"=" => list.text.push_str(key),
                b"" => list.text.push_str(&title_case(key, |_| false)),
                phrase => list.text.push_str(std::str::from_utf8(phrase).expect("phrases are valid UTF-8")),
            }
            list.ends.push(list.text.len() as u32);
            list.tags.push(u16::from_be_bytes([value[1], value[2]]));
            true
        });
        list
    }
}

fn lowercase(text: &str) -> impl Iterator<Item = char> + '_ {
    text.chars().flat_map(|char| char.to_lowercase())
}

impl MultiwordList {
    #[allow(dead_code)] // used in compile module
    pub(crate) fn new(mut entries: Vec<(String, String)>, options: MultiwordOptions) -> Self {
        // single words are in the word list of the speller already
        entries.retain(|(phrase, tag)| tag != NO_TAG || !phrase.chars().all(char::is_alphanumeric));
        // the order of phrases which only differ in their case is important
        entries.sort_by(|a, b| lowercase(&a.0).cmp(lowercase(&b.0)));

        let mut tag_names: Vec<_> = entries.iter().map(|(_, tag)| tag.clone()).collect();
        tag_names.sort_unstable();
        tag_names.dedup();

        let mut list = MultiwordList {
            text: String::new(),
            ends: Vec::new(),
            tags: Vec::new(),
            tag_names,
            options,
        };
        for (phrase, tag) in entries {
            list.text.push_str(&phrase);
            list.ends.push(list.text.len() as u32);
            list.tags.push(list.tag_names.binary_search(&tag).unwrap() as u16);
        }
        list
    }

    fn phrase(&self, index: usize) -> &str {
        let start = if index == 0 { 0 } else { self.ends[index - 1] as usize };
        &self.text[start..self.ends[index] as usize]
    }

    /// Index of the first phrase which is not before the text
    fn lower_bound(&self, text: &str) -> usize {
        let (mut start, mut end) = (0, self.ends.len());
        while start < end {
            let middle = (start + end) / 2;
            if lowercase(self.phrase(middle)).cmp(lowercase(text)) == Ordering::Less {
                start = middle + 1;
            } else {
                end = middle;
            }
        }
        start
    }

    /// The phrase the text is a form of
    fn find(&self, text: &str, start: usize) -> Option<usize> {
        let mut found = None;
        for index in start..self.ends.len() {
            let phrase = self.phrase(index);
            if !lowercase(phrase).eq(lowercase(text)) {
                break;
            }
            if phrase == text || (found.is_none() && self.is_case_variant(phrase, text)) {
                found = Some(index);
            }
        }
        found
    }

    fn is_case_variant(&self, phrase: &str, text: &str) -> bool {
        if self.options.all_uppercase && !is_camel_case(phrase) && phrase.to_uppercase() == text {
            return true;
        }
        if !self.options.first_capitalized {
            return false;
        }
        if uppercase_first(phrase) == text {
            return true;
        }
        self.options.titlecase
            && phrase.contains(' ')
            && phrase.split(' ').all(|word| word.chars().next().map_or(false, char::is_lowercase))
            && (title_case(phrase, |_| false) == text || title_case(phrase, is_lowercase_in_titles) == text)
    }

    fn apply<'t>(&'t self, sentence: &mut IncompleteSentence<'t>) {
        let tagger = sentence.tagger();
        let mut tokens: Vec<_> = sentence.iter_mut().collect();

        for first in 0..tokens.len() {
            let mut text = String::new();
            // LanguageTool counts whitespace, too
            let mut token_count = 0;

            for last in first..tokens.len() {
                if last > first && tokens[last].has_space_before() {
                    text.push(' ');
                    token_count += 1;
                }
                text.push_str(tokens[last].word().as_str());
                token_count += 1;
                if token_count > MAX_TOKENS {
                    break;
                }

                let start = self.lower_bound(&text);
                if let Some(index) = self.find(&text, start) {
                    let tag = self.tag_names[self.tags[index] as usize].as_str();
                    let lemma = tagger.id_word(self.phrase(index).into());
                    let reading = |tag: &str| WordData::new(lemma.clone(), tagger.id_tag_stored(tag));
                    if tag == NO_TAG {
                    } else if self.options.marks_all_words {
                        for token in &mut tokens[first..=last] {
                            token.word_mut().push(reading(&format!("<{}>", tag)));
                        }
                    } else if first < last {
                        tokens[first].word_mut().push(reading(&format!("<{}>", tag)));
                        tokens[last].word_mut().push(reading(&format!("</{}>", tag)));
                    } else if tag != LOW_PRIORITY_TAG || tokens[first].word().tags().is_empty() {
                        tokens[first].word_mut().push(reading(tag));
                    }
                    if self.options.ignore_spelling {
                        for token in &mut tokens[first..=last] {
                            if !token.chunks().iter().any(|chunk| chunk == "_ignore_spelling") {
                                token.chunks_mut().push("_ignore_spelling".into());
                            }
                        }
                    }
                }

                let mut next = if start < self.ends.len() { lowercase(self.phrase(start)) } else { break };
                if !lowercase(&text).all(|char| next.next() == Some(char)) {
                    break;
                }
            }
        }
    }
}

fn uppercase_first(text: &str) -> String {
    crate::utils::apply_to_first(text, |char| char.to_uppercase().collect())
}

/// Like "iPhone"
fn is_camel_case(text: &str) -> bool {
    let rest = text.trim_start_matches(|char: char| char.is_ascii_lowercase());
    rest.len() < text.len()
        && rest.len() > 1
        && rest.starts_with(|char: char| char.is_ascii_uppercase())
        && rest.chars().all(|char| char.is_ascii_alphabetic())
}

fn title_case(phrase: &str, is_lowercase: impl Fn(&str) -> bool) -> String {
    phrase
        .split(' ')
        .enumerate()
        .map(|(i, word)| {
            if i > 0 && is_lowercase(word) {
                word.to_string()
            } else {
                uppercase_first(word)
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The exceptions of all languages from `StringTools.titlecaseGlobal`
fn is_lowercase_in_titles(word: &str) -> bool {
    const EXCEPTIONS: &str = " of in on the a an and or e ou que de do dos da das o os as no nos na nas ao aos à às \
        et qui du des en le les la un une au aux y u el los las unos una unas del nel al von im am vom und oder dass \
        ob der die das dem den ein eines einem einen einer eine kein keines keinem keinen keiner keine van het een ";
    EXCEPTIONS.split_whitespace().any(|exception| exception == word)
}

/// The lists of phrases of a language
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MultiwordTagger {
    lists: Vec<MultiwordList>,
    /// Whether the readings of a phrase replace the ones of its words
    replaces_readings: bool,
    /// Whether the disambiguation rules are applied before
    pub(crate) is_after_rules: bool,
}

impl MultiwordTagger {
    #[allow(dead_code)] // used in compile module
    pub(crate) fn new(lists: Vec<MultiwordList>, language: &str) -> Self {
        MultiwordTagger {
            lists,
            replaces_readings: matches!(language, "fr" | "es" | "ca" | "pt" | "en"),
            is_after_rules: matches!(language, "pl" | "sv"),
        }
    }

    #[allow(dead_code)] // used in compile module
    pub(crate) fn is_empty(&self) -> bool {
        self.lists.iter().all(|list| list.ends.is_empty())
    }

    /// All tags the phrases and their words can get
    #[allow(dead_code)] // used in compile module
    pub(crate) fn tags(&self) -> std::collections::HashSet<String> {
        self.lists
            .iter()
            .flat_map(|list| &list.tag_names)
            .filter(|tag| *tag != NO_TAG)
            .flat_map(|tag| vec![tag.clone(), format!("<{}>", tag), format!("</{}>", tag), next_tag(tag)])
            .collect()
    }

    /// Adds the readings of the phrases in the sentence.
    pub fn apply<'t>(&'t self, sentence: &mut IncompleteSentence<'t>) {
        for list in &self.lists {
            list.apply(sentence);
        }
        if self.replaces_readings {
            replace_readings(sentence);
        }
    }
}

/// The tag of the second and further words of a phrase
fn next_tag(tag: &str) -> String {
    if tag.starts_with("NC") && tag.len() >= 4 && tag.is_ascii() {
        // Spanish, Portuguese, Catalan
        format!("AQ0{}0", &tag[2..4])
    } else if let Some(rest) = tag.strip_prefix("N ") {
        // French
        format!("J {}", rest)
    } else {
        tag.to_string()
    }
}

/// `<N m s>`, `</N m s>` becomes `N m s`, `J m s`, the other readings of these words are removed.
fn replace_readings(sentence: &mut IncompleteSentence) {
    let tagger = sentence.tagger();
    let mut tokens: Vec<_> = sentence.iter_mut().collect();
    let mut index = 0;

    while index < tokens.len() {
        let mut longest: Option<(usize, WordId, String)> = None;
        for reading in tokens[index].word().tags() {
            let tag = match reading.pos().as_str().strip_prefix('<').and_then(|tag| tag.strip_suffix('>')) {
                Some(tag) if !tag.starts_with('/') => tag,
                _ => continue,
            };
            let end_tag = format!("</{}>", tag);
            let end = (index + 1..tokens.len()).find(|end| {
                tokens[*end]
                    .word()
                    .tags()
                    .iter()
                    .any(|other| other.pos().as_str() == end_tag && other.lemma() == reading.lemma())
            });
            if let Some(end) = end.filter(|end| longest.as_ref().map_or(true, |longest| *end >= longest.0)) {
                longest = Some((end, reading.lemma().clone(), tag.to_string()));
            }
        }

        if let Some((end, lemma, tag)) = longest {
            let next_tag = next_tag(&tag);
            for (i, token) in tokens[index..=end].iter_mut().enumerate() {
                let tag = if i == 0 { &tag } else { &next_tag };
                token.word_mut().clear();
                token.word_mut().push(WordData::new(lemma.clone(), tagger.id_tag_stored(tag)));
            }
            index = end;
        }
        index += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(entries: &[(&str, &str)], options: MultiwordOptions) -> MultiwordList {
        let entries = entries.iter().map(|(phrase, tag)| (phrase.to_string(), tag.to_string()));
        MultiwordList::new(entries.collect(), options)
    }

    fn find<'a>(list: &'a MultiwordList, text: &str) -> Option<&'a str> {
        Some(list.phrase(list.find(text, list.lower_bound(text))?))
    }

    #[test]
    fn finds_case_variants() {
        let entries = [("en bloc", "A"), ("New York", "Z"), ("new york", "N"), ("iPhone", "Z")];
        let exact = list(&entries, Default::default());
        assert_eq!(find(&exact, "en bloc"), Some("en bloc"));
        assert_eq!(find(&exact, "En bloc"), None);
        assert_eq!(find(&exact, "New York"), Some("New York"));
        assert_eq!(find(&exact, "new york"), Some("new york"));

        let variants = list(&entries, MultiwordOptions::of("pt").pop().unwrap());
        assert_eq!(find(&variants, "En bloc"), Some("en bloc"));
        assert_eq!(find(&variants, "EN BLOC"), Some("en bloc"));
        assert_eq!(find(&variants, "En Bloc"), Some("en bloc"));
        assert_eq!(find(&variants, "eN bloc"), None);
        assert_eq!(find(&variants, "IPHONE"), None);
        assert_eq!(find(&variants, "en"), None);
    }
}
