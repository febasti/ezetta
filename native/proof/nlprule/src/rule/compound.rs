//! German compound words, like "Buchführungsmethode". Their number is unlimited, so they are not in the vocabulary, but
//! checked by their parts, with the flags for compounds of the hunspell dictionary.

/// The part can be the start of a compound.
pub(crate) const START: u8 = 1;
/// The part can be between other parts.
pub(crate) const MIDDLE: u8 = 2;

/// Shorter parts than this are never tried.
const MIN_PART_LENGTH: usize = 2;

/// All pairs of start and rest of a word which are long enough.
fn splits(word: &str) -> impl Iterator<Item = (&str, &str)> {
    word.char_indices()
        .skip(MIN_PART_LENGTH)
        .map(move |(index, _)| word.split_at(index))
        .filter(|(_, rest)| rest.chars().count() >= MIN_PART_LENGTH)
}

/// Whether the lowercased word consists of a start, any number of middle parts, and a last part.
///
/// # Arguments
/// * `flags`: The flags of a lowercased part, `0` if it is no part.
/// * `is_last`: Whether a lowercased word can be the last part.
pub(crate) fn is_compound(word: &str, flags: impl Fn(&str) -> u8, is_last: impl Fn(&str) -> bool) -> bool {
    splits(word).any(|(start, rest)| flags(start) & START != 0 && is_rest(rest, &flags, &is_last))
}

/// Whether the word is a last part, or consists of middle parts and a last part.
fn is_rest(word: &str, flags: &impl Fn(&str) -> u8, is_last: &impl Fn(&str) -> bool) -> bool {
    is_last(word)
        || splits(word).any(|(start, rest)| flags(start) & MIDDLE != 0 && is_rest(rest, flags, is_last))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compounds() {
        let flags = |part: &str| match part {
            "buch" | "haus" => START | MIDDLE,
            "führungs" => MIDDLE,
            _ => 0,
        };
        let is_last = |part: &str| ["methode", "tür", "haus"].contains(&part);
        for word in ["buchführungsmethode", "haustür", "buchhaus", "hausbuchhaus"].iter() {
            assert!(is_compound(word, flags, is_last), "{}", word);
        }
        for word in ["haus", "führungsmethode", "türhaus", "haustürx", "hausbuch"].iter() {
            assert!(!is_compound(word, flags, is_last), "{}", word);
        }
    }
}
