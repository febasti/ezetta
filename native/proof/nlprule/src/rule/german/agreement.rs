//! `DE_AGREEMENT` and `DE_AGREEMENT2`: agreement of the words of a noun phrase in case, number and gender ("den
//! Frau", "ein kleiner Haus"). Port of LanguageTool's `AgreementRule`, `AgreementRule2`, `AgreementTools` and
//! `AgreementSuggestor2`.

use super::*;
use crate::rule::filter_data::levenshtein;
use crate::utils::regex::Regex;
use std::collections::{BTreeSet, HashMap};

const RULE: &str = "DE_AGREEMENT";
const RULE_SENTENCE_START: &str = "DE_AGREEMENT2";
const MESSAGE: &str = "Möglicherweise passen das Nomen und die Wörter, die das Nomen beschreiben, grammatisch nicht zusammen.";
const COMPOUND_MESSAGE: &str =
    "Wenn es sich um ein zusammengesetztes Nomen handelt, wird es zusammengeschrieben.";

/// Words between determiner and adjective: "ein sehr hohes Haus"
const MODIFIERS: &[&str] = &[
    "zu", "überraschend", "ungeahnt", "absolut", "ausgesprochen", "außergewöhnlich",
    "außerordentlich", "äußerst", "besonders", "dringend", "echt", "einigermaßen", "enorm",
    "extrem", "fast", "ganz", "entschieden", "geradezu", "zeitweise", "halbwegs", "höchst",
    "komplett", "laufend", "recht", "relativ", "sehr", "total", "überaus", "ungewöhnlich",
    "unglaublich", "völlig", "weit", "wirklich", "gerade", "vereint", "überwiegend", "gewollt",
    "angestrengt", "ziemlich",
];
const QUANTIFIERS: &[&str] = &[
    "manche", "jegliche", "jeglicher", "andere", "anderer", "anderen", "sämtliche", "sämtlicher",
    "etliche", "etlicher", "viele", "vieler", "wenige", "weniger", "einige", "einiger", "mehrerer",
    "mehrere",
];
const PRONOUNS_TO_IGNORE: &[&str] = &[
    "nichts", "alles", "dies", "ebendies", "ich", "dir", "dich", "du", "d", "er", "sie", "es",
    "wir", "mich", "mir", "uns", "ihnen", "euch", "ihm", "ihr", "ihn", "dessen", "deren", "denen",
    "sich", "aller", "allen", "man", "beide", "beiden", "beider", "wessen", "a", "alle", "etwas",
    "irgendetwas", "irgendwas", "irgendwer", "was", "wer", "wem", "jenen", "diejenigen",
    "irgendjemand", "irgendjemandes", "jemand", "jemandes", "niemand", "niemandes",
];
const NOUNS_TO_IGNORE: &[&str] = &[
    "A", "Prozent", "Wollen", "Gramm", "Kilogramm", "Flippers", "Standart", "Stellungsname",
    "Kündigungsscheiben", "Piepen", "Badlands", "Visual", "Special", "Multiple", "Chief", "Carina",
    "Wüstenrot", "Rückgrad", "Rückgrads", "Anteilname", "Aalen", "Meter", "Boots", "Taxameter",
    "Bild", "Emirates", "Uhr", "cm", "km", "Nr", "KSC", "ANC", "DJK", "RP",
];
/// Prepositions merged with "das"
const WITH_ARTICLE: &[&str] = &[
    "ins", "ans", "aufs", "vors", "durchs", "hinters", "unters", "übers", "fürs", "ums",
];

const NOMINATIVE: usize = 0;
const ACCUSATIVE: usize = 1;
const DATIVE: usize = 2;
const GENITIVE: usize = 3;
const CASES: [&str; 4] = ["NOM", "AKK", "DAT", "GEN"];

