//! `DE_CASE`: verbs used as nouns must be capitalized ("das laufen"), adjectives and verbs must not ("der Kleine
//! Hund"). Port of LanguageTool's `CaseRule`.

use super::*;
use crate::utils::regex::Regex;
use lazy_static::lazy_static;

const RULE: &str = "DE_CASE";
const UPPERCASE_MESSAGE: &str =
    "Außer am Satzanfang werden nur Nomen und Eigennamen großgeschrieben.";
const LOWERCASE_MESSAGE: &str =
    "Falls es sich um ein substantiviertes Verb handelt, wird es großgeschrieben.";
const COLON_MESSAGE: &str = "Folgt dem Doppelpunkt weder ein Substantiv noch eine wörtliche Rede oder ein \
    vollständiger Hauptsatz, schreibt man klein weiter.";

/// A verb after these words is probably used as a noun
const NOUN_INDICATORS: &[&str] = &["das", "sein", "mein", "dein", "euer", "unser"];
const SENTENCE_START_EXCEPTIONS: &[&str] =
    &["(", "\"", "'", "‘", "„", "«", "»", "‚", ".", "!", "?"];
const UNDEFINED_QUANTIFIERS: &[&str] = &["viel", "nichts", "nix", "wenig", "allerlei"];
const INTERROGATIVE_PARTICLES: &[&str] = &[
    "was", "wodurch", "wofür", "womit", "woran", "worauf", "woraus", "wovon", "wie",
];
const POSSESSIVE_INDICATORS: &[&str] = &["einer", "eines", "der", "des", "dieser", "dieses"];
const DAS_VERB_EXCEPTIONS: &[&str] = &["nur", "sogar", "auch", "die", "alle", "viele", "zu"];
const QUESTION_WORDS: &[&str] = &[
    "warum", "wieso", "weshalb", "wer", "was", "wann", "wo", "wie", "wozu",
];
const QUESTION_CONJUNCTIONS: &[&str] = &["und", "oder", "aber", "denn"];
/// "Das haben schon viele versucht."
const VERB_EXCEPTIONS: &[&str] = &[
    "hinziehen", "helfen", "lassen", "passieren", "haben", "passiert", "beschränkt", "wiederholt",
    "scheinen", "klar", "heißen", "einen", "gehören", "bedeutet", "ermöglicht", "funktioniert",
    "sollen", "werden", "dürfen", "müssen", "so", "ist", "können", "mein", "sein", "muss", "muß",
    "wollen", "habe", "ein", "tun", "bestätigt", "bestätigte", "bestätigten", "bekommen", "sauer",
    "bedeuten",
];

lazy_static! {
    static ref NUMERAL: Regex = Regex::new(
        "^(?:[a-z]|[0-9]+|(m{0,4}(c[md]|d?c{0,3})(x[cl]|l?x{0,3})(i[xv]|v?i{0,3}))$)$".to_string()
    );
}

pub(super) fn apply(sentence: &Sentence, words: &[Word], resources: Resources) -> Vec<Suggestion> {
    Checker {
        sentence,
        words,
        immunization: Immunization::new(sentence, resources, RULE),
        resources,
    }
    .check()
}

struct Checker<'a, 's> {
    sentence: &'a Sentence<'s>,
    words: &'a [Word],
    immunization: Immunization<'a, 's>,
    resources: Resources<'a>,
}

fn is_numeral(text: &str) -> bool {
    NUMERAL.is_match(text)
}

fn is_numeric(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c.is_numeric())
}

fn is_any(text: &str, texts: &[&str]) -> bool {
    texts.contains(&text)
}

/// Whether a word has a tag which contains one of these parts
fn has_part(word: Option<&Word>, parts: &[&str]) -> bool {
    word.map_or(false, |word| parts.iter().any(|part| word.has_tag_containing(part)))
}

