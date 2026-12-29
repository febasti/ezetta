//! The case after prepositions: `TokenAgreementPrepNounRule` and its exceptions

use super::words::*;
use crate::tokenizer::ukrainian::{is_capitalized, pattern, Cases, Reading, Readings};
use crate::types::Suggestion;
use crate::utils::regex::Regex;
use once_cell::sync::Lazy;

const ID: &str = "UK_PREP_NOUN_INFLECTION_AGREEMENT";
const WITH: &[&str] = &["з", "зі", "із"];

/// What an exception means for the preposition
enum Exception {
    None,
    /// The preposition is not checked
    Stop,
    /// It is checked with a word after this one, where some more words are skipped
    Skip(usize),
}

struct Preposition {
    index: usize,
    /// Whether the accusative after "з" is excluded
    is_without_accusative: bool,
    expected: Cases,
}

pub(super) fn apply(context: &Context) -> Vec<Suggestion> {
    let words = &context.words;
    let mut matches = Vec::new();
    let mut state: Option<Preposition> = None;
    let mut next = 1;
    while next < words.len() {
        let i = next;
        next += 1;
        let word = &words[i];
        if word.is_quote() {
            continue;
        }
        if word.readings.is_empty() || word.is_immunized {
            state = None;
            continue;
        }
        // first letters are often Latin: "гепатит В"
        let is_letter = word.text.chars().count() == 1 && word.text.chars().all(char::is_uppercase);
        if i > 1 && is_letter && word.has_space_before() && pattern!(".*[а-яіїєґ0-9]").matches(words[i - 1].text) {
            state = None;
            continue;
        }

        let new_state = Preposition {
            index: i,
            is_without_accusative: false,
            expected: Cases::default(),
        };
        let is_preposition = word.readings[0].tag.starts_with("prep");
        if let Some(phrase) = word.readings.iter().find(|reading| reading.tag.starts_with('<')) {
            if WITH.contains(&word.lower.as_str()) && phrase.lemma.starts_with("згідно ") {
                state = Some(new_state);
            } else if is_preposition || !phrase.tag.contains("adv") && !phrase.tag.contains("insert") {
                state = None;
            }
            continue;
        }
        if is_preposition {
            // "з понад тисячі"
            if word.lower != "понад" {
                state = Some(new_state).filter(|_| !matches!(word.lower.as_str(), "шляхом" | "од" | "поруч" | "ради"));
            }
            continue;
        }

        let mut preposition = match state.take() {
            Some(preposition) => preposition,
            None => continue,
        };
        match check(context, &mut preposition, i) {
            Check::Correct => {}
            Check::Skip(count) => {
                state = Some(preposition);
                next += count;
            }
            Check::Wrong => matches.extend(suggest(context, &preposition, i)),
        }
    }
    matches
}

enum Check {
    Correct,
    /// Continue after so many words
    Skip(usize),
    Wrong,
}

