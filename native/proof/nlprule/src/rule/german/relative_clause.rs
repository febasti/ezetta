//! `COMMA_IN_FRONT_RELATIVE_CLAUSE` and `COMMA_BEHIND_RELATIVE_CLAUSE`. Port of LanguageTool's
//! `MissingCommaRelativeClauseRule`.

use super::*;

const IN_FRONT: &str = "COMMA_IN_FRONT_RELATIVE_CLAUSE";
const BEHIND: &str = "COMMA_BEHIND_RELATIVE_CLAUSE";
const PRONOUNS: &[&str] = &[
    "dem", "den", "der", "die", "das", "denen", "deren", "dessen", "welche", "welchem", "welcher", "welches",
    "wessen", "was",
];
const GENDERS: &[&str] = &["SIN:FEM", "SIN:MAS", "SIN:NEU", "PLU"];

pub(super) fn apply(sentence: &Sentence, words: &[Word], resources: Resources) -> Vec<Suggestion> {
    // most sentences have no candidate, so the exceptions are not needed
    if !(2..words.len()).any(|index| is_pronoun(words, index)) {
        return Vec::new();
    }
    let mut suggestions = in_front(&Clauses::new(sentence, words, resources, IN_FRONT));
    suggestions.extend(behind(&Clauses::new(sentence, words, resources, BEHIND)));
    suggestions
}

fn in_front(clauses: &Clauses) -> Vec<Suggestion> {
    let words = clauses.words;
    let mut suggestions = Vec::new();
    let mut start = first_word(words);
    while start < words.len() {
        let end = next_separator(words, start);
        let missing = clauses
            .potential_subclause(start, end)
            .and_then(|last_verb| clauses.missing_in_front(start, last_verb));
        if let Some(index) = missing {
            let has_preposition = words[index - 1].has_tag_starting_with("PRP:") && !clauses.is_immunized(index - 1);
            let first = index - if has_preposition { 2 } else { 1 };
            suggestions.push(suggestion(
                IN_FRONT,
                "Sowohl angehängte als auch eingeschobene Relativsätze werden durch Kommas vom Hauptsatz getrennt.",
                words,
                first,
                index,
                vec![format!("{}, {}", words[first].text, join(&words[first + 1..=index]))],
            ));
        }
        start = end + 1;
    }
    suggestions
}

fn behind(clauses: &Clauses) -> Vec<Suggestion> {
    let words = clauses.words;
    let mut suggestions = Vec::new();
    let mut previous_start = first_word(words);
    let mut start = next_separator(words, previous_start) + 1;
    while start < words.len() {
        let end = next_separator(words, start);
        let missing =
            clauses.potential_subclause(start, end).and_then(|_| clauses.missing_behind(previous_start, start, end));
        if let Some(index) = missing.filter(|index| index + 1 < words.len()) {
            let (verb, next) = (words[index].text.as_str(), words[index + 1].text.as_str());
            if is_verb_with_pronoun(&words[index], &words[index + 1]) {
                let previous = words[index - 1].text.as_str();
                suggestions.push(suggestion(
                    BEHIND,
                    "Sollten Sie hier ein Komma einfügen oder zwei?",
                    words,
                    index - 1,
                    index + 1,
                    vec![
                        format!("{}, {} {},", previous, verb, next),
                        format!("{} {} {},", previous, verb, next),
                        format!("{} {}, {}", previous, verb, next),
                    ],
                ));
            } else {
                suggestions.push(suggestion(
                    BEHIND,
                    "Sollten Sie hier ein Komma einfügen?",
                    words,
                    index,
                    index + 1,
                    vec![format!("{}, {}", verb, next)],
                ));
            }
        }
        previous_start = start;
        start = end + 1;
    }
    suggestions
}

fn suggestion(id: &str, message: &str, words: &[Word], first: usize, last: usize, replacements: Vec<String>) -> Suggestion {
    let span = Span::from_positions(words[first].span.start(), words[last].span.end());
    Suggestion::new(id.to_string(), message.to_string(), span, replacements)
}