const DATIVE_PREPOSITIONS: &[&str] = &[
    "ab", "aus", "außer", "bei", "binnen", "entgegen", "entsprechend", "fern", "gegenüber",
    "gemäß", "getreu", "mit", "mitsamt", "nach", "nebst", "nächst", "samt", "seit", "vis-à-vis",
    "von", "zu", "zufolge", "zuliebe", "zuwider",
];
const DATIVE_ACCUSATIVE_PREPOSITIONS: &[&str] = &[
    "an", "auf", "hinter", "neben", "unter", "vor", "zwischen", "über",
];
const ACCUSATIVE_PREPOSITIONS: &[&str] = &[
    "ausgenommen", "betreffend", "bis", "durch", "für", "gegen", "je", "kontra", "ohne", "per",
    "pro", "um", "versus", "via", "wider", "à",
];
const GENITIVE_PREPOSITIONS: &[&str] = &[
    "abseits", "abzüglich", "angesichts", "anhand", "anlässlich", "anstatt", "anstelle",
    "aufgrund", "ausgangs", "ausschließlich", "ausweislich", "außerhalb", "bar", "behufs",
    "beidseits", "betreffs", "bezüglich", "diesseits", "eingangs", "eingedenk", "einschließlich",
    "exklusive", "fernab", "halber", "hinsichtlich", "infolge", "inklusive", "inmitten",
    "innerhalb", "innert", "jenseits", "kraft", "längs", "längsseits", "mangels", "mittels",
    "namens", "oberhalb", "rücksichtlich", "seitens", "seitlich", "statt", "trotz", "unbeschadet",
    "uneingedenk", "ungeachtet", "unterhalb", "unweit", "vermittels", "vermittelst", "vermöge",
    "vorbehaltlich", "wegen", "weitab", "während", "zeit", "zugunsten", "zuungunsten",
    "zuzüglich", "zwecks",
];

fn cases_of_preposition(preposition: &str) -> &'static [usize] {
    let preposition = preposition.to_lowercase();
    let preposition = preposition.as_str();
    if DATIVE_PREPOSITIONS.contains(&preposition) {
        &[DATIVE]
    } else if DATIVE_ACCUSATIVE_PREPOSITIONS.contains(&preposition) {
        &[ACCUSATIVE, DATIVE]
    } else if ACCUSATIVE_PREPOSITIONS.contains(&preposition) {
        &[ACCUSATIVE]
    } else if GENITIVE_PREPOSITIONS.contains(&preposition) {
        &[GENITIVE]
    } else if matches!(preposition, "dank" | "laut") {
        &[DATIVE, GENITIVE]
    } else if preposition == "entlang" {
        &[ACCUSATIVE, DATIVE, GENITIVE]
    } else {
        &[NOMINATIVE, ACCUSATIVE, DATIVE, GENITIVE]
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Noun,
    Adjective,
    Determiner,
    Pronoun,
    Other,
}

/// The parts of a tag
#[derive(Debug, Clone, Copy)]
struct Features {
    kind: Kind,
    case: Option<u8>,
    plural: Option<bool>,
    /// 0 to 2, or `ANY_GENDER`
    gender: Option<u8>,
    definite: Option<bool>,
}

const ANY_GENDER: u8 = 3;

/// A combination of case, number, gender and definiteness which a word can have
type Category = (Option<u8>, Option<bool>, Option<u8>, bool);

impl Features {
    fn new(tag: &str) -> Self {
        let mut features = Features {
            kind: Kind::Other,
            case: None,
            plural: None,
            gender: None,
            definite: None,
        };
        if tag.split(':').count() < 3 {
            return features;
        }
        let mut has_kind = false;
        for part in tag.split(':') {
            let kind = match part {
                // names and participles always win
                "EIG" | "PA1" | "PA2" => {
                    features.kind = Kind::Other;
                    has_kind = true;
                    None
                }
                "SUB" => Some(Kind::Noun),
                "VER" => Some(Kind::Other),
                "ADJ" => Some(Kind::Adjective),
                "PRO" => Some(Kind::Pronoun),
                "ART" => Some(Kind::Determiner),
                _ => None,
            };
            if let (Some(kind), false) = (kind, has_kind) {
                features.kind = kind;
                has_kind = true;
            }
            match part {
                "NOM" => features.case = Some(0),
                "AKK" => features.case = Some(1),
                "DAT" => features.case = Some(2),
                "GEN" => features.case = Some(3),
                "SIN" => features.plural = Some(false),
                "PLU" => features.plural = Some(true),
                "MAS" => features.gender = Some(0),
                // nouns without gender only have a plural
                "FEM" | "NOG" => features.gender = Some(1),
                "NEU" => features.gender = Some(2),
                "ALG" => features.gender = Some(ANY_GENDER),
                "DEF" => features.definite = Some(true),
                "IND" => features.definite = Some(false),
                _ => {}
            }
        }
        features
    }
}

