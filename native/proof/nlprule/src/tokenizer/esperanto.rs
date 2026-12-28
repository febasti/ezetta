//! The part-of-speech tags of Esperanto words, which follow from their endings. Port of LanguageTool's `EsperantoTagger`
//! (LGPL 2.1 or later).

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const MAX_LENGTH: usize = 50;
const TENSES: &[&str] = &["as", "os", "is", "us", "u", "i"];
/// The starts of correlatives, "ti" + "o" is "tio"
const CORRELATIVE_STARTS: &[&str] = &["i", "ti", "ki", "ĉi", "neni"];
/// The ends of correlatives which can have the endings "j" and "n"
const INFLECTED_CORRELATIVES: &[&str] = &["u", "o", "a", "e"];
const OTHER_CORRELATIVES: &[&str] = &["am", "al", "es", "el", "om"];
const ADVERBIAL_CORRELATIVES: &[&str] = &["am", "om", "el", "e"];

#[derive(Default, Serialize, Deserialize, Clone)]
pub(crate) struct EsperantoWords {
    /// Lemmas and tags of the words without a regular ending
    irregular: BTreeMap<String, Vec<(String, String)>>,
    transitive_verbs: BTreeSet<String>,
    intransitive_verbs: BTreeSet<String>,
    /// Words like "infant", which only look like participles
    no_participles: BTreeSet<String>,
}

/// Replaces "cx" by "ĉ" and so on.
fn without_x_system(word: &str) -> String {
    let mut result = String::with_capacity(word.len());
    let mut letters = word.chars().peekable();
    while let Some(letter) = letters.next() {
        let with_accent = match letter {
            'c' => 'ĉ',
            'g' => 'ĝ',
            'h' => 'ĥ',
            'j' => 'ĵ',
            's' => 'ŝ',
            'u' => 'ŭ',
            _ => letter,
        };
        if with_accent != letter && letters.peek() == Some(&'x') {
            letters.next();
            result.push(with_accent);
        } else {
            result.push(letter);
        }
    }
    result
}

/// Splits the endings of the plural and the accusative off.
fn split_endings(word: &str) -> (&str, &'static str, &'static str) {
    let (word, case) = word.strip_suffix('n').map_or((word, "nak"), |word| (word, "akz"));
    let (word, number) = word.strip_suffix('j').map_or((word, "np"), |word| (word, "pl"));
    (word, number, case)
}

fn has_two_letters(text: &str) -> bool {
    text.chars().nth(1).is_some()
}

impl EsperantoWords {
    /// The lemmas and tags of a word
    pub(crate) fn readings(&self, original: &str) -> Vec<(String, String)> {
        // "A", "O" and so on are not words
        if !has_two_letters(original) || original.encode_utf16().count() > MAX_LENGTH {
            return Vec::new();
        }
        let word = without_x_system(&original.to_lowercase());
        if let Some(readings) = self.irregular.get(&word) {
            return readings.clone();
        }

        let mut readings = correlative(&word, original);
        if readings.is_empty() {
            readings.extend(self.regular(&word));
        }
        readings.extend(self.participle(&word));
        readings
    }

    /// The reading of a noun, adjective, adverb or verb
    fn regular(&self, word: &str) -> Option<(String, String)> {
        if let Some(stem) = word.strip_suffix('\'') {
            return Some((format!("{}o", stem), "O nak np".to_string()));
        }
        let (lemma, number, case) = split_endings(word);
        for (ending, part_of_speech) in [('o', "O"), ('a', "A")].iter() {
            if lemma.ends_with(*ending) {
                return Some((lemma.to_string(), format!("{} {} {}", part_of_speech, case, number)));
            }
        }
        if lemma.ends_with('e') && number == "np" {
            return Some((lemma.to_string(), format!("E {}", case)));
        }
        TENSES.iter().find_map(|tense| {
            let stem = word.strip_suffix(tense).filter(|stem| has_two_letters(stem))?;
            let verb = format!("{}i", stem);
            let tag = format!("V {} {}", self.transitivity(&verb), tense);
            Some((verb, tag))
        })
    }

    fn participle(&self, word: &str) -> Option<(String, String)> {
        let (word, number, case) = split_endings(word);
        let ending = word.chars().last().filter(|ending| "aoe".contains(*ending))?;
        let root = &word[..word.len() - ending.len_utf8()];
        let stem = root.strip_suffix('t')?;
        let (stem, voice) = stem.strip_suffix('n').map_or((stem, "-"), |stem| (stem, "n"));
        let tense = stem.chars().last().filter(|tense| "aio".contains(*tense))?;
        let stem = &stem[..stem.len() - tense.len_utf8()];
        if !has_two_letters(stem) || self.no_participles.contains(root) {
            return None;
        }
        let verb = format!("{}i", stem);
        let transitivity = self.transitivity(&verb);
        let tag = format!("C {} {} {} {} {} {}", case, number, transitivity, tense, voice, ending);
        Some((verb, tag))
    }

    /// Whether a verb is transitive (`tr`), intransitive (`nt`), both (`tn`) or unknown (`xx`).
    fn transitivity(&self, verb: &str) -> &'static str {
        if verb.ends_with("iĝi") || verb == "memmortigi" {
            return "nt";
        } else if verb.ends_with("igi") {
            return "tr";
        }
        let mut verb = verb.to_string();
        loop {
            match (self.transitive_verbs.contains(&verb), self.intransitive_verbs.contains(&verb)) {
                (true, true) => return "tn",
                (true, false) => return "tr",
                (false, true) => return "nt",
                (false, false) => {}
            }
            // these prefixes and suffixes do not change it
            let without_prefix = ["mal", "mis", "ek", "re", "fi", "ne"].iter().find_map(|prefix| verb.strip_prefix(prefix));
            let without_suffix = || {
                let stem = verb.strip_suffix('i')?;
                ["ad", "aĉ", "eg", "et"].iter().find_map(|suffix| stem.strip_suffix(suffix))
            };
            verb = match without_prefix {
                Some(rest) => rest.to_string(),
                None => match without_suffix() {
                    Some(rest) => format!("{}i", rest),
                    None => return "xx",
                },
            };
        }
    }
}

