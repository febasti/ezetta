//! Rules about single words: `GERMAN_WORD_REPEAT_RULE`, `DE_WIEDER_VS_WIDER`, `COMPOUND_INFINITIV_RULE` and
//! `DE_DU_UPPER_LOWER`. Ports of LanguageTool's `GermanWordRepeatRule`, `WiederVsWiderRule`, `CompoundInfinitivRule`
//! and `DuUpperLowerCaseRule`.

use super::*;

pub(super) fn word_repeat(sentence: &Sentence, words: &[Word], resources: Resources) -> Vec<Suggestion> {
    const RULE: &str = "GERMAN_WORD_REPEAT_RULE";
    let immunization = Immunization::new(sentence, resources, RULE);
    let candidates = (2..words.len()).filter(|index| {
        let (previous, word) = (&words[index - 1].text, &words[*index].text);
        crate::rule::text::is_repeatable(word)
            && previous.to_lowercase() == word.to_lowercase()
            && !is_wanted_repetition(words, *index)
            && !immunization.contains(index - 1)
            && !immunization.contains(*index)
    });
    candidates
        .map(|index| {
            let span = Span::from_positions(words[index - 1].span.start(), words[index].span.end());
            let replacements = vec![words[index - 1].text.clone()];
            Suggestion::new(RULE.to_string(), "Möglicher Tippfehler: ein Wort wird wiederholt".to_string(), span, replacements)
        })
        .collect()
}

fn is_wanted_repetition(words: &[Word], index: usize) -> bool {
    let (previous, word) = (words[index - 1].text.as_str(), words[index].text.as_str());
    match (previous, word) {
        // "Warum fragen Sie sie nicht selbst?"
        ("Sie", "sie") | ("Waren", "waren") => return index != 2,
        ("sie", "Sie") | ("waren", "Waren") => return true,
        ("sie", "sie") if index > 2 => {
            let before = &words[index - 2];
            let next_has = |tag: &str| words.get(index + 1).map_or(false, |next| next.has_tag(tag));
            // "damit sie sie nicht fortschickt", "Dann warfen sie sie weg.", "Dann konnte sie sie sehen."
            if before.has_tag("KON:UNT")
                || before.has_tag_starting_with("VER:3:") && next_has("ZUS")
                || before.has_tag_starting_with("VER:MOD:3") && next_has("VER:INF:NON")
            {
                return true;
            }
        }
        _ => {}
    }
    // "A B B A"
    let is_letter = |index: usize| {
        words.get(index).map_or(false, |word| {
            let mut chars = word.text.chars();
            chars.next().map_or(false, char::is_alphabetic) && chars.next().is_none()
        })
    };
    is_letter(index) && is_letter(index - 2) && is_letter(index + 1)
        || previous == word && crate::rule::text::REPEATED_NAMES.contains(&word)
}

/// "Das spiegelt die Situation wieder."
pub(super) fn wieder_or_wider(words: &[Word]) -> Vec<Suggestion> {
    let mut suggestions = Vec::new();
    let mut is_after_verb = false;
    let mut is_right = false;
    for (index, word) in words.iter().enumerate() {
        if word.has_lemma(&["spiegeln"]) {
            is_after_verb = true;
            continue;
        }
        let text = word.text.to_lowercase();
        is_right |= is_after_verb && text == "wider";
        let is_right_next = (index + 1..=index + 2).any(|next| {
            words.len() > index + 2 && words[next].text == "wider"
        });
        if is_after_verb && text == "wieder" && !is_right && !is_right_next {
            suggestions.push(Suggestion::new(
                "DE_WIEDER_VS_WIDER".to_string(),
                "'wider' in 'widerspiegeln' wird mit 'i' statt mit 'ie' geschrieben, z.B. 'Das spiegelt die Situation gut wider.'"
                    .to_string(),
                word.span.clone(),
                vec!["wider".to_string()],
            ));
            is_after_verb = false;
            is_right = false;
        }
    }
    suggestions
}