impl Word {
    /// Whether this can be a verb in the first, second or third person
    fn is_verb_with_person(&self) -> bool {
        self.readings.iter().any(|reading| {
            let mut parts = reading.tag.split(':');
            if parts.next() != Some("VER") {
                return false;
            }
            let part = parts.next().unwrap_or_default();
            let person = if matches!(part, "MOD" | "AUX") {
                parts.next().unwrap_or_default()
            } else {
                part
            };
            matches!(person, "1" | "2" | "3")
        })
    }

    fn is_modal_or_auxiliary(&self) -> bool {
        self.is_verb_with_person()
            && (self.has_tag_starting_with("VER:MOD:") || self.has_tag_starting_with("VER:AUX:"))
    }
}

fn verb_count(words: &[Word]) -> usize {
    words.iter().filter(|word| word.has_tag_starting_with("VER")).count()
}

impl<'a, 's> Checker<'a, 's> {
    fn text(&self, i: usize) -> &str {
        self.words.get(i).map_or("", |word| &word.text)
    }

    /// All readings of a word in the dictionary, if it has any
    fn look_up(&self, text: &str) -> Option<Word> {
        let readings: Vec<WordData> = self.sentence.tagger().get_tags(text).collect();
        let readings = read_readings(readings.iter());
        if readings.is_empty() {
            return None;
        }
        Some(Word {
            text: text.to_string(),
            readings,
            span: Span::default(),
            immunized: false,
            ignored_by_speller: false,
        })
    }

    fn suggestion(&self, i: usize, message: &str, replacement: String) -> Suggestion {
        Suggestion::new(
            RULE.to_string(),
            message.to_string(),
            self.words[i].span.clone(),
            vec![replacement],
        )
    }

    fn check(&self) -> Vec<Suggestion> {
        let words = self.words;
        let mut suggestions = Vec::new();
        let mut after_noun_indicator =
            words.len() > 1 && is_any(&words[1].text.to_lowercase(), NOUN_INDICATORS);
        let mut after_modal = false;

        // the first word is checked by another rule
        for i in 2..words.len() {
            let word = &words[i];
            let previous = words[i - 1].text.as_str();
            // could be a name
            if is_any(previous, &["Herr", "Hr", "Herrn", "Frau", "Fr", "Fräulein"])
                || is_any(
                    previous,
                    &["Firma", "Familie", "Unternehmen", "Firmen", "Bäckerei", "Metzgerei", "Fa"],
                )
            {
                continue;
            }
            // "1.1 Technische Dokumentation"
            if i > 2 && self.text(i - 2) == "." && is_numeral(previous) && is_numeral(self.text(i - 3)) {
                continue;
            }

            let is_verb = word.readings.iter().any(|reading| reading.tag.starts_with("VER"));
            if is_verb && word.has_lemma(&[&word.text]) {
                let mut before_pronoun = false;
                if let Some(next) = words.get(i + 1) {
                    // "Das haben wir getan."
                    before_pronoun = next.has_tag_containing("PRO:PER") || is_any(&next.text, &["sich", "Sie"]);
                    // "So sollte das funktionieren."
                    if next.has_tag("PKT") {
                        continue;
                    }
                    // "Das wissen die meisten.", "Du musst das wissen, damit"
                    if (after_noun_indicator
                        && (is_any(&next.text, DAS_VERB_EXCEPTIONS) || self.is_before_clause(i)))
                        || has_part(words.get(i - 2), &["VER:AUX", "VER:MOD"])
                    {
                        continue;
                    }
                }
                // "Ein Kaninchen, das zaubern kann"
                let after_relative_pronoun = i >= 3
                    && previous == "das"
                    && self.text(i - 2) == ","
                    && words[i - 3].readings.iter().any(|reading| {
                        reading.tag.starts_with("SUB:") && reading.tag.get(7..) == Some(":SIN:NEU")
                    });
                if after_relative_pronoun || (after_noun_indicator && verb_count(words) == 1) {
                    continue;
                }
                if after_noun_indicator
                    && !before_pronoun
                    && !word.starts_uppercase()
                    && !is_any(&word.text, VERB_EXCEPTIONS)
                    && word.has_tag_starting_with("VER:INF")
                    && !word.ignored_by_speller
                    && !self.immunization.contains(i)
                {
                    suggestions.push(self.suggestion(i, LOWERCASE_MESSAGE, uppercase_first(&word.text)));
                }
            }
            after_noun_indicator = is_any(&word.text.to_lowercase(), NOUN_INDICATORS);
            after_modal |= word.is_modal_or_auxiliary();

            // from here only words which should not be capitalized can be found
            if !word.starts_uppercase() {
                continue;
            }
            let lowercase = self.look_up(&word.text.to_lowercase());
            if self.is_noun(Some(word)) {
                if !self.is_verb_like_noun(i, lowercase.as_ref(), after_modal) {
                    continue;
                }
            } else if word.has_tag_starting_with("SUB:") {
                if let Some(next) = words.get(i + 1) {
                    // "Viele Minderjährige sind", but not "Das wirklich Wichtige Verfahren ist"
                    let is_lowercase = next.text.chars().next().map_or(false, |first| first.is_lowercase());
                    let is_verb = next.has_tag_starting_with("PA2")
                        || ["VER:1:", "VER:2:", "VER:3:"].iter().any(|start| next.has_tag_starting_with(start));
                    if is_lowercase && is_verb {
                        continue;
                    }
                }
            }
            if !word.is_tagged() && (lowercase.is_none() || word.text.ends_with("innen")) {
                // probably a name
                continue;
            }
            suggestions.extend(self.check_capitalized(i, lowercase.as_ref()));
        }
        suggestions
    }