fn check(context: &Context, preposition: &mut Preposition, i: usize) -> Check {
    let words = &context.words;
    let word = &words[i];
    let next = words.get(i + 1);
    // "з Ван Дамом"
    if word.lower == "ван" || word.text == "Фон" {
        return Check::Skip(0);
    }
    // "до та після"
    if word.lower == "та" {
        return Check::Correct;
    }

    let lemma = words[preposition.index].readings[0].lemma.as_str();
    let mut expected = Cases::default();
    // "замість Андрій вибрали Федір", "що за ганебна послідовність"
    if lemma == "замість" || (lemma == "за" && i > 1 && words[preposition.index - 1].lower == "що") {
        expected.add(Cases::of("v_naz"));
    }
    // "писав про «Сновиди»", "замість «урані»"
    if words[i - 1].is_quote() {
        if is_capitalized(word.text) || words[preposition.index].lower == "замість" {
            return Check::Correct;
        }
        expected.add(Cases::of("v_naz"));
    }

    let mut governed = words[preposition.index].government(context.data, pattern!("prep.*|<prep>"));
    if WITH.contains(&lemma) || lemma == "зо" {
        if word.lower == "нізвідки" {
            return Check::Correct;
        }
        // "згідно з документа"
        if lemma != "зо" && i >= 3 && words[i - 2].lower == "згідно" {
            governed = Cases::of("v_oru");
        } else if !is_approximate(words, i, preposition.index) {
            governed.0 &= !Cases::of("v_zna").0;
            preposition.is_without_accusative = true;
        }
    }
    governed.0 &= !Cases::of("v_inf").0;
    expected.add(governed);
    preposition.expected = expected;

    match strong_exception(context, preposition, i) {
        Exception::None => {}
        Exception::Stop => return Check::Correct,
        Exception::Skip(count) => return Check::Skip(count),
    }
    if !word.has_tag_part(":v_") {
        return match uninflected_exception(context, i) {
            Exception::Skip(count) => Check::Skip(count),
            _ => Check::Correct,
        };
    }

    // "домовився за їх"
    let is_pronoun = word.readings.iter().any(|reading| {
        reading.has_tag(pattern!("noun:unanim:.:v_rod.*pron.*"))
            && matches!(reading.lemma.as_str(), "вони" | "він" | "вона" | "воно")
    });
    if is_pronoun && !pattern!("(них|нього|неї)(-[а-я]+)?").matches(&word.lower) {
        let is_continued = next.map_or(false, |next| {
            next.has_tag(pattern!("(noun|adj|adv|part|num|conj:coord|noninfl).*"))
                || pattern!("[\"«„“/$€…]|[a-zA-Z'-]+").matches(next.text)
        });
        if is_continued {
            return Check::Skip(0);
        }
        return match insertion_end(context, i + 1) {
            Some(end) => Check::Skip(end - i),
            None => Check::Wrong,
        };
    }

    // "завдяки його зусиллі"
    let possessives: Vec<Reading> = word
        .readings
        .iter()
        .filter(|reading| {
            reading.has_tag(pattern!("adj.*pron:pos(?!:bad).*"))
                && matches!(reading.lemma.as_str(), "їх" | "його" | "її")
        })
        .cloned()
        .collect();
    if !possessives.is_empty() {
        if !has_case(expected, &possessives) {
            return Check::Wrong;
        }
        if next.is_some() {
            return Check::Skip(0);
        }
    } else if word.text == "їх" {
        return Check::Wrong;
    }

    if has_case(expected, &word.readings) {
        return Check::Correct;
    }
    match uninflected_exception(context, i) {
        Exception::None => {}
        Exception::Stop => return Check::Correct,
        Exception::Skip(count) => return Check::Skip(count),
    }
    match inflected_exception(context, preposition, i) {
        Exception::None => Check::Wrong,
        Exception::Stop => Check::Correct,
        Exception::Skip(count) => Check::Skip(count),
    }
}

/// `isLikelyApproxWithZi`: "з годину"
fn is_approximate(words: &[Word], i: usize, preposition: usize) -> bool {
    const APPROXIMATE: &[&str] = &[
        "розмір", "величина", "товщина", "вартість", "ріст", "зріст", "висота", "глибина", "діаметр", "вага", "обсяг",
        "площа", "приблизно", "десь", "завбільшки", "завширшки", "завдовжки", "завтовшки", "заввишки", "завглибшки",
        "накладом",
    ];
    let word = &words[i];
    let is_measure = |word: &Word| {
        let tag = pattern!("noun:inanim:[mnf]:v_zna.*");
        has_measure(word, tag) || word.has_lemma_with_tag(&["ложка", "ложечка"], tag)
    };
    let is_approximate = |word: &Word| word.has_lemma_with_tag(APPROXIMATE, pattern!("noun.*v_oru.*|adv.*|part.*"));
    let next = words.get(i + 1);
    pattern!(".*поверх(ов|ів).*").matches(word.text)
        || word.has_tag(pattern!("noun:inanim:[fnm]:v_zna.*num.*|num.*"))
        || is_measure(word)
        || (word.has_tag(pattern!("adj:[mnf]:v_zna.*")) && next.map_or(false, is_measure))
        || is_approximate(&words[preposition - 1])
        || next.map_or(false, is_approximate)
}

