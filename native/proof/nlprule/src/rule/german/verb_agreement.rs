//! `DE_VERBAGREEMENT`: agreement of a personal pronoun and its verb ("ich bist"). Port of LanguageTool's
//! `VerbAgreementRule`.

use super::*;
use crate::rule::filter_data::levenshtein;
use crate::utils::regex::Regex;

const RULE: &str = "DE_VERBAGREEMENT";

/// Words before "bin" which make it a part of a name
const BIN_IGNORE: &[&str] = &[
    "Suleiman", "Mohamed", "Muhammad", "Muhammed", "Mohammed", "Mohammad", "Mansour", "Qaboos",
    "Qabus", "Tamim", "Majid", "Salman", "Ghazi", "Mahathir", "Madschid", "Maktum", "al-Aziz",
    "Asis", "Numan", "Hussein", "Abdul", "Abdulla", "Abdullah", "Isa", "Osama", "Said", "Zayid",
    "Zayed", "Hamad", "Chalifa", "Raschid", "Turki", "/",
];
const CONJUNCTIONS: &[&str] = &["weil", "obwohl", "dass", "indem", "sodass"];
const SEPARATORS: &[&str] = &[",", "und", "sowie", "&"];

/// Person and number like they are written in tags
const FIRST_SINGULAR: &str = "1:SIN";
const SECOND_SINGULAR: &str = "2:SIN";
const THIRD_SINGULAR: &str = "3:SIN";
const FIRST_PLURAL: &str = "1:PLU";

pub(super) fn apply(sentence: &Sentence, words: &[Word], resources: Resources) -> Vec<Suggestion> {
    let checker = Checker {
        words,
        immunization: Immunization::new(sentence, resources, RULE),
        resources,
    };
    let mut suggestions = Vec::new();
    // clauses with these conjunctions are checked on their own
    let mut start = 0;
    for i in 1..words.len() {
        if words[i - 1].text == "," && CONJUNCTIONS.contains(&words[i].text.as_str()) {
            checker.check(start..i, &mut suggestions);
            start = i;
        }
    }
    checker.check(start..words.len(), &mut suggestions);
    suggestions
}

struct Checker<'a, 's> {
    words: &'a [Word],
    immunization: Immunization<'a, 's>,
    resources: Resources<'a>,
}