fn join(words: &[Word]) -> String {
    words.iter().map(|word| word.text.as_str()).collect::<Vec<_>>().join(" ")
}

fn first_word(words: &[Word]) -> usize {
    if words.len() > 1 && is_separator(&words[1].text) {
        2
    } else {
        1
    }
}

fn is_separator(text: &str) -> bool {
    let mut chars = text.chars();
    let is_mark = match (chars.next(), chars.next()) {
        (Some(char), None) => ",;.:?•!-–—’'\"„“”…»«‚‘›‹()/[]".contains(char),
        _ => false,
    };
    is_mark || text == "und" || text == "oder"
}

fn next_separator(words: &[Word], start: usize) -> usize {
    (start..words.len()).find(|index| is_separator(&words[*index].text)).unwrap_or(words.len() - 1)
}

fn is_pronoun(words: &[Word], index: usize) -> bool {
    PRONOUNS.contains(&words[index].text.as_str()) && words[index - 1].text != "sowie"
}

/// The genders and numbers of a word, as they are in its tags
fn genders(word: &Word) -> Vec<&'static str> {
    let has = |gender: &str| word.readings.iter().any(|reading| reading.tag.contains(&format!(":{}", gender)));
    GENDERS.iter().filter(|gender| has(gender)).copied().collect()
}

/// Whether a tag has one of the genders. Everything fits if there are none.
fn has_gender(tag: &str, genders: &[&str]) -> bool {
    genders.is_empty() || genders.iter().any(|gender| tag.contains(gender))
}

fn starts_with_any(tag: &str, starts: &[&str]) -> bool {
    starts.iter().any(|start| tag.starts_with(start))
}

fn has(word: &Word, is_wanted: impl Fn(&str) -> bool) -> bool {
    word.readings.iter().any(|reading| is_wanted(&reading.tag))
}

/// Whether the word has a tag with one of the starts and genders
fn has_tag_with(word: &Word, starts: &[&str], genders: &[&str]) -> bool {
    has(word, |tag| starts_with_any(tag, starts) && has_gender(tag, genders))
}

fn is_infinitive(word: &Word) -> bool {
    has(word, |tag| tag.starts_with("VER:") && tag.contains("INF"))
}

fn is_infinitive_or_participle(word: &Word) -> bool {
    is_infinitive(word) || has(word, |tag| starts_with_any(tag, &["VER:PA1", "VER:PA2"]))
}

fn is_auxiliary(word: &Word) -> bool {
    has(word, |tag| starts_with_any(tag, &["VER:MOD", "VER:AUX"]))
}

/// Any verb, but no infinitive with "zu"
fn is_any_verb(words: &[Word], index: usize) -> bool {
    let next = words.get(index + 1);
    words[index].has_tag_starting_with("VER:")
        || next.map_or(false, |next| {
            words[index].text == "zu" && next.has_tag_starting_with("VER:INF:")
                || words[index].has_tag("NEG") && next.has_tag_starting_with("VER:")
        })
}

fn is_subordinating_conjunction(word: &Word) -> bool {
    word.has_tag("KON:UNT") || matches!(word.text.to_lowercase().as_str(), "wer" | "wo" | "wohin")
}

/// Whether a subject or name fits to the pronoun
fn matches_gender(genders: &[&str], words: &[Word], from: usize, to: usize) -> bool {
    (from..to).rev().any(|index| {
        let is_match = if genders.is_empty() {
            has(&words[index], |tag| tag.starts_with("PRO:DEM:") && tag.contains("SIN:NEU"))
        } else {
            has_tag_with(&words[index], &["SUB:", "EIG:"], genders)
        };
        is_match && (index != 1 || !words[index].has_tag_starting_with("VER:"))
    })
}

fn is_article_without_noun(genders: &[&str], words: &[Word], index: usize) -> bool {
    !genders.is_empty()
        && words[index].has_tag_starting_with("VER:")
        && has_tag_with(&words[index - 1], &["ADJ:", "PA1:", "PA2:", "PRO:POS:"], genders)
}

