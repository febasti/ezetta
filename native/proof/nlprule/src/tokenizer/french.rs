//! The readings of French words.
//! Port of `FrenchTagger` of [LanguageTool](https://languagetool.org) (LGPL 2.1 or later).

use super::tag::Tagger;
use crate::types::*;
use crate::utils::{is_title_case, is_uppercase};

const VOWELS: &str = "aeiouêàéèíòóïü";

const NOUN_PREFIXES: &[&str] = &[
    "post-", "sur-", "mini-", "méga-", "demi-", "péri-", "anti-", "géo-", "nord-", "sud-", "néo-", "ultra-", "pro-",
    "inter-", "micro-", "macro-", "sous-", "haut-", "auto-", "ré-", "pré-", "super-", "vice-", "hyper-", "proto-",
    "grand-", "pseudo-",
];

/// Words after a verb with a hyphen, which are no names in title case
const PRONOUNS: &[&str] = &[
    "-Le", "-Les", "-La", "-Elle", "-Elles", "-On", "-Tu", "-Vous", "-Il", "-Ils", "-Ce",
];

/// The rules know which apostrophe a word was written with by its chunk, the word itself always has a straight one
pub(super) fn apostrophe_chunk(word: &str) -> Option<&'static str> {
    if word.chars().count() < 2 {
        None
    } else if word.contains('’') {
        Some("containsTypographicApostrophe")
    } else if word.contains('\'') {
        Some("containsTypewriterApostrophe")
    } else {
        None
    }
}

pub(crate) fn tags<'t>(tagger: &'t Tagger, word: &str) -> Vec<WordData<'t>> {
    let tags = tags_of_spelling(tagger, word);
    if tags.is_empty() && word.to_lowercase().contains("oe") {
        return tags_of_spelling(tagger, &word.replace("oe", "œ").replace("OE", "Œ"));
    }
    tags
}

fn tags_of_spelling<'t>(tagger: &'t Tagger, word: &str) -> Vec<WordData<'t>> {
    let lower = word.to_lowercase();
    let is_hyphenated_title_case = word.contains('-') && !PRONOUNS.contains(&word) && word == title_case(&lower);

    let mut tags: Vec<_> = tagger.get_raw(word).collect();
    if lower != word && (is_uppercase(word) || is_title_case(word) || is_hyphenated_title_case) {
        tags.extend(tagger.get_raw(&lower));
    }
    if tags.is_empty() && is_uppercase(word) {
        tags.extend(tagger.get_raw(&title_case(&lower)));
    }
    if tags.is_empty() {
        tags = tags_without_prefix(tagger, &lower);
    }
    tags
}

/// `convertToTitleCaseIteratingChars`
fn title_case(word: &str) -> String {
    let mut is_start = true;
    let mut title = String::with_capacity(word.len());
    for char in word.chars() {
        if char == '-' || char.is_whitespace() {
            is_start = true;
            title.push(char);
        } else if is_start {
            is_start = false;
            title.extend(char.to_uppercase());
        } else {
            title.push(char);
        }
    }
    title
}

/// The readings of the word after a prefix, with the prefix in front of the lemma
fn tags_without_prefix<'t>(tagger: &'t Tagger, word: &str) -> Vec<WordData<'t>> {
    let is_verb = |tag: &str| tag.starts_with("V ");
    let is_noun = |tag: &str| tag.starts_with("N ") || tag.starts_with("J ") || tag.starts_with("V ppa");
    let with_prefix = |prefix: &str, rest: &str, is_kind: &dyn Fn(&str) -> bool| -> Vec<WordData<'t>> {
        tagger
            .get_raw(rest)
            .filter(|reading| is_kind(reading.pos().as_str()))
            .map(|reading| {
                let lemma = format!("{}{}", prefix, reading.lemma().as_str());
                WordData::new(tagger.id_word(lemma.into()), *reading.pos())
            })
            .collect()
    };

    // the longer prefix can not match with the shorter one, whose rest has no hyphen at the start
    let prefixes = [("auto-", true), ("auto", true), ("re-", true), ("sur-", true), ("mini", false), ("méga", false)];
    for (prefix, is_for_verbs) in prefixes.iter() {
        if let Some(rest) = word.strip_prefix(prefix).filter(|rest| is_long(rest)) {
            let tags = if *is_for_verbs {
                with_prefix(prefix, rest, &is_verb)
            } else {
                with_prefix(prefix, rest, &is_noun)
            };
            if !tags.is_empty() {
                return tags;
            }
        }
    }
    NOUN_PREFIXES
        .iter()
        .find_map(|prefix| Some((prefix, word.strip_prefix(prefix)?)))
        .map_or_else(Vec::new, |(prefix, rest)| with_prefix(prefix, rest, &is_noun))
}

/// `[^-].*[vowel].+[vowel].*`
fn is_long(word: &str) -> bool {
    let vowels: Vec<usize> = word
        .chars()
        .enumerate()
        .skip(1)
        .filter(|(_, char)| VOWELS.contains(*char))
        .map(|(i, _)| i)
        .collect();
    let is_apart = matches!((vowels.first(), vowels.last()), (Some(first), Some(last)) if last - first >= 2);
    !word.starts_with('-') && is_apart
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_long_words() {
        assert!(!is_long("coup"));
        assert!(is_long("financer"));
        assert!(!is_long("-financer"));
    }

    #[test]
    fn converts_to_title_case() {
        assert_eq!(title_case("saint-étienne"), "Saint-Étienne");
    }
}