/// `findInsertEnd`: the last word of an insertion which starts here
fn insertion_end(context: &Context, start: usize) -> Option<usize> {
    let words = &context.words;
    let count = words.len();
    if start + 2 >= count {
        return None;
    }
    let position = if matches!(words[start].text, "ж" | "же") { start + 1 } else { start };
    let default = Some(position.wrapping_sub(1)).filter(|_| position > start);
    if position + 3 > count {
        return default;
    }
    if words[start].readings.is_empty() && matches!(words[start].text, "," | "(") {
        let end = (start + 1..count).find(|index| matches!(words[*index].text, "," | ")"));
        let is_end = |end: &usize| {
            *end > start + 1
                && *end < start + 6
                && end + 1 < count
                && words[end + 1].text != "що"
                && words[start].text.replace('(', ")") == words[*end].text
        };
        if let Some(end) = end.filter(is_end) {
            return Some(end);
        }
    }
    default
}

/// `hasVidmPosTag`
fn has_case(expected: Cases, readings: &[Reading]) -> bool {
    let has_case = readings.iter().any(|reading| reading.tag.contains(":v_"));
    let is_expected = |reading: &Reading| {
        reading.tag.contains(":nv") || expected.names().any(|case| reading.tag.contains(case))
    };
    !has_case || readings.iter().any(is_expected)
}

fn is_time_adverb(word: &str) -> bool {
    pattern!("сьогодні|[ву]чора|позавчора|(після)?завтра").matches(word)
}

fn strong_exception(context: &Context, preposition: &Preposition, i: usize) -> Exception {
    let words = &context.words;
    let word = &words[i];
    let lower = word.lower.as_str();
    let is_adverb = match words[preposition.index].lower.as_str() {
        "до" | "по" => {
            is_time_adverb(lower)
                || matches!(lower, "тепер" | "зараз" | "нині" | "опівдня" | "опівночі" | "досі" | "навпаки")
        }
        "на" | "від" | "про" => {
            is_time_adverb(lower)
                || matches!(lower, "тепер" | "зараз" | "нині" | "тоді" | "потім" | "щодень" | "повсякдень")
        }
        "за" | "з" | "зі" | "із" => is_time_adverb(lower),
        "в" | "у" => lower == "нікуди",
        _ => false,
    };
    if is_adverb {
        return Exception::Stop;
    }

    if let Some(next) = words.get(i + 1) {
        // "до не властиву йому функцію"
        if word.text == "не" && next.has_tag_start("ad") {
            return Exception::Skip(0);
        }
        // "про чимало обмежень"
        if word.has_lemma_matching_with_tag(quantities(), pattern!("adv.*")) {
            return Exception::Stop;
        }
        // "лежить із сотня срібних"
        if WITH.contains(&words[preposition.index].lower.as_str()) && word.has_lemma(NUMBER_NOUNS) {
            return Exception::Stop;
        }
    }
    // "за цілком собі реалістичною"
    if word.has_only_tags(pattern!("adv(?!p).*")) {
        let is_followed = words.get(i + 1).map_or(false, |next| next.text == "собі");
        return Exception::Skip(is_followed as usize);
    }
    // "замість вже самому засвоїти"
    if words[preposition.index].lower == "замість" {
        let following = words[(i + 1).min(words.len())..].iter().take(5);
        let mut following = following.skip_while(|word| {
            word.lower != "можна" && !word.has_tag(pattern!("verb.*:inf.*"))
        });
        if following.next().map_or(false, |word| word.has_tag(pattern!("verb.*:inf.*"))) {
            return Exception::Stop;
        }
    }
    // "Усупереч не те що лихим"
    if context.has_before(i, &["не", "те"]) {
        return Exception::Stop;
    }
    Exception::None
}

