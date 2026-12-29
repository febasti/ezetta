//! Compounds of nouns which hunspell does not know: which ones are probably right, and how to correct their parts. Port
//! of the methods for compounds in LanguageTool's `GermanSpellerRule`.

use super::speller::Speller;
use super::*;
use crate::utils::regex::Regex;
use lazy_static::lazy_static;

const MIN_WORD_LENGTH: usize = 6;
const MAX_WORD_LENGTH: usize = 39;
const MIN_FIRST_LENGTH: usize = 3;
const MIN_PART_LENGTH: usize = 4;
const MAX_CORRECTIONS: usize = 20;

/// Words which can never be the first part, or are often a typo
const INVALID_FIRST_PARTS: &[&str] = &[
    "adresse", "ahmen", "kamp", "kontrolle", "leuchte", "norden", "osten", "perspektive", "schule",
    "sprache", "stelle", "suche", "süden", "westen",
];
/// First parts which are written with or without interfix, depending on the second part
const CHANGING_INTERFIX: &[&str] = &[
    "arbeit", "dienstag", "donnerstag", "freitag", "link", "montag", "mittwoch", "recht", "samstag",
    "sonntag", "verband",
];
const TIMES_OF_DAY: &[&str] = &["abend", "mittag", "morgen", "nachmittag", "vormittag"];
const AFTER_SINGULAR_OBJECT: &[&str] = &["putzen", "rauchen", "sein", "spielen"];

lazy_static! {
    static ref TYPO: Regex =
        Regex::new("^(?:(?:[Ee]mail|[Ii]reland|[Kk]reissaal|[Mm]akeup|[Ss]tandart).*|.*(?:gruße|schaf(?:s|en)?))$".to_string());
    static ref CAMEL_CASE: Regex = Regex::new(".*(?:\\p{Ll}\\p{Lu}|\\p{Lu}{2}\\p{Ll}).*".to_string());
    static ref NEEDS_INTERFIX: Regex =
        Regex::new("^.*(?:heit|(?:s|[^c]t|x)ion|ität|keit|ling|ung|schaft|tum)$".to_string());
    static ref WORKER: Regex = Regex::new("^(?:gebe|nehme)(?:r(?:s|n|innen|in)?|nde[mnr]?)$".to_string());
    static ref PERSON: Regex = Regex::new(
        "^.+(?:[dlt]ant(?:in)?|arch(?:in)?|graf(?:in)?|gog(?:e|in)|(?:[bdfghnoptuvxyz]|he|(?:[inrt]a|o)l|(?:for|ga|i)m|[^f]r)\
        ist(?:in)?|krat(?:in)?|man(?:e|in)|naut(?:in)?|olog(?:e|in)|(?:d|[pt]i|r)ent(?:in)?|seur(?:in)?|soph(?:in)?|\
        tit(?:in)?|.+[^b]urg(?:in)?)$".to_string()
    );
}

/// All pairs of first part and rest with the minimal lengths.
fn splits(word: &str) -> impl Iterator<Item = (&str, &str)> {
    word.char_indices()
        .skip(MIN_FIRST_LENGTH)
        .map(move |(index, _)| word.split_at(index))
        .filter(|(_, rest)| rest.chars().count() >= MIN_PART_LENGTH)
}

/// Whether the word can be split into known parts.
pub(super) fn has_parts(speller: &Speller, word: &str) -> bool {
    speller.split(word, true).len() > 1
}

/// The parts of a word. A hyphen stays at the end of the part before it.
fn parts(speller: &Speller, word: &str) -> Vec<String> {
    let mut parts = speller.split(word, true);
    if parts.len() == 1 {
        parts = speller.split(word, false);
    }
    if !word.contains('-') {
        return parts;
    }
    let mut end = 0;
    let mut with_hyphens = Vec::new();
    for part in parts.iter().flat_map(|part| part.split('-')) {
        end += part.len();
        let has_hyphen = word.get(end..).map_or(false, |rest| rest.starts_with('-'));
        end += has_hyphen as usize;
        with_hyphens.push(format!("{}{}", part, if has_hyphen { "-" } else { "" }));
    }
    with_hyphens
}

