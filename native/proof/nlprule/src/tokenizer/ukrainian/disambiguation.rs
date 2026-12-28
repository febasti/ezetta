//! Removes and changes readings before the XML rules. Port of LanguageTool's `SimpleDisambiguator` and
//! `UkrainianHybridDisambiguator` (LGPL 2.1 or later).

use super::*;
use crate::types::*;

struct Word {
    text: String,
    lower: String,
    readings: Vec<Reading>,
    is_changed: bool,
}

impl Readings for Word {
    fn readings(&self) -> &[Reading] {
        &self.readings
    }
}

impl Word {
    fn remove(&mut self, mut is_removed: impl FnMut(&Reading) -> bool) {
        let count = self.readings.len();
        self.readings.retain(|reading| !is_removed(reading));
        self.is_changed |= self.readings.len() != count;
    }

    fn keep(&mut self, pattern: &Pattern) {
        self.remove(|reading| !reading.has_tag(pattern));
    }

    fn replace(&mut self, readings: Vec<Reading>) {
        self.readings = readings;
        self.is_changed = true;
    }
}

/// Applies all steps to a sentence.
pub(crate) fn disambiguate(sentence: &mut IncompleteSentence, data: &UkrainianData) {
    let mut words: Vec<Word> = sentence
        .iter()
        .map(|token| Word {
            text: token.word().as_str().to_string(),
            lower: token.word().as_str().to_lowercase(),
            readings: token
                .word()
                .tags()
                .iter()
                .filter(|reading| !matches!(reading.pos().as_str(), "" | "UNKNOWN" | "SENT_START" | "SENT_END"))
                .map(|reading| Reading::new(reading.lemma().as_str(), reading.pos().as_str()))
                .collect(),
            is_changed: false,
        })
        .collect();

    remove_rare_readings(&mut words, data);
    remove_possessive_pronouns(&mut words, data);
    remove_locative(&mut words, data);
    set_gender_of_names(&mut words);
    set_initials(&mut words);
    remove_inanimate_vocative(&mut words);
    remove_plural_of_names(&mut words);
    remove_lowercase_homonyms(&mut words);
    disambiguate_st(&mut words);
    disambiguate_pronouns(&mut words);
    set_plural_of_names(&mut words);
    remove_imperative(&mut words);

    let tagger = sentence.tagger();
    for (token, word) in sentence.iter_mut().zip(words) {
        if word.is_changed {
            let readings = word.readings.into_iter().filter_map(|reading| super::readings::store(reading, tagger));
            let readings: Vec<_> = readings.collect();
            token.word_mut().clear();
            for reading in readings {
                token.word_mut().push(reading);
            }
        }
    }
}

fn remove_rare_readings(words: &mut [Word], data: &UkrainianData) {
    for word in words {
        let text = if word.text.starts_with(char::is_lowercase) { &word.lower } else { &word.text };
        let without_particle = || {
            if !pattern!(".*-(то|от|таки|бо|но)").matches(text) {
                return None;
            }
            data.rare_readings.get(text.rsplit_once('-')?.0)
        };
        let matchers = data
            .rare_readings
            .get(text)
            .or_else(|| data.rare_readings.get(&word.lower))
            .or_else(without_particle);
        if let Some(matchers) = matchers {
            word.remove(|reading| {
                matchers
                    .iter()
                    .any(|(lemma, tag)| (lemma == "*" || *lemma == reading.lemma) && tag.is_match(&reading.tag))
            });
        }

        let duplicates: Vec<&String> = word
            .readings
            .iter()
            .filter_map(|reading| data.duplicate_lemmas.get(&reading.lemma))
            .flatten()
            .collect();
        if !duplicates.is_empty() {
            word.remove(|reading| duplicates.contains(&&reading.lemma));
        }
    }
}

/// "їх", "його" and "її" are personal pronouns instead of possessive ones in front of verbs etc.
fn remove_possessive_pronouns(words: &mut [Word], data: &UkrainianData) {
    for i in 0..words.len() {
        if matches!(words[i].lower.as_str(), "їх" | "його" | "її") && is_personal_pronoun(words, i, data) {
            words[i].remove(|reading| reading.has_tag(pattern!("adj.*pron.*")));
        }
    }
}