fn uninflected_exception(context: &Context, i: usize) -> Exception {
    let words = &context.words;
    let word = &words[i];
    let is_particle = pattern!(
        "бодай|буцім(то)?|геть|дедалі|десь|іще|ледве|мов(би(то)?)?|навіть|наче(б(то)?)?|неначе(бто)?|немов(би(то)?)?\
         |ніби(то)?|попросту|просто(-напросто)?|справді|усього-на-всього|хай|хоча?|якраз|ж|би?|власне"
    );
    if word.has_tag_start("part") && is_particle.matches(&word.lower)
        || matches!(word.text, "лиш" | "лише" | "лишень" | "наприклад")
    {
        return Exception::Skip(0);
    }

    let next = words.get(i + 1);
    let after_next = words.get(i + 2);
    let is_adjective = |word: Option<&Word>| word.map_or(false, |word| word.has_tag_start("adj"));
    if word.has_tag(pattern!("adv(?!p).*")) {
        // "по швидко напруженим рукам"
        let is_skipped = is_adjective(next) && word.has_only_tags_with_part("adv");
        return if is_skipped { Exception::Skip(0) } else { Exception::Stop };
    }

    // "на лише їм відомому"
    if word.has_tag(pattern!("noun:(un)?anim:.:v_dav.*:pron.*")) {
        let governs_dative = |word: Option<&Word>| {
            is_adjective(word)
                && word.map_or(false, |word| word.government(context.data, pattern!(".*")).contains("v_dav"))
        };
        if governs_dative(next) {
            return Exception::Skip(1);
        }
        if next.map_or(false, |next| next.has_tag_start("adv")) && governs_dative(after_next) {
            return Exception::Skip(2);
        }
    }
    // "на нічого не вартий папірець"
    if word.text == "нічого" && next.map_or(false, |next| next.text == "не") && is_adjective(after_next) {
        return Exception::Skip(1);
    }
    Exception::None
}

fn inflected_exception(context: &Context, preposition: &Preposition, i: usize) -> Exception {
    let words = &context.words;
    let word = &words[i];
    let text = word.text;
    let next = words.get(i + 1);
    let next_text = next.map_or("", |next| next.text);

    // "на дивом уцілілій техніці", "в тисяча шістсот якомусь році"
    if text == "дивом" || (text == "тисяча" && next.map_or(false, |next| {
        next.has_tag_part("numr") || next.has_lemma(&["якийсь"])
    })) {
        return Exception::Skip(0);
    }
    // "в дев'яносто восьмому"
    if word.has_tag_part("numr")
        && word.has_tag_part("v_naz")
        && next.map_or(false, |next| next.has_tag_part("numr"))
        && word.has_tag(pattern!(".*v_(rod|dav|zna|oru|mis).*"))
    {
        return Exception::Skip(1);
    }

    let is_exception = match words[preposition.index].lower.as_str() {
        "на" => {
            let is_name = |index: usize| i > index && words[i - index - 1].has_lemma(&["ім'я", "прізвище"]);
            // "на (вулиці) Мазепи"
            (is_capitalized(text) && word.has_tag(pattern!("noun.*?:.:v_rod.*")))
                || (word.has_tag(pattern!("noun:anim:.:v_naz:prop:[fl]name.*")) && (is_name(1) || is_name(2)))
                || matches!(word.lower.as_str(), "ти" | "ви" | "манер")
                || (text == "Піп" && next_text == "Іван")
        }
        "заради" => {
            preposition.index > 1
                && pattern!("справедливості|об.єктивності").matches(&words[preposition.index - 1].lower)
        }
        // "при їх виборі"
        "при" if text == "їх" => return Exception::Skip(0),
        "з" => text == "рана",
        // some of these are found by other rules
        "від" => word.lower == "а" || matches!(text, "рана" | "корки" | "мала"),
        "до" => word.lower == "я" || matches!(text, "корки" | "велика") || (text == "схід" && next_text == "сонця"),
        _ => false,
    };
    if is_exception {
        return Exception::Stop;
    }
    let next = match next {
        Some(next) => next,
        None => return Exception::None,
    };

    // "від мінус 1 до плюс 1"
    if (next.has_tag_start("num") || next_text == "$")
        && matches!(word.lower.as_str(), "плюс" | "мінус" | "максимум" | "мінімум")
    {
        return Exception::Stop;
    }
    // "на мохом стеленому дні"
    if word.has_tag(pattern!("noun.*?:v_oru.*")) && next.has_tag_part("adjp:pasv") {
        return Exception::Skip(1);
    }
    if text == "святая" && next_text == "святих" {
        return Exception::Stop;
    }
    // "через років 10", "на відсотки зо 3"
    let after_next = words.get(i + 2);
    let is_number = next.has_tag_part("num")
        || (next.has_lemma(&["зо", "з", "із"]) && after_next.map_or(false, |word| word.has_tag_part("num")));
    if matches!(words[preposition.index].lower.as_str(), "через" | "на")
        && is_number
        && has_unit(word, pattern!("noun:inanim:p:v_(rod|zna).*"))
    {
        return Exception::Stop;
    }
    if (word.has_tag(pattern!("noun.*v_dav.*:pron:(refl|pers).*")) && next_text.starts_with("подібн"))
        || (matches!(text, "усім" | "всім") && next_text.starts_with("відом"))
    {
        return Exception::Skip(0);
    }
    if after_next.is_some() {
        // "спиралося на місячної давнини рішення"
        let genders = word.genders(pattern!("adj:[mfn]:v_rod.*"));
        let noun = Regex::new(format!("^noun.*?:[{}]:v_rod", genders));
        if !genders.is_empty() && next.readings.iter().any(|reading| noun.is_match(&reading.tag)) {
            return Exception::Skip(1);
        }
        if word.has_tag(pattern!("noun.*v_(dav|oru).*:pron:neg.*")) && next_text == "не" {
            return Exception::Skip(0);
        }
    }
    Exception::None
}