/// Whether the unknown word is probably a right compound of nouns.
pub(super) fn is_probable_compound(speller: &Speller, word: &str) -> bool {
    let word = word.strip_suffix('.').unwrap_or(word);
    let length = word.chars().count();
    if length < MIN_WORD_LENGTH || length > MAX_WORD_LENGTH || !starts_uppercase(word) || speller.is_prohibited(word) || TYPO.is_match(word) {
        return false;
    }
    // "ExpertInnen"
    let original = word;
    let word = original.replacen("In", "in", 1);
    let is_gendered = word != original && !original.starts_with("In");
    let word = if is_gendered { word.as_str() } else { original };
    if CAMEL_CASE.is_match(word) {
        return false;
    }

    if word.contains('-') {
        let last = word.rsplit('-').next().unwrap_or_default();
        // "Implementierungs-pflicht"
        if !speller.has_tag(last, "SUB:") && speller.has_tag(&uppercase_first(last), "SUB:") {
            return false;
        }
        let is_wrong = |part: &str| speller.is_misspelled(part) && speller.is_misspelled(part.strip_suffix('s').unwrap_or(part));
        if word.split('-').any(is_wrong) {
            return false;
        }
    }
    let parts = parts(speller, word);
    let count = |part: &String| part.chars().count();
    if parts.len() < 2 || count(&parts[0]) < MIN_FIRST_LENGTH || parts[1..].iter().any(|part| count(part) < MIN_PART_LENGTH) {
        return false;
    }
    if parts.iter().any(|part| is_old_spelling(speller, without_hyphen(part))) {
        return false;
    }
    if is_gendered {
        // only at the end of a part, not "AktienIndex"
        let place = original.find("In").unwrap_or_default();
        let mut start = 0;
        for part in parts.iter() {
            let end = start + part.len();
            let is_right = || {
                let person = &original[start..end];
                (person.ends_with("In") || person.ends_with("Innen")) && !speller.is_misspelled(without_hyphen(part))
            };
            if place == start || (start..end).contains(&place) && !is_right() {
                return false;
            }
            start = end;
        }
    }
    match parts.as_slice() {
        [first, second] => is_pair(speller, first, second),
        [first, second, third] => is_triple(speller, first, second, third),
        _ => false,
    }
}

fn without_hyphen(part: &str) -> &str {
    part.strip_suffix('-').unwrap_or(part)
}

fn without_ending(part: &str) -> &str {
    let part = without_hyphen(part);
    part.strip_suffix('s').unwrap_or(part)
}

fn is_old_spelling(speller: &Speller, part: &str) -> bool {
    [part, part.strip_suffix('s').unwrap_or(part)].iter().any(|part| {
        speller.is_in_list("old_spelling", &uppercase_first(part))
            || speller.is_in_list("old_spelling", &lowercase_first(part))
    })
}

/// The lemma of a noun, or of its start if it ends with an interfix.
fn noun_lemma(speller: &Speller, part: &str) -> Option<String> {
    let look_up = |part: &str| {
        let readings = speller.tags(&uppercase_first(part));
        let is_noun = readings.iter().any(|reading| reading.tag.starts_with("SUB"));
        readings.into_iter().next().filter(|_| is_noun).map(|reading| lowercase_first(&reading.lemma))
    };
    look_up(part).or_else(|| look_up(part.strip_suffix('s')?))
}

fn needs_interfix(speller: &Speller, noun: &str) -> bool {
    speller.is_in_list("infix_s", noun) || NEEDS_INTERFIX.is_match(noun) && speller.has_tag(noun, "SUB:NOM:SIN:FEM")
}