impl Word {
    fn is_kind(&self, kind: Kind) -> bool {
        self.readings
            .iter()
            .any(|reading| Features::new(&reading.tag).kind == kind)
    }

    fn is_attributive_adjective(&self) -> bool {
        self.readings
            .iter()
            .any(|reading| reading.tag.starts_with("ADJ") && !reading.tag.contains("PRD"))
    }

    fn is_participle(&self) -> bool {
        self.has_tag_containing("PA1") || self.has_tag_containing("PA2")
    }

    /// The categories this word can have. `skip_standalone` ignores forms which are only used without a determiner
    /// to find "an der roter Ampel".
    fn categories(&self, skip_standalone: bool) -> BTreeSet<Category> {
        let is_possessive = self.has_tag_starting_with("PRO:POS");
        let mut categories = BTreeSet::new();
        for reading in &self.readings {
            if skip_standalone && reading.tag.ends_with(":SOL") {
                continue;
            }
            let features = Features::new(&reading.tag);
            if features.case.is_none() && features.plural.is_none() && features.gender.is_none() {
                continue;
            }
            let lemma = reading.lemma.as_str();
            let is_any_gender = features.gender == Some(ANY_GENDER)
                && !reading.tag.ends_with(":STV")
                && !(is_possessive && matches!(lemma, "ich" | "sich"));
            let genders = if is_any_gender {
                vec![Some(0), Some(1), Some(2)]
            } else {
                vec![features.gender]
            };
            let definite = match features.definite {
                Some(definite) if is_any_gender || !matches!(lemma, "jed" | "manch") => vec![definite],
                _ => vec![true, false],
            };
            for gender in genders {
                for definite in &definite {
                    categories.insert((features.case, features.plural, gender, *definite));
                }
            }
        }
        categories
    }
}

pub(super) fn noun_phrases(
    sentence: &Sentence,
    original_words: &[Word],
    resources: Resources,
) -> Vec<Suggestion> {
    // "ins" is checked like "das" and "zur" like "der"
    let mut words = original_words.to_vec();
    let mut merged = HashMap::new();
    for (i, word) in words.iter_mut().enumerate() {
        let (preposition, text, tag) = if WITH_ARTICLE.contains(&word.text.as_str()) {
            (word.text.trim_end_matches('s').to_string(), "das", "ART:DEF:AKK:SIN:NEU")
        } else if word.text == "zur" {
            ("zu".to_string(), "der", "ART:DEF:DAT:SIN:FEM")
        } else {
            continue;
        };
        word.text = text.to_string();
        word.readings = vec![Reading {
            // the lemma in the dictionary, to find the other forms
            lemma: "der".to_string(),
            tag: tag.to_string(),
        }];
        merged.insert(i, preposition);
    }

    let checker = Checker {
        sentence,
        words: &words,
        original_words,
        merged,
        immunization: Immunization::new(sentence, resources, RULE),
        resources,
    };
    (1..words.len()).filter_map(|i| checker.check(i)).collect()
}

struct Checker<'a, 's> {
    sentence: &'a Sentence<'s>,
    words: &'a [Word],
    /// The words without the changes for "ins" and "zur"
    original_words: &'a [Word],
    /// The prepositions which contain the determiner
    merged: HashMap<usize, String>,
    immunization: Immunization<'a, 's>,
    resources: Resources<'a>,
}

impl<'a, 's> Checker<'a, 's> {
    fn text(&self, i: usize) -> &str {
        self.words.get(i).map_or("", |word| &word.text)
    }

