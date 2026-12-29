//! The words LanguageTool's English tagger knows, for texts in other languages with English words.

use crate::utils::dictionary::Dictionary;
use serde::{Deserialize, Serialize};

/// What an English word has to be
#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq)]
pub enum EnglishKind {
    Any,
    /// Base form of a verb, `VB`
    Verb,
    /// Present or past form of a verb, `VB[PD]`
    FiniteVerb,
}

const VERB: u8 = 1;
const FINITE_VERB: u8 = 2;

/// Words with flags for their readings
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub(crate) struct EnglishWords(Dictionary);

impl EnglishWords {
    /// Reads lines with a word, a tab, and "v" for base forms and "f" for other forms of verbs.
    #[cfg(feature = "compile")]
    pub fn from_text(text: &str) -> Self {
        EnglishWords(Dictionary::new(text.lines().map(|line| {
            let (word, kinds) = line.split_once('\t').unwrap_or((line, ""));
            let flag = |kind, flag| if kinds.contains(kind) { flag } else { 0 };
            (word.to_string(), vec![flag('v', VERB) | flag('f', FINITE_VERB)])
        })))
    }

    pub fn contains(&self, word: &str, kind: EnglishKind) -> bool {
        let is_known = |word: &str| {
            self.0.get(word).map_or(false, |flags| match kind {
                EnglishKind::Any => true,
                EnglishKind::Verb => flags[0] & VERB != 0,
                EnglishKind::FiniteVerb => flags[0] & FINITE_VERB != 0,
            })
        };
        // words in lowercase are known with a capital too, but not "wOrd"
        let mut letters = word.chars();
        let has_first_upper = letters.next().map_or(false, char::is_uppercase);
        let is_mixed = letters.any(char::is_uppercase) && word.to_uppercase() != word;
        is_known(word) || has_first_upper && !is_mixed && is_known(&word.to_lowercase())
    }
}

#[cfg(all(test, feature = "compile"))]
mod tests {
    use super::*;

    #[test]
    fn knows_words_and_their_kind() {
        let words = EnglishWords::from_text("year\ngo\tvf\nwent\tf\nLondon");
        for word in ["year", "Year", "YEAR", "London", "Went"].iter() {
            assert!(words.contains(word, EnglishKind::Any), "{}", word);
        }
        for word in ["yEar", "london", "Jahr", ""].iter() {
            assert!(!words.contains(word, EnglishKind::Any), "{}", word);
        }
        assert!(words.contains("go", EnglishKind::Verb) && !words.contains("went", EnglishKind::Verb));
        assert!(words.contains("went", EnglishKind::FiniteVerb) && !words.contains("year", EnglishKind::FiniteVerb));
    }
}