fn needs_plural(speller: &Speller, lemma: &str) -> bool {
    const SINGULAR_ENDS: &[&str] = &["atie", "lyse", "metrie", "sophie", "omie"];
    speller.is_in_list("needs_plural", lemma)
        || lemma.ends_with('e')
            && !SINGULAR_ENDS.iter().any(|end| lemma.ends_with(end))
            && !speller.is_in_list("needs_no_plural", lemma)
            && speller.has_tag(&uppercase_first(lemma), "SUB:NOM:SIN:FE")
        || PERSON.is_match(lemma)
}

fn is_verb_stem(speller: &Speller, part: &str) -> bool {
    speller.is_in_list("verb_stems", &lowercase_first(part))
}

fn is_other_prefix(speller: &Speller, part: &str) -> bool {
    speller.is_in_list("other_prefixes", &lowercase_first(part))
}

/// Whether two nouns, or a noun after another word, can be written together.
fn is_pair(speller: &Speller, first: &str, second: &str) -> bool {
    let second_noun = uppercase_first(second);
    if !speller.has_tag(&second_noun, "SUB:")
        || speller.is_misspelled(&second_noun)
        || second.to_lowercase() == "kamp"
        || INVALID_FIRST_PARTS.contains(&without_hyphen(first).to_lowercase().as_str())
    {
        return false;
    }
    let first_noun = uppercase_first(first);
    let is_nominative = |noun: &str| speller.has_tag(noun, "SUB:NOM");
    let is_singular = |noun: &str| speller.has_tag(noun, "SUB:NOM:SIN");
    let is_plural = |noun: &str| speller.has_tag(noun, "SUB:NOM:PLU");
    let is_country = |noun: &str| {
        speller.tags(noun).iter().any(|reading| {
            reading.tag.starts_with("EIG:NOM:SIN") && ["COU", "GEB", "STD", "WAT"].iter().any(|kind| reading.tag.contains(kind))
        })
    };
    let stem = without_hyphen(&first_noun).strip_suffix('s');
    let lemma = noun_lemma(speller, without_hyphen(first)).unwrap_or_default();
    let without_interfix = match stem {
        Some(stem) if !speller.has_tag(&first_noun, "SUB") => stem,
        _ => &first_noun,
    };
    let is_changing = |noun: &str| CHANGING_INTERFIX.contains(&noun.strip_suffix('s').unwrap_or(noun));
    let is_changing_number = matches!(lemma.as_str(), "wort" | "welt");

    if is_plural(without_interfix) && !is_singular(without_interfix) && !is_country(without_interfix) {
        let is_infinitive = speller
            .tags(&second_noun)
            .iter()
            .any(|reading| reading.tag.starts_with("SUB:") && reading.tag.ends_with(":INF"));
        if (!is_infinitive || AFTER_SINGULAR_OBJECT.contains(&second))
            && !needs_plural(speller, &lemma)
            && !is_changing_number
            && !is_changing(&lemma)
        {
            return false;
        }
    }
    if needs_plural(speller, &lemma) && is_singular(without_interfix) {
        return false;
    }
    let second_lemma = noun_lemma(speller, second).unwrap_or_default();
    let is_second_in = |list: &str| speller.is_in_list(list, &second_lemma);
    if is_changing_number {
        const AFTER_PLURAL_WELTEN: &[&str] = &["brand", "bummler", "bummlerin", "drama", "wende"];
        const AFTER_PLURAL_WOERTER: &[&str] = &["buch", "liste", "verzeichnis"];
        let is_right = match first {
            "Welt" => !AFTER_PLURAL_WELTEN.contains(&second_lemma.as_str()),
            "Welten" => AFTER_PLURAL_WELTEN.contains(&second_lemma.as_str()),
            "Wort" => !AFTER_PLURAL_WOERTER.contains(&second_lemma.as_str()),
            "Wörter" => AFTER_PLURAL_WOERTER.contains(&second_lemma.as_str()),
            _ => false,
        };
        if !is_right {
            return false;
        }
    }
    if is_changing(&first.to_lowercase()) {
        let is_time = TIMES_OF_DAY.contains(&second_lemma.as_str());
        return match first {
            "Arbeit" => WORKER.is_match(second),
            "Arbeits" => !WORKER.is_match(second),
            "Link" => is_second_in("after_link"),
            "Links" => is_second_in("after_links"),
            "Recht" => is_second_in("after_recht"),
            "Rechts" => is_second_in("after_rechts"),
            "Verband" => is_second_in("after_verband"),
            "Verbands" => is_second_in("after_verbands"),
            _ if first.ends_with("tag") || first == "Mittwoch" => is_time,
            _ => first.ends_with("tags") && !is_time || first == "Mittwochs" && !is_time,
        };
    }
    match first.to_lowercase().as_str() {
        "bad" => return is_second_in("after_bach") || is_second_in("after_bad"),
        "bade" => return !is_second_in("after_bad"),
        "wider" => return is_second_in("after_wider"),
        "wieder" => return !is_second_in("after_wider"),
        "bach" => return false,
        _ => {}
    }

    let can_be_first = |noun: &str| is_nominative(noun) || is_verb_stem(speller, noun);
    let is_joined = match stem {
        Some(stem) => {
            can_be_first(&first_noun) && !needs_interfix(speller, stem)
                || is_nominative(stem) && needs_interfix(speller, stem)
        }
        None => can_be_first(&first_noun) && !needs_interfix(speller, &first_noun),
    };
    let is_abbreviation = {
        let first = without_ending(first);
        !first.chars().any(char::is_lowercase) && !speller.is_misspelled(first)
    };
    is_joined
        || is_abbreviation
        || is_other_prefix(speller, first)
        || is_country(&first_noun)
            && !["bahnhof", "flughafen", "haupt"].contains(&lowercase_first(second).as_str())
}

