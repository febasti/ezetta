//! Case, gender and number after numerals: `TokenAgreementNumrNounRule` and its exceptions

use super::words::*;
use crate::tokenizer::ukrainian::{
    adjective_inflections, noun_inflections, overlaps, pattern, Animacy, Inflection, Pattern, Reading, Readings,
};
use crate::types::Suggestion;
use crate::utils::regex::Regex;
use once_cell::sync::Lazy;

const ID: &str = "UK_NUMR_NOUN_INFLECTION_AGREEMENT";

fn numerals() -> &'static Pattern {
    pattern!("numr(?!.*abbr).*")
}

fn nouns_and_abbreviations() -> &'static Pattern {
    pattern!("noun:inanim:([mf]:v_naz|p:v_(naz|rod)).*:numr.*|numr.*abbr.*|number")
}

fn two_to_four() -> &'static Pattern {
    pattern!("оби(два|дві)|(.+-)?((два|дві)|три|чотири)")
}

/// Nouns which are also checked after numbers
fn units() -> &'static Pattern {
    pattern!(
        "чоловік|солдат|тон|(нано|мікро|мілі|дека|кіло|мега|гіга|тера|пета)?(герц|байт|біт|бар|бер|ват|вольт|децибел\
         |рентген|моль|мікрон|грам|аршин|лат|карат)"
    )
}

/// The kind of a number in digits
#[derive(Clone, Copy, PartialEq)]
enum Number {
    /// "5,5"
    FiveAndHalf,
    /// "2,5"
    TwoAndHalf,
    /// "1,5"
    OneAndHalf,
    Fraction,
    TwoToFour,
    Five,
    Other,
}

fn kind_of_number(text: &str) -> Number {
    let kinds = [
        (pattern!(r"([0-9]+[–-])?([0-9 \u00a0\u2009\u202f]*[05-9]|[0-9 \u00a0\u2009\u202f]*1[1-4]),5"), Number::FiveAndHalf),
        (pattern!(".*(?<!1)[234],5"), Number::TwoAndHalf),
        (pattern!("([0-9]+[–-])?1,5"), Number::OneAndHalf),
        (pattern!(".*,[1-9]+"), Number::Fraction),
        (pattern!("([0-9]+[–-])?[^,]*(?<!1)[234]"), Number::TwoToFour),
        (pattern!(r"[0-9 \u00a0\u2009\u202f]*([5-90]|1[2-4])"), Number::Five),
    ];
    kinds.iter().find(|(pattern, _)| pattern.matches(text)).map_or(Number::Other, |(_, kind)| *kind)
}

struct Numeral {
    index: usize,
    is_number: bool,
    readings: Vec<Reading>,
}

fn inflection(gender: char, case: &str) -> Inflection {
    Inflection {
        gender,
        case: case.to_string(),
        animacy: None,
    }
}

fn genitive(genders: &str) -> Vec<Inflection> {
    genders.chars().map(|gender| inflection(gender, "v_rod")).collect()
}