    /// Checks the noun phrase which starts with the determiner at an index.
    fn check(&self, i: usize) -> Option<Suggestion> {
        let words = self.words;
        let determiner = &words[i];
        if determiner.immunized || self.could_be_relative_clause(i) {
            return None;
        }
        let previous = words[i - 1].text.to_lowercase();
        if matches!(previous.as_str(), "der" | "die" | "das" | "des" | "dieses")
            && matches!(determiner.text.as_str(), "eine" | "einen")
        {
            // "auf der einen Seite"
            return None;
        }
        // "bisherigen Art. 1"
        let is_article_number = (self.text(i + 1) == "Art" && self.text(i + 2) == ".")
            || (self.text(i + 2) == "Art" && self.text(i + 3) == ".");
        // "einen Hochwasser führenden Fluss", "die Gott zugeschriebenen Eigenschaften"
        let is_participle_phrase = i + 3 < words.len()
            && (words[i + 2].has_tag_containing("PA1")
                || matches!(
                    self.text(i + 2),
                    "zugeschriebene" | "zugeschriebenen" | "genannte" | "genannten"
                ));
        if is_article_number || is_participle_phrase {
            return None;
        }
        if !determiner.is_kind(Kind::Determiner) && !self.is_relevant_pronoun(i) {
            return None;
        }

        let after_modifier = self.skip_modifiers(i + 1);
        let next = words.get(after_modifier)?;
        if next.is_attributive_adjective() || next.is_participle() {
            let last = after_modifier + 1;
            let noun = words.get(last)?;
            if noun.is_kind(Kind::Noun) {
                if i >= 2
                    && words[i - 2].is_kind(Kind::Adjective)
                    && words[i - 1].text == "als"
                    && determiner.text == "das"
                {
                    // "weniger farbenprächtig als das anderer Papageien"
                    return None;
                }
                self.check_phrase(i, &[after_modifier], last)
            } else if words.get(last + 1).map_or(false, |word| word.is_kind(Kind::Noun))
                && noun.is_kind(Kind::Adjective)
            {
                self.check_phrase(i, &[after_modifier, last], last + 1)
            } else {
                None
            }
        } else if next.is_kind(Kind::Noun) && next.text != "Herr" {
            self.check_phrase(i, &[], after_modifier)
        } else {
            None
        }
    }

    /// "Das Wahlrecht, das Frauen zugesprochen bekamen", "Der Mann, in dem quadratische Fische schwammen"
    fn could_be_relative_clause(&self, i: usize) -> bool {
        const RELATIVE_PRONOUNS: &[&str] = &["der", "welch"];
        let words = self.words;
        if words[i - 1].text == ","
            && words[i].has_lemma(RELATIVE_PRONOUNS)
            && i + 3 < words.len()
        {
            return true;
        }
        if i >= 2 && words[i - 2].text == "," {
            let is_relative = words[i - 1].has_tag_starting_with("PRP:")
                && words[i].has_lemma(RELATIVE_PRONOUNS);
            let is_dependent = words[i - 1].has_tag("KON:UNT")
                && words[i].has_lemma(&["jen", "dies", "ebendies"]);
            return is_relative || is_dependent;
        }
        false
    }

    fn is_relevant_pronoun(&self, i: usize) -> bool {
        let text = self.words[i].text.to_lowercase();
        self.words[i].is_kind(Kind::Pronoun)
            && !PRONOUNS_TO_IGNORE.contains(&text.as_str())
            && !(text == "allem" && self.words[i - 1].text.eq_ignore_ascii_case("vor"))
    }

    /// The index after modifiers like "sehr" or "1,4 Meter"
    fn skip_modifiers(&self, start: usize) -> usize {
        let words = self.words;
        let is_number = |i: usize| {
            let text = self.text(i);
            !text.is_empty() && text.chars().all(|c| c.is_numeric())
        };
        let mut start = start;
        if self.text(start) == "relativ" && self.text(start + 1) == "gesehen" {
            start += 2;
        }
        if matches!(self.text(start), "viel" | "weit")
            && matches!(self.text(start + 1), "weniger" | "eher")
        {
            start += 2;
        } else if start + 1 < words.len() && MODIFIERS.contains(&self.text(start)) {
            start += 1;
        }
        let pronoun = self.text(start + 1).to_lowercase();
        let pronoun = pronoun.as_str();
        match self.text(start).to_lowercase().as_str() {
            "mit" if matches!(pronoun, "mir" | "dir" | "ihm" | "ihr" | "ihnen" | "uns" | "euch") => {
                start += 2
            }
            "ohne" if matches!(pronoun, "mich" | "dich" | "ihn" | "sie" | "uns" | "euch") => {
                start += 2
            }
            _ => {}
        }
        if start + 1 < words.len() && (is_number(start) || words[start].has_tag("ZAL")) {
            let mut unit = start + 1;
            if start + 3 < words.len() && self.text(start + 1) == "," && is_number(start + 2) {
                unit = start + 3;
            }
            if ["gramm", "Gramm", "Meter", "meter"]
                .iter()
                .any(|end| self.text(unit).ends_with(end))
            {
                return unit + 1;
            }
        }
        start
    }