    fn is_before_clause(&self, i: usize) -> bool {
        i + 4 < self.words.len()
            && self.text(i + 1) == ","
            && (is_any(self.text(i + 2), INTERROGATIVE_PARTICLES) || self.words[i + 2].has_tag("KON:UNT"))
    }

    fn is_noun(&self, word: Option<&Word>) -> bool {
        let word = match word {
            Some(word) => word,
            None => return false,
        };
        if word.has_tag_starting_with("ABK") && word.has_tag_containing("SUB") {
            return true;
        }
        // the disambiguation can have removed readings
        self.look_up(&word.text.replace('\u{AD}', "")).map_or(false, |word| {
            word.readings
                .iter()
                .any(|reading| reading.tag.contains("SUB:") && !reading.tag.contains(":ADJ"))
        })
    }

    /// Nouns which should probably be a verb: "Das ist zu Prüfen", "Man müsse Überlegen, wie man das Problem löst"
    fn is_verb_like_noun(&self, i: usize, lowercase: Option<&Word>, after_modal: bool) -> bool {
        let words = self.words;
        let (word, previous) = (&words[i], &words[i - 1]);
        let has_gender = word
            .readings
            .iter()
            .any(|reading| ["NEU", "MAS", "FEM"].iter().any(|gender| reading.tag.ends_with(gender)));
        if previous.text == "zu"
            && !has_gender
            && lowercase.map_or(false, |word| word.has_tag_starting_with("VER:INF"))
        {
            return true;
        }
        if word.text.ends_with("verhalten") && word.text != "verhalten" {
            return false;
        }
        if i + 3 < words.len()
            && words[i + 1].text == ","
            && is_any(&words[i + 2].text, INTERROGATIVE_PARTICLES)
            && previous.has_tag_starting_with("VER:MOD")
            && !previous.has_lemma(&["mögen"])
            && words[i + 3].text != "zum"
        {
            return true;
        }
        let lowercase = match lowercase {
            Some(lowercase) => lowercase,
            None => return false,
        };
        if !has_part(Some(word), &["SUB:NOM:SIN:NEU:INF", "SUB:DAT:PLU:"])
            || !(previous.text == "zu"
                || has_part(Some(previous), &["SUB", "EIG", "VER:AUX:3:", "ADV:TMP", "ABK"]))
        {
            return false;
        }
        // "Der Brief wird morgen Übergeben."
        let is_participle = lowercase.has_tag("PA2:PRD:GRU:VER")
            && !previous.has_tag_starting_with("VER:AUX:3")
            && !lowercase.has_tag("VER:3:PLU:PRT:NON");
        // "Sie bat ihn, es zu Überprüfen."
        is_participle
            || ((i + 2 >= words.len() || words[i + 1].text == ",")
                && (previous.text == "zu" || after_modal)
                && word.text.starts_with("Über")
                && has_part(Some(lowercase), &["VER:INF:", "PA2:PRD:GRU:VER"]))
    }