fn suggest(context: &Context, preposition: &Preposition, i: usize) -> Option<Suggestion> {
    static CASE: Lazy<Regex> = Lazy::new(|| Regex::new(":(v_[a-z]+)".to_string()));
    let word = &context.words[i];
    let cases: Vec<&str> = preposition.expected.names().collect();
    let cases = format!(":({})", cases.join("|"));

    let mut replacements = Vec::new();
    let mut found: Vec<String> = Vec::new();
    for reading in &word.readings {
        let tag = match CASE.captures(&reading.tag) {
            Some(captures) => {
                let name = captures.get(1).map_or("", |name| name.as_str());
                let name = case_name(name).to_string();
                if !found.contains(&name) {
                    found.push(name);
                } else if reading.tag.contains(":p:") {
                    add_new(&mut found, Some(format!("{} (мн.)", name)));
                }
                let animacy = [":rinanim", ":ranim"].iter().find(|animacy| reading.tag.contains(**animacy));
                let old = captures.get(0).map_or("", |old| old.as_str());
                reading.tag.replacen(old, &format!("{}{}", cases, animacy.unwrap_or(&"(?::r(?:in)?anim)?")), 1)
            }
            None => reading.tag.clone(),
        };
        add_new(&mut replacements, context.forms(&reading.lemma, &tag));
    }

    let text = context.words[preposition.index].text;
    let mut message = format!(
        "Прийменник «{}» вимагає іншого відмінка: {}, а знайдено: {}",
        text,
        case_names(preposition.expected),
        found.join(", ")
    );
    if preposition.is_without_accusative {
        message += ". Але з.в. вимагається у випадках порівнянн предметів.";
    }
    let possessive_forms = || context.forms("їхній", &format!("adj:p{}.*", cases));
    if preposition.expected.contains("v_rod")
        && word.text.ends_with(|char| matches!(char, 'у' | 'ю'))
        && word.has_tag(pattern!("noun.*?:m:v_dav.*"))
    {
        message += U_INSTEAD_OF_A;
    } else if word.lower == "їх" {
        message += ". Можливо, тут потрібно присвійний займенник «їхній» або нормативна форма р.в. «них»?";
        add_new(&mut replacements, possessive_forms());
    } else if word.lower == "його" || word.lower == "її" {
        let pronoun = if word.lower == "його" { "нього" } else { "неї" };
        message += &format!(". Можливо, тут потрібно присвійний займенник «{}»?", pronoun);
        add_new(&mut replacements, possessive_forms());
        add_new(&mut replacements, Some(pronoun.to_string()));
    } else if context.words[preposition.index].lower == "о" {
        if let Some(reading) = word.readings.iter().find(|reading| reading.has_tag(pattern!("noun:anim:.:v_naz.*"))) {
            message += ". Можливо, тут «о» — це вигук і потрібно кличний відмінок?";
            let forms = context.synthesizer.lookup(&reading.lemma, &reading.tag.replace("v_naz", "v_kly"));
            add_new(&mut replacements, forms.into_iter().filter(|form| form != word.text));
        }
    } else if context.words[i - 1].has_tag_start("adv") {
        let joined = format!("{}{}", text, context.words[i - 1].text);
        if context.tagger.get_tags(&joined).any(|reading| reading.pos().as_str().starts_with("adv")) {
            message += ". Можливо, прийменник і прислівник мають бути одним словом?";
        }
    }
    context.suggestion(ID, message, i, i, replacements)
}
