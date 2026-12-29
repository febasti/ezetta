//! `DE_SUBJECT_VERB_AGREEMENT`: agreement of a noun phrase and "ist", "sind", "war" and "waren" ("die Autos ist").
//! Port of LanguageTool's `SubjectVerbAgreementRule`.

use super::chunker::{find_phrases, Phrases};
use super::*;

const RULE: &str = "DE_SUBJECT_VERB_AGREEMENT";

const SINGULAR_AND_PLURAL: &[(&str, &str)] = &[("ist", "sind"), ("war", "waren")];
const CURRENCIES: &[&str] = &["Dollar", "Euro", "Yen"];
/// Words before a singular verb which allow it after several subjects ("Jeder Junge und jedes Mädchen war"),
/// in lowercase except "wer"
const SINGULAR_WORDS: &[&str] = &[
    "alle", "allen", "aller", "jede", "jeder", "jedes", "manche", "manchen", "mancher", "manches",
];

pub(super) fn apply(sentence: &Sentence, words: &[Word], resources: Resources) -> Vec<Suggestion> {
    let verbs: Vec<(usize, bool, &str)> = words
        .iter()
        .enumerate()
        .skip(2)
        .filter_map(|(i, word)| {
            SINGULAR_AND_PLURAL.iter().find_map(|(singular, plural)| {
                if word.text == *singular {
                    Some((i, true, *plural))
                } else if word.text == *plural {
                    Some((i, false, *singular))
                } else {
                    None
                }
            })
        })
        .collect();
    if verbs.is_empty() {
        return Vec::new();
    }
    let checker = Checker {
        sentence,
        words,
        phrases: find_phrases(words),
    };
    let immunization = Immunization::new(sentence, resources, RULE);
    verbs
        .into_iter()
        .filter(|&(verb, is_singular, _)| {
            let is_wrong = if is_singular {
                checker.is_wrong_singular(verb)
            } else {
                checker.is_wrong_plural(verb)
            };
            is_wrong && !immunization.contains(verb)
        })
        .map(|(verb, _, replacement)| {
            Suggestion::new(
                RULE.to_string(),
                format!("Bitte prüfen, ob hier „{}“ stehen sollte.", replacement),
                words[verb].span.clone(),
                vec![replacement.to_string()],
            )
        })
        .collect()
}

struct Checker<'a, 's> {
    sentence: &'a Sentence<'s>,
    words: &'a [Word],
    phrases: Vec<Phrases>,
}

impl<'a, 's> Checker<'a, 's> {
    /// "Der Hund und die Katze ist"
    fn is_wrong_singular(&self, verb: usize) -> bool {
        let subject = verb - 1;
        let phrases = self.phrases[subject];
        let before = &self.words[1..verb];
        phrases.contains(Phrases::PLURAL)
            && !phrases.contains(Phrases::PREPOSITIONAL)
            // "um 18 Uhr ist Feierabend"
            && self.words[subject].text != "Uhr"
            && !CURRENCIES.contains(&self.words[subject].text.as_str())
            // "zehn Jahre ist es her"
            && self.words.get(verb + 1).map_or(true, |next| next.text != "es")
            && self.is_nominative(subject)
            && before.iter().all(|word| {
                let lower = word.text.to_lowercase();
                word.is_tagged()
                    && lower != "wie"
                    && word.text != "wer"
                    && !SINGULAR_WORDS.contains(&lower.as_str())
                    && !["VER:1:", "VER:2:", "VER:3:"]
                        .iter()
                        .any(|start| word.has_tag_starting_with(start))
            })
            && !self.has_only_infinitives(before)
    }

    /// "Der Hund sind"
    fn is_wrong_plural(&self, verb: usize) -> bool {
        let subject = verb - 1;
        let phrases = self.phrases[subject];
        phrases.contains(Phrases::SINGULAR)
            && !phrases.contains(Phrases::PLURAL)
            && !phrases.contains(Phrases::PREPOSITIONAL)
            // "Eine Persönlichkeit sind Sie selbst."
            && self.words.get(verb + 1).map_or(true, |next| next.text != "Sie")
            && !CURRENCIES.contains(&self.words[subject].text.as_str())
            && self.is_nominative(subject)
            && self.words[1..verb].iter().all(Word::is_tagged)
            && self.words[verb..self.words.len() - 1]
                .iter()
                .skip(1)
                .all(Word::is_tagged)
            && !matches!(self.words[1].text.as_str(), "Alle" | "Viele")
            // "Die Zielgruppe sind Männer."
            && !self.is_nominative_plural_after(verb)
    }

    /// Whether a word of the noun phrase which ends here can be nominative.
    fn is_nominative(&self, end: usize) -> bool {
        (1..=end)
            .rev()
            .take_while(|&i| {
                self.phrases[i].contains(Phrases::SINGULAR) || self.phrases[i].contains(Phrases::PLURAL)
            })
            .any(|i| self.words[i].has_tag_containing("NOM"))
    }

    fn is_nominative_plural_after(&self, verb: usize) -> bool {
        (verb + 1..self.words.len()).any(|i| {
            let word = &self.words[i];
            (word.has_tag_containing("SUB") || word.has_tag_containing("PRO"))
                && (word.has_tag_containing("NOM:PLU") || self.phrases[i].contains(Phrases::PLURAL))
        })
    }

    /// "Das Kopieren und Einfügen ist sehr nützlich."
    fn has_only_infinitives(&self, words: &[Word]) -> bool {
        let mut nouns = words.iter().filter(|word| word.has_tag_containing("SUB:"));
        nouns.clone().count() >= 2
            && nouns.all(|noun| {
                let verb = noun.text.to_lowercase();
                let readings: Vec<WordData> = self
                    .sentence
                    .tagger()
                    .get_tags(&verb)
                    .collect();
                readings
                    .iter()
                    .any(|reading| reading.pos().as_str().starts_with("VER:INF"))
            })
    }
}