/// The readings of words like "tiu" and "kie". They have no lemma, which rules replace by the word itself.
fn correlative(word: &str, original: &str) -> Vec<(String, String)> {
    let parts = CORRELATIVE_STARTS.iter().find_map(|start| {
        let end = word.strip_prefix(start)?;
        if OTHER_CORRELATIVES.contains(&end) {
            return Some((start, end, "xxx pn"));
        }
        let (end, number, case) = split_endings(end);
        let form = match (case, number) {
            ("nak", "np") => "nak np",
            ("nak", _) => "nak pl",
            (_, "np") => "akz np",
            _ => "akz pl",
        };
        Some((start, end, form)).filter(|_| INFLECTED_CORRELATIVES.contains(&end))
    });
    let (start, end, form) = match parts {
        Some(parts) => parts,
        None => return Vec::new(),
    };
    let first_letter = start.chars().next().unwrap_or_default();
    let mut readings = vec![(original.to_string(), format!("T {} {} {}", form, first_letter, end))];
    let has_endings = form != "nak np" && form != "xxx pn";
    if *start != "ki" && !has_endings && ADVERBIAL_CORRELATIVES.contains(&end) {
        readings.push((word.to_string(), "E nak".to_string()));
    }
    readings
}

#[cfg(feature = "compile")]
mod build {
    use super::*;
    use std::{io, path::Path};

    impl EsperantoWords {
        /// Reads the lists from a directory with copies of LanguageTool's files.
        pub(crate) fn from_dir(directory: &Path) -> io::Result<Self> {
            let lines = |name: &str| -> io::Result<Vec<String>> {
                let text = fs_err::read_to_string(directory.join(name))?;
                let lines = text.lines().map(str::trim);
                Ok(lines.filter(|line| !line.is_empty() && !line.starts_with('#')).map(str::to_string).collect())
            };
            let set = |name: &str| -> io::Result<BTreeSet<String>> { Ok(lines(name)?.into_iter().collect()) };

            let mut irregular: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
            for line in lines("manual-tagger.txt")? {
                let mut columns = line.split('\t').map(str::to_string);
                if let (Some(word), Some(lemma), Some(tag)) = (columns.next(), columns.next(), columns.next()) {
                    irregular.entry(word).or_default().push((lemma, tag));
                }
            }
            Ok(EsperantoWords {
                irregular,
                transitive_verbs: set("verb-tr.txt")?,
                intransitive_verbs: set("verb-ntr.txt")?,
                no_participles: set("root-ant-at.txt")?,
            })
        }

        /// All tags which words can have
        pub(crate) fn tags(&self) -> Vec<String> {
            let mut tags: Vec<String> = self.irregular.values().flatten().map(|(_, tag)| tag.clone()).collect();
            tags.extend(["E nak", "E akz"].iter().map(|tag| tag.to_string()));
            let transitivities = ["tr", "nt", "tn", "xx"];
            for transitivity in transitivities.iter() {
                tags.extend(TENSES.iter().map(|tense| format!("V {} {}", transitivity, tense)));
            }
            for start in CORRELATIVE_STARTS {
                let letter = start.chars().next().unwrap_or_default();
                tags.extend(OTHER_CORRELATIVES.iter().map(|end| format!("T xxx pn {} {}", letter, end)));
            }
            for form in ["nak np", "nak pl", "akz np", "akz pl"].iter() {
                tags.extend(["O", "A"].iter().map(|part_of_speech| format!("{} {}", part_of_speech, form)));
                for start in CORRELATIVE_STARTS {
                    let letter = start.chars().next().unwrap_or_default();
                    tags.extend(INFLECTED_CORRELATIVES.iter().map(|end| format!("T {} {} {}", form, letter, end)));
                }
                for transitivity in transitivities.iter() {
                    for tense in ["a", "i", "o"].iter() {
                        for voice in ["n", "-"].iter() {
                            for ending in ["a", "o", "e"].iter() {
                                tags.push(format!("C {} {} {} {} {}", form, transitivity, tense, voice, ending));
                            }
                        }
                    }
                }
            }
            tags
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn readings() {
        let words = EsperantoWords {
            transitive_verbs: vec!["ami".to_string()].into_iter().collect(),
            no_participles: vec!["infant".to_string()].into_iter().collect(),
            ..Default::default()
        };
        let check = |word: &str, expected: &str| {
            let readings = words.readings(word);
            let readings: Vec<_> = readings.iter().map(|(lemma, tag)| format!("{}/{}", lemma, tag)).collect();
            assert_eq!(readings.join(", "), expected, "{}", word);
        };
        check("Domojn", "domo/O akz pl");
        check("cxevalo", "ĉevalo/O nak np");
        check("dank'", "danko/O nak np");
        check("rapide", "rapide/E nak");
        check("malametas", "malameti/V tr as");
        check("amiĝis", "amiĝi/V nt is");
        check("Kiujn", "Kiujn/T akz pl k u");
        check("tie", "tie/T nak np t e, tie/E nak");
        check("amantojn", "amanto/O akz pl, ami/C akz pl tr a n o");
        check("infanto", "infanto/O nak np");
        check("Berlin", "");
        check("A", "");
    }
}
