//! Readings of compounds, mostly of those with hyphens, made from the readings of their parts. Port of LanguageTool's
//! `CompoundTagger` (LGPL 2.1 or later).

use super::{numeric_endings, readings::Lookup, *};

/// Cases which are used for words without inflection.
const CASES: [&str; 6] = ["v_naz", "v_rod", "v_dav", "v_zna", "v_oru", "v_mis"];

/// First parts on "о" without an adjective.
const O_ADJECTIVES: &[&str] = &[
    "австро", "адиго", "американо", "англо", "афро", "еко", "індо", "іспано", "італо", "історико", "києво", "марокано",
    "угро", "японо", "румуно",
];

/// First parts of adjectives which are written without a hyphen.
pub(super) const O_ADJECTIVES_WITHOUT_HYPHEN: &[&str] = &[
    "багато", "мало", "високо", "низько", "старо", "важко", "зовнішньо", "внутрішньо", "ново", "середньо", "південно",
    "північно", "західно", "східно", "центрально", "ранньо", "пізньо",
];

const WORDS_WITH_YEAR: &[&str] = &[
    "бюджет", "вибори", "гра", "держбюджет", "кошторис", "кампанія", "єврокубок", "єврокваліфікація", "євровідбір",
    "єврофорум", "конкурс", "кінофестиваль", "кубок", "мундіаль", "м'яч", "олімпіада", "оцінювання", "оскар",
    "пектораль", "перегони", "першість", "політреформа", "премія", "рейтинг", "реформа", "сезон", "турнір",
    "універсіада", "фестиваль", "форум", "чемпіонат", "чемпіон", "чемпіонка", "ярмарок", "ЧУ", "ЧЄ",
];

const WORDS_WITH_NUMBER: &[&str] = &[
    "Формула", "Карпати", "Динамо", "Шахтар", "Фукусіма", "Квартал", "Золоте", "Мінськ", "Нюренберг", "омега",
    "плутоній", "полоній", "стронцій", "уран", "потік",
];

const STREETS: &[&str] = &[
    "сіті", "ситі", "стріт", "стрит", "рівер", "ривер", "авеню", "штрасе", "штрассе", "сьоркл", "сквер", "плац",
];

const DAYS: &[&str] = &["понеділок", "вівторок", "середа", "четвер", "п'ятниця", "субота", "неділя"];

const MONTHS: &[&str] = &[
    "січень", "лютий", "березень", "квітень", "травень", "червень", "липень", "серпень", "вересень", "жовтень",
    "листопад", "грудень",
];

fn length(text: &str) -> usize {
    text.chars().count()
}

/// Removes the parts of the tag which match, but never the first one.
fn without_parts(tag: &str, pattern: &Pattern) -> String {
    let parts = tag.split(':').enumerate().filter(|(i, part)| *i == 0 || !pattern.matches(part));
    parts.map(|(_, part)| part).collect::<Vec<_>>().join(":")
}

fn without_comparison(tag: &str) -> String {
    without_parts(tag, pattern!("comp."))
}

/// Replaces the first singular gender with the plural.
fn to_plural(tag: &str) -> String {
    let mut is_replaced = false;
    let parts = tag.split(':').enumerate().map(|(i, part)| {
        if i > 0 && !is_replaced && matches!(part, "m" | "f" | "n") {
            is_replaced = true;
            "p"
        } else {
            part
        }
    });
    parts.collect::<Vec<_>>().join(":")
}

/// Gender and case in the tag of a noun, adjective or number.
fn gender_and_case(tag: &str) -> Option<(&str, &str)> {
    let mut parts = tag.split(':');
    match parts.next()? {
        "noun" => {
            parts.next()?;
        }
        "adj" | "numr" => {}
        _ => return None,
    }
    let gender = parts.next()?;
    let case = parts.next()?;
    (gender.chars().count() == 1 && case.starts_with("v_")).then(|| (gender, case))
}

/// Tags of a word without inflection.
fn uninflected(word: &str, genders: &str, extra: &str) -> Vec<Reading> {
    let tags = genders.chars().flat_map(|gender| {
        CASES.iter().map(move |case| Reading::new(word, format!("noun:inanim:{}:{}:nv{}", gender, case, extra)))
    });
    tags.collect()
}

/// Changes lemma and tag of the readings, like `PosTagHelper.adjust`.
fn adjust(readings: Vec<Reading>, before: &str, after: &str, extra: &str) -> Vec<Reading> {
    let adjusted = readings.into_iter().map(|reading| {
        let tag = without_comparison(&reading.tag);
        let tag = match tag.find(":adjp:") {
            Some(start) => {
                let end = tag.find(":perf").map(|i| i + ":perf".len());
                let end = tag.find(":imperf").map(|i| i + ":imperf".len()).max(end);
                end.map_or(tag.clone(), |end| format!("{}{}", &tag[..start], &tag[end..]))
            }
            None => tag,
        };
        Reading::new(format!("{}{}{}", before, reading.lemma, after), with_part(&tag, extra))
    });
    adjusted.collect()
}

fn with_word(readings: Vec<Reading>, extra: &str) -> Vec<Reading> {
    let extended = readings.into_iter().map(|reading| Reading::new(reading.lemma, with_part(&reading.tag, extra)));
    extended.collect()
}

fn push_new(readings: &mut Vec<Reading>, reading: Reading) {
    if !readings.contains(&reading) {
        readings.push(reading);
    }
}