/// The next noun which fits to the word
fn next_noun(words: &[Word], index: usize, to: usize) -> Option<usize> {
    let genders = genders(&words[index]);
    (index + 1..to).find(|next| has_tag_with(&words[*next], &["SUB:", "EIG:"], &genders))
}

fn skip_to_noun(genders: &[&str], words: &[Word], index: usize, to: usize) -> Option<usize> {
    if words.get(index + 1).map_or(false, |next| has_tag_with(next, &["PA1:", "PA2:"], genders)) {
        return Some(index + 1);
    }
    let mut next = index + 1;
    while next < to {
        if has_tag_with(&words[next], &["ADJ:", "PA1:", "PA2:"], genders) || !words[next].is_tagged() {
            return Some(next);
        }
        if words[next].has_tag_starting_with("ART") {
            next = next_noun(words, next, to)?;
        }
        next += 1;
    }
    None
}

/// Whether the pronoun is an article: "das in die dunkle Garage fahrende Auto"
fn is_article(genders: &[&str], words: &[Word], from: usize, to: usize) -> bool {
    if genders.is_empty() {
        return false;
    }
    let mut index = from + 1;
    while index < to {
        let word = &words[index];
        if has_tag_with(word, &["SUB:", "EIG:"], genders) || !word.is_tagged() {
            return true;
        }
        let is_before_noun = has(word, |tag| {
            starts_with_any(tag, &["ZAL", "PRP:", "KON:", "ADV:", "ADJ:PRD:"])
                || starts_with_any(tag, &["ADJ:", "PA1:", "PA2:", "PRO:POS:", "PRO:DEM:", "PRO:IND:"])
                    && has_gender(tag, genders)
        });
        if word.has_tag_starting_with("ART") || !is_before_noun {
            if is_article_without_noun(genders, words, index) {
                return true;
            }
            match skip_to_noun(genders, words, index, to) {
                Some(next) => index = next,
                None => return false,
            }
        }
        index += 1;
    }
    to < words.len() && is_article_without_noun(genders, words, to)
}

/// "essen als trinken" with the verb after it
fn is_pair_of_infinitives(words: &[Word], first: usize, second: usize) -> bool {
    first + 3 >= second
        && is_infinitive(&words[first])
        && words.get(first + 1).map_or(false, |word| matches!(word.text.as_str(), "als" | "noch"))
        && words.get(first + 2).map_or(false, is_infinitive)
        && (first + 2 == second || are_combined(&words[second - 1], &words[second]))
}

fn are_combined(first: &Word, second: &Word) -> bool {
    let is_first = is_infinitive(first) || has(first, |tag| tag.contains("PA1:") || tag.contains("PA2:"));
    is_first && second.has_tag_starting_with("VER:")
}

fn are_three_combined(words: &[Word], first: usize) -> bool {
    has(&words[first], |tag| starts_with_any(tag, &["VER:AUX", "VER:INF", "VER:PA1", "VER:PA2"]))
        && is_infinitive_or_participle(&words[first + 1])
        && is_auxiliary(&words[first + 2])
}

fn are_four_combined(words: &[Word], first: usize) -> bool {
    words[first].has_tag_containing("KJ2")
        && words[first + 1].has_tag_containing("PA2")
        && is_infinitive_or_participle(&words[first + 2])
        && is_auxiliary(&words[first + 3])
}

fn is_perfect(first: &Word, second: &Word) -> bool {
    first.has_tag_starting_with("VER:AUX:")
        && has(second, |tag| tag.starts_with("VER:") && (tag.contains("INF") || tag.contains("PA2")))
}

fn is_infinitive_with_object(words: &[Word], first: usize, second: usize, start: usize) -> bool {
    let article = (start + 1..first).rev().find(|index| words[*index].has_tag_starting_with("ART"));
    words[first].has_tag_starting_with("VER:INF")
        && article.map_or(false, |article| next_noun(words, article, second).is_some())
}

