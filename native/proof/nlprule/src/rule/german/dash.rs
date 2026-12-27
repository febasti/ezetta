//! DE_DASH: a space after the hyphen of a compound, like "Diäten- Erhöhung".

use super::{starts_uppercase, Word};
use crate::types::*;

pub(super) fn apply(words: &[Word]) -> Vec<Suggestion> {
    let mut suggestions = Vec::new();
    for pair in words.windows(2) {
        let (first, second) = (&pair[0], &pair[1]);
        let is_match = first.text.ends_with('-')
            && first.text != "-"
            && !first.text.contains("--")
            && !first.text.contains("–-")
            && starts_uppercase(&second.text)
            && !["UND", "ODER", "BZW"].contains(&second.text.as_str());
        if !is_match {
            continue;
        }
        let mut replacements = vec![format!("{}{}", first.text, second.text)];
        if first.text.matches('-').count() + second.text.matches('-').count() <= 1 {
            replacements.push(format!("{}, {}", first.text, second.text));
        }
        suggestions.push(Suggestion::new(
            "DE_DASH".to_string(),
            "Möglicherweise fehlt ein 'und' oder ein Komma, oder es wurde nach dem Wort ein überflüssiges Leerzeichen \
             eingefügt. Eventuell haben Sie auch versehentlich einen Bindestrich statt eines Punktes eingefügt."
                .to_string(),
            Span::from_positions(first.span.start(), second.span.end()),
            replacements,
        ));
    }
    suggestions
}