    fn check_phrase(&self, i: usize, adjectives: &[usize], noun: usize) -> Option<Suggestion> {
        let words = self.words;
        let noun_word = &words[noun];
        if adjectives.is_empty() {
            if NOUNS_TO_IGNORE.contains(&noun_word.text.as_str()) || noun_word.text == "-" {
                return None;
            }
        } else if noun_word.text.chars().count() < 2 {
            return None;
        }
        let adjective_words: Vec<&Word> = adjectives.iter().map(|index| &words[*index]).collect();
        if agree(&words[i], &adjective_words, noun_word)
            || (words[i].text == "allen" && noun_word.text == "Grund")
            || self.immunization.contains(i)
            || (adjectives.is_empty() && self.immunization.contains(noun))
        {
            return None;
        }
        if adjectives.len() == 1 && matches!(noun_word.text.as_str(), "Herr" | "Frau") {
            if let Some(name) = words.get(noun + 1) {
                // "Aber das ignorierte Herr Grey bewusst."
                if !name.is_tagged() || name.has_tag_starting_with("EIG:") {
                    return None;
                }
            }
        }

        let skipped = if i + 1 < adjectives.first().copied().unwrap_or(noun) {
            let end = adjectives.first().copied().unwrap_or(noun) - 1;
            self.sentence
                .slice(words[i + 1].span.start().byte, words[end].span.end().byte)
        } else {
            ""
        };
        if let Some(suggestion) = self.missing_compound(i, adjectives, noun, skipped) {
            return Some(suggestion);
        }
        if !adjectives.is_empty() && noun_word.has_tag_starting_with("ABK") {
            return None;
        }

        let merged = self.merged.get(&i).map(|preposition| preposition.as_str());
        // "was für eine schöner Sonnenuntergang"
        let has_preposition = !(i >= 2 && words[i - 2].text.eq_ignore_ascii_case("was"));
        let cases = match merged {
            Some("in") => &[ACCUSATIVE, DATIVE],
            Some(preposition) => cases_of_preposition(preposition),
            None if has_preposition => cases_of_preposition(&words[i - 1].text),
            _ => cases_of_preposition(""),
        };
        let replacements = Suggestor {
            synthesizer: self.resources.synthesizer,
            determiner: &words[i],
            adjectives: &adjective_words,
            noun: noun_word,
            skipped,
            merged,
            found: Default::default(),
        }
        .suggest(cases);
        Some(self.suggestion(i, noun, MESSAGE, replacements))
    }

    fn suggestion(&self, first: usize, last: usize, message: &str, replacements: Vec<String>) -> Suggestion {
        Suggestion::new(
            RULE.to_string(),
            message.to_string(),
            Span::from_positions(self.words[first].span.start(), self.words[last].span.end()),
            replacements,
        )
    }

    /// "die Original Mail" -> "die Originalmail"
    fn missing_compound(
        &self,
        i: usize,
        adjectives: &[usize],
        noun: usize,
        skipped: &str,
    ) -> Option<Suggestion> {
        let next = self.words.get(noun + 1)?;
        let noun_text = &self.words[noun].text;
        if !next.starts_uppercase() || !next.is_tagged() || !starts_uppercase(noun_text) {
            return None;
        }
        if !next.has_tag_starting_with("SUB") {
            return None;
        }
        let adjective_words: Vec<&Word> = adjectives.iter().map(|index| &self.words[*index]).collect();
        let mut start = vec![self.original_words[i].text.as_str()];
        start.extend(Some(skipped).filter(|skipped| !skipped.is_empty()));
        start.extend(adjective_words.iter().map(|word| word.text.as_str()));
        let start = start.join(" ");

        let compounds = [
            format!("{}{}", noun_text, lowercase_first(&next.text)),
            format!("{}-{}", noun_text, next.text),
        ];
        let replacements: Vec<String> = compounds
            .iter()
            .filter(|compound| {
                // the gender of a compound is the one of its last part
                let compound_word = Word {
                    text: compound.to_string(),
                    ..next.clone()
                };
                let parts = [noun_text.as_str(), next.text.as_str()];
                let is_known = if compound.contains('-') {
                    parts.iter().all(|part| self.resources.speller.is_known(part))
                } else {
                    self.resources.speller.is_known(compound)
                };
                is_known && agree(&self.words[i], &adjective_words, &compound_word)
            })
            .map(|compound| format!("{} {}", start, compound))
            .collect();
        if replacements.is_empty() {
            return None;
        }
        Some(self.suggestion(i, noun + 1, COMPOUND_MESSAGE, replacements))
    }
}