fn is_conjunction_after_verb(words: &[Word], verb: usize, end: usize) -> bool {
    is_auxiliary(&words[verb])
        && words.get(verb + 1).map_or(false, |next| has(next, |tag| starts_with_any(tag, &["KON", "PRP"])))
        && (verb + 3 == end
            || (verb + 2..end).any(|index| has(&words[index], |tag| starts_with_any(tag, &["SUB", "PRO:PER"]))))
}

fn is_separator_or_infinitive(words: &[Word], index: usize) -> bool {
    let word = match words.get(index) {
        Some(word) => word,
        None => return true,
    };
    is_separator(&word.text)
        || word.has_tag_starting_with("VER:INF")
        || word.text == "zu" && words.get(index + 1).map_or(false, is_infinitive)
}

fn is_verb_with_pronoun(verb: &Word, pronoun: &Word) -> bool {
    if !pronoun.has_tag_containing("PRO:PER:") && !pronoun.has_tag_starting_with("IND:") {
        return false;
    }
    let has_number = |number: &str| has(pronoun, |tag| tag.contains(&format!(":{}", number)));
    let numbers: Vec<&str> = ["SIN", "PLU"].iter().filter(|number| has_number(number)).copied().collect();
    has_tag_with(verb, &["VER:"], &numbers)
}

struct Clauses<'a, 's> {
    words: &'a [Word],
    immunization: Immunization<'a, 's>,
}

impl<'a, 's> Clauses<'a, 's> {
    fn new(sentence: &'a Sentence<'s>, words: &'a [Word], resources: Resources<'a>, rule: &str) -> Self {
        Clauses { words, immunization: Immunization::new(sentence, resources, rule) }
    }

    fn is_immunized(&self, index: usize) -> bool {
        self.immunization.contains(index)
    }

    fn is_verb(&self, index: usize) -> bool {
        const OTHERS: &[&str] = &["ZAL", "ADJ", "ADV", "ART", "SUB", "PRO:POS", "PRP"];
        let word = &self.words[index];
        let is_finite = |tag: &str| tag.starts_with("VER:") && [":1:", ":2:", ":3:"].iter().any(|person| tag.contains(person));
        has(word, is_finite)
            && !has(word, |tag| starts_with_any(tag, OTHERS))
            && !(word.has_tag_starting_with("VER:INF:") && self.words[index - 1].text == "zu")
            && !self.is_immunized(index)
    }

    /// The verbs of a clause
    fn verbs(&self, start: usize, end: usize) -> Vec<usize> {
        let is_predicate = |index: usize| {
            let word = &self.words[index];
            if !word.has_tag_starting_with("PA") {
                return true;
            }
            let genders = genders(word);
            let next = (index + 1..end)
                .find(|next| !has_tag_with(&self.words[*next], &["ADJ:", "PA1:", "PA2:"], &genders))
                .unwrap_or(end.max(index + 1));
            let next = &self.words[next];
            !has_tag_with(next, &["SUB:", "EIG:"], &genders) && next.is_tagged()
        };
        (start..end).filter(|index| self.is_verb(*index) && is_predicate(*index)).collect()
    }

