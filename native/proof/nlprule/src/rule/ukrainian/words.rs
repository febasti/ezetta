//! The words of a sentence and questions about them, `LemmaHelper` and a part of `PosTagHelper`

use super::readings_of;
use crate::rule::{replace::has_mark, synthesizer::Synthesizer};
use crate::tokenizer::{
    tag::Tagger,
    ukrainian::{pattern, Cases, Inflection, Pattern, Reading, Readings, UkrainianData},
};
use crate::types::*;
use crate::utils::regex::Regex;

pub(super) const MONTHS: &[&str] = &[
    "січень", "лютий", "березень", "квітень", "травень", "червень", "липень", "серпень", "вересень", "жовтень",
    "листопад", "грудень",
];
const DAYS_OF_WEEK: &[&str] = &["понеділок", "вівторок", "середа", "четвер", "п'ятниця", "субота", "неділя"];
const TIMES: &[&str] = &[
    "секунда", "хвилина", "хвилинка", "хвилина-дві", "хвилинка-друга", "година", "годинка", "півгодини",
    "година-друга", "година-дві", "час", "день", "день-другий", "півдня", "ніч", "ніченька", "вечір", "ранок",
    "тиждень", "тиждень-два", "тиждень-другий", "місяць", "місяць-два", "місяць-другий", "місяць-півтора", "доба",
    "мить", "хвилька", "рік", "рік-два", "рік-півтора", "півроку", "півроку-рік", "десятиліття", "десятиріччя",
    "століття", "півстоліття", "сторіччя", "півсторіччя", "тисячоліття", "півтисячоліття", "квартал", "годочок",
    "літо", "зима", "весна", "осінь", "тайм", "період", "термін", "сезон", "декада", "каденція", "раунд",
];
const DISTANCES: &[&str] = &[
    "міліметр", "сантиметр", "метр", "кілометр", "кілограм", "кілограм–півтора", "гектар", "миля", "аршин",
    "дециметр", "верства", "верста", "грам", "літр", "фунт", "тонна", "центнер",
];
/// Nouns which are used like numbers
pub(super) const NUMBER_NOUNS: &[&str] = &[
    "десяток", "десяток-другий", "сотня", "сотка", "тисяча", "п'ятірка", "пара", "третина", "чверть", "половина",
    "дюжина", "жменя", "жменька", "купа", "купка", "парочка", "оберемок", "безліч",
];
const OTHER_UNITS: &[&str] =
    &["гривня", "копійка", "вихідний", "уїк-енд", "уїкенд", "вікенд", "відсоток", "раз", "крок"];

/// Times, distances and nouns like numbers
pub(super) fn has_measure(word: &Word, tag: &Pattern) -> bool {
    [TIMES, DISTANCES, NUMBER_NOUNS].iter().any(|lemmas| word.has_lemma_with_tag(lemmas, tag))
}

/// `TIME_PLUS_LEMMAS`: also days, months and money
pub(super) fn has_unit(word: &Word, tag: &Pattern) -> bool {
    has_measure(word, tag)
        || [DAYS_OF_WEEK, MONTHS, OTHER_UNITS].iter().any(|lemmas| word.has_lemma_with_tag(lemmas, tag))
}

/// `ADV_QUANT_PATTERN`
pub(super) fn quantities() -> &'static Pattern {
    pattern!(
        "більше|менше|чимало|багато|мало|забагато|замало|немало|багатенько|чималенько|стільки|обмаль|вдосталь|удосталь\
         |трохи|трошки|досить|достатньо|недостатньо|предостатньо|багацько|чимбільше|побільше|порівну|більшість|трішки\
         |предосить|повно|повнісінько|мільйон|тисяча|сотня|мільярд|трильйон|десяток|нуль|безліч|кілька|декілька|пара\
         |парочка|купа|купка|мінімум|максимум"
    )
}

/// A word with its readings. The first one of a sentence is its start, so the indices are those of LanguageTool.
pub(super) struct Word<'s, 't> {
    pub token: Option<&'s Token<'t>>,
    pub text: &'s str,
    pub lower: String,
    pub readings: Vec<Reading>,
    pub is_immunized: bool,
}

impl Readings for Word<'_, '_> {
    fn readings(&self) -> &[Reading] {
        &self.readings
    }
}

impl Word<'_, '_> {
    pub fn has_space_before(&self) -> bool {
        self.token.map_or(false, |token| token.has_space_before())
    }

    /// Whether the word matches and has such a reading
    pub fn has_tag_and_text(&self, tag: &Pattern, text: &Pattern) -> bool {
        self.has_tag(tag) && text.matches(self.text)
    }

