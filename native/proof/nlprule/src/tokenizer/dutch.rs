//! Dutch words with accents for emphasis, like "één" or "hélemaal". Port of LanguageTool's `DutchTagger` (LGPL 2.1 or
//! later).

const VOWELS: &str = "aeiou";
const ACCENTED: &str = "áéíóú";

fn without_accent(char: char) -> char {
    let index = ACCENTED.chars().position(|accented| accented == char);
    index.and_then(|index| VOWELS.chars().nth(index)).unwrap_or(char)
}

/// Pairs of vowels which both can have an accent. Of "ie" and the like, some have it only on the first letter.
const PAIRS: &[&str] =
    &["áá", "áé", "áí", "áú", "éé", "éí", "éú", "íé", "óé", "óí", "óó", "óú", "úí", "úú", "íj"];

/// The word with the apostrophe which the dictionaries have (`fsa.dict.input-conversion`). `None` if it has no other one.
pub(crate) fn with_plain_apostrophe(word: &str) -> Option<String> {
    let is_apostrophe = |char| matches!(char, '`' | '’' | '‘' | '´');
    Some(word).filter(|word| word.contains(is_apostrophe)).map(|word| word.replace(is_apostrophe, "'"))
}

/// Removes accents which only show emphasis, and hyphens between the parts of a compound if the last part is a word.
/// Returns `None` if there are none.
pub(crate) fn without_emphasis(word: &str, is_word: impl Fn(&str) -> bool) -> Option<String> {
    if !word.contains(|char| char == '-' || ACCENTED.contains(char)) {
        return None;
    }
    let mut chars: Vec<char> = word.chars().collect();
    for i in 1..chars.len() {
        let pair: String = chars[i - 1..=i].iter().collect();
        if PAIRS.contains(&pair.as_str()) {
            chars[i - 1] = without_accent(chars[i - 1]);
            chars[i] = without_accent(chars[i]);
        }
    }
    let is_vowel = |char: Option<&char>| char.map_or(false, |char| VOWELS.contains(*char));
    for i in 0..chars.len() {
        if ACCENTED.contains(chars[i]) && !(i > 0 && is_vowel(chars.get(i - 1))) && !is_vowel(chars.get(i + 1)) {
            chars[i] = without_accent(chars[i]);
        }
    }
    let mut result: String = chars.iter().collect();
    let last_part = result.rsplit_once('-').map(|(_, last)| last);
    if last_part.map_or(true, |last| !is_word(last)) {
        return Some(result).filter(|result| result != word);
    }
    // a hyphen between lowercase letters
    let hyphens: Vec<usize> = (1..chars.len().saturating_sub(1))
        .filter(|i| {
            chars[*i] == '-' && chars[*i - 1].is_ascii_lowercase() && chars[*i + 1].is_ascii_lowercase()
        })
        .collect();
    if !hyphens.is_empty() {
        let kept = chars.iter().enumerate().filter(|(i, _)| !hyphens.contains(i));
        result = kept.map(|(_, char)| *char).collect();
    }
    Some(result).filter(|result| result != word)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emphasis() {
        for (word, plain) in [("één", "een"), ("dít", "dit"), ("vóór", "voor"), ("zíjn", "zijn"), ("hélemaal", "helemaal")] {
            assert_eq!(without_emphasis(word, |_| false).as_deref(), Some(plain));
        }
        assert_eq!(without_emphasis("een", |_| true), None);
        assert_eq!(without_emphasis("ideeën", |_| true), None);
        assert_eq!(without_emphasis("video-opname", |part| part == "opname").as_deref(), Some("videoopname"));
        assert_eq!(without_emphasis("video-xyz", |part| part == "opname"), None);
    }
}
