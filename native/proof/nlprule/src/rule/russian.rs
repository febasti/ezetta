//! Rules of Russian which LanguageTool implements in Java, a port of `org.languagetool.rules.ru` (LGPL 2.1 or later).

use crate::types::*;

/// `RussianVerbConjugationRule`: "он идут"
pub(crate) fn verb_conjugation(sentence: &Sentence) -> Vec<Suggestion> {
    let tokens = sentence.tokens();
    let text = |index: usize| tokens.get(index).map_or("", |token| token.word().as_str());
    let mut matches = Vec::new();

    for i in 0..tokens.len().saturating_sub(1) {
        let pronoun: Vec<&str> = first_tag(&tokens[i]).split(':').collect();
        let (pronoun_number, pronoun_person) = match pronoun[..] {
            ["PNN", number, "Nom", person] => (number, person),
            _ => continue,
        };
        let is_exception = (i > 0 && text(i - 1) == "и")
            || (text(i + 1) == "может" && text(i + 2) == "быть")
            || text(i + 1) == "целую";
        if is_exception {
            continue;
        }
        let verb: Vec<&str> = first_tag(&tokens[i + 1]).split(':').collect();
        let is_wrong = match verb[..] {
            ["VB", "Fut", _, _, number, person] | ["VB", "Real", _, _, number, person] => {
                person != pronoun_person
                    || match pronoun_number {
                        "Masc" | "Fem" | "Neut" => number == "PL",
                        _ => number != pronoun_number,
                    }
            }
            ["VB", "Past", _, _, number] => match pronoun_number {
                "Sin" => matches!(number, "PL" | "Neut"),
                _ => number != pronoun_number,
            },
            _ => false,
        };
        if is_wrong {
            let message = "Неверное спряжение глагола или неверное местоимение".to_string();
            let span = Span::from_positions(tokens[i].span().start(), tokens[i + 1].span().end());
            matches.push(Suggestion::new("RU_VERB_CONJUGATION".to_string(), message, span, Vec::new()));
        }
    }
    matches
}

/// The rule only looks at the first reading
fn first_tag<'t>(token: &'t Token<'t>) -> &'t str {
    let mut tags = token.word().tags().iter().map(|reading| reading.pos().as_str());
    tags.find(|tag| !tag.is_empty()).unwrap_or("")
}