fn is_personal_pronoun(words: &[Word], i: usize, data: &UkrainianData) -> bool {
    let is_object = |cases: Cases| cases.contains_any(&["v_rod", "v_zna"]);
    if let Some(next) = words.get(i + 1) {
        let is_noun = next.has_tag(pattern!("(adj|noun).*"));
        if next.has_lemma(&[
            "кількість", "розгляд", "обговорення", "використання", "реалізація", "виконання", "звільнення",
            "виробництво", "застосування", "проведення", "утримання", "вирішення", "загибель", "аналоги",
            "однолітки", "перелік", "затримання", "створення", "розміщення", "лікування", "втілення", "арешт",
            "формування", "наявність", "збереження",
        ]) || next.has_tag(pattern!("noninfl:predic.*"))
            || next.has_tag_start("verb") && !is_noun
            || matches!(next.lower.as_str(), "обох" | "ніхто" | "ніщо")
            || next.has_tag(pattern!(".*pron:pers.*|prep.*")) && !matches!(next.lower.as_str(), "з" | "із")
            || matches!(next.lower.as_str(), "не" | "ні")
                && words.get(i + 2).map_or(false, |after| after.has_tag_start("verb"))
            || !is_noun && is_object(next.government(data, pattern!("verb.*")))
        {
            return true;
        }
    }
    if i == 0 {
        return false;
    }
    let verb = pattern!("(verb|advp).*");
    let governed = words[i - 1].government(data, verb);
    let next = match words.get(i + 1) {
        Some(next) if is_object(governed) => next,
        next => return next.is_none() && is_object(governed),
    };
    next.has_tag(pattern!("(adv|prep).*"))
        || pattern!(r"[,.;\x{2013}\x{2014}-]").matches(&next.text)
        || words[i - 1].has_tag(verb) && next.has_tag(pattern!("verb.*:inf.*")) && governed.contains("v_inf")
}

/// There is no locative before the first preposition which governs it.
fn remove_locative(words: &mut [Word], data: &UkrainianData) {
    let mut is_started = false;
    for word in words {
        let is_preposition = word.has_tag_part("prep");
        if !is_started {
            if is_preposition {
                is_started = true;
            } else if pattern!("[а-яіїєґa-z0-9].*").matches(&word.lower) {
                // LanguageTool skips the lowercase words at the start
                if word.text.chars().all(char::is_lowercase) {
                    continue;
                }
                is_started = true;
            }
        }
        if is_preposition
            && (matches!(word.lower.as_str(), "y" | "b")
                || data.government_of(&word.lower).map_or(false, |cases| cases.contains("v_mis")))
        {
            return;
        }
        if word.readings.iter().any(|reading| !reading.tag.contains("v_mis")) {
            word.remove(|reading| reading.tag.contains("v_mis"));
        }
    }
}

/// Finds the gender of a last name after "пані" or a first name and in front of a verb in the past.
fn set_gender_of_names(words: &mut [Word]) {
    let mut i = 0;
    while i + 2 < words.len() {
        for gender in ["f", "m"] {
            if i + 2 >= words.len() {
                break;
            }
            let is_female = gender == "f";
            let start = format!("noun:anim:{}:v_naz:prop", gender);
            let first_name = format!("{}:fname", start);
            let has_title = if is_female {
                words[i].has_lemma_with_tag(
                    &["пані", "місіс", "місис", "міс", "леді", "княгиня", "німкеня"],
                    pattern!("noun:anim:f:v_naz.*"),
                )
            } else {
                words[i].has_lemma_with_tag(
                    &["пан", "містер", "м-р", "сер", "князь", "німець", "поляк"],
                    pattern!("noun:anim:m:v_naz.*"),
                )
            };
            let has_first_name = words[i].has_tag_start(&first_name);
            let has_verb = words[i + 2].has_tag(if is_female {
                pattern!("verb.*:past:f")
            } else {
                pattern!("verb.*:past:m")
            });
            if !(has_title || has_first_name) || !has_verb {
                continue;
            }
            let name = &mut words[i + 1];
            let last_name = vec![Reading::new(name.text.clone(), format!("{}:lname", start))];
            if name.has_tag_start(&start) {
                name.remove(|reading| !reading.tag.starts_with(&start));
            } else if is_female && name.has_tag_start("noun:anim:m:v_naz:prop")
                || is_capitalized(&name.text) && !name.has_tag_part(":prop") && has_first_name
            {
                name.replace(last_name);
            }
            i += 1;
        }
        i += 1;
    }
}

fn is_initial(text: &str) -> bool {
    pattern!(r"[А-ЯІЇЄҐ]\.").matches(text)
}