fn is_triple(speller: &Speller, first: &str, second: &str, third: &str) -> bool {
    let has_tag = |noun: &str, tag: &str| speller.has_tag(noun, tag);
    let start = format!("{}{}", first, second);
    let end = format!("{}{}", uppercase_first(second), third);
    let is_end_noun = has_tag(&end, "SUB:");
    if is_end_noun && has_tag(&start, "SUB:") {
        return is_pair(speller, first, without_hyphen(second)) && is_pair(speller, second, third);
    }
    if without_hyphen(&start).ends_with('s') {
        return is_pair(speller, first, without_ending(second)) && is_pair(speller, second, third);
    }
    let is_prefix = |list: &str| speller.is_in_list(list, &lowercase_first(first));
    is_end_noun
        && (is_verb_stem(speller, second)
            && (is_prefix("verb_prefixes") || is_prefix("other_prefixes") || has_tag(first, "SUB:NOM:SIN"))
            || is_other_prefix(speller, second) && has_tag(first, "SUB:NOM"))
}

/// Corrections of a compound in which one part is wrong, or an interfix is missing: "Einzahlungschein".
pub(super) fn corrections(speller: &Speller, word: &str) -> Vec<String> {
    let mut corrections: Vec<String> = Vec::new();
    let mut add = |correction: String| {
        if speller.is_known(&correction) && !corrections.contains(&correction) {
            corrections.push(correction);
        }
    };
    if word.contains('-') || !starts_uppercase(word) || word.chars().count() > MAX_WORD_LENGTH {
        return corrections;
    }
    // the longest first part is the best guess
    let splits: Vec<(&str, &str)> = splits(word).collect();
    for (first, second) in splits.iter().rev() {
        if !first.ends_with('s') {
            add(format!("{}s{}", first, second));
        }
    }
    for (first, second) in splits.iter().rev() {
        let second_noun = uppercase_first(second);
        if speller.is_start(first) {
            for similar in speller.similar(&second_noun) {
                add(format!("{}{}", first, similar.to_lowercase()));
            }
        }
        if speller.is_known(&second_noun) {
            for similar in speller.similar(first) {
                add(format!("{}{}", similar, second));
            }
            for similar in first.strip_suffix('s').map_or_else(Vec::new, |first| speller.similar(first)) {
                add(format!("{}s{}", similar, second));
            }
        }
    }
    corrections.truncate(MAX_CORRECTIONS);
    corrections
}
