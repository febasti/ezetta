//! Names of streets which are in no dictionary. LanguageTool has lists with about 200,000 of them, which would be the
//! largest part of the data. The ones which are recognized here are left out of the lists by `build/german_streets.py`,
//! so both must be changed together.

use super::speller::Speller;
use super::*;

const ENDS: &[&str] = &["straße", "strasse", "weg", "gasse", "platz", "allee"];
const STREETS: &[&str] = &[
    "Straße", "Strasse", "Weg", "Gasse", "Platz", "Allee", "Ring", "Chaussee", "Landstraße", "Dorfstraße",
    "Hauptstraße", "Kirchweg", "See", "Berg", "Hof", "Kamp", "Pfad",
];
const FOREIGN_STREETS: &[&str] =
    &["Chemin", "Via", "Rue", "Route", "Impasse", "Vicolo", "Avenue", "Ruelle", "Strada", "Place", "Piazza"];
const ARTICLES: &[&str] =
    &["de", "du", "des", "la", "le", "les", "di", "della", "del", "dei", "da", "à", "au", "aux", "en"];
const MAX_WORDS_IN_FOREIGN_NAME: usize = 3;

fn is_name(word: &str) -> bool {
    starts_uppercase(word) && word.chars().count() > 1 && word.chars().skip(1).all(char::is_lowercase)
}

/// Whether the word is probably a street, or a part of the name of a street.
///
/// # Arguments
/// * `words`: The words of the sentence, with empty ones where there are other characters between them.
pub(super) fn is_street(speller: &Speller, words: &[String], index: usize) -> bool {
    let word = words[index].strip_suffix('.').unwrap_or(&words[index]);
    let next = words.get(index + 1).map_or("", |next| next.strip_suffix('.').unwrap_or(next));
    // "Stockheimer Straße"
    if is_name(word) && word.ends_with("er") && STREETS.contains(&next) {
        return true;
    }
    // "Rue de Condémines"
    let before = words[..index].iter().rev().take(MAX_WORDS_IN_FOREIGN_NAME).map(String::as_str);
    let mut names = before.skip_while(|word| is_name(word) && !FOREIGN_STREETS.contains(word) || ARTICLES.contains(word));
    if (is_name(word) || ARTICLES.contains(&word)) && names.next().map_or(false, |word| FOREIGN_STREETS.contains(&word)) {
        return true;
    }

    // "Franz-Vogl-Straße"
    let parts: Vec<&str> = word.split('-').collect();
    if parts.len() > 2 {
        return STREETS.contains(&parts[parts.len() - 1]) && parts.iter().all(|part| is_name(part));
    }
    // "Blussusstraße", but not "Hautpstraße"
    let name = ENDS.iter().find_map(|end| word.strip_suffix(end)).filter(|_| is_name(word));
    name.map_or(false, |name| name.chars().count() > 3 && !speller.is_similar_to_compound_part(&name.to_lowercase()))
}

/// All words with a distance of one, and the word itself.
pub(super) fn variants(word: &str) -> impl Iterator<Item = String> + '_ {
    const LETTERS: &str = "abcdefghijklmnopqrstuvwxyzäöüß";
    let ends = word.char_indices().map(|(index, _)| index).chain(Some(word.len()));
    ends.flat_map(move |index| {
        let (start, end) = word.split_at(index);
        let mut rest = end.chars();
        let first = rest.next();
        let after_first = rest.as_str();
        let swapped = rest.next().map(|second| {
            format!("{}{}{}{}", start, second, first.expect("there is a second character"), rest.as_str())
        });
        let changed = LETTERS.chars().filter(move |_| first.is_some());
        let changed = changed.map(move |letter| format!("{}{}{}", start, letter, after_first));
        let removed = first.map(|_| format!("{}{}", start, after_first));
        let inserted = LETTERS.chars().map(move |letter| format!("{}{}{}", start, letter, end));
        swapped.into_iter().chain(removed).chain(changed).chain(inserted)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn similar_words() {
        let similar: Vec<String> = variants("hautp").collect();
        for word in ["haupt", "haut", "hautp", "hautpe", "hauto"].iter() {
            assert!(similar.iter().any(|variant| variant == word), "{}", word);
        }
    }
}