/// Initials get the case of the last name next to them.
fn set_initials(words: &mut [Word]) {
    fn set(words: &mut [Word], last_name: Option<usize>, initials: &[usize]) {
        let last_name = match last_name {
            Some(last_name) if matches!(initials.len(), 1 | 2) => last_name,
            _ => return,
        };
        for (initial, kind) in initials.iter().zip(["fname", "pname"]) {
            let text = words[*initial].text.clone();
            let readings = words[last_name].readings.iter().filter(|reading| reading.tag.contains(":prop:lname"));
            let readings = readings.map(|reading| {
                let tag: Vec<&str> = reading
                    .tag
                    .split(':')
                    .filter(|part| !pattern!(r"alt|nv|up\d{2}|xp\d").matches(part))
                    .collect();
                Reading::new(text.clone(), tag.join(":").replace(":prop:lname", &format!(":nv:abbr:prop:{}", kind)))
            });
            let readings = readings.collect();
            words[*initial].replace(readings);
        }
    }

    let mut last_name = None;
    let mut initials = Vec::new();
    for i in 0..words.len() {
        if words[i].has_tag_part(":prop:lname") {
            last_name = Some(i);
            if !initials.is_empty() {
                set(words, last_name, &initials);
                last_name = None;
                initials.clear();
            }
        } else if is_initial(&words[i].text) {
            initials.push(i);
        } else {
            set(words, last_name, &initials);
            last_name = None;
            initials.clear();
        }
    }
    set(words, last_name, &initials);

    for word in words {
        if is_initial(&word.text) && !word.has_tag_part("name") {
            word.replace(vec![Reading::new(word.text.clone(), "noninfl:abbr")]);
        }
    }
}

fn remove_inanimate_vocative(words: &mut [Word]) {
    for i in 0..words.len() {
        if !words[i].has_tag(pattern!("noun:inanim:.:v_kly(?!.*:geo).*")) || is_likely_vocative(words, i) {
            continue;
        }
        let vocative = pattern!("noun:inanim:.:v_kly.*");
        if !words[i].has_only_tags(vocative) {
            words[i].remove(|reading| reading.has_tag(vocative) && reading.lemma != "зоря");
        }
    }
}

fn is_likely_vocative(words: &[Word], i: usize) -> bool {
    if matches!(words[i].lower.as_str(), "суде" | "роде" | "заходе" | "місяченьку" | "редакціє") {
        return true;
    }
    let (previous, next) = match (i.checked_sub(1).map(|i| &words[i]), words.get(i + 1)) {
        (Some(previous), Some(next)) => (previous, next),
        _ => return false,
    };
    pattern!(r#"[!?,»"\x{201C}\x{201D}…]|[.!?]{2,3}"#).matches(&next.text)
        && (previous.lower == "о"
            || !previous.has_tag_start("prep") && previous.has_tag(pattern!("adj:.:v_kly.*")))
}

fn remove_plural_of_names(words: &mut [Word]) {
    for i in 0..words.len() {
        let is_plural = pattern!("noun:anim:p:.*:fname.*");
        if !words[i].has_tag(is_plural) || words[i].has_only_tags(is_plural) {
            continue;
        }
        if let Some(previous) = i.checked_sub(1).map(|i| &words[i]) {
            if previous.has_tag_start("adj:p")
                || previous.has_tag_part("num")
                || previous.has_lemma(&["багато", "мало", "півсотня", "сотня"])
                || previous.has_lemma_with_tag(&["з", "із", "зі"], pattern!(".*prep.*"))
            {
                continue;
            }
        }
        let has_last_name = |i: usize| words.get(i).map_or(false, |word| word.has_tag_part(":lname"));
        if words.get(i + 1).map_or(false, |next| next.has_tag(pattern!("noun:anim:p:.*:[lp]name.*")))
            || has_last_name(i + 1) && has_last_name(i + 3)
        {
            continue;
        }
        words[i].remove(|reading| reading.has_tag(is_plural));
    }
}

fn remove_lowercase_homonyms(words: &mut [Word]) {
    for word in words {
        if word.has_tag_part(":abbr") && word.text.chars().all(char::is_uppercase) {
            word.remove(|reading| !reading.tag.contains(":abbr"));
        }
        if word.readings.len() > 1
            && is_capitalized(&word.text)
            && word.has_lemma_matching_with_tag(pattern!("[А-ЯІЇЄҐ][а-яіїєґ'-].*"), pattern!(".*?:prop"))
        {
            let lemma = word.readings[0].lemma.to_lowercase();
            word.remove(|reading| reading.tag.contains(":bad") && reading.lemma == lemma);
        }
    }
}

/// "ст." is an abbreviation of several words.
fn disambiguate_st(words: &mut [Word]) {
    const ST: &str = "ст.";
    let singular_or = |is_doubled: bool, singular: &'static Pattern| {
        if is_doubled {
            pattern!("noun:inanim:p:.*")
        } else {
            singular
        }
    };
    let mut i = 0;
    while i < words.len() {
        let current = i;
        i += 1;
        if words[current].text != ST {
            continue;
        }
        if current > 0 {
            if words[current - 1].text == "рт." {
                words[current].keep(pattern!("noun.*:xp3.*"));
                continue;
            }
            words[current].keep(pattern!("(?!.*:xp3).*"));
        }
        if let Some(next) = words.get(current + 1) {
            if pattern!(r"[0-9]+([.,–—-][0-9]+)?").matches(&next.text) {
                let is_doubled = current > 1 && words[current - 1].text == ST;
                let pattern = singular_or(is_doubled, pattern!("noun:inanim:f:.*"));
                if is_doubled {
                    words[current - 1].keep(pattern);
                }
                words[current].keep(pattern);
                continue;
            }
            let pattern = if next.has_lemma(&["ложка"]) || next.text == "л." {
                Some(pattern!("adj:[fp]:.*"))
            } else if next.has_lemma(&["лейтенант", "сержант", "солдат", "науковий", "медсестра"]) {
                Some(pattern!("adj:m:.*"))
            } else if pattern!("метро|[А-Я][а-яіїєґ'-]+").matches(&next.text) {
                Some(pattern!("noun:inanim:f:.*"))
            } else {
                None
            };
            if let Some(pattern) = pattern {
                words[current].keep(pattern);
                i += 1;
                continue;
            }
        }
        if current > 0 {
            let previous = &words[current - 1].text;
            let singular = if pattern!("[XIVХІ]+([–—-][XIVХІ]+)?").matches(previous) {
                pattern!("noun:inanim:n:.*")
            } else if pattern!("[0-9]+([–—-][0-9]+)?").matches(previous) {
                // an article or a century
                pattern!("noun:inanim:[nf]:.*")
            } else {
                continue;
            };
            let is_doubled = words.get(current + 1).map_or(false, |next| next.text == ST);
            let pattern = singular_or(is_doubled, singular);
            if is_doubled {
                words[current + 1].keep(pattern);
            }
            words[current].keep(pattern);
            i += 1;
        }
    }
}