    fn check_capitalized(&self, i: usize, lowercase: Option<&Word>) -> Option<Suggestion> {
        let words = self.words;
        let word = &words[i];
        let text = word.text.as_str();
        let previous = words[i - 1].text.as_str();
        let char_count = text.chars().count();
        let mut chars = text.chars();
        let starts_with_two_uppercase = char_count > 2
            && chars.by_ref().take(2).all(|c| c.is_uppercase())
            && chars.all(|c| c.is_lowercase() || c == '-');
        let is_imperative = lowercase.map_or(false, |word| word.has_tag_starting_with("VER:IMP:SIN"))
            && !matches!(text, "Ein" | "Eine");
        let before_gender_gap = self.text(i + 1) == ":" && matches!(self.text(i + 2), "in" | "innen");
        if char_count < 2
            || word.ignored_by_speller
            || is_any(previous, SENTENCE_START_EXCEPTIONS)
            || text.chars().all(|c| !c.is_lowercase())
            || starts_with_two_uppercase
            || is_imperative
            || before_gender_gap
            || word.has_tag_containing("EIG")
            || i + 1 == words.len()
            || (i == 2 && previous == "“")
            || previous.starts_with('\u{2063}')
            || (word.has_tag_starting_with("SUB") && word.has_tag_starting_with("VER:INF"))
            || self.is_in_list("case_words", text)
            || self.is_language(i)
            || self.is_probably_city(i)
            || self.is_numbering(i)
            || self.is_nominalization(i, lowercase)
            // "das wirklich Wichtige"
            || (i > 1
                && self.text(i - 2).to_lowercase() == "das"
                && words[i - 1].has_tag_containing("ADV")
                && !self.is_noun(words.get(i + 1)))
            // "im Allgemeinen gilt", but not "im Allgemeinen Fall"
            || (previous.to_lowercase() == "im"
                && text == "Allgemeinen"
                && !self.is_noun(words.get(i + 1)))
            || self.is_adjective_as_noun(i, lowercase)
        {
            return None;
        }
        let replacement = lowercase_first(text);
        if !self.sentence.tagger().is_known(&replacement)
            || !self.resources.speller.is_known(&replacement)
            || self.is_exception_phrase(i)
            || self.immunization.contains(i)
        {
            return None;
        }
        if previous == ":" {
            let is_question_word = |i: usize| is_any(&self.text(i).to_lowercase(), QUESTION_WORDS);
            // "Ich frage mich: Und warum?"
            let is_question = (is_question_word(i) && self.text(i + 1) == "?")
                || (is_any(&text.to_lowercase(), QUESTION_CONJUNCTIONS)
                    && is_question_word(i + 1)
                    && self.text(i + 2) == "?");
            // a main clause can be capitalized
            let has_verb = lowercase.unwrap_or(word).has_tag_starting_with("VER:")
                || words[i + 1..].iter().any(|word| word.has_tag_starting_with("VER:"));
            if is_question || has_verb || verb_count(&words[..i]) == 0 {
                return None;
            }
            return Some(self.suggestion(i, COLON_MESSAGE, replacement));
        }
        Some(self.suggestion(i, UPPERCASE_MESSAGE, replacement))
    }

    fn is_in_list(&self, list: &str, text: &str) -> bool {
        let list = self.resources.word_lists.get(list);
        list.map_or(false, |list| list.contains(text))
    }

