//! The last step of a message: quotation marks around the corrections in it, and typographic marks everywhere else.
//!
//! The logic is a port of `Language.toAdvancedTypography` in LanguageTool (LGPL 2.1 or later).

use crate::utils::regex::Regex;
use once_cell::sync::Lazy;

/// Stand around a correction in a message until [finish]
pub(crate) const START: char = '\u{E000}';
pub(crate) const END: char = '\u{E001}';

struct Marks {
    double: (&'static str, &'static str),
    single: (&'static str, &'static str),
}

static CORRECTION: Lazy<Regex> = Lazy::new(|| Regex::new(format!("{}(.+?){}", START, END)));

type Replacement = (Regex, &'static str);

fn all(list: &[(&str, &'static str)]) -> Vec<Replacement> {
    list.iter().map(|(pattern, replacement)| (Regex::new(pattern.to_string()), *replacement)).collect()
}

/// Before the quotation marks at the start and the end of the message
static SPACES_AND_APOSTROPHES: Lazy<Vec<Replacement>> = Lazy::new(|| {
    all(&[
        (r"\b([a-zA-Z]\.) ([a-zA-Z]\.)", "$1\u{a0}$2"),
        (r"\b([a-zA-Z]\.) ", "$1\u{a0}"),
        (r"([\p{L}\d-])'([\p{L}«])", "$1’$2"),
    ])
});
/// "<" and ">" stand for the single marks of the language
static SINGLE: Lazy<Vec<Replacement>> = Lazy::new(|| {
    all(&[
        (" '(.)'", " <$1>"),
        ("([\u{202f}\u{a0} «\"(])'", "$1<"),
        ("'([\u{202f}\u{a0} !?,.;:\")])", ">$1"),
    ])
});
static GENITIVE: Lazy<Regex> = Lazy::new(|| Regex::new(r"‘s\b([^’])".to_string()));
static DOUBLE: Lazy<Vec<Replacement>> =
    Lazy::new(|| all(&[(r#"([ (])""#, "$1<"), ("\"([\u{202f}\u{a0} !?,.;:)])", ">$1")]));
static GERMAN_ABBREVIATION: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b([a-zA-Z]\.)([a-zA-Z]\.)".to_string()));

/// The messages of the rules for all languages, for texts in German.
fn translate(message: &str) -> Option<String> {
    let german = match message {
        "This sentence does not start with an uppercase letter." => {
            "Dieser Satz fängt nicht mit einem großgeschriebenen Wort an."
        }
        "Put a space after the comma." => "Hinter einem Komma sollte ein Leerzeichen stehen.",
        "Put a space after the comma, but not before the comma." => {
            "Nur hinter einem Komma steht ein Leerzeichen, aber nicht davor."
        }
        "Don't put a space before the full stop." => "Vor dem Punkt sollte kein Leerzeichen stehen.",
        "Don't put a space after the opening parenthesis." => {
            "Hinter einer öffnenden Klammer wird kein Leerzeichen eingefügt."
        }
        "Don't put a space before the closing parenthesis." => {
            "Vor einer schließenden Klammer wird kein Leerzeichen eingefügt."
        }
        "Don't put a space on both sides of a quote symbol." => {
            "Ein Leerzeichen sollte nicht auf beiden Seiten eines Anführungszeichens stehen."
        }
        "Two consecutive commas" => "Zwei aufeinanderfolgende Kommas",
        "Two consecutive dots" => {
            "Zwei aufeinander folgende Punkte. Auch wenn ein Satz mit einer Abkürzung endet, endet er nur mit einem Punkt \
             (§103 Regelwerk)."
        }
        "Possible typo: you repeated a whitespace" => "Möglicher Tippfehler: mehr als ein Leerzeichen hintereinander",
        "Add a space between sentences." => "Fügen Sie zwischen Sätzen ein Leerzeichen ein.",
        _ => {
            let symbol = message.strip_prefix("Unpaired symbol: ")?.strip_suffix(" seems to be missing")?;
            return Some(format!("Zeichen ohne sein Gegenstück: {} scheint zu fehlen", symbol));
        }
    };
    Some(german.to_string())
}

/// The message as it is shown.
pub(crate) fn finish(message: &str, language: Option<&str>) -> String {
    let translated = translate(message).filter(|_| language == Some("de"));
    let message = translated.as_deref().unwrap_or(message);
    let has_corrections = message.contains(START);
    if !has_corrections && !message.contains(|char| matches!(char, '\'' | '"' | '.')) {
        return message.to_string();
    }
    let marks = match language {
        Some("de") => Marks { double: ("„", "“"), single: ("‚", "‘") },
        Some("en") => Marks { double: ("“", "”"), single: ("‘", "’") },
        _ => return message.replace(START, "“").replace(END, "”"),
    };
    let mut text = message.to_string();
    let mut corrections = Vec::new();
    while let Some(captures) = Some(text.clone()).filter(|_| has_corrections).and_then(|text| {
        CORRECTION.captures(&text).map(|captures| {
            let whole = captures.get(0).unwrap();
            (whole.start(), whole.end(), captures.get(1).unwrap().as_str().to_string())
        })
    }) {
        text.replace_range(captures.0..captures.1, &format!("\\{}", corrections.len()));
        corrections.push(captures.2);
    }
    text = text.replace("...", "…");
    for (regex, replacement) in SPACES_AND_APOSTROPHES.iter() {
        text = regex.replace_all(&text, replacement);
    }
    let quote = |mut text: String, mark: char, (opening, closing): (&str, &str), rules: &[Replacement]| {
        if text.starts_with(mark) {
            text.replace_range(..1, opening);
        }
        if text.ends_with(mark) {
            text.truncate(text.len() - 1);
            text.push_str(closing);
        }
        for (regex, replacement) in rules {
            text = regex.replace_all(&text, &replacement.replace('<', opening).replace('>', closing));
        }
        text
    };
    if text.contains('\'') {
        text = quote(text, '\'', marks.single, &SINGLE);
        text = GENITIVE.replace_all(&text, "’s$1");
    }
    if text.contains('"') {
        text = quote(text, '"', marks.double, &DOUBLE);
    }
    for (i, correction) in corrections.iter().enumerate() {
        text = text.replacen(&format!("\\{}", i), &format!("{}{}{}", marks.double.0, correction, marks.double.1), 1);
    }
    text = text.replace(START, marks.double.0).replace(END, marks.double.1);
    if language == Some("de") {
        for _ in 0..2 {
            text = GERMAN_ABBREVIATION.replace_all(&text, "$1\u{a0}$2");
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marks() {
        let english = |text: &str| finish(text, Some("en"));
        assert_eq!(english("Use \u{E000}it's\u{E001} here."), "Use “it's” here.");
        assert_eq!(english("Don't write 'so', but \"this\" ..."), "Don’t write ‘so’, but “this” …");
        assert_eq!(finish("Meinten Sie \u{E000}das\u{E001}, z.B. 'dass'?", Some("de")), "Meinten Sie „das“, z.\u{a0}B.\u{a0}‚dass‘?");
        assert_eq!(finish("\u{E000}a\u{E001}?", Some("nl")), "“a”?");
        let unpaired = "Unpaired symbol: ')' seems to be missing";
        assert_eq!(finish(unpaired, Some("de")), "Zeichen ohne sein Gegenstück: ‚)‘ scheint zu fehlen");
    }
}