impl<'a, 's> Checker<'a, 's> {
    fn check(&self, clause: std::ops::Range<usize>, suggestions: &mut Vec<Suggestion>) {
        if clause.len() < 4 {
            return;
        }
        let words = self.words;
        let first = clause.start + 1;
        // the last position of each pronoun
        let (mut ich, mut du, mut er, mut wir) = (None, None, None, None);
        // the last position of verbs which only match this person and number
        let (mut only_first, mut only_second, mut only_plural) = (None, None, None);
        // the last position of verbs which can match this person and number
        let mut possible = [None; 4];
        let forms = [FIRST_SINGULAR, SECOND_SINGULAR, THIRD_SINGULAR, FIRST_PLURAL];

        for i in first..clause.end {
            let word = &words[i];
            let lowercase = word.text.to_lowercase().replace('‚', "");
            match lowercase.as_str() {
                "ich" => ich = Some(i),
                "du" => du = Some(i),
                "er" => er = Some(i),
                "wir" => wir = Some(i),
                _ => {}
            }
            let starts_lowercase = word.text.chars().next().map_or(false, |first| first.is_lowercase());
            if !word.has_tag_containing("VER")
                || !(starts_lowercase || i == first || is_quote(&words[i - 1]))
            {
                continue;
            }
            let is_name = lowercase == "bin"
                && (BIN_IGNORE.contains(&words[i - 1].text.as_str())
                    || (i + 1 < clause.end && words[i + 1].text.starts_with("Laden")));
            if self.is_only(i, FIRST_SINGULAR) && !is_name {
                only_first = Some(i);
            } else if self.is_only(i, SECOND_SINGULAR) && word.text != "Probst" {
                only_second = Some(i);
            } else if self.is_only(i, FIRST_PLURAL) {
                only_plural = Some(i);
            }
            for (position, form) in possible.iter_mut().zip(forms.iter()) {
                if word.has_tag_containing(&format!(":{}", form)) {
                    *position = Some(i);
                }
            }
        }

        let after_colon = |i: usize| i >= first + 1 && words[i - 2].text == ":";
        // a quoted pronoun is only checked at the start of the quote
        let may_be_subject =
            |i: usize| !is_quote(&words[i - 1]) || i < clause.start + 3 || after_colon(i);

        for (verb, pronoun) in [(only_first, ich), (only_second, du), (only_plural, wir)] {
            if let (Some(verb), None) = (verb, pronoun) {
                if !is_quote(&words[verb - 1]) && !self.immunization.contains(verb) {
                    suggestions.push(self.wrong_verb(verb));
                }
            }
        }

        if let Some(i) = ich {
            // not "das lyrische Ich"
            let is_pronoun = words[i].text == "ich"
                || i <= 1
                || (words[i].text == "Ich" && (after_colon(i) || words[i - 1].text == ":"));
            if !is_near(possible[0], i) && is_pronoun && may_be_subject(i) {
                if let Some(verb) = self.wrong_neighbor(&clause, i, FIRST_SINGULAR) {
                    if !self.next_but_one_is_modal(&clause, i) && words[verb].text != "äußerst" {
                        self.report_subject(i, verb, FIRST_SINGULAR, suggestions);
                    }
                }
            }
        }
        if let Some(i) = du {
            if !is_near(possible[1], i) && may_be_subject(i) {
                if let Some(verb) = self.wrong_neighbor(&clause, i, SECOND_SINGULAR) {
                    let next = &words[if i + 1 < clause.end { i + 1 } else { i }];
                    if !next.has_tag_starting_with("VER:1:SIN:KJ2")
                        && !(next.has_tag_starting_with("ADJ:") && !next.has_tag("ADJ:PRD:GRU"))
                        && !words[i - 1].has_tag_starting_with("VER:1:SIN:KJ2")
                        && !self.next_but_one_is_modal(&clause, i)
                    {
                        self.report_subject(i, verb, SECOND_SINGULAR, suggestions);
                    }
                }
            }
        }
        if let Some(i) = er {
            if !is_near(possible[2], i) && may_be_subject(i) {
                if let Some(verb) = self.wrong_neighbor(&clause, i, THIRD_SINGULAR) {
                    if !self.next_but_one_is_modal(&clause, i)
                        && !matches!(words[verb].text.as_str(), "äußerst" | "regen")
                    {
                        self.report_subject(i, verb, THIRD_SINGULAR, suggestions);
                    }
                }
            }
        }
        if let Some(i) = wir {
            if !is_near(possible[3], i) && !is_quote(&words[i - 1]) {
                if let Some(verb) = self.wrong_neighbor(&clause, i, FIRST_PLURAL) {
                    if !self.next_but_one_is_modal(&clause, i) && words[verb].text != "äußerst" {
                        self.report_subject(i, verb, FIRST_PLURAL, suggestions);
                    }
                }
            }
        }
    }

    /// Whether a word is a verb with only this person and number
    fn is_only(&self, i: usize, form: &str) -> bool {
        let word = &self.words[i];
        !(word.starts_uppercase() && i > 1)
            && word.has_tag_starting_with("VER")
            && word
                .readings
                .iter()
                .all(|reading| reading.tag.contains(&format!(":{}", form)))
    }

    /// Whether a word is a finite verb, and no participle, pronoun or number
    fn is_finite_verb(&self, i: usize) -> bool {
        let word = &self.words[i];
        !(word.text.is_empty() || (word.starts_uppercase() && i > 1))
            && word.has_tag_starting_with("VER")
            && !["PA2", "PRO:", "ZAL"].iter().any(|part| word.has_tag_containing(part))
            && word.text != "einst"
            && [":1:", ":2:", ":3:"].iter().any(|part| word.has_tag_containing(part))
    }