/// Whether the words have a common case, number, gender and definiteness.
fn agree(determiner: &Word, adjectives: &[&Word], noun: &Word) -> bool {
    let mut common;
    if adjectives.is_empty() {
        // "Meiner Chef raucht."
        if determiner.readings.len() == 1 && determiner.readings[0].tag.ends_with(":STV") {
            return false;
        }
        common = determiner.categories(false);
        let noun = noun.categories(false);
        common.retain(|category| noun.contains(category));
    } else {
        let skip_standalone = !QUANTIFIERS.contains(&determiner.text.to_lowercase().as_str());
        common = determiner.categories(skip_standalone);
        for adjective in adjectives {
            let adjective = adjective.categories(skip_standalone);
            common.retain(|category| adjective.contains(category));
        }
        let noun = noun.categories(true);
        common.retain(|category| noun.contains(category));
    }
    !common.is_empty()
}

/// Finds the forms of the words of a noun phrase which agree.
struct Suggestor<'a> {
    synthesizer: &'a Synthesizer,
    determiner: &'a Word,
    adjectives: &'a [&'a Word],
    noun: &'a Word,
    skipped: &'a str,
    /// The preposition which contains the determiner
    merged: Option<&'a str>,
    /// The forms already looked up by lemma and tag
    found: std::cell::RefCell<HashMap<(String, String), Vec<String>>>,
}

impl<'a> Suggestor<'a> {
    fn suggest(&self, cases: &[usize]) -> Vec<String> {
        let mut original = vec![self.determiner.text.as_str()];
        original.extend(self.adjectives.iter().map(|word| word.text.as_str()));
        original.push(&self.noun.text);

        // number of changed words, whether case and number are changed, number of changed characters, phrase
        let mut phrases: Vec<(usize, bool, usize, String)> = Vec::new();
        for number in ["SIN", "PLU"] {
            for noun_gender in ["MAS", "FEM", "NEU", "NOG"] {
                // "meinem Eltern"
                let gender = if noun_gender == "NOG" { "MAS" } else { noun_gender };
                for case in cases.iter().map(|case| CASES[*case]) {
                    let nouns = self.noun_forms(case, number, noun_gender);
                    if nouns.is_empty() {
                        continue;
                    }
                    // for "den Frau" rather "die Frau" than "der Frau"
                    // and for "den Auto" not "den Autos", as "Auto" is no plural
                    let is_other_case = !(self
                        .determiner
                        .has_tag_containing(&format!(":{}:{}", case, number))
                        && self.noun.has_tag_containing(&format!(":{}", number)));
                    for reading in &self.determiner.readings {
                        let mut candidates: Vec<Vec<String>> = self
                            .determiner_forms(reading, case, number, gender)
                            .into_iter()
                            .map(|form| vec![form])
                            .collect();
                        for adjective in self.adjectives {
                            let forms = self.adjective_forms(adjective, reading, case, number, gender);
                            candidates = combine(&candidates, &forms);
                        }
                        for words in combine(&candidates, &nouns) {
                            let changes = words
                                .iter()
                                .zip(&original)
                                .filter(|(word, original)| word != original)
                                .count();
                            if changes == 0 {
                                continue;
                            }
                            let distance = levenshtein(&words.join(" "), &original.join(" "));
                            let phrase = if self.skipped.is_empty() {
                                words.join(" ")
                            } else {
                                format!("{} {} {}", words[0], self.skipped, words[1..].join(" "))
                            };
                            match phrases.iter_mut().find(|other| other.3 == phrase) {
                                Some(other) => other.1 &= is_other_case,
                                None => phrases.push((changes, is_other_case, distance, phrase)),
                            }
                        }
                    }
                }
            }
        }
        phrases.sort_by_key(|(changes, is_other_case, distance, _)| (*changes, *is_other_case, *distance));
        let fewest_changes = phrases.first().map_or(0, |phrase| phrase.0);
        phrases
            .into_iter()
            .take_while(|(changes, ..)| *changes == fewest_changes)
            .filter_map(|(.., phrase)| self.merge(phrase))
            .collect()
    }

