//! Lists the texts which a simple regex matches.

use std::iter::Peekable;
use std::str::Chars;

/// Regexes which match more texts are not listed.
const MAX_TEXTS: usize = 200;

/// The texts which a regex for full matches (`^(?:...)$`) can match, in lowercase. There can be some more texts than
/// the regex matches, but never less. `None` if there are too many or if the regex is too complex to tell.
pub fn matching_texts(regex: &str) -> Option<Vec<String>> {
    let inner = regex.strip_prefix("^(?:")?.strip_suffix(")$")?;
    let mut chars = inner.chars().peekable();
    let mut texts = alternatives(&mut chars)?;
    if chars.next().is_some() {
        return None;
    }
    texts.sort_unstable();
    texts.dedup();
    Some(texts)
}

fn alternatives(chars: &mut Peekable<Chars>) -> Option<Vec<String>> {
    let mut texts = sequence(chars)?;
    while chars.peek() == Some(&'|') {
        chars.next();
        texts.extend(sequence(chars)?);
        if texts.len() > MAX_TEXTS {
            return None;
        }
    }
    Some(texts)
}

fn sequence(chars: &mut Peekable<Chars>) -> Option<Vec<String>> {
    let mut texts = vec![String::new()];
    while let Some(&next) = chars.peek() {
        if next == '|' || next == ')' {
            break;
        }
        chars.next();
        let mut parts = match next {
            '(' => {
                if chars.peek() == Some(&'?') {
                    chars.next();
                    if chars.next() != Some(':') {
                        return None;
                    }
                }
                let parts = alternatives(chars)?;
                if chars.next() != Some(')') {
                    return None;
                }
                parts
            }
            '[' => class(chars)?,
            '\\' => vec![chars.next().filter(|c| !c.is_alphanumeric())?.to_string()],
            '.' | '^' | '$' | '*' | '+' | '?' | '{' | '}' | ']' => return None,
            _ => vec![next.to_lowercase().collect()],
        };
        match chars.peek() {
            Some('?') => {
                chars.next();
                // a possessive or lazy quantifier does not change what a full match can be
                if matches!(chars.peek(), Some('?') | Some('+')) {
                    chars.next();
                }
                parts.push(String::new());
            }
            Some('*') | Some('+') | Some('{') => return None,
            _ => {}
        }
        parts.sort_unstable();
        parts.dedup();
        if texts.len() * parts.len() > MAX_TEXTS {
            return None;
        }
        texts = texts
            .iter()
            .flat_map(|text| parts.iter().map(move |part| format!("{}{}", text, part)))
            .collect();
    }
    Some(texts)
}

fn class(chars: &mut Peekable<Chars>) -> Option<Vec<String>> {
    let mut parts = Vec::new();
    if chars.peek() == Some(&'^') {
        return None;
    }
    loop {
        match chars.next()? {
            ']' if !parts.is_empty() => return Some(parts),
            '[' | ']' | '&' => return None,
            '\\' => parts.push(chars.next().filter(|c| !c.is_alphanumeric())?.to_string()),
            // at the end it is only a hyphen
            '-' if !parts.is_empty() && chars.peek() != Some(&']') => return None,
            other => parts.push(other.to_lowercase().collect()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::matching_texts;

    fn texts(regex: &str) -> Option<String> {
        matching_texts(&format!("^(?:{})$", regex)).map(|texts| texts.join(","))
    }

    #[test]
    fn finite() {
        assert_eq!(texts("Haus|Hof").unwrap(), "haus,hof");
        assert_eq!(texts("[hH][aA]us").unwrap(), "haus");
        assert_eq!(texts("eine[rs]?|a\\.b").unwrap(), "a.b,eine,einer,eines");
        assert_eq!(texts("(?:vor|nach)(her)?").unwrap(), "nach,nachher,vor,vorher");
        assert_eq!(texts("a[b-]c").unwrap(), "a-c,abc");
        assert_eq!(texts("a|").unwrap(), ",a");
    }

    #[test]
    fn not_finite() {
        for regex in [
            "a.", "a+", "a*", "a{2}", "[a-z]", "[^a]", "\\d", "(?!a)b", "(?i)a", "^a", "(a", "a)", "[a&&b]",
        ] {
            assert_eq!(texts(regex), None, "{}", regex);
        }
    }
}