pub(super) fn apply(context: &Context) -> Vec<Suggestion> {
    let words = &context.words;
    let count = words.len();
    let mut matches = Vec::new();
    let mut state: Option<Numeral> = None;
    let mut next = 1;
    while next < count {
        let i = next;
        next += 1;
        let word = &words[i];
        if word.readings.is_empty() {
            state = None;
            continue;
        }
        if i == count - 1 && state.is_none() {
            continue;
        }
        let lower = word.lower.as_str();

        if word.has_tag(nouns_and_abbreviations()) {
            let is_unit = |index: usize| words.get(index).map_or(false, |word| units().matches(&word.lower));
            let is_before_adjective = i + 2 < count && words[i + 1].has_tag(pattern!("adj:p:v_rod.*")) && is_unit(i + 2);
            if is_unit(i + 1) || is_before_adjective {
                state = Some(Numeral {
                    index: i,
                    is_number: word.has_tag_start("number"),
                    readings: word.readings[..1].to_vec(),
                });
                if !is_unit(i + 1) {
                    next += 1;
                }
                continue;
            }
        }
        if word.has_tag(numerals()) {
            let is_verb = word
                .readings
                .iter()
                .any(|reading| reading.lemma == "мати" && reading.tag.contains("verb"));
            state = None;
            if !pattern!(".*[0-9]-[а-яіїєґ].*").matches(word.text) && !is_verb && !word.has_lemma(&["один"]) {
                let is_numeral = |reading: &&Reading| {
                    reading.tag.starts_with("numr") || reading.has_tag(nouns_and_abbreviations())
                };
                state = Some(Numeral {
                    index: i,
                    is_number: false,
                    readings: word.readings.iter().filter(is_numeral).cloned().collect(),
                });
            }
            continue;
        }
        if word.has_tag(pattern!("number")) {
            state = Some(Numeral {
                index: i,
                is_number: true,
                readings: word.readings.clone(),
            });
            continue;
        }

        let numeral = match state.take() {
            Some(numeral) => numeral,
            None => continue,
        };
        let numeral_word = &words[numeral.index];
        // "два з половиною"
        if i + 2 < count
            && matches!(lower, "з" | "із" | "зі")
            && matches!(words[i + 1].lower.as_str(), "половиною" | "третиною" | "чвертю" | "гаком")
        {
            state = Some(numeral);
            next += 1;
            continue;
        }
        // "4 маленьких єнота"
        if i + 1 < count
            && (kind_of_number(&numeral_word.lower) == Number::TwoToFour
                || two_to_four().matches(&numeral_word.lower))
            && word.has_tag(pattern!("adj:p:v_(rod|naz).*"))
            && words[i + 1].has_tag_and_text(pattern!(".*:m:v_rod.*"), pattern!(".*[ая]"))
        {
            state = Some(numeral);
            continue;
        }

        let is_fraction = pattern!("(один-|одне-)?півтора|.*,[1-9]+").matches(&numeral_word.lower);
        if is_fraction && matches!(lower, "раз" | "рази" | "разу" | "разів") {
            let message = "Після десяткового дробу або «півтора» треба вживати «раза»".to_string();
            let replacement = format!("{} раза", numeral_word.text);
            matches.extend(context.suggestion(ID, message, numeral.index, i, vec![replacement]));
        } else if lower == "тон" {
            let message = "Ви мали на увазі: «тонн»?".to_string();
            matches.extend(context.suggestion(ID, message, i, i, vec!["тонн".to_string()]));
        } else {
            matches.extend(check(context, &numeral, i));
        }
    }
    matches
}

/// The readings as a noun or adjective if the word can be nothing else
fn noun_readings(word: &Word) -> Vec<Reading> {
    let is_noun = |reading: &Reading| reading.tag.starts_with("noun") || reading.tag.starts_with("adj");
    let is_checked = word.readings.iter().all(|reading| {
        !reading.has_tag(pattern!(".*(prop|noun.*pron|v_oru).*"))
            && (is_noun(reading) || reading.has_tag(pattern!("noninfl:(predic|insert).*")))
    });
    if !is_checked {
        return Vec::new();
    }
    word.readings.iter().filter(|reading| is_noun(reading)).cloned().collect()
}