    /// The genders of the readings, `getGenders`
    pub fn genders(&self, tag: &Pattern) -> String {
        let mut genders = String::new();
        for reading in self.readings.iter().filter(|reading| reading.has_tag(tag)) {
            let gender = reading.tag.split(':').find(|part| matches!(*part, "m" | "f" | "n" | "p" | "s"));
            genders.extend(gender.filter(|gender| !genders.contains(gender)));
        }
        genders
    }

    pub fn is_quote(&self) -> bool {
        matches!(self.text, "«" | "\"" | "„" | "“")
    }
}

/// A sentence and what the rules need to check it
pub(super) struct Context<'s, 't> {
    pub words: Vec<Word<'s, 't>>,
    pub tagger: &'s Tagger,
    pub data: &'s UkrainianData,
    pub synthesizer: &'s Synthesizer,
}

impl<'s, 't> Context<'s, 't> {
    pub fn new(sentence: &'s Sentence<'t>, synthesizer: &'s Synthesizer) -> Option<Self> {
        let start = Word {
            token: None,
            text: "",
            lower: String::new(),
            readings: Vec::new(),
            is_immunized: false,
        };
        let words = sentence.tokens().iter().map(|token| Word {
            token: Some(token),
            text: token.word().as_str(),
            lower: token.word().as_str().to_lowercase(),
            readings: readings_of(token),
            is_immunized: has_mark(token, "_immunized"),
        });
        Some(Context {
            words: std::iter::once(start).chain(words).collect(),
            tagger: sentence.tagger(),
            data: sentence.tagger().ukrainian.as_deref()?,
            synthesizer,
        })
    }

    pub fn suggestion(
        &self,
        id: &str,
        message: String,
        first: usize,
        last: usize,
        replacements: Vec<String>,
    ) -> Option<Suggestion> {
        let start = self.words[first].token?.span().start();
        let end = self.words[last].token?.span().end();
        Some(Suggestion::new(id.to_string(), message, Span::from_positions(start, end), replacements))
    }

    /// The forms of a word with a tag which matches the whole pattern
    pub fn forms(&self, lemma: &str, tag: &str) -> Vec<String> {
        let regex = Regex::new(format!("^(?:{})$", tag));
        self.synthesizer.forms_by_tag(lemma, &regex)
    }

    /// Whether the words are somewhere before, next to each other except for quotes, `Match.mBefore`
    pub fn has_before(&self, end: usize, searched: &[&str]) -> bool {
        let mut left = searched.len();
        let mut index = end;
        loop {
            if left == 0 {
                return true;
            }
            if index < left {
                return false;
            }
            let word = &self.words[index];
            index -= 1;
            if word.text.chars().all(|char| matches!(char, '«' | '»' | '“' | '”' | '‘' | '’' | '‹' | '›')) {
                continue;
            }
            if word.lower == searched[left - 1] {
                left -= 1;
            } else if left < searched.len() {
                return false;
            }
        }
    }
}

pub(super) fn case_name(case: &str) -> &'static str {
    match case {
        "v_naz" => "називний",
        "v_rod" => "родовий",
        "v_dav" => "давальний",
        "v_zna" => "знахідний",
        "v_oru" => "орудний",
        "v_mis" => "місцевий",
        "v_kly" => "кличний",
        _ => "інфінітив",
    }
}

pub(super) fn case_names(cases: Cases) -> String {
    cases.names().map(case_name).collect::<Vec<_>>().join(", ")
}

/// The genders with their cases for a message, `formatInflections`
pub(super) fn inflection_names(inflections: &[Inflection]) -> String {
    let genders = [('m', "ч.р."), ('f', "ж.р."), ('n', "с.р."), ('s', "одн."), ('p', "мн.")];
    let names = genders.iter().filter_map(|(gender, name)| {
        let mut cases: Vec<&str> = Vec::new();
        for inflection in inflections.iter().filter(|inflection| inflection.gender == *gender) {
            let case = case_name(&inflection.case);
            if !cases.contains(&case) {
                cases.push(case);
            }
        }
        Some(format!("{}: {}", name, cases.join(", "))).filter(|_| !cases.is_empty())
    });
    names.collect::<Vec<_>>().join(", ")
}

/// Adds texts which are not in the list yet
pub(super) fn add_new(texts: &mut Vec<String>, others: impl IntoIterator<Item = String>) {
    for text in others {
        if !texts.contains(&text) {
            texts.push(text);
        }
    }
}

pub(super) const U_INSTEAD_OF_A: &str = ". Можливо, вжито невнормований родовий відмінок ч.р. з закінченням -у/-ю \
    замість -а/-я (така тенденція є в сучасній мові)?";