fn none_if_empty(readings: Vec<Reading>) -> Option<Vec<Reading>> {
    if readings.is_empty() {
        None
    } else {
        Some(readings)
    }
}

/// Combines the second part, which is inflected, with a first one.
fn with_first_part(first: &str, readings: &[Reading], tag_start: &str, extra: &str) -> Vec<Reading> {
    let matching = readings.iter().filter(|it| it.tag.starts_with(tag_start) && !it.tag.contains("v_kly"));
    let combined = matching.map(|reading| {
        let tag = if tag_start == "adj" { without_comparison(&reading.tag) } else { reading.tag.clone() };
        Reading::new(format!("{}-{}", first, reading.lemma), with_part(&tag, extra))
    });
    combined.collect()
}

/// Which part a particle like "-таки" can be added to.
fn is_before_particle(particle: &str, tag: &str) -> Option<bool> {
    let pattern = match particle {
        "бо" => pattern!("(verb|.*?pron|noun|adv|intj|part).*"),
        "но" => pattern!("((verb(?!.*bad).*?:(impr|futr|insert))|intj|adv|part|conj).*"),
        "от" => pattern!("(.*?pron|adv|part|verb).*"),
        "то" => pattern!("(.*?pron|verb|noun|adj|adv|conj).*"),
        "таки" => pattern!("(verb|adv|adj|.*?pron|part|noninfl:predic).*"),
        "єм" => pattern!("(verb).*"),
        _ => return None,
    };
    Some(pattern.matches(tag))
}

