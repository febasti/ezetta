//! The readings of Spanish words.
//! Port of `SpanishTagger` of [LanguageTool](https://languagetool.org) (LGPL 2.1 or later).

use super::tag::Tagger;
use crate::types::*;
use crate::utils::{apply_to_first, is_title_case, is_uppercase};

/// Prefixes which make no compound with the adjective after the hyphen
const NO_ADJECTIVES: &[&str] = &["anti", "pre", "ex", "pro", "afro", "ultra", "super", "súper"];

const VOWELS: &str = "aeiouàéèíòóïü";

pub(crate) fn tags<'t>(tagger: &'t Tagger, word: &str) -> Vec<WordData<'t>> {
    let lower = word.to_lowercase();
    let (is_upper, is_title) = (is_uppercase(word), is_title_case(word));
    let is_mixed = lower != word && !is_upper && !is_title;

    let mut tags: Vec<_> = tagger.get_raw(word).collect();
    if lower != word && !is_mixed {
        tags.extend(tagger.get_raw(&lower));
    }
    if is_upper {
        tags.extend(tagger.get_raw(&apply_to_first(&lower, |char| char.to_uppercase().collect())));
    }
    if tags.is_empty() && !is_mixed {
        tags = derived_tags(tagger, &lower);
    }
    tags
}

/// The readings of adverbs in "-mente", verbs and adjectives with a prefix, and two adjectives with a hyphen
fn derived_tags<'t>(tagger: &'t Tagger, word: &str) -> Vec<WordData<'t>> {
    let has = |word: &str, is_kind: &dyn Fn(&str) -> bool| tagger.get_raw(word).any(|data| is_kind(data.pos().as_str()));
    let lemma_id = |lemma: String| tagger.id_word(lemma.into());

    let is_feminine = |tag: &str| {
        let bytes = tag.as_bytes();
        tag == "VMP00SF"
            || bytes.len() == 6 && (tag.starts_with("AQ") || tag.starts_with("AO")) && matches!(bytes[3], b'F' | b'C') && bytes[4] == b'S'
    };
    let adverb = word.strip_suffix("mente").filter(|adjective| !adjective.is_empty() && has(adjective, &is_feminine));
    if adverb.is_some() {
        return vec![WordData::new(lemma_id(word.to_string()), tagger.id_tag("RG"))];
    }

    let with_prefix = |prefix: &str, rest: &str, is_kind: &dyn Fn(&str) -> bool| -> Vec<WordData<'t>> {
        let readings = tagger.get_raw(rest).filter(|data| is_kind(data.pos().as_str()));
        readings.map(|data| WordData::new(lemma_id(format!("{}{}", prefix, data.lemma().as_str())), *data.pos())).collect()
    };
    if let Some((prefix, rest)) = verb_prefix(word) {
        return with_prefix(prefix, rest, &|tag| tag.starts_with('V'));
    }
    if let Some(rest) = word.strip_prefix("super").filter(|rest| has_two_syllables(rest)) {
        return with_prefix("super", rest, &|tag| tag.starts_with("AQ") || is_participle(tag));
    }

    // "económico-sociales"
    let (first, second) = match word.rfind('-') {
        Some(hyphen) if hyphen > 0 && hyphen + 1 < word.len() => (&word[..hyphen], &word[hyphen + 1..]),
        _ => return Vec::new(),
    };
    let is_masculine = |tag: &str| {
        let bytes = tag.as_bytes();
        tag.starts_with("AQ") && bytes.len() == 6 && matches!(&bytes[3..5], b"MS" | b"CS" | b"MN")
    };
    if NO_ADJECTIVES.contains(&first) || !has(first, &is_masculine) {
        return Vec::new();
    }
    let adjective = tagger.get_raw(second).find(|data| data.pos().as_str().len() > 2 && data.pos().as_str().starts_with("AQ"));
    let with_first = |data: WordData<'t>| WordData::new(lemma_id(format!("{}-{}", first, data.lemma().as_str())), *data.pos());
    adjective.map(with_first).into_iter().collect()
}

/// `V.P.*`
fn is_participle(tag: &str) -> bool {
    tag.starts_with('V') && tag.as_bytes().get(2) == Some(&b'P')
}

/// "autoexaminar", "autorregular"
fn verb_prefix(word: &str) -> Option<(&str, &str)> {
    let is_long = |rest: &&str| rest.chars().nth(3).is_some();
    let plain = word.strip_prefix("auto").filter(|rest| !rest.starts_with('r')).filter(is_long);
    if let Some(rest) = plain {
        return Some(("auto", rest));
    }
    word.strip_prefix("autor").filter(|rest| rest.starts_with('r')).filter(is_long).map(|rest| ("autor", rest))
}

/// Whether something stands between two of the vowels
fn has_two_syllables(word: &str) -> bool {
    let is_vowel = |char: char| VOWELS.contains(char);
    match (word.find(is_vowel), word.rfind(is_vowel)) {
        (Some(first), Some(last)) => word[first..last].chars().count() > 1,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_prefixes() {
        assert_eq!(verb_prefix("autoexamina"), Some(("auto", "examina")));
        assert_eq!(verb_prefix("autorregula"), Some(("autor", "regula")));
        assert_eq!(verb_prefix("autoridad"), None);
        assert_eq!(verb_prefix("autor"), None);
        assert!(has_two_syllables("bonito"));
        assert!(!has_two_syllables("bien"));
        assert!(!has_two_syllables("mal"));
    }
}