fn check(context: &Context, numeral: &Numeral, i: usize) -> Option<Suggestion> {
    let words = &context.words;
    let word = &words[i];
    let numeral_text = words[numeral.index].text;
    let numeral_lower = words[numeral.index].lower.as_str();
    let nouns = noun_readings(word);
    // "багато білку"
    if numeral_lower.ends_with("багато")
        && !word.has_tag_and_text(pattern!("noun:inanim:m:v_dav(?!:nv).*"), pattern!(".*[ую]"))
        && !units().matches(&word.lower)
    {
        return None;
    }
    if nouns.is_empty() {
        return None;
    }

    let mut other_gender = None;
    let is_after_fraction = numeral.index + 2 == i
        && matches!(words[i - 1].lower.as_str(), "десятих" | "сотих" | "тисячних" | "третіх" | "четвертих");
    let expected = if is_after_fraction {
        genitive("mfn")
    } else if numeral.is_number {
        after_number(word, numeral_text)?
    } else {
        let (expected, gender) = after_numeral(context, numeral, i, &nouns);
        other_gender = gender;
        expected
    };

    let mut found = noun_inflections(&nouns, None);
    for inflection in adjective_inflections(&nouns, "adj") {
        if !found.contains(&inflection) {
            found.push(inflection);
        }
    }
    let is_case_wrong = !overlaps(&expected, &found);
    if (other_gender.is_none() && !is_case_wrong) || is_exception(context, numeral, i, &expected) {
        return None;
    }

    let mut message = match kind_of_number(numeral_text) {
        Number::OneAndHalf => "Після «1,5» треба вживати родовий відмінок однини".to_string(),
        Number::TwoAndHalf => "Після числівника, що закінчується на 2-4 і потім «,5», іменник має стояти в називному \
            відмінку множини (якщо вимовляємо «з половиною»), або в родовом відмінку однини (якщо вимовляємо «і п'ять \
            десятих»)"
            .to_string(),
        _ if numeral_text.ends_with(",5") => "Після числівника, що закінчується на 5-9 і потім «,5», іменник має \
            стояти в родовому відмінку множини (якщо вимовляємо «з половиною»), або в родовом відмінку однини (якщо \
            вимовляємо «і п'ять десятих»)"
            .to_string(),
        _ if matches!(numeral_lower, "півтора" | "півтори") => format!(
            "Існує правило, що після «півтора» треба вживати родовий відмінок {}, однак у текстах в багатьох випадках \
             вживають і форму множини, надто коли перед іменником іде прикметник",
            if numeral_lower == "півтора" { "ч. або с.р." } else { "ж.р." }
        ),
        _ => {
            let mut message = format!(
                "Потенційна помилка: числівник не узгоджений з іменником: \"{}\" вимагає: [{}], а далі йде \"{}\": [{}]",
                numeral_text,
                inflection_names(&expected),
                word.text,
                inflection_names(&found)
            );
            if expected.contains(&inflection('m', "v_rod"))
                && word.text.ends_with(|char| matches!(char, 'у' | 'ю'))
                && nouns.has_tag(pattern!("noun.*?:m:v_dav.*"))
            {
                message += U_INSTEAD_OF_A;
            } else if !numeral.readings.has_tag(pattern!("adj.*?v_mis.*")) && nouns.has_tag(pattern!("noun.*?v_mis.*")) {
                message += ". Можливо, пропущено прийменник на/в/у...?";
            }
            message
        }
    };

    let mut replacements = Vec::new();
    match other_gender.filter(|_| !is_case_wrong) {
        Some(gender) => {
            message += ". Можливо, не збігається рід однини для множинної форми?";
            let (old, new) = if gender == Gender::Feminine { ('і', "а") } else { ('а', "і") };
            let other = numeral_text.strip_suffix(old).map(|start| format!("{}{}", start, new));
            replacements.push(format!("{} {}", other.as_deref().unwrap_or(numeral_text), word.text));
        }
        None => {
            let start: String = words[numeral.index..i].iter().map(|word| format!("{} ", word.text)).collect();
            for form in expected_forms(context, &expected, &nouns) {
                if numeral_lower != "півтора" || !nouns.has_lemma(&["раз"]) || form == "раза" {
                    add_new(&mut replacements, Some(format!("{}{}", start, form)));
                }
            }
        }
    }
    context.suggestion(ID, message, numeral.index, i, replacements)
}

fn expected_forms(context: &Context, expected: &[Inflection], nouns: &[Reading]) -> Vec<String> {
    static INFLECTION: Lazy<Regex> = Lazy::new(|| Regex::new(":.:v_...".to_string()));
    let mut forms = Vec::new();
    for inflection in expected {
        for reading in nouns {
            if inflection.animacy_matters() {
                let animacy = match inflection.animacy {
                    Some(Animacy::Animate) => "anim",
                    _ => "inanim",
                };
                let start = if reading.tag.starts_with("noun") { ":" } else { ":r" };
                if !reading.tag.contains(&format!("{}{}", start, animacy)) {
                    continue;
                }
            }
            if let Some((start, end)) = INFLECTION.find_at(&reading.tag, 0) {
                let tag = format!(
                    "{}:{}:{}{}",
                    &reading.tag[..start],
                    inflection.gender,
                    inflection.case,
                    &reading.tag[end..]
                );
                forms.extend(context.synthesizer.lookup(&reading.lemma, &tag));
            }
        }
    }
    forms
}