    /// "das Haus" -> "ins Haus"
    fn merge(&self, phrase: String) -> Option<String> {
        let preposition = match self.merged {
            Some(preposition) => preposition,
            None => return Some(phrase),
        };
        let (determiner, rest) = phrase.split_once(' ')?;
        let start = match (preposition, determiner) {
            ("zu", "der") => "zur".to_string(),
            // usually sounds more natural than "zu den"
            ("zu", "den") => "zu".to_string(),
            ("zu", "dem") => "zum".to_string(),
            ("in", "dem") => "im".to_string(),
            ("an", "dem") => "am".to_string(),
            (_, "das") => format!("{}s", preposition),
            (_, "der" | "die" | "dem" | "den") => format!("{} {}", preposition, determiner),
            _ => return None,
        };
        Some(format!("{} {}", start, rest))
    }

    fn forms(&self, lemma: &str, tag: String) -> Vec<String> {
        self.found
            .borrow_mut()
            .entry((lemma.to_string(), tag))
            .or_insert_with_key(|(lemma, tag)| self.synthesizer.lookup(lemma, tag))
            .clone()
    }

    fn determiner_forms(&self, reading: &Reading, case: &str, number: &str, gender: &str) -> Vec<String> {
        const NOT_SUGGESTED: &[&str] = &[
            "unsren", "unsrem", "unsres", "unsre", "unsern", "unserm", "unsrer",
        ];
        let text = self.determiner.text.to_lowercase();
        let features = format!("{}:{}:{}", case, number, gender);
        let is_demonstrative = ["das", "der", "die", "dem", "des"]
            .iter()
            .filter_map(|article| text.strip_prefix(article))
            .any(|rest| matches!(rest, "selbe" | "selben"));
        let pronoun = |kind: &str| {
            vec![
                format!("PRO:{}:{}:BEG", kind, features),
                format!("PRO:{}:{}:B/S", kind, features),
            ]
        };
        let tags = if is_demonstrative {
            vec![format!("PRO:DEM:{}", features)]
        } else if text.starts_with("welche") {
            vec![format!("PRO:RIN:{}:B/S", features)]
        } else if reading.tag.contains("ART:") {
            let definite = if reading.tag.contains(":DEF:") { "DEF" } else { "IND" };
            vec![format!("ART:{}:{}", definite, features)]
        } else if reading.tag.contains("PRO:POS:") {
            pronoun("POS")
        } else if reading.tag.contains("PRO:DEM:") {
            pronoun("DEM")
        } else if reading.tag.contains("PRO:IND:") {
            pronoun("IND")
        } else {
            return Vec::new();
        };
        let first = text.chars().next();
        tags.into_iter()
            .flat_map(|tag| self.forms(&reading.lemma, tag))
            // not "dein" for "mein"
            .filter(|form| form.to_lowercase().chars().next() == first)
            .filter(|form| !NOT_SUGGESTED.contains(&form.to_lowercase().as_str()))
            .map(|form| {
                if self.determiner.starts_uppercase() {
                    uppercase_first(&form)
                } else {
                    form
                }
            })
            .collect()
    }

    fn adjective_forms(
        &self,
        adjective: &Word,
        determiner: &Reading,
        case: &str,
        number: &str,
        gender: &str,
    ) -> Vec<String> {
        let mut forms = Vec::new();
        if adjective.text == "meisten" && number == "SIN" {
            return forms;
        }
        let definite = if determiner.tag.contains(":DEF:") { "DEF" } else { "IND" };
        for reading in &adjective.readings {
            if reading.tag.starts_with("ADV:") {
                forms.push(adjective.text.clone());
                continue;
            }
            let degree = ["KOM", "SUP"]
                .iter()
                .find(|degree| reading.tag.contains(&format!(":{}:", degree)))
                .unwrap_or(&"GRU");
            let (kind, end) = if reading.tag.starts_with("PA1") {
                ("PA1", ":VER")
            } else if reading.tag.starts_with("PA2") {
                ("PA2", ":VER")
            } else {
                ("ADJ", "")
            };
            let tag = format!(
                "{}:{}:{}:{}:{}:{}{}",
                kind, case, number, gender, degree, definite, end
            );
            for form in self.forms(&reading.lemma, tag) {
                if !forms.contains(&form) {
                    forms.push(form);
                }
            }
        }
        forms
    }

