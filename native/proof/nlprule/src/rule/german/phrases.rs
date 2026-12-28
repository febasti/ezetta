//! Phrases like "Goldene Regel", each of whose words is a regex.

use crate::utils::{finite_regex::matching_texts, regex::Regex};
use std::collections::{BTreeSet, HashMap};

#[derive(Debug, Clone)]
struct Pattern {
    regex: Regex,
    /// All texts it can match, in lowercase, if they can be listed
    texts: Option<Vec<String>>,
}

/// The number of a phrase and the position of a word in it
type Place = (usize, usize);

/// A list of phrases. Its regexes are compiled once, and only if the words could match them.
#[derive(Debug, Clone)]
pub(crate) struct Phrases {
    patterns: Vec<Pattern>,
    /// The patterns of the words of each phrase
    phrases: Vec<Vec<usize>>,
    /// The words which can match a word in lowercase
    places: HashMap<String, Vec<Place>>,
    /// The words which can match texts which are not listed
    open_places: Vec<Place>,
}

impl Phrases {
    pub fn new(phrases: &BTreeSet<String>) -> Self {
        let mut numbers: HashMap<&str, usize> = HashMap::new();
        let mut patterns = Vec::new();
        let mut parse = |word| {
            *numbers.entry(word).or_insert_with(|| {
                let regex = format!("^(?:{})$", word);
                patterns.push(Pattern { texts: matching_texts(&regex), regex: Regex::new(regex) });
                patterns.len() - 1
            })
        };
        let phrases: Vec<Vec<usize>> =
            phrases.iter().map(|phrase| phrase.split(' ').map(&mut parse).collect()).collect();

        let mut places: HashMap<String, Vec<Place>> = HashMap::new();
        let mut open_places = Vec::new();
        for (number, phrase) in phrases.iter().enumerate() {
            for (position, pattern) in phrase.iter().enumerate() {
                match &patterns[*pattern].texts {
                    Some(texts) => {
                        for text in texts {
                            places.entry(text.clone()).or_default().push((number, position));
                        }
                    }
                    None => open_places.push((number, position)),
                }
            }
        }
        Phrases { patterns, phrases, places, open_places }
    }

    /// Whether the word at this index is in one of the phrases.
    pub fn contain(&self, texts: &[&str], index: usize) -> bool {
        let lowercase: Vec<String> = texts.iter().map(|text| text.to_lowercase()).collect();
        let places = self.places.get(&lowercase[index]).into_iter().flatten().chain(&self.open_places);

        places.into_iter().any(|&(number, position)| {
            let phrase = &self.phrases[number];
            if index < position || index - position + phrase.len() > texts.len() {
                return false;
            }
            let words = || (index - position..).zip(phrase.iter().map(|pattern| &self.patterns[*pattern]));
            // the lists first, because most phrases are ruled out without a regex
            words().all(|(word, pattern)| {
                pattern.texts.as_ref().map_or(true, |texts| texts.binary_search(&lowercase[word]).is_ok())
            }) && words().all(|(word, pattern)| pattern.regex.is_match(texts[word]))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::Phrases;

    #[test]
    fn finds_words_in_phrases() {
        let phrases = ["Goldene[nr]? Regeln?", "Zweite Bundesliga", "[A-Z].+ Allgemeine"].iter();
        let phrases = Phrases::new(&phrases.map(|phrase| phrase.to_string()).collect());
        assert!(phrases.contain(&["Die", "Goldene", "Regel"], 1));
        assert!(phrases.contain(&["Der", "Goldenen", "Regeln"], 2));
        assert!(phrases.contain(&["Frankfurter", "Allgemeine"], 1));
        assert!(phrases.contain(&["Frankfurter", "Allgemeine"], 0));
        assert!(!phrases.contain(&["Die", "goldene", "Regel"], 1));
        assert!(!phrases.contain(&["Die", "Goldene"], 1));
        assert!(!phrases.contain(&["Regel", "Goldene"], 0));
        assert!(!phrases.contain(&["die", "Allgemeine"], 1));
    }
}