/// Readings of a word with a hyphen inside.
pub(super) fn hyphenated(word: &str, lookup: Lookup) -> Option<Vec<Reading>> {
    let first_hyphen = word.find('-')?;
    let last_hyphen = word.rfind('-')?;
    if first_hyphen == 0 || last_hyphen + 1 == word.len() {
        return None;
    }
    let starts_with_digit = word.starts_with(|char: char| char.is_ascii_digit());
    if !starts_with_digit && first_hyphen != last_hyphen {
        if last_hyphen == first_hyphen + 1 {
            return None;
        }
        return several_hyphens(word, lookup).or_else(|| two_hyphens(word, lookup));
    }

    let (left, right) = (&word[..last_hyphen], &word[last_hyphen + 1..]);
    let left_lower = left.to_lowercase();
    let right_lower = right.to_lowercase();
    let left_uppercase = starts_uppercase(left);
    let right_uppercase = starts_uppercase(right);

    // "з-зателефоную"
    if length(left) == 1 && length(right) > 3 && right.starts_with(&left_lower) {
        return none_if_empty(adjust(lookup.tag(right), "", "", ":alt"));
    }

    let prefixes = &lookup.data.prefixes;
    let is_prefix = prefixes.contains_key(left)
        || prefixes.contains_key(&left_lower)
        || pattern!("[a-zA-Z]{3,}|[α-ωΑ-Ω]").matches(left);
    if !is_prefix && (starts_with_digit || pattern!("[XLIV]+").matches(left)) {
        return after_number(word, left, right, lookup);
    }
    if right.starts_with(|char: char| char.is_ascii_digit()) {
        return before_number(word, left, right, lookup);
    }

    if lookup.data.prefixes_without_hyphen.contains(&left_lower) {
        let mut readings = lookup.tag_either_case(right);
        readings.retain(|reading| reading.has_tag(pattern!("(noun|adj)(?!.*pron).*")));
        let extra = if right_uppercase { "" } else { ":bad" };
        return none_if_empty(adjust(readings, &format!("{}-", left), "", extra));
    }

    // wrong: "пів-качана"
    if left_lower == "пів" && !right_uppercase {
        return none_if_empty(half(word, &lookup.tag_either_case(right), ":bad"));
    }

    let mut left_readings = lookup.tag_with_lowercase(left);

    // "стривай-бо", "такий-то"
    if is_before_particle(&right_lower, "").is_some() && !left_readings.has_tag_part("abbr") {
        if right_lower == "то" && left_readings.has_lemma(&["хто", "що", "чи"]) {
            return None;
        }
        left_readings.retain(|reading| {
            !(left_lower == "як" && reading.tag.contains("noun"))
                && (left_lower == "дуже" && reading.tag.contains("adv")
                    || is_before_particle(&right_lower, &reading.tag) == Some(true))
        });
        return none_if_empty(with_word(left_readings, if right == "єм" { ":arch" } else { "" }));
    }

    // "Пенсильванія-авеню"
    if left_uppercase && STREETS.contains(&right_lower.as_str()) {
        let extra = if right == "штрассе" { ":prop:alt" } else { ":prop" };
        return Some(uninflected(word, "f", extra));
    }

    // "Fe-вмісний"
    if right_lower.starts_with("вмісн") {
        let mut readings = lookup.tag_either_case(&format!("боро{}", right));
        readings.iter_mut().for_each(|reading| reading.lemma = "вмісний".to_string());
        return none_if_empty(with_first_part(left, &readings, "adj", ""));
    }

    // "по-болгарськи"
    let is_adverb = left_lower == "по";
    let right_readings = if is_adverb && pattern!(".*[сзц]ьки").matches(right) {
        lookup.tag_either_case(&format!("{}й", right))
    } else {
        lookup.tag_either_case(right)
    };

    // "напівпольської-напіванглійської"
    if let (Some(left_half), Some(right_half)) = (left_lower.strip_prefix("напів"), right.strip_prefix("напів")) {
        let left_readings = adjust(lookup.tag_with_lowercase(left_half), "напів", "", "");
        let right_readings = if right_readings.is_empty() {
            adjust(lookup.tag_with_lowercase(right_half), "напів", "", "")
        } else {
            right_readings.clone()
        };
        if left_readings.is_empty() || right_readings.is_empty() {
            return None;
        }
        if let Some(matching) = matching(word, &left_readings, &right_readings, lookup) {
            return Some(matching);
        }
    }

    // "гірко-прегірко"
    if right.strip_prefix("пре").map_or(false, |rest| rest.to_lowercase() == left_lower) {
        for part_of_speech in ["adv", "adj"] {
            if left_readings.has_tag_start(part_of_speech) {
                left_readings.retain(|reading| reading.tag.starts_with(part_of_speech));
                for reading in &mut left_readings {
                    reading.tag = without_parts(&reading.tag, pattern!("comp.|predic|insert"));
                    reading.lemma = if part_of_speech == "adv" {
                        word.to_string()
                    } else {
                        format!("{}-пре{}", reading.lemma, reading.lemma)
                    };
                }
                return Some(left_readings);
            }
        }
    }

    // "Мустафа-ага"
    if matches!(right, "ага" | "ефенді" | "бек" | "заде" | "огли" | "сан" | "кизи" | "сенсей")
        && left_readings.has_tag_part("name")
    {
        return Some(adjust(left_readings, "", &format!("-{}", right), ""));
    }
    if left == "аль" {
        let readings = lookup.tag(&format!("Аль-{}", right));
        if !readings.is_empty() {
            return Some(adjust(readings, "", "", ":bad"));
        }
    }
    if right_readings.is_empty() {
        return None;
    }

    // "півгодини-годину"
    if word.starts_with("пів") && left_readings.has_tag(pattern!("noun:inanim:p:v_...:nv.*")) {
        let nouns = right_readings.iter().filter(|reading| reading.tag.starts_with("noun:inanim:"));
        return none_if_empty(nouns.map(|reading| Reading::new(word, to_plural(&reading.tag))).collect());
    }

    if is_adverb {
        let tag = if right.ends_with("ому") {
            "adj:m:v_mis"
        } else if pattern!(".*[сзц]ьки").matches(right) {
            "adj:m:v_naz"
        } else {
            return None;
        };
        return right_readings.has_tag_start(tag).then(|| vec![Reading::new(word, "adv")]);
    }

    if left_uppercase && right_uppercase {
        let both = |pattern: &Pattern| left_readings.has_tag(pattern) && right_readings.has_tag(pattern);
        // "Київ-Прага"
        if both(pattern!("noun:inanim:.:v_naz.*:geo.*")) {
            return Some(vec![Reading::new(word, "noninfl:prop:geo")]);
        }
        // "Хуана-Карлоса"
        if both(pattern!("noun:anim:[mf].*fname.*")) {
            let first_name = pattern!(".*fname.*");
            return matching(word, &left_readings.filtered(first_name), &right_readings.filtered(first_name), lookup);
        }
        // "Карпа-Хансен"
        if both(pattern!("noun:anim:[fm]:v_naz.*lname.*")) || both(pattern!("noun:anim:[fm]:v_rod.*lname.*")) {
            return Some(vec![Reading::new(word, "noninfl:prop:lname")]);
        }
        if both(pattern!("noun:anim:.*name.*")) {
            return None;
        }
        // "Україна-ЄС"
        if both(pattern!("noun:inanim:.:v_naz.*prop.*")) {
            return Some(vec![Reading::new(word, "noninfl:prop")]);
        }
    }

    // "був-би", but not "м-б"
    if length(left) > 1 && matches!(right, "б" | "би" | "ж" | "же") {
        return none_if_empty(with_word(left_readings, ":bad"));
    }

    let is_doubled = left_lower == right_lower;
    if is_doubled && left_readings.has_lemma_matching(pattern!("[ув]?весь|[ву]с[еі]")) {
        if let Some(mut readings) = matching(word, &left_readings, &right_readings, lookup) {
            readings.retain(|reading| reading.lemma.split_once('-').map_or(false, |(first, second)| first == second));
            return Some(readings);
        }
    }
    if left_readings.has_tag_part("pron") && !left_readings.has_tag_part("numr") {
        return None;
    }
    if !is_doubled
        && right_readings.has_tag(pattern!("(part|conj).*|.*?:pron.*"))
        && !(left_readings.has_tag_start("numr") && right_readings.has_tag_start("numr"))
    {
        return None;
    }

    let mut adjectives = Vec::new();
    if pattern!("[А-ЯІЇЄҐa-zA-Zα-ωΑ-Ω]|[a-zA-Z-]+").matches(left)
        && right_readings.has_tag(pattern!("adj(?!.*(pron|bad|slang|arch)).*"))
    {
        adjectives = with_first_part(left, &right_readings, "adj", "");
    }

    // "майстер-класу"
    if is_prefix && !(left_lower == "міді" && right_readings.has_lemma(&["бронза"])) {
        // "топ-десять"
        if left_lower == "топ" && right_readings.has_tag_part("numr:") {
            return none_if_empty(with_first_part(left, &right_readings, "numr:", ":bad"));
        }
        let (first, extra) = match (prefixes.get(left), prefixes.get(&left_lower)) {
            (Some(extra), _) => (left, extra.as_str()),
            (None, Some(extra)) if pattern!("[а-яіїєґ']+").matches(&left_lower) => (left_lower.as_str(), extra.as_str()),
            (None, Some(extra)) => (left, extra.as_str()),
            (None, None) => (left, ""),
        };
        return after_prefix(first, &right_readings, extra).or_else(|| none_if_empty(adjectives));
    }
    if !adjectives.is_empty() {
        return Some(adjectives);
    }

    if right_uppercase {
        // "пів-України"
        if left == "пів" {
            return none_if_empty(half(word, &right_readings, ":alt"));
        }
        // not "Нью-Париж", but "Австрійсько-Карпатський"
        if crate::utils::is_title_case(right) || left.ends_with('о') || right_readings.has_tag_start("adj") {
            let lowercase = lookup.tag_with_lowercase(&word.to_lowercase());
            if lowercase.has_tag(pattern!("adj.*bad")) {
                return Some(lowercase);
            }
            let adjective = after_adjective(word, left, &lookup.tag_with_lowercase(right), lookup);
            if adjective.is_some() {
                return adjective;
            }
        }
        // "Жінка-Актриса"
        let noun = pattern!("noun(?!.prop).*");
        if !left_readings.has_tag(noun) || !right_readings.has_tag(noun) {
            return None;
        }
    }

    // not "мас-штаби", but "га-га"
    let is_interjection = left_readings.has_tag_start("intj");
    if (is_interjection || length(left) > 2)
        && (is_interjection || lookup.tag_with_lowercase(&word.replace('-', "")).is_empty())
    {
        if let Some(readings) = matching(word, &left_readings, &right_readings, lookup) {
            return Some(readings);
        }
    }
    after_adjective(word, left, &right_readings, lookup)
}