    fn noun_forms(&self, case: &str, number: &str, gender: &str) -> Vec<String> {
        let mut forms: Vec<String> = Vec::new();
        for reading in &self.noun.readings {
            for end in ["", ":INF"] {
                let tag = format!("SUB:{}:{}:{}{}", case, number, gender, end);
                for form in self.compound_forms(&reading.lemma, tag) {
                    if !forms.contains(&form) {
                        forms.push(form);
                    }
                }
            }
        }
        // not the old spelling "Blutfluß"
        let old: Vec<String> = forms
            .iter()
            .filter(|form| form.contains("ss"))
            .map(|form| form.replace("ss", "ß"))
            .collect();
        forms.retain(|form| !old.contains(form));
        forms
    }

    /// The forms of a noun, or the forms of its last part if the noun is not in the dictionary.
    fn compound_forms(&self, lemma: &str, tag: String) -> Vec<String> {
        const MIN_PART_LENGTH: usize = 3;
        let forms = self.forms(lemma, tag.clone());
        if !forms.is_empty() || self.synthesizer.contains(lemma) {
            return forms;
        }
        let char_count = lemma.chars().count();
        for (char_index, (i, _)) in lemma.char_indices().enumerate() {
            if char_index < MIN_PART_LENGTH || char_count - char_index < MIN_PART_LENGTH {
                continue;
            }
            let (start, end) = lemma.split_at(i);
            let is_hyphenated = start.ends_with('-');
            let last_part = uppercase_first(end);
            if !self.synthesizer.contains(&last_part) {
                continue;
            }
            return self
                .forms(&last_part, tag)
                .iter()
                .map(|form| {
                    let form = if is_hyphenated { form.clone() } else { lowercase_first(form) };
                    format!("{}{}", start, form)
                })
                .collect();
        }
        Vec::new()
    }
}

fn combine(starts: &[Vec<String>], ends: &[String]) -> Vec<Vec<String>> {
    starts
        .iter()
        .flat_map(|start| {
            ends.iter().map(move |end| {
                let mut words = start.clone();
                words.push(end.clone());
                words
            })
        })
        .collect()
}

/// Checks adjective and noun without determiner, only at the start of a sentence: "Kleiner Haus am Waldrand".
pub(super) fn sentence_start(
    sentence: &Sentence,
    words: &[Word],
    resources: Resources,
) -> Option<Suggestion> {
    let first = (1..words.len()).find(|i| !matches!(words[*i].text.as_str(), "\"" | "„" | "»" | "«"))?;
    let adjective = &words[first];
    let noun = words.get(first + 1)?;
    if !adjective.has_tag_starting_with("ADJ")
        || !noun.has_tag_starting_with("SUB")
        || noun.has_tag_starting_with("EIG")
        || adjective.text.to_lowercase() == "unter"
        // "Deutscher Taschenbuch Verlag"
        || words.get(first + 2).map_or(false, |word| word.has_tag_starting_with("SUB"))
    {
        return None;
    }
    let noun_categories = noun.categories(false);
    if adjective
        .categories(false)
        .iter()
        .any(|category| noun_categories.contains(category))
    {
        return None;
    }
    let immunization = Immunization::new(sentence, resources, RULE_SENTENCE_START);
    if immunization.contains(first) || immunization.contains(first + 1) {
        return None;
    }

    let mut replacements = Vec::new();
    for reading in &noun.readings {
        let find = |features: &[&'static str]| {
            features
                .iter()
                .find(|feature| reading.tag.split(':').any(|part| part == **feature))
                .copied()
        };
        if let (Some(gender), Some(number)) = (find(&["MAS", "FEM", "NEU"]), find(&["SIN", "PLU"])) {
            let tag = Regex::new(format!("^(?:ADJ:NOM:{}:{}:GRU:SOL)$", number, gender));
            for form in resources
                .synthesizer
                .synthesize_regex(&adjective.readings[0].lemma, &tag)
            {
                let replacement = format!("{} {}", uppercase_first(&form), noun.text);
                if !replacements.contains(&replacement) {
                    replacements.push(replacement);
                }
            }
        }
    }
    Some(Suggestion::new(
        RULE_SENTENCE_START.to_string(),
        "Möglicherweise passen Adjektiv und Nomen in Kasus, Numerus oder Genus nicht zusammen.".to_string(),
        Span::from_positions(adjective.span.start(), noun.span.end()),
        replacements,
    ))
}