    /// "im Japanischen"
    fn is_language(&self, i: usize) -> bool {
        let text = self.text(i);
        let stem = text.strip_suffix('n').unwrap_or(text);
        let stem = stem.strip_suffix('e').unwrap_or(stem);
        (self.is_in_list("languages", text) || self.is_in_list("languages", stem))
            && (!self.is_noun(self.words.get(i + 1)) || self.text(i - 1) == "auf")
    }

    fn is_probably_city(&self, i: usize) -> bool {
        is_any(self.text(i), &["Klein", "Groß", "Neu"])
            && self
                .words
                .get(i + 1)
                .map_or(false, |next| !next.is_tagged() || next.has_tag_starting_with("EIG"))
    }

    /// "a) bla bla", or the start of a sentence after "[…]"
    fn is_numbering(&self, i: usize) -> bool {
        if !matches!(self.text(i - 1), "]" | ")") {
            return false;
        }
        let is_ellipsis =
            (i == 4 && self.text(i - 2) == "…") || (i == 6 && self.text(i - 2) == ".");
        // "Der Vater (51) fuhr nach Rom."
        let is_age = i > 3 && self.text(i - 3) == "(" && self.words[i - 4].has_tag_starting_with("SUB:");
        is_ellipsis || (is_numeral(self.text(i - 2)) && !is_age)
    }

    fn is_number(&self, text: &str) -> bool {
        is_numeric(text)
            || self
                .look_up(&lowercase_first(text))
                .map_or(false, |word| word.has_tag("ZAL"))
    }

    fn is_nominalization(&self, i: usize, lowercase: Option<&Word>) -> bool {
        let words = self.words;
        let word = &words[i];
        let next = words.get(i + 1);
        let is_before_noun = self.is_noun(next);
        if self.is_number(&word.text)
            || is_before_noun
            || next.map_or(false, |next| is_numeric(&next.text))
            || matches!(word.text.as_str(), "Allen" | "Allem")
        {
            return false;
        }
        if lowercase.map_or(false, |word| word.has_tag("PRP:LOK+TMP+CAU:DAT+AKK")) {
            return false;
        }
        let previous = &words[i - 1];
        // i is at least 2
        let second = &words[i - 2];
        let third = if i >= 3 { words.get(i - 3) } else { None };
        // "das dabei Erlernte und Erlebte ist", "die Ausgaben für Umweltschutz und Soziales"
        if (matches!(previous.text.as_str(), "und" | "oder" | "beziehungsweise")
            && word.has_tag_containing("SUB")
            && word.has_tag_containing(":ADJ"))
            || (second.has_tag_containing("SUB")
                && lowercase.map_or(false, |word| word.has_tag_containing("ADJ"))
                && previous.text != ",")
        {
            return true;
        }
        if lowercase.map_or(false, |word| word.has_tag("PA1:PRD:GRU:VER")) {
            // "aus sechs Überwiegend muslimischen Ländern"
            return false;
        }
        const AFTER_IRGEND: &[&str] = &[
            "irgendwelche", "irgendwas", "irgendein", "wenige", "weniger", "einige", "einiger", "mehr", "aufs",
        ];
        let after_subject_pronoun = ((i < 4 && words.len() > 4)
            || previous.readings.len() == 1
            || second.has_lemma(&["sein"]))
            && previous.has_tag_starting_with("PRO:PER:NOM:");
        // "irgendwelche Verrückte"
        (is_any(&previous.text, AFTER_IRGEND) && word.has_tag_containing("SUB"))
            || self.is_number(&previous.text)
            // "die Verurteilten", "etwas Verrücktes", "ihr Bestes"
            || (has_part(Some(previous), &["ART", "PRO:"])
                && !after_subject_pronoun
                && !previous.has_tag_containing(":STD"))
            // "die zum Tode Verurteilten"
            || (has_part(third, &["ART"])
                && second.has_tag_containing("PRP")
                && previous.has_tag_containing("SUB"))
            // "etwas schön Verrücktes", "mit aufgewühltem Innerem"
            || (has_part(Some(second), &["PRO:", "PRP"])
                && has_part(Some(previous), &["ADJ", "ADV", "PA2", "PA1"]))
            // "etwas ganz schön Verrücktes"
            || (has_part(third, &["PRO:", "PRP"])
                && has_part(Some(second), &["ADJ", "ADV"])
                && has_part(Some(previous), &["ADJ", "ADV", "PA2"]))
            // "Parks Vertraute Choi Soon Sil"
            || (word.has_tag_starting_with("SUB:")
                && previous.has_tag_containing("GEN")
                && !has_part(next, &["PKT"]))
    }

