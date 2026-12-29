//! Readings of German words which depend on capitals and the words around. Port of parts of LanguageTool's
//! `GermanTagger` (LGPL 2.1 or later).

use super::tag::Tagger;
use crate::types::WordData;
use crate::utils::apply_to_first;

fn starts_uppercase(word: &str) -> bool {
    word.chars().next().map_or(false, char::is_uppercase)
}

/// The readings of a word which is not the first of its sentence.
pub(crate) fn readings<'t>(
    tagger: &'t Tagger,
    before: impl DoubleEndedIterator<Item = &'t str> + Clone,
    word: &'t str,
    after: impl Iterator<Item = &'t str> + Clone,
) -> Vec<WordData<'t>> {
    if let Some(end) = gender_gap_end(after.clone()) {
        let readings: Vec<_> = tagger
            .get_cased_tags(&end)
            .map(|data| {
                WordData::new(
                    tagger.id_word(data.lemma().as_str().to_string().into()),
                    tagger.id_tag_stored(data.pos().as_str()),
                )
            })
            .collect();
        if !readings.is_empty() {
            return readings;
        }
    }
    let readings: Vec<_> = tagger.get_cased_tags(word).collect();
    if !readings.is_empty() || !starts_uppercase(word) {
        return readings;
    }
    if is_like_start(tagger, before) {
        return tagger.get_tags(word).collect();
    }
    noun_from_adjective(tagger, word, after)
}

/// Whether a word with an uppercase letter may be a lowercase one after these texts, which include the spaces.
/// LanguageTool treats the first word of a sentence like this that it does not know ("Ich Arbeite hier"), and words at
/// the start of direct speech.
fn is_like_start<'t>(tagger: &Tagger, before: impl DoubleEndedIterator<Item = &'t str> + Clone) -> bool {
    let mut last = before.clone().rev();
    let last = [last.next(), last.next(), last.next()];
    if last[0] == Some(":") || (last[0] == Some("„") && last[2] == Some(":")) {
        return true;
    }
    let is_unknown = |word: &str| word.chars().all(char::is_alphanumeric) && !tagger.has_cased_tags(word);
    !before.clone().any(is_unknown)
}

/// The last part of a word like "Jurist:innenausbildung" or "Student:innen-Gruppe" from the texts after "Jurist"
fn gender_gap_end<'t>(mut after: impl Iterator<Item = &'t str>) -> Option<String> {
    if !matches!(after.next()?, "*" | ":" | "_" | "/") {
        return None;
    }
    let end = after.next()?.strip_prefix("innen")?;
    if end.is_empty() {
        return None;
    }
    let end = end.rsplit('-').next()?;
    Some(apply_to_first(end, |char| char.to_uppercase().collect()))
}

/// "Ein Verletzter kam ins Krankenhaus": the dictionary only has "Verletzte" as noun
fn noun_from_adjective<'t>(
    tagger: &'t Tagger,
    word: &'t str,
    mut after: impl Iterator<Item = &'t str>,
) -> Vec<WordData<'t>> {
    let female = match word.strip_suffix('r') {
        Some(female) if female.ends_with('e') => female,
        _ => return Vec::new(),
    };
    // "Früher": probably no noun, but a mistake
    if tagger
        .get_cased_tags(&word.to_lowercase())
        .any(|data| data.pos().as_str().starts_with("ADV"))
    {
        return Vec::new();
    }
    let next = after.find(|word| !word.trim().is_empty());
    if next.map_or(false, |next| next == "als" || starts_uppercase(next)) {
        return Vec::new();
    }
    if !tagger
        .get_cased_tags(female)
        .any(|data| data.pos().as_str() == "SUB:NOM:SIN:FEM:ADJ")
    {
        return Vec::new();
    }
    ["SUB:NOM:SIN:MAS:ADJ", "SUB:GEN:PLU:MAS:ADJ"]
        .iter()
        .map(|tag| WordData::new(tagger.id_word(word.into()), tagger.id_tag_stored(tag)))
        .collect()
}
