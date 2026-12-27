//! Readings of words which are not in the dictionary. Port of LanguageTool's `UkrainianTagger` (LGPL 2.1 or later).

use super::{compounds, numeric_endings, *};
use crate::{tokenizer::tag::Tagger, types::*};

/// Finds readings in the dictionary.
#[derive(Clone, Copy)]
pub(super) struct Lookup<'t> {
    pub tagger: &'t Tagger,
    pub data: &'t UkrainianData,
}

impl<'t> Lookup<'t> {
    /// Readings of exactly this word.
    pub fn tag(&self, word: &str) -> Vec<Reading> {
        let readings = self.tagger.get_raw(word);
        readings.map(|reading| Reading::new(reading.lemma().as_str(), reading.pos().as_str())).collect()
    }

    /// Readings of the word, or if there are none, of it in lowercase.
    pub fn tag_either_case(&self, word: &str) -> Vec<Reading> {
        let readings = self.tag(word);
        if readings.is_empty() && starts_uppercase(word) {
            self.tag(&word.to_lowercase())
        } else {
            readings
        }
    }

    pub fn tag_with_lowercase(&self, word: &str) -> Vec<Reading> {
        let mut readings = self.tag(word);
        let lower = word.to_lowercase();
        if lower != word {
            readings.extend(self.tag(&lower));
        }
        readings
    }

    /// Readings of the word and of it in lowercase, or of a lowercase word with an uppercase first letter.
    pub fn tag_both_cases(&self, word: &str) -> Vec<Reading> {
        let mut readings = self.tag_with_lowercase(word);
        let upper = uppercase_first(word);
        if word == word.to_lowercase() && word != upper {
            readings.extend(self.tag(&upper));
        }
        readings
    }

    /// "Івано-Франківська" as adjective.
    pub fn capitalized_adjective(&self, word: &str) -> Vec<Reading> {
        let hyphen = word.char_indices().position(|(_, char)| char == '-');
        if hyphen.map_or(true, |hyphen| hyphen < 2) || word.ends_with('-') || !word.split('-').all(is_capitalized) {
            return Vec::new();
        }
        self.tag(&word.to_lowercase()).filtered(pattern!("adj.*"))
    }

    /// Readings of the dictionary, like `BaseTagger`.
    fn known(&self, word: &str) -> Vec<Reading> {
        let mut readings = self.tag(word);
        if crate::utils::is_title_case(word) || crate::utils::is_uppercase(word) {
            let lower = word.to_lowercase();
            if lower != word {
                readings.extend(self.tag(&lower));
            }
        }
        readings
    }

    fn known_or_guessed(&self, word: &str) -> Vec<Reading> {
        let readings = self.known(word);
        if readings.is_empty() {
            guess(word, *self)
        } else {
            readings
        }
    }

    /// The readings of a changed word.
    fn changed(&self, word: &str, tag: Option<&Pattern>, extra: &str) -> Vec<Reading> {
        let mut readings = self.known_or_guessed(word);
        readings.retain(|reading| tag.map_or(true, |tag| reading.has_tag(tag)));
        readings.iter_mut().for_each(|reading| reading.tag = with_part(&reading.tag, extra));
        readings
    }
}

/// Converts a reading. Tags which are not in the dictionary are reduced to one which is.
pub(super) fn store(reading: Reading, tagger: &Tagger) -> Option<WordData<'_>> {
    let mut tag = reading.tag.as_str();
    while !tagger.tag_store().contains_left(tag) {
        tag = tag.rsplit_once(':')?.0;
    }
    Some(WordData::new(tagger.id_word(reading.lemma.into()), tagger.id_tag_stored(tag)))
}