    /// The verb next to a pronoun, if none of the words next to it has the right person and number
    fn wrong_neighbor(&self, clause: &std::ops::Range<usize>, pronoun: usize, form: &str) -> Option<usize> {
        let next = if pronoun + 1 < clause.end { pronoun + 1 } else { pronoun };
        let neighbors = [pronoun - 1, next];
        if neighbors
            .iter()
            .any(|i| SEPARATORS.contains(&self.words[*i].text.as_str()))
        {
            return None;
        }
        let mut verb = None;
        for &i in &neighbors {
            if self.is_finite_verb(i) {
                if self.words[i].has_tag_containing(&format!(":{}", form)) {
                    return None;
                }
                verb = Some(i);
            }
        }
        verb
    }

    /// "wenn ich sterben sollte"
    fn next_but_one_is_modal(&self, clause: &std::ops::Range<usize>, i: usize) -> bool {
        i + 2 < clause.end && self.words[i + 2].has_tag_containing(":MOD:")
    }

    fn wrong_verb(&self, verb: usize) -> Suggestion {
        let verb = &self.words[verb];
        Suggestion::new(
            RULE.to_string(),
            format!(
                "Möglicherweise fehlende grammatische Übereinstimmung zwischen Subjekt und Prädikat ({}) bezüglich \
                 Person oder Numerus (Einzahl, Mehrzahl - Beispiel: 'Max bist' statt 'Max ist').",
                verb.text
            ),
            verb.span.clone(),
            Vec::new(),
        )
    }

    fn report_subject(&self, subject: usize, verb: usize, form: &str, suggestions: &mut Vec<Suggestion>) {
        if self.immunization.contains(subject) {
            return;
        }
        let subject_first = subject < verb;
        let (subject, verb) = (&self.words[subject], &self.words[verb]);
        let join = |subject: &str, verb: &str| {
            if subject_first {
                format!("{} {}", subject, verb)
            } else {
                format!("{} {}", verb, subject)
            }
        };

        let mut replacements = Vec::new();
        if let Some(reading) = verb.readings.iter().find(|reading| reading.tag.starts_with("VER:")) {
            let tag = Regex::new(format!("^(?:VER.*:{}.*)$", form));
            for replacement in self.resources.synthesizer.synthesize_regex(&reading.lemma, &tag) {
                let replacement = if !subject_first && verb.starts_uppercase() {
                    uppercase_first(&replacement)
                } else {
                    replacement
                };
                replacements.push(join(&subject.text, &replacement));
            }
        }
        for (form, pronouns) in [
            (FIRST_SINGULAR, &["ich"][..]),
            (SECOND_SINGULAR, &["du"]),
            (THIRD_SINGULAR, &["er", "sie", "es"]),
            (FIRST_PLURAL, &["wir"]),
            ("2:PLU", &["ihr"]),
            ("3:PLU", &["sie"]),
        ] {
            if !verb.has_tag_containing(&format!(":{}", form)) {
                continue;
            }
            for pronoun in pronouns {
                let pronoun = if subject_first && subject.starts_uppercase() {
                    uppercase_first(pronoun)
                } else {
                    pronoun.to_string()
                };
                let replacement = join(&pronoun, &verb.text);
                if !replacements.contains(&replacement) {
                    replacements.push(replacement);
                }
            }
        }
        let original = join(&subject.text, &verb.text);
        replacements.sort_by_cached_key(|replacement| levenshtein(&original, replacement));

        let (first, last) = if subject_first { (subject, verb) } else { (verb, subject) };
        suggestions.push(Suggestion::new(
            RULE.to_string(),
            format!(
                "Möglicherweise fehlende grammatische Übereinstimmung zwischen Subjekt ({}) und Prädikat ({}) \
                 bezüglich Person oder Numerus (Einzahl, Mehrzahl - Beispiel: 'ich sind' statt 'ich bin').",
                subject.text, verb.text
            ),
            Span::from_positions(first.span.start(), last.span.end()),
            replacements,
        ));
    }
}

fn is_quote(word: &Word) -> bool {
    word.text == "\"" || word.text == "„"
}

fn is_near(position: Option<usize>, other: usize) -> bool {
    position.map_or(false, |position| {
        position.max(other) - position.min(other) < 5
    })
}