/// Readings of a noun after "пів-".
fn half(word: &str, readings: &[Reading], extra: &str) -> Vec<Reading> {
    let mut halves = Vec::new();
    for reading in readings.iter().filter(|it| it.has_tag(pattern!("noun.*?:[mfn]:v_rod.*"))) {
        for case in CASES {
            let tag = to_plural(&reading.tag.replace("v_rod", case));
            push_new(&mut halves, Reading::new(word, format!("{}:nv{}", tag, extra)));
        }
    }
    halves
}

/// Compounds of adjectives like "яскраво-барвистий".
fn after_adjective(word: &str, left: &str, right: &[Reading], lookup: Lookup) -> Option<Vec<Reading>> {
    if length(left) < 3 {
        None
    } else if pattern!(".+?(одно|дво|ох|и)").matches(left) {
        after_numeral(left, right, word, lookup)
    } else if pattern!(".+?(о|[чшщ]е)").matches(left) {
        after_o(word, left, right, lookup)
    } else {
        None
    }
}

fn after_o(word: &str, left: &str, right: &[Reading], lookup: Lookup) -> Option<Vec<Reading>> {
    let left_lower = left.to_lowercase();
    let mut is_bad = false;
    if !O_ADJECTIVES.contains(&left_lower.as_str()) {
        let mut stem = left.chars();
        stem.next_back();
        let stem = stem.as_str();
        let adjective = match left.strip_suffix("ьо") {
            Some(soft) => format!("{}ій", soft),
            None => format!("{}ий", stem),
        };
        let find = |word: &str, tag: &Pattern| none_if_empty(lookup.tag_both_cases(word).filtered(tag));
        let first = find(left, pattern!("adv.*|.*?numr.*"))
            .or_else(|| find(&adjective, pattern!("adj.*")))
            .or_else(|| if length(left) > 4 { find(stem, pattern!("noun.*")) } else { None })
            .or_else(|| find(&format!("{}а", stem), pattern!("(noun:inanim:f:v_naz|numr).*")))?;

        is_bad = first[0].tag.starts_with("adv") && right.has_tag_part("adjp") || first.has_tag_part(":bad");
        if !is_bad && lookup.capitalized_adjective(word).is_empty() {
            is_bad = O_ADJECTIVES_WITHOUT_HYPHEN.contains(&left_lower.as_str())
                || !lookup.tag_with_lowercase(&word.replace('-', "")).is_empty();
        }
    }
    let adjectives = right.iter().filter(|reading| reading.tag.starts_with("adj")).map(|reading| {
        let mut tag = without_comparison(&reading.tag);
        if is_bad {
            tag = with_part(&tag.replace(":arch", ""), ":bad");
        }
        Reading::new(format!("{}-{}", left_lower, reading.lemma), tag)
    });
    none_if_empty(adjectives.collect())
}

/// Compounds like "дво-триметровий".
fn after_numeral(left: &str, right: &[Reading], word: &str, lookup: Lookup) -> Option<Vec<Reading>> {
    if !lookup.tag(left).has_tag_start("numr") {
        return None;
    }
    let left_lower = left.to_lowercase();
    let last = word.rsplit('-').next().unwrap_or("");
    let is_bad = pattern!(".*?(двох|трьох|чотирьох)").matches(&left_lower)
        || !pattern!("(?i)(дво|три|чотири|п'яти|шести|семи|вісьми|двох|трьох|чотирьох).+").matches(last);
    let adjectives = right.iter().filter(|reading| reading.tag.starts_with("adj")).map(|reading| {
        let tag = without_comparison(&reading.tag);
        Reading::new(
            format!("{}-{}", left_lower, reading.lemma),
            with_part(&tag, if is_bad { ":bad" } else { "" }),
        )
    });
    none_if_empty(adjectives.collect())
}