/// The readings of a word in addition to those of the dictionary.
pub(crate) fn additional_readings<'t>(
    word: &str,
    is_known: bool,
    data: &'t UkrainianData,
    tagger: &'t Tagger,
) -> Vec<WordData<'t>> {
    let is_uppercase = starts_uppercase(word);
    if is_known && !is_uppercase {
        return Vec::new();
    }
    let lookup = Lookup { tagger, data };
    let mut readings = Vec::new();
    if !is_known && word.chars().any(char::is_alphanumeric) {
        readings = guess(word, lookup);
        if readings.is_empty() && word.chars().nth(1).is_some() {
            readings = respell(word, lookup);
        }
    }
    if is_uppercase {
        let mut additional = Vec::new();
        if word.chars().nth(2).is_some() && is_all_uppercase(word) {
            let names = pattern!("noun.*?:prop.*|noninfl.*");
            additional = lookup.changed(&capitalize_name(word), Some(names), "");
        }
        additional.extend(lookup.capitalized_adjective(word));
        for reading in additional {
            if !readings.contains(&reading) {
                readings.push(reading);
            }
        }
    }
    readings.into_iter().filter_map(|reading| store(reading, tagger)).collect()
}

/// Other spellings of the word: "ґ" instead of "г" etc.
fn respell(word: &str, lookup: Lookup) -> Vec<Reading> {
    if word.chars().count() < 3 {
        return Vec::new();
    }
    let replace = |from: &str, to: &str, extra: &str| {
        let mut readings = lookup.changed(&word.replace(from, to), None, extra);
        readings.iter_mut().for_each(|reading| reading.lemma = reading.lemma.replace(to, from));
        readings
    };
    let is_dash_in_word = || pattern!(r"(?i).*([а-яіїєґ0-9a-z]–[а-яіїєґ]|[а-яіїєґ]–[0-9]).*").matches(word);
    let readings = if word.contains('–') && is_dash_in_word() {
        lookup.known_or_guessed(&word.replace('–', "-"))
    } else if word.contains(|char| matches!(char, 'ґ' | 'Ґ')) {
        let mut readings = lookup.changed(&word.replace('ґ', "г").replace('Ґ', "Г"), None, ":alt");
        readings.iter_mut().for_each(|reading| reading.lemma = reading.lemma.replace('г', "ґ"));
        readings
    } else if word.contains("ія") {
        replace("ія", "іа", ":alt")
    } else if word.ends_with("тер") {
        replace("тер", "тр", ":alt")
    } else if word.contains("льо") {
        replace("льо", "ло", ":alt")
    } else if word.starts_with("сьвя") {
        replace("сьвя", "свя", ":arch")
    } else if word.starts_with("сьві") {
        replace("сьві", "сві", ":arch")
    } else if word.contains("ьск") && !word.ends_with("ская") && word != "Комсомольском" {
        replace("ьск", "ьськ", ":bad")
    } else {
        Vec::new()
    };
    if !readings.is_empty() {
        return readings;
    }

    if word.chars().count() >= 9 {
        let prefix = compounds::O_ADJECTIVES_WITHOUT_HYPHEN.iter().find(|prefix| word.starts_with(**prefix));
        if let Some(prefix) = prefix {
            let mut readings = lookup.changed(&word[prefix.len()..], Some(pattern!("adj.*")), "");
            readings.iter_mut().for_each(|reading| reading.lemma = format!("{}{}", prefix, reading.lemma));
            if !readings.is_empty() {
                return readings;
            }
        }
    }
    let shortened = without_long_vowels(word);
    if shortened != word && word.to_lowercase() != "ііі" {
        let readings = lookup.changed(&shortened, Some(pattern!("(?!noun.*:prop|.*abbr).*")), ":alt");
        if !readings.is_empty() {
            return readings;
        }
    }
    if pattern!(r"(?i).*[а-яіїєґ]\[[а-яіїєґ]+\].*").matches(word) {
        return lookup.changed(&word.replace(|char| matches!(char, '[' | ']'), ""), None, ":alt");
    }
    Vec::new()
}

/// Writes vowels which are repeated at least twice only once: "гааа" -> "га".
fn without_long_vowels(word: &str) -> String {
    let chars: Vec<char> = word.chars().collect();
    let mut shortened = String::with_capacity(word.len());
    let mut start = 0;
    while start < chars.len() {
        let is_same = |char: &char| char.to_lowercase().eq(chars[start].to_lowercase());
        let length = chars[start..].iter().take_while(|char| is_same(char)).count();
        let is_vowel = "аеєиіїоуюяАЕЄИІЇОУЮЯ".contains(chars[start]);
        let kept = if is_vowel && length >= 3 { 1 } else { length };
        shortened.extend(&chars[start..start + kept]);
        start += length;
    }
    shortened
}

