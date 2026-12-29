//! Spelling in Switzerland, where "ss" is always written instead of "ß".

/// Longer words with more "ss" do not exist
const MAX_PLACES: usize = 4;

/// The code of the variant of German which is written this way.
pub(crate) const CODE: &str = "de-CH";

pub(crate) fn without_eszett(text: &str) -> String {
    text.replace('ß', "ss").replace('ẞ', "SS")
}

/// All spellings of a word in which one or more "ss" are "ß", first the one with the most.
pub(crate) fn with_eszett(word: &str) -> Vec<String> {
    let places: Vec<usize> = word.match_indices("ss").map(|(position, _)| position).take(MAX_PLACES).collect();
    let spell = |replaced: usize| {
        let mut spelling = String::with_capacity(word.len());
        let mut end = 0;
        for (i, place) in places.iter().enumerate().filter(|(i, _)| replaced & (1 << i) != 0) {
            debug_assert!(i < MAX_PLACES);
            spelling.push_str(&word[end..*place]);
            spelling.push('ß');
            end = place + "ss".len();
        }
        spelling + &word[end..]
    };
    (1..1 << places.len()).rev().map(spell).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spellings() {
        assert_eq!(without_eszett("Straße"), "Strasse");
        assert_eq!(with_eszett("Massnahme"), ["Maßnahme"]);
        assert_eq!(with_eszett("Strassenmesser"), ["Straßenmeßer", "Strassenmeßer", "Straßenmesser"]);
        assert!(with_eszett("Haus").is_empty());
    }
}