fn after_prefix(left: &str, right: &[Reading], extra: &str) -> Option<Vec<Reading>> {
    let nouns = right.iter().filter(|reading| reading.tag.starts_with("noun") && !reading.tag.contains("v_kly"));
    let nouns = nouns.map(|reading| {
        let extra = if extra == ":alt" && starts_uppercase(&reading.lemma) { "" } else { extra };
        Reading::new(format!("{}-{}", left, reading.lemma), with_part(&reading.tag, extra))
    });
    none_if_empty(nouns.collect())
}

/// Words which are drawn out or split into syllables.
fn several_hyphens(word: &str, lookup: Lookup) -> Option<Vec<Reading>> {
    let lower = word.to_lowercase();
    let parts: Vec<&str> = lower.split('-').collect();
    let distinct: BTreeSet<&str> = parts.iter().copied().collect();
    let interjection = pattern!("intj.*");
    let first = lookup.tag(parts[0]);
    if distinct.len() == 2 {
        let other = parts.iter().find(|part| **part != parts[0])?;
        let other = lookup.tag(other);
        let onomatopoeia = pattern!("noninfl.*(onomat|predic).*");
        if first.has_tag(interjection) && other.has_tag(interjection)
            || first.has_tag(onomatopoeia) && other.has_tag(onomatopoeia)
        {
            return Some(vec![Reading::new(lower.clone(), other[0].tag.clone())]);
        }
    } else if distinct.len() == 1 && first.has_tag(interjection) {
        return Some(vec![Reading::new(lower.clone(), first[0].tag.clone())]);
    }
    if parts.len() == 3 {
        let names = names_with_numbers(word, lookup.data);
        if !names.is_empty() {
            return Some(names);
        }
    }
    if distinct.len() > 1
        && !lookup.data.prefixes.contains_key(parts[0])
        && !lookup.data.prefixes_without_hyphen.contains(parts[0])
    {
        for merged in [word.replace('-', ""), without_stretched_letters(word)] {
            let mut readings = lookup.tag_both_cases(&merged);
            readings.retain(|reading| !reading.tag.contains("abbr"));
            if !readings.is_empty() {
                return Some(with_word(readings, ":alt"));
            }
        }
    }
    None
}

/// "ду-у-у-же" -> "дуже"
fn without_stretched_letters(word: &str) -> String {
    let mut merged = String::with_capacity(word.len());
    let mut after_hyphen = false;
    for char in word.to_lowercase().chars() {
        if char == '-' {
            after_hyphen = true;
        } else {
            if !(after_hyphen && merged.ends_with(char)) {
                merged.push(char);
            }
            after_hyphen = false;
        }
    }
    if starts_uppercase(word) {
        uppercase_first(&merged)
    } else {
        merged
    }
}

fn two_hyphens(word: &str, lookup: Lookup) -> Option<Vec<Reading>> {
    let parts: Vec<&str> = word.split('-').collect();
    let (first, second, third) = match parts[..] {
        [first, second, third] => (first, second, third),
        _ => return None,
    };
    let third_readings = none_if_empty(lookup.tag_either_case(third))?;
    let start = format!("{}-{}", first, second);
    let prefixes = &lookup.data.prefixes;
    if let Some(extra) = prefixes.get(&start).or_else(|| prefixes.get(&start.to_lowercase())) {
        return after_prefix(&start, &third_readings, extra);
    }
    let second_readings = lookup.tag_either_case(second);
    if second_readings.has_tag_start("adj") {
        let adjectives = matching(word, &second_readings, &third_readings, lookup);
        if adjectives.is_some() {
            return adjectives;
        }
    }
    let end = after_adjective(word, second, &third_readings, lookup)?;
    after_adjective(word, first, &end, lookup)
}

/// "Вибори-2014", "Формула-1", "Ан-140"
fn before_number(word: &str, left: &str, right: &str, lookup: Lookup) -> Option<Vec<Reading>> {
    if pattern!("[0-9][0-9А-ЯІЇЄҐ-]*").matches(right) {
        let names = names_with_numbers(word, lookup.data);
        if !names.is_empty() {
            return Some(names);
        }
    }
    if !right.chars().all(|char| char.is_ascii_digit()) {
        return None;
    }
    let mut left_readings = lookup.tag_with_lowercase(left);
    left_readings.retain(|reading| reading.tag.starts_with("noun:inanim") && !reading.tag.contains("v_kly"));

    if pattern!("[12][0-9]{3}").matches(right) {
        let mut names = Vec::new();
        for reading in &left_readings {
            let lemma = reading.lemma.as_str();
            let is_name = reading.tag.contains(":prop");
            if !is_name && !WORDS_WITH_YEAR.contains(&lemma)
                || reading.tag.contains(":p:")
                    && !matches!(lemma, "гра" | "бюджет")
                    && !reading.tag.contains(":ns")
            {
                continue;
            }
            let tag = reading.tag.replace(":geo", "");
            let (lemma, tag) = if !is_name && starts_uppercase(left) {
                (uppercase_first(lemma), format!("{}:prop", tag))
            } else {
                (lemma.to_string(), tag)
            };
            names.push(Reading::new(format!("{}-{}", lemma, right), tag));
        }
        if !names.is_empty() {
            return Some(names);
        }
    }

    let names = left_readings.into_iter().filter_map(|reading| {
        let is_listed = |lemma: &str| WORDS_WITH_NUMBER.contains(&lemma);
        let reading = if !reading.tag.contains(":prop") && !is_listed(&reading.lemma) {
            Reading::new(uppercase_first(&reading.lemma), format!("{}:prop", reading.tag))
        } else {
            reading
        };
        is_listed(&reading.lemma).then(|| Reading::new(format!("{}-{}", reading.lemma, right), reading.tag))
    });
    none_if_empty(names.collect())
}