    /// Up to which verb there could be a relative clause
    fn potential_subclause(&self, start: usize, end: usize) -> Option<usize> {
        let words = self.words;
        let verbs = self.verbs(start, end);
        let starts = |index: usize, tag: &str| words[index].has_tag_starting_with(tag);
        match verbs.as_slice() {
            [verb] if end + 2 < words.len() && *verb == end - 1 => {
                let next_verbs = self.verbs(end + 1, next_separator(words, end + 1));
                let has_subclause = if is_subordinating_conjunction(&words[start]) {
                    next_verbs.len() > 1
                } else {
                    !next_verbs.is_empty()
                };
                return Some(*verb).filter(|_| has_subclause);
            }
            [first, second] => {
                if is_auxiliary(&words[*first]) && starts(*second, "VER:INF:") {
                    return Some(*first);
                }
                let is_perfect = starts(*first, "VER:AUX:") && starts(*second, "VER:PA2:");
                let is_at_end = end == words.len() - 1
                    && first + 2 == end
                    && starts(*first, "VER:INF:")
                    && starts(*second, "VER:MOD:");
                if is_perfect || is_at_end {
                    return None;
                }
            }
            [first, second, third] => {
                let is_infinitive = has(&words[third - 1], |tag| starts_with_any(tag, &["VER:INF:", "VER:PA2:"]))
                    && starts(*third, "VER:INF:");
                let is_neither = words[second - 1].text == "weder"
                    && starts(*second, "VER:INF:")
                    && words[third - 1].text == "noch";
                if starts(*first, "VER:MOD:") && (is_infinitive || is_neither) {
                    return None;
                }
            }
            _ => {}
        }
        verbs.last().copied().filter(|_| verbs.len() > 1)
    }

    fn missing_in_front(&self, start: usize, last_verb: usize) -> Option<usize> {
        (start..last_verb.saturating_sub(1)).find(|index| {
            if self.is_immunized(*index) || !is_pronoun(self.words, *index) {
                return false;
            }
            let genders = genders(&self.words[*index]);
            !is_any_verb(self.words, index + 1)
                && matches_gender(&genders, self.words, start, *index)
                && !is_article(&genders, self.words, *index, last_verb)
        })
    }

    fn missing_behind(&self, previous_start: usize, start: usize, end: usize) -> Option<usize> {
        for index in (start..end).filter(|index| is_pronoun(self.words, *index)) {
            let verbs = self.verbs(index, end);
            let last_verb = match verbs.last() {
                Some(last_verb) => *last_verb,
                None => continue,
            };
            let genders = genders(&self.words[index]);
            if !is_any_verb(self.words, index + 1)
                && matches_gender(&genders, self.words, previous_start, index - 1)
                && !is_article(&genders, self.words, index, last_verb)
            {
                return self.comma_position(&verbs, index, end);
            }
        }
        None
    }

    /// After which verb the comma is missing
    fn comma_position(&self, verbs: &[usize], start: usize, end: usize) -> Option<usize> {
        let words = self.words;
        let if_open = |last: usize, verb: usize| Some(verb).filter(|_| !is_separator_or_infinitive(words, last + 1));
        match verbs {
            [verb] => return Some(*verb).filter(|_| words.get(verb + 1).map_or(false, |next| !is_separator(&next.text))),
            [first, second] => {
                let (first, second) = (*first, *second);
                if is_pair_of_infinitives(words, first, second) {
                    return if_open(second, second);
                }
                if first + 1 == second && are_combined(&words[first], &words[second]) {
                    return if_open(second, second).filter(|_| !is_conjunction_after_verb(words, second, end));
                }
                let is_participle = has(&words[first], |tag| starts_with_any(tag, &["PA2:", "VER:PA2"]));
                if first + 2 == second && are_three_combined(words, first)
                    || is_participle
                    || is_perfect(&words[first], &words[second])
                    || words[second - 1].text == "zu" && is_infinitive(&words[second])
                    || is_infinitive_with_object(words, first, second, start)
                {
                    return if_open(second, second);
                }
            }
            [first, second, third] => {
                let (first, second, third) = (*first, *second, *third);
                let has_participle = has(&words[first], |tag| tag.contains("PA1:") || tag.contains("PA2:"));
                if has_participle && is_infinitive(&words[third - 1])
                    || first + 2 == third && are_three_combined(words, first)
                    || first + 3 == third && are_four_combined(words, first)
                    || words[third].has_tag_starting_with("VER:MOD:") && is_pair_of_infinitives(words, first, second)
                {
                    return if_open(third, third);
                }
                if is_infinitive(&words[second]) && is_perfect(&words[first], &words[third]) {
                    return if_open(third, second);
                }
            }
            _ => {}
        }
        verbs.first().copied()
    }
}