/// "um sicher zu gehen"
pub(super) fn compound_infinitive(sentence: &Sentence, words: &[Word], resources: Resources) -> Vec<Suggestion> {
    const RULE: &str = "COMPOUND_INFINITIV_RULE";
    let immunization = Immunization::new(sentence, resources, RULE);
    let is_known = |word: &str| resources.speller.is_known(&lowercase_first(word));
    let mut suggestions = Vec::new();
    for index in 2..words.len().saturating_sub(1) {
        let (prefix, verb) = (&words[index - 1], &words[index + 1]);
        let compound = format!("{}{}", prefix.text, verb.text);
        if words[index].text != "zu"
            || !verb.has_tag_starting_with("VER:INF")
            || !prefix.has_tag("ZUS")
            || prefix.text.to_lowercase() == "um"
            || !is_known(&compound)
            || is_separate_infinitive(words, index, is_known)
            || immunization.contains(index)
        {
            continue;
        }
        suggestions.push(Suggestion::new(
            RULE.to_string(),
            format!(
                "Wenn der erweiterte Infinitiv von dem Verb '{}' abgeleitet ist, sollte er zusammengeschrieben werden.",
                compound
            ),
            Span::from_positions(prefix.span.start(), verb.span.end()),
            vec![format!("{}zu{}", prefix.text, verb.text)],
        ));
    }
    suggestions
}

fn is_separate_infinitive(words: &[Word], index: usize, is_known: impl Fn(&str) -> bool) -> bool {
    const ADJECTIVES: &[&str] = &[
        "schwer", "klar", "verloren", "bekannt", "rot", "blau", "gelb", "grün", "schwarz", "weiß", "fertig", "neu",
    ];
    let (prefix, verb) = (words[index - 1].text.as_str(), words[index + 1].text.as_str());
    let is_pair = matches!(
        (prefix, verb),
        ("weiter" | "dazu", "sagen")
            | ("davon", "tragen" | "machen")
            | ("daran", "geben")
            | ("ab", "gehen")
            | ("wieder", "errichten")
    );
    if is_pair || ADJECTIVES.contains(&prefix) || words[index - 2].has_tag_starting_with("VER") {
        return true;
    }

    let is_punctuation = |word: &&Word| matches!(word.text.as_str(), "." | "?" | "!" | "…" | ":" | ";" | "," | "(" | ")" | "[" | "]");
    let before = || words[1..index - 1].iter().rev().take_while(|word| !is_punctuation(word));
    // "fing ... an zu lesen"
    let finite_verb = before().find_map(|word| {
        if word.has_tag_starting_with("VER:IMP") {
            word.readings.first().map(|reading| reading.lemma.to_lowercase())
        } else if word.has_tag_starting_with("VER") {
            Some(word.text.to_lowercase())
        } else if word.text == "Fang" {
            Some("fangen".to_string())
        } else {
            None
        }
    });
    if finite_verb.map_or(false, |verb| is_known(&format!("{}{}", prefix, verb))) {
        return true;
    }
    let has_before = |wanted: &[&str]| before().any(|word| wanted.contains(&word.text.as_str()));
    match prefix {
        "aus" | "an" => has_before(&["von", "vom"]),
        "her" => has_before(&["vor"]),
        _ => false,
    }
}

/// The same casing of "Du" and "du" in the whole text
pub(crate) fn du_casing(sentences: &[Sentence]) -> Vec<Suggestion> {
    const PRONOUNS: &[&str] = &[
        "du", "dir", "dich", "dein", "deine", "deines", "deins", "deiner", "deinen", "deinem", "euch", "euer", "eure",
        "euere", "euren", "eueren", "euern", "eurer", "euerer", "eurem", "euerem", "eures", "eueres",
    ];
    const BEFORE_START: &[&str] = &["\"", "„", "‚", ":", "»", "«", "“", "-", "–", "*", "•"];
    let mut first_use: Option<&str> = None;
    let mut suggestions = Vec::new();
    for sentence in sentences {
        let tokens = sentence.tokens();
        for pair in tokens.windows(2) {
            let word = pair[1].word().as_str();
            if BEFORE_START.contains(&pair[0].word().as_str()) || !PRONOUNS.contains(&word.to_lowercase().as_str()) {
                continue;
            }
            let first_use = *first_use.get_or_insert(word);
            let replacement = match (starts_uppercase(first_use), starts_uppercase(word)) {
                (true, false) => uppercase_first(word),
                (false, true) if word.chars().any(char::is_lowercase) => lowercase_first(word),
                _ => continue,
            };
            let casing = if starts_uppercase(first_use) { "groß" } else { "klein" };
            suggestions.push(Suggestion::new(
                "DE_DU_UPPER_LOWER".to_string(),
                format!(
                    "Vorher wurde bereits '{}' {}geschrieben. Aus Gründen der Einheitlichkeit '{}' hier auch {}schreiben?",
                    first_use, casing, replacement, casing
                ),
                pair[1].span().clone(),
                vec![replacement],
            ));
        }
    }
    suggestions
}