/// Names of machines etc.
pub(super) fn names_with_numbers(word: &str, data: &UkrainianData) -> Vec<Reading> {
    let mut readings = Vec::new();
    for tag in data.entities.iter().filter(|(pattern, _)| pattern.is_match(word)).flat_map(|(_, tags)| tags) {
        match tag.split_once(":nv") {
            Some((start, extra)) => {
                let gender = start.split(':').nth(1).unwrap_or("");
                let extra = extra.replace(":np", "");
                uninflected(word, gender, &extra).into_iter().for_each(|it| push_new(&mut readings, it));
                if !tag.contains(":np") && !tag.contains(":p") {
                    uninflected(word, "p", &extra).into_iter().for_each(|it| push_new(&mut readings, it));
                }
            }
            None => push_new(&mut readings, Reading::new(word, tag.clone())),
        }
    }
    readings
}

/// "101-й", "100-річному"
fn after_number(word: &str, left: &str, right: &str, lookup: Lookup) -> Option<Vec<Reading>> {
    let is_number = pattern!(
        "[0-9]+(,[0-9]+)?([-–—][0-9]+(,[0-9]+)?)?%?|(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})|І{2,3}"
    );
    if !is_number.matches(left) {
        return None;
    }
    if let Some(tags) = numeric_endings::adjective_tags(left, right) {
        let lemma = format!("{}-й", left);
        let tags = tags.map(|tag| match tag.strip_suffix(":bad") {
            Some(tag) => format!("adj{}:numr:bad", tag),
            None => format!("adj{}:numr", tag),
        });
        return Some(tags.map(|tag| Reading::new(lemma.clone(), tag)).collect());
    }
    if pattern!("([0-9]+[-–])?[0-9]+").matches(left) {
        if let Some(tags) = numeric_endings::noun_tags(left, right) {
            return Some(tags.map(|tag| Reading::new(left, format!("numr{}", tag))).collect());
        }
        if right == "мм" {
            let genders = ["m", "f", "n", "p"].iter();
            let tags = genders.flat_map(|gender| CASES.iter().map(move |case| format!("adj:{}:{}", gender, case)));
            return Some(tags.map(|tag| Reading::new(word, tag)).collect());
        }
        // "100-річчя"
        let right_lower = right.to_lowercase();
        let number = if pattern!("(річч|літт|метрів|грамов|тисячник).{0,3}").matches(&right_lower) {
            Some("сто")
        } else if pattern!("(класни[кц]|бальни[кц]|раундов|томн|томов|хвилин|десятиріч|кілометрів|річ).{0,4}")
            .matches(&right_lower)
        {
            Some("десяти")
        } else if pattern!("(місн|томник|поверхів).{0,4}").matches(&right_lower) {
            Some("дво")
        } else {
            None
        };
        if let Some(number) = number {
            let readings = lookup.tag(&format!("{}{}", number, right_lower)).into_iter();
            let readings = readings.filter_map(|reading| {
                Some(Reading::new(format!("{}-{}", left, reading.lemma.strip_prefix(number)?), reading.tag))
            });
            return none_if_empty(readings.collect());
        }
    }
    let mut readings = lookup.tag(right);
    if readings.has_tag_part("pron") {
        return None;
    }
    readings.retain(|reading| reading.tag.starts_with("adj") || reading.lemma == "відсотково");
    readings.iter_mut().for_each(|reading| reading.lemma = format!("{}-{}", left, reading.lemma));
    none_if_empty(readings)
}