    fn is_adjective_as_noun(&self, i: usize, lowercase: Option<&Word>) -> bool {
        const DETERMINERS: &[&str] = &["ART", "PRP", "ZAL"];
        let words = self.words;
        let word = &words[i];
        let previous = &words[i - 1];
        let next = words.get(i + 1);
        let next_text = self.text(i + 1);
        let previous_lowercase = if is_any(self.text(i - 2), SENTENCE_START_EXCEPTIONS) {
            self.look_up(&previous.text.to_lowercase())
        } else {
            None
        };

        // "Der Versuch, Neues zu lernen", "Spannendes auszuprobieren"
        let is_before_infinitive = next_text == "zu" || has_part(next, &["EIZ"]);
        let is_after_quantifier = is_any(&previous.text.to_lowercase(), UNDEFINED_QUANTIFIERS);
        let is_after_determiner = (has_part(Some(previous), DETERMINERS)
            || has_part(previous_lowercase.as_ref(), DETERMINERS))
            && !previous.has_tag_containing(":STD");
        let is_after_verb = previous.is_verb_with_person() && !previous.has_lemma(&["sein"]);
        if !is_after_determiner
            && !is_after_quantifier
            && !is_before_infinitive
            && !(is_after_verb
                && has_part(lowercase, &["ADJ:", "PA"])
                && next.is_some()
                && !matches!(next_text, "und" | "oder" | ","))
            // "Wacht auf, Verdammte dieser Welt!"
            && !(is_any(next_text, POSSESSIVE_INDICATORS) && has_part(lowercase, &["ADJ", "VER"]))
            && !(previous.has_tag("KON:UNT")
                && !self.is_noun(next)
                && next.map_or(false, |next| !next.has_tag("KON:NEB")))
        {
            if let (false, Some(lowercase)) = (is_after_verb, lowercase) {
                let is_genitive = lowercase.has_tag_starting_with("ADJ:GEN:PLU:MAS:GRU:SOL")
                    || lowercase.has_tag_starting_with("PA2:GEN:PLU:MAS:GRU:SOL");
                if previous.has_tag_containing("SUB:") && is_genitive {
                    // "eine Gruppe Aufständischer starb"
                    return next.map_or(false, |next| !next.has_tag_containing("SUB:"));
                }
                // "Weil er Unmündige sexuell missbraucht haben soll"
                if next.map_or(false, |next| next.readings.len() == 1 && next.has_tag("ADJ:PRD:GRU"))
                    && previous.has_tag_starting_with("PRO:PER:NOM:")
                {
                    return true;
                }
            }
            // "ein politischer Revolutionär"
            if !(previous.has_tag_containing("ADJ") && has_part(words.get(i - 2), DETERMINERS)) {
                return false;
            }
        }

        // "die Ausgewählten", but not "die Ausgewählten Leute"
        if self.is_noun(next) || is_numeric(next_text) {
            return false;
        }
        if word.is_tagged() {
            word.has_tag_containing("ADJ")
        } else {
            // not "Dies gilt schon lange als Überholt."
            !has_part(
                lowercase,
                &["PRP:LOK", "PA2:PRD:GRU:VER", "PA1:PRD:GRU:VER", "ADJ:PRD:KOM", "ADV:TMP"],
            )
        }
    }

    fn is_exception_phrase(&self, i: usize) -> bool {
        let texts: Vec<&str> = (0..self.words.len()).map(|index| self.text(index)).collect();
        self.resources.case_phrases.contain(&texts, i)
    }
}