/// What a number in digits requires, nothing if that is not checked
fn after_number(word: &Word, number: &str) -> Option<Vec<Inflection>> {
    let nominative = || vec![inflection('p', "v_naz")];
    match kind_of_number(number) {
        Number::FiveAndHalf => Some(genitive("pmfn")),
        Number::TwoAndHalf => {
            let mut expected = nominative();
            expected.push(Inflection {
                animacy: Some(Animacy::Inanimate),
                ..inflection('p', "v_zna")
            });
            expected.extend(genitive("mfn"));
            Some(expected)
        }
        Number::OneAndHalf | Number::Fraction => Some(genitive("mfn")),
        // "2 подолянина", "2 подоляни"
        Number::TwoToFour if is_inhabitant(word) => Some(genitive("m")),
        Number::TwoToFour if word.has_tag_and_text(pattern!(".*:m:v_rod.*"), pattern!(".*[ая]")) => {
            let mut expected = nominative();
            expected.push(inflection('p', "v_zna"));
            Some(expected)
        }
        Number::TwoToFour => None,
        Number::Five if units().matches(&word.lower) => Some(genitive("p")),
        _ => None,
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Gender {
    Feminine,
    Other,
}

/// What a numeral in words requires, and the gender the noun should have if it has another one
fn after_numeral(context: &Context, numeral: &Numeral, i: usize, nouns: &[Reading]) -> (Vec<Inflection>, Option<Gender>) {
    let words = &context.words;
    let word = &words[i];
    let next = words.get(i + 1);
    let lower = words[numeral.index].lower.as_str();
    let mut expected = if numeral.readings.has_tag(numerals()) {
        adjective_inflections(&numeral.readings, "numr")
    } else {
        genitive("p")
    };
    let is_nominative =
        |inflection: &Inflection| inflection.gender == 'p' && matches!(inflection.case.as_str(), "v_naz" | "v_zna");
    if !expected.iter().any(is_nominative) {
        if pattern!("(один-|одне-)?півтора").matches(lower) {
            expected = genitive("mn");
        } else if pattern!("(одн.+-)?півтори").matches(lower) {
            expected = genitive("f");
        }
        return (expected, None);
    }

    let is_from_five = pattern!(
        "(.+-)?(п.ять|шість|сім|вісім|(три)?дев.?ять|.*дцять|сорок|.*десять?|дев.яносто|сто|двісті|триста|чотириста\
         |півтораста|.+сот)|(де)?кілька|кількох|аніскільки\
         |((.+-)?(двоє|двох|троє|.+еро|.+ьох))|обидвоє|обидвох|обоє|обох|двійко"
    );
    let is_quantity = pattern!("(не)?багато|багато-багато|(не|чи)?мало|с[тк]ільки(-то|сь)?|.+-скільки|кілько");
    let mut without_nominative = expected.clone();
    without_nominative.retain(|inflection| !is_nominative(inflection));
    if is_from_five.matches(lower) {
        without_nominative.extend(genitive("p"));
        return (without_nominative, None);
    }
    if is_quantity.matches(lower) {
        without_nominative.extend(genitive("pmnf"));
        return (without_nominative, None);
    }
    if lower == "пів" {
        return (genitive("mfn"), None);
    }
    if !two_to_four().matches(lower) {
        return (expected, None);
    }

    expected = without_nominative;
    if word.has_lemma(&["друг"]) {
        expected = genitive("m");
    } else if is_inhabitant(word) {
        expected.extend(genitive("m"));
        // "вони обидва волиняни."
        let is_end = next.map_or(true, |next| {
            pattern!("[.,;!?)—–-]").matches(next.text) || next.has_tag(pattern!("noun:inanim:.:v_rod:prop:geo.*"))
        });
        if lower == "обидві" || (lower == "обидва" && is_end) {
            expected.push(inflection('p', "v_naz"));
        }
    } else {
        expected.push(inflection('p', "v_naz"));
        // "три цікавих міста"
        let is_before_genitive = next.map_or(false, |next| next.has_tag(pattern!("(noun:.*p:v_rod).*")));
        if nouns.has_tag(pattern!("noun:inanim:p:v_zna.*"))
            || (nouns.has_tag(pattern!("adj:p:v_zna.*")) && !is_before_genitive)
        {
            expected.push(inflection('p', "v_zna"));
        }
    }

    let (gender, tags) = if pattern!("(оби)?дві|.+-дві").matches(lower) {
        (Gender::Feminine, ":f:")
    } else if pattern!("(оби)?два|.+-два").matches(lower) {
        (Gender::Other, ":[mn]:")
    } else {
        return (expected, None);
    };
    let (noun, adjective) = if expected.len() == 2 {
        (pattern!("noun.*:p:v_(naz|zna)(?!:ns).*"), pattern!("adj:p:v_(naz|zna).*"))
    } else {
        (pattern!("noun.*:p:v_naz.*"), pattern!("adj:p:v_naz.*"))
    };
    let is_wrong = nouns.has_tag(noun) && !nouns.has_tag(adjective) && !has_singular(context, nouns, noun, tags);
    (expected, Some(gender).filter(|_| is_wrong))
}

/// Whether one of the plural nouns has a singular of the gender, also if its forms are not known, `findSingulars`
fn has_singular(context: &Context, nouns: &[Reading], tag: &Pattern, gender: &str) -> bool {
    static EXTRA: Lazy<Regex> = Lazy::new(|| Regex::new(":(var|bad|arch)".to_string()));
    nouns.iter().filter(|reading| reading.has_tag(tag)).any(|reading| {
        let singular = EXTRA.replace_all(&reading.tag.replace(":p:", gender), ".*");
        context.synthesizer.lookup(&reading.lemma, &reading.tag).is_empty()
            || !context.forms(&reading.lemma, &singular).is_empty()
    })
}

/// "подолянина", "подоляни", `isNynCase`
fn is_inhabitant(word: &Word) -> bool {
    let has_reading = |tag: &Pattern, lemma: &str| word.has_lemma_with_tag(&[lemma], tag);
    let genitive = pattern!("noun:anim:m:v_rod.*");
    if pattern!(".*нин[ая]").matches(word.text) && word.has_tag(genitive) {
        return has_reading(genitive, word.lower.trim_end_matches(|char| matches!(char, 'а' | 'я')));
    }
    let start = word.lower.strip_suffix("ни").filter(|_| word.text.ends_with("ни"));
    start.map_or(false, |start| has_reading(pattern!("noun:anim:p:v_naz.*"), &format!("{}нин", start)))
}

fn is_exception(context: &Context, numeral: &Numeral, i: usize, expected: &[Inflection]) -> bool {
    let words = &context.words;
    let word = &words[i];
    let index = numeral.index;
    let next = words.get(i + 1);
    let lower = words[index].lower.as_str();
    let agrees = |word: &Word| overlaps(expected, &noun_inflections(&word.readings, None));

    // "для багатьох несподіванкою стало"
    if pattern!("багать(ох|ом|ма)|обо(х|м|ма)|(дв|трь|чотирь)о[хм]|скільки(сь)?(-небудь)?|стільки").matches(lower) {
        return true;
    }
    let is_other_noun = pattern!(
        "плюс|мінус|ранку|вечора|ночі|тепла|морозу|родом|зростом|дивом|станом|вагою|слід|типу|формату|вартістю|році\
         |населення"
    );
    let is_other_lemma = pattern!(
        "у?весь|який(сь)?|свій|сам|цей|решта|кількість|вартий|кожний|жодний|менший|більший|вищий|нижчий"
    );
    if is_other_noun.matches(&word.lower) || word.has_lemma_matching(is_other_lemma) {
        return true;
    }
    // "сотні дві персон"
    if index > 1 && has_unit(&words[index - 1], pattern!("noun.*?.:v_(naz|rod).*")) && agrees(&words[index - 1]) {
        return true;
    }
    // "півтора довгих роки"
    if pattern!("(один-|одне-)?півтора|(одна-)?півтори").matches(words[index].text)
        && word.has_tag(pattern!("adj:p:v_(naz|rod).*"))
        && next.map_or(false, |next| next.has_tag(pattern!("noun.*?:p:v_naz.*")))
    {
        return true;
    }
    if index > 2 {
        // "хвилин зо п'ять люди"
        if words[index - 1].has_tag_start("prep")
            && has_unit(&words[index - 2], pattern!("noun.*?p:v_(naz|rod).*"))
            && agrees(&words[index - 2])
        {
            return true;
        }
        // "У свої вісімдесят пан Василь"
        if words[index - 2].has_tag_start("prep")
            && words[index - 1].lower == "свої"
            && words[index].has_tag(pattern!("numr:p:v_zna.*"))
            && word.has_tag(pattern!("noun:anim:.:v_naz.*"))
        {
            return true;
        }
        if words[index - 1].text == "/" {
            return true;
        }
    }
    // "два провінційного вигляду персонажі"
    if let (Some(next), Some(after_next)) = (next, words.get(i + 2)) {
        let genders = word.genders(pattern!("adj:.:v_rod.*"));
        let noun_genders = next.genders(pattern!("noun:inanim:.:v_rod(?!.*pron).*"));
        if genders.chars().any(|gender| noun_genders.contains(gender))
            && after_next.has_tag(pattern!("noun(?!.*pron).*"))
            && agrees(after_next)
        {
            return true;
        }
    }
    // another rule finds these
    if lower.ends_with(",5") {
        let is_after = pattern!("від|до|протягом|[ув]продовж|близько|після|для|більше|менше");
        if matches!(word.lower.as_str(), "тон" | "тис" | "коп") || (index > 1 && is_after.matches(&words[index - 1].lower)) {
            return true;
        }
    }
    // "обоє горбаті", "обоє режисери"
    if (pattern!("обоє|двоє|троє|.+еро").matches(lower)
        && word.has_tag_and_text(pattern!("adj:p:v_naz.*"), pattern!(".+і")))
        || (matches!(lower, "обоє" | "обидвоє" | "троє") && word.has_tag(pattern!("noun:anim:p:v_naz.*")))
    {
        return true;
    }
    // "22 червня"
    if numeral.is_number && word.has_lemma_with_tag(MONTHS, pattern!(".*:m:v_rod.*")) {
        return true;
    }
    if index > 1 {
        let before = &words[index - 1];
        let sections =
            ["ч.", "ст.", "п.", "частина", "стаття", "пункт", "підпункт", "абзац", "№", "номер"];
        if before.has_lemma(&sections) || before.text == "№" {
            return true;
        }
    }
    // "двадцять перший"
    if word.has_tag(pattern!("adj.*numr.*")) {
        return true;
    }
    if numeral.is_number || two_to_four().matches(lower) {
        // "два нових горнятка", "три вихідних"
        let is_continued = next.map_or(true, |next| {
            next.has_tag(pattern!("adj(?!.*numr).*:p:v_rod.*|noun.*:p:v_naz.*|prep"))
                || !next.has_tag(pattern!("(adj|noun).*"))
                || pattern!("[.,:;()«»—–-]|і|й|та").matches(next.text)
        });
        if word.has_tag(pattern!("adj(?!.*numr).*:p:v_rod.*")) && is_continued {
            return true;
        }
        // "2 хворих"
        if word.lower.ends_with("их") && word.has_tag(pattern!("noun.*:p:v_rod.*")) {
            return true;
        }
    }
    // "сьома вода"
    pattern!("сьома|дев.яноста").matches(lower) && word.has_tag(pattern!("(noun:.*?|adj):[fp]:v_naz.*"))
}