/// The readings of a compound whose parts agree, like "лікар-гомеопат".
fn matching(word: &str, left: &[Reading], right: &[Reading], lookup: Lookup) -> Option<Vec<Reading>> {
    let mut readings = Vec::new();
    let mut mixed_readings = Vec::new();
    let without_extra = |tag: &str| {
        if tag.starts_with("noninfl") {
            without_parts(tag, pattern!("comp.|np|ns|slang|xp[1-9]|insert"))
        } else {
            without_parts(tag, pattern!("comp.|np|ns|slang|xp[1-9]|predic|insert"))
        }
    };

    for left_reading in left {
        if left_reading.tag.contains("abbr")
            || left_reading.tag.starts_with("noun:inanim") && left_reading.tag.contains("v_kly")
        {
            continue;
        }
        let left_uninflected = left_reading.tag.contains(":nv");
        let left_bad = if left_reading.tag.contains(":bad") { ":bad" } else { "" };
        let left_tag = without_extra(&left_reading.tag).replace(":nv", "").replace(":bad", "");

        for right_reading in right {
            let right_tag = &right_reading.tag;
            if right_tag.contains("abbr")
                || right_tag.contains("v_zna:var")
                || right_tag.starts_with("noun:anim:p:v_zna:rare") && left_tag.starts_with("noun:inanim")
            {
                continue;
            }
            if right_tag.starts_with("noun:inanim")
                && (right_tag.contains("v_kly")
                    || left_tag.contains(":geo")
                        && !right_tag.contains(":geo")
                        && !pattern!("(?i)ріка|гора|місто|град|поле|море|парк").matches(&right_reading.lemma))
            {
                continue;
            }
            let right_uninflected = right_tag.contains(":nv");
            let uninflected = if left_uninflected && right_uninflected { ":nv" } else { "" };
            let right_tag = without_extra(right_tag).replace(":bad", "");

            let mut lemma = format!("{}-{}", left_reading.lemma, right_reading.lemma);
            let mut add = |lemma: &str, tag: &str| {
                push_new(&mut readings, Reading::new(lemma, format!("{}{}{}", tag, uninflected, left_bad)))
            };
            let starts = |tag: &str, start: &str| tag.split(':').next() == Some(start);
            let is_same = same_except_aspect(&left_tag, &right_tag);
            let left_noun = left_tag.starts_with("noun");

            if is_same
                && (["numr", "adv", "adj", "verb"].iter().any(|start| starts(&left_tag, start))
                    || (left_tag == "intj" || left_tag.starts_with("noninfl"))
                        && left_reading.lemma.to_lowercase() == right_reading.lemma.to_lowercase())
            {
                if left_tag.contains("adjp") != right_tag.contains("adjp") {
                    add(&lemma, &without_aspect(&left_tag));
                } else {
                    add(&lemma, &left_tag);
                }
            } else if left_noun && right_tag.starts_with("noun") {
                let agreed = agreed_tag(&left_tag, &right_tag, left_uninflected, word).or_else(|| {
                    let is_limit = matches!(right_reading.lemma.as_str(), "максимум" | "мінімум");
                    (is_limit && right_tag.starts_with("noun:inanim:m:v_naz")).then(|| left_tag.clone())
                });
                match agreed {
                    Some(tag) => add(&lemma, &tag),
                    None if left_tag.contains(":anim") != right_tag.contains(":anim") => {
                        let tag = agreed_animate_and_inanimate(
                            &left_tag,
                            &right_tag,
                            (&left_reading.lemma, &right_reading.lemma),
                            (left_uninflected, right_uninflected),
                            word,
                            lookup.data,
                        );
                        if let Some(tag) = tag {
                            let tag = format!("{}{}{}", tag, uninflected, left_bad);
                            push_new(&mut mixed_readings, Reading::new(lemma, tag));
                        }
                    }
                    None => {}
                }
            } else if left_tag.starts_with("numr") && right_tag.starts_with("numr") {
                if let Some(tag) = agreed_number(&left_tag, &right_tag) {
                    let is_plural = right_tag.contains(":p:") && !tag.contains(":p:");
                    add(&lemma, &if is_plural { to_plural(tag) } else { tag.to_string() });
                }
            } else if left_noun && starts(&right_tag, "numr") {
                // "рік-два" is singular or plural
                if left_reading.lemma != "п'ята" {
                    let is_agreed = gender_and_case(&left_tag).is_some()
                        && gender_and_case(&left_tag) == gender_and_case(&right_tag);
                    if is_agreed || agreed_number(&left_tag, &right_tag).is_some() {
                        add(&lemma, &left_tag);
                        if !left_tag.contains(":p:") {
                            add(&lemma, &to_plural(&left_tag));
                        }
                    }
                }
            } else if left_noun && starts(&right_tag, "adj") {
                let gender = match (gender_and_case(&left_tag), gender_and_case(&right_tag)) {
                    (Some(left), Some(right)) if left == right => left.0,
                    _ => continue,
                };
                // "Буш-молодший"
                if left_reading.has_tag(pattern!(".*?:[flp]name.*"))
                    && pattern!(".*(молодший|старший)").matches(&right_reading.lemma)
                {
                    add(&lemma, &left_tag);
                } else if right_reading.lemma == "другий" {
                    lemma = match gender {
                        "m" => lemma,
                        "f" => format!("{}-друга", left_reading.lemma),
                        _ => format!("{}-друге", left_reading.lemma),
                    };
                    add(&lemma, &left_tag);
                }
            }
        }
    }

    if !readings.is_empty()
        && !readings.has_tag_part(":p:")
        && (left.has_lemma(DAYS) && right.has_lemma(DAYS) || left.has_lemma(MONTHS) && right.has_lemma(MONTHS))
    {
        let plural = Reading::new(readings[0].lemma.clone(), to_plural(&readings[0].tag));
        push_new(&mut readings, plural);
    }
    none_if_empty(if readings.is_empty() { mixed_readings } else { readings })
}

fn without_aspect(tag: &str) -> String {
    without_parts(tag, pattern!("perf|imperf|adjp|actv|pasv"))
}

fn same_except_aspect(left: &str, right: &str) -> bool {
    left == right
        || (left.contains("perf") || right.contains("perf")) && without_aspect(left) == without_aspect(right)
}

/// The tag of a noun followed by a number in the other number.
fn agreed_number<'t>(left: &'t str, right: &str) -> Option<&'t str> {
    let (left_gender, left_case) = gender_and_case(left)?;
    let (right_gender, right_case) = gender_and_case(right)?;
    (left_case == right_case && (left_gender == "p") != (right_gender == "p")).then(|| left)
}