/// "його" etc. only have the cases of the nouns next to them.
fn disambiguate_pronouns(words: &mut [Word]) {
    for i in 0..words.len() {
        if !matches!(words[i].lower.as_str(), "його" | "її" | "їх")
            || !words[i].has_tag(pattern!("adj.*pron:pos.*"))
        {
            continue;
        }
        let ignored = Some(pattern!(".*(pron|noun:anim:p:v_zna.*:rare).*"));
        let mut inflections = Vec::new();
        if i > 0 {
            inflections.extend(noun_inflections(&words[i - 1].readings, ignored));
        }
        if let Some(next) = words.get(i + 1) {
            inflections.extend(noun_inflections(&next.readings, ignored));
        }
        if !inflections.is_empty() {
            words[i].remove(|reading| {
                reading.tag.starts_with("adj") && !overlaps(&inflections, &adjective_inflections([reading], "adj"))
            });
        }
    }
}

/// A last name after "два" is in the plural.
fn set_plural_of_names(words: &mut [Word]) {
    let mut i = 1;
    while i < words.len() {
        let current = i;
        i += 1;
        let word = &words[current];
        if !matches!(words[current - 1].lower.as_str(), "два" | "дві" | "три" | "чотири")
            || word.has_tag(pattern!("noun.*:[mfnp]:v_naz.*:prop.*"))
        {
            continue;
        }
        let genitive = word.readings.iter().find(|reading| {
            reading.has_tag(pattern!("noun:.*:[fmn]:v_rod.*prop.*"))
                && (!reading.tag.contains(":m:") || reading.lemma.ends_with(|char| matches!(char, 'а' | 'о')))
        });
        if let Some(genitive) = genitive {
            let mut tag = genitive.tag.clone();
            for gender in [":m:v_rod", ":n:v_rod", ":f:v_rod"] {
                tag = tag.replace(gender, ":p:v_naz");
            }
            let reading = Reading::new(genitive.lemma.clone(), tag);
            words[current].replace(vec![reading]);
            i += 1;
        }
    }
}

/// There is no imperative after an adjective which agrees with the noun.
fn remove_imperative(words: &mut [Word]) {
    let imperative = pattern!("verb.*impr.*");
    for i in 1..words.len() {
        if words[i].has_tag(imperative) && words[i].has_tag_start("noun") && words[i - 1].has_tag_start("adj") {
            let adjective = adjective_inflections(&words[i - 1].readings, "adj");
            let noun = noun_inflections(&words[i].readings, Some(pattern!(".*v_zna:var.*")));
            if overlaps(&adjective, &noun) {
                words[i].remove(|reading| reading.has_tag(imperative));
            }
        }
    }
}