/// The readings of a word which is not in the dictionary, `additionalTags` in LanguageTool.
fn guess(word: &str, lookup: Lookup) -> Vec<Reading> {
    let length = word.chars().count();
    let single = |tag: &str| vec![Reading::new(word, tag)];

    if word.contains(|char: char| char.is_ascii_digit()) {
        if pattern!(
            r"[-+±]?[0-9]+(,[0-9]+)?([-–—][0-9]+(,[0-9]+)?)?|\d{1,3}([\s\u00A0\u202F]\d{3})+"
        )
        .matches(word)
        {
            return single("number");
        }
        if pattern!(r"([01]?[0-9]|2[0-3])[.:][0-5][0-9]|([01]?[0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]").matches(word) {
            return single("time");
        }
        if pattern!(r"\d{1,2}\.\d{1,2}\.\d{4}").matches(word) {
            return single("date");
        }
    }
    if word.starts_with(|char| matches!(char, 'M' | 'D' | 'C' | 'L' | 'X' | 'V' | 'I'))
        && pattern!("M*(C[MD]|D?C*)(X[CL]|L?X*)(I[XV]|V?I*)").matches(word)
        && !pattern!("[MD]+").matches(word)
    {
        return single("number:latin");
    }
    if pattern!("[IXІХV]{2,4}(-[а-яі]{1,4})?|[IXІХV](-[а-яі]{1,4})").matches(word)
        && word.rsplit_once('-').map_or(true, |(_, ending)| numeric_endings::is_adjective_ending(ending))
    {
        return single("number:latin:bad");
    }
    if word.contains(|char| matches!(char, '(' | '/')) {
        let names = compounds::names_with_numbers(word, lookup.data);
        if !names.is_empty() {
            return names;
        }
    }
    if pattern!("(?i)#[а-яіїєґa-z_][а-яіїєґa-z0-9_]*").matches(word) {
        return single("hashtag");
    }

    let with_extra = |mut readings: Vec<Reading>, extra: &str| {
        readings.iter_mut().for_each(|reading| reading.tag = with_part(&reading.tag, extra));
        readings
    };
    if length > 5 && pattern!("[а-яіїєґ'-]*[а-яіїєґ][А-ЯІЇЄҐ][а-яіїєґ][а-яіїєґ'-]*").matches(word) {
        let readings = lookup.tag(&word.to_lowercase());
        if !readings.is_empty() {
            return with_extra(readings, ":alt");
        }
    }
    // "з" instead of "с"
    if length > 5 && pattern!("(?i)з[кптфх].+").matches(word) {
        let (from, to) = if starts_uppercase(word) { ("З", "С") } else { ("з", "с") };
        let mut readings = with_extra(lookup.tag_both_cases(&word.replacen(from, to, 1)), ":alt");
        if !readings.is_empty() {
            for reading in &mut readings {
                if let Some(rest) = reading.lemma.strip_prefix('с') {
                    reading.lemma = format!("з{}", rest);
                } else if let Some(rest) = reading.lemma.strip_prefix('С') {
                    reading.lemma = format!("З{}", rest);
                }
            }
            return readings;
        }
    }
    // "дївчина"
    if length > 3 && word.contains('ї') {
        let readings = lookup.tag(&replace_after(word, "бвгґджзклмнпрстфхцчшщ", "ї", |_| "і".to_string(), false));
        if !readings.is_empty() {
            return with_extra(readings, ":alt");
        }
    }
    // a missing apostrophe
    if length > 4 {
        let changed = replace_after(word, "бвгґдзкмнпрстфхш", "єїюя", |char| format!("'{}", char), true);
        if changed != word {
            let regular = pattern!("(?!.*:(bad|arch|alt|abbr|slang|subst|short|long)).*");
            let readings = lookup.tag(&changed).filtered(regular);
            if !readings.is_empty() {
                return with_extra(readings, ":bad");
            }
        }
    }
    // a missing hyphen
    let lower = word.to_lowercase();
    if let Some(start) = lower.strip_suffix("небудь") {
        let mut readings = lookup.tag(start);
        if readings.has_tag_part("pron") {
            readings.iter_mut().for_each(|reading| reading.lemma.push_str("-небудь"));
            return with_extra(readings, ":bad");
        }
    }

    if length >= 3 && word.char_indices().any(|(i, char)| i > 0 && char == '-') {
        let has_quotes = pattern!(r#".*([-–][«"„]|[»"“][-–]).*"#).matches(word);
        if length >= 6 && has_quotes {
            let is_quote = |char| matches!(char, '«' | '»' | '"' | '„' | '“');
            return lookup.known_or_guessed(&word.replace(is_quote, ""));
        }
        return compounds::hyphenated(word, lookup).unwrap_or_default();
    }
    if length >= 10 && ["річч", "річн", "мільйон", "тисяч"].iter().any(|part| lower.contains(part)) {
        if let Some(readings) = with_numerals(word, lookup) {
            return readings;
        }
    }
    compounds::without_hyphen(word, lookup).unwrap_or_default()
}

/// Changes the letters which follow one of some others.
fn replace_after(word: &str, before: &str, letters: &str, change: impl Fn(char) -> String, only_first: bool) -> String {
    let mut changed = String::with_capacity(word.len() + 2);
    let mut previous = None;
    let mut is_done = false;
    for char in word.chars() {
        let is_after = previous.map_or(false, |previous: char| {
            before.contains(previous) || !only_first && previous.to_lowercase().any(|lower| before.contains(lower))
        });
        if is_after && letters.contains(char) && !is_done {
            changed.push_str(&change(char));
            is_done = only_first;
        } else {
            changed.push(char);
        }
        previous = Some(char);
    }
    changed
}

/// "стодвадцятиріччя", "двадцятитисячний"
fn with_numerals(word: &str, lookup: Lookup) -> Option<Vec<Reading>> {
    static ANNIVERSARY: once_cell::sync::Lazy<Regex> = once_cell::sync::Lazy::new(|| {
        Regex::new(r"(?i)\A(сто|[а-яіїєґ']+?(?:сот))?([а-яіїє']+?(?:ти|ка|то))?([а-яіїє']+?(?:ти|ри|ох|ми|во))?(річч[а-яі]{1,3})\z".to_string())
    });
    static ADJECTIVE: once_cell::sync::Lazy<Regex> = once_cell::sync::Lazy::new(|| {
        Regex::new(r"(?i)\A(сто|[а-яіїєґ']+?(?:сот))?([а-яіїє']+?(?:ти|ка|то))?([а-яіїє']+?(?:ти|ри|ох|ми|во|но))?((?:мільйон|тисяч|річн)[а-яії]+)\z".to_string())
    });
    let is_anniversary = ANNIVERSARY.is_match(word);
    let captures = if is_anniversary { ANNIVERSARY.captures(word)? } else { ADJECTIVE.captures(word)? };
    let group = |i: usize| captures.get(i).map_or("", |group| group.as_str());

    let are_numerals = (1..=3).map(group).filter(|part| !part.is_empty()).all(|part| {
        let readings = lookup.tag(&part.to_lowercase());
        readings.has_tag_part("num") && !readings.has_tag(pattern!(".*(bad|subst).*"))
    });
    if !are_numerals {
        return Some(Vec::new());
    }
    let start = format!("{}{}{}", group(1), group(2), group(3));
    let readings = if is_anniversary {
        let mut readings = lookup.tag(&format!("сто{}", group(4)));
        readings.retain(|reading| !reading.tag.contains("v_kly") && !reading.tag.contains(":p:"));
        readings.iter_mut().for_each(|reading| {
            reading.lemma = format!("{}{}", start, reading.lemma.strip_prefix("сто").unwrap_or(&reading.lemma))
        });
        readings
    } else {
        let mut readings = lookup.tag(group(4));
        readings.retain(|reading| reading.tag.starts_with("adj") && !reading.tag.contains("v_kly"));
        readings.iter_mut().for_each(|reading| reading.lemma = format!("{}{}", start, reading.lemma));
        readings
    };
    Some(readings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spellings() {
        assert_eq!(without_long_vowels("Гааарно"), "Гарно");
        assert_eq!(without_long_vowels("аа"), "аа");
        assert_eq!(replace_after("дївчина", "д", "ї", |_| "і".to_string(), false), "дівчина");
        assert_eq!(replace_after("компютер", "п", "ю", |char| format!("'{}", char), true), "комп'ютер");
    }
}