fn agreed_tag(left: &str, right: &str, left_uninflected: bool, word: &str) -> Option<String> {
    let (left_gender, left_case) = gender_and_case(left)?;
    let (right_gender, right_case) = gender_and_case(right)?;
    let is_agreed = left.contains(":anim") == right.contains(":anim")
        && left_case == right_case
        && (left_gender == "p") == (right_gender == "p")
        // "вчителька-педагог", but not "піт-стопа"
        && (left_gender == right_gender || length(word) >= 10);
    is_agreed.then(|| if left_uninflected { right } else { left }.to_string())
}

/// Nouns of which only one is animate, like "підприємство-банкрут".
fn agreed_animate_and_inanimate(
    left: &str,
    right: &str,
    lemmas: (&str, &str),
    uninflected: (bool, bool),
    word: &str,
    data: &UkrainianData,
) -> Option<String> {
    let has_case = |tag: &str, case: &str| {
        gender_and_case(tag).map_or(false, |(gender, found)| gender != "f" && found == case)
    };
    let is_plural = |tag: &str| tag.contains(":p:");
    let are_inflected = !uninflected.0 && !uninflected.1;

    if data.masters.contains(lemmas.0) {
        let is_animate = left.contains(":anim");
        let changed = if is_animate { right.replace(":inanim", ":anim") } else { right.replace(":anim", ":inanim") };
        let case = if is_animate { "v_rod" } else { "v_naz" };
        agreed_tag(left, &changed, uninflected.0, word).or_else(|| {
            (are_inflected && has_case(left, "v_zna") && has_case(&changed, case)).then(|| left.to_string())
        })
    } else {
        // "сонях-красень", "красень-сонях"
        let (main, other) = if data.followers.contains(lemmas.1) {
            (left, right)
        } else if data.followers.contains(lemmas.0) {
            (right, left)
        } else {
            return None;
        };
        let other = other.replace(":anim", ":inanim");
        agreed_tag(main, &other, false, word).or_else(|| {
            let is_agreed = main.contains(":inanim")
                && has_case(main, "v_zna")
                && has_case(&other, "v_naz")
                && is_plural(main) == is_plural(&other);
            (is_agreed && are_inflected).then(|| main.to_string())
        })
    }
}

/// Words made of a prefix and a known word, and names with a known ending.
pub(super) fn without_hyphen(word: &str, lookup: Lookup) -> Option<Vec<Reading>> {
    if length(word) <= 7 || !pattern!("[А-ЯІЇЄҐа-яіїєґ'-]+").matches(word) {
        return None;
    }
    if crate::utils::is_title_case(word) {
        if word.ends_with("штрассе") {
            return Some(uninflected(word, "f", ":prop:alt"));
        }
        if word.ends_with("штрасе") {
            return Some(uninflected(word, "f", ":prop"));
        }
        if ["дзе", "швілі", "іані"].iter().any(|ending| word.ends_with(ending)) {
            return Some(uninflected(word, "mf", ":prop:lname"));
        }
    }

    let lower = word.to_lowercase();
    // all prefixes of the word, instead of all known prefixes
    for (end, _) in lower.char_indices().skip(1) {
        let prefix = &lower[..end];
        let is_prefix = lookup.data.prefixes_without_hyphen.contains(prefix)
            || lookup.data.prefixes.get(prefix).map_or(false, |tag| tag.contains("alt"));
        if !is_prefix || matches!(prefix, "мілі" | "поп" | "прес") || !word.is_char_boundary(end) {
            continue;
        }
        let (apostrophe, rest) = match word[end..].strip_prefix('\'') {
            Some(rest) => ("'", rest),
            None => ("", &word[end..]),
        };
        let needs_apostrophe = rest.starts_with(|char| matches!(char, 'є' | 'ї' | 'ю' | 'я'))
            && !prefix.ends_with(|char| "аеєиіїоуюя".contains(char));
        if !needs_apostrophe && !apostrophe.is_empty() {
            break;
        }
        if length(rest) < 4 || crate::utils::is_title_case(rest) {
            continue;
        }
        let mut readings = lookup.tag(rest);
        readings.retain(|reading| {
            reading.has_tag(pattern!("(noun|adj|adv)(?!.*pron).*"))
                && !(reading.tag.starts_with("noun:inanim") && reading.tag.contains("v_kly"))
        });
        if !readings.is_empty() {
            let extra = if needs_apostrophe == apostrophe.is_empty() { ":bad" } else { "" };
            return Some(adjust(readings, &format!("{}{}", prefix, apostrophe), "", extra));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tags() {
        assert_eq!(gender_and_case("noun:inanim:m:v_naz:prop"), Some(("m", "v_naz")));
        assert_eq!(gender_and_case("adj:p:v_rod"), Some(("p", "v_rod")));
        assert_eq!(gender_and_case("verb:perf:inf"), None);
        assert_eq!(to_plural("noun:inanim:m:v_naz"), "noun:inanim:p:v_naz");
        assert_eq!(without_comparison("adj:m:v_naz:compb"), "adj:m:v_naz");
        assert_eq!(adjust(vec![Reading::new("а", "adj:m:v_naz:adjp:pasv:perf:alt")], "", "", "")[0].tag, "adj:m:v_naz:alt");
        assert_eq!(without_aspect("adj:m:v_naz:adjp:pasv:perf"), "adj:m:v_naz");
    }

    #[test]
    fn stretched_letters() {
        assert_eq!(without_stretched_letters("Ду-у-у-же"), "Дуже");
        assert_eq!(without_stretched_letters("ва-ре-ни-ки"), "вареники");
    }
}
