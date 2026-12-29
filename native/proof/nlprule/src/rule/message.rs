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
/// Dutch words which begin with an apostrophe
static ELISION: Lazy<Regex> = Lazy::new(|| Regex::new(r"‘(em|k|m|n|ne|nen|r|t)\b([^’]|$)".to_string()));
static DOUBLE: Lazy<Vec<Replacement>> =
    Lazy::new(|| all(&[(r#"([ (])""#, "$1<"), ("\"([\u{202f}\u{a0} !?,.;:)])", ">$1")]));
static GERMAN_ABBREVIATION: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b([a-zA-Z]\.)([a-zA-Z]\.)".to_string()));

/// The messages of the rules for all languages, for texts in German.
fn translate_to_german(message: &str) -> Option<String> {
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

/// The same for texts in French.
fn translate_to_french(message: &str) -> Option<String> {
    let french = match message {
        "This sentence does not start with an uppercase letter." => "Cette phrase ne commence pas par une majuscule.",
        "Possible spelling mistake found." => "Faute de frappe possible trouvée.",
        "Put a space after the comma." => "Insérez une espace après la virgule.",
        "Put a space after the comma, but not before the comma." => {
            "Insérez une espace après la virgule et non avant."
        }
        "Don't put a space before the full stop." => "Ne placez pas d'espace avant le point.",
        "Don't put a space after the opening parenthesis." => {
            "Ne placez pas d'espace après une parenthèse ouvrante."
        }
        "Don't put a space before the closing parenthesis." => {
            "Ne placez pas d'espace avant une parenthèse fermante."
        }
        "Don't put a space on both sides of a quote symbol." => "Ne placez pas des espaces autour des guillemets.",
        "Two consecutive commas" => "Deux virgules consécutives",
        "Two consecutive dots" => "Deux points consécutifs",
        "Possible typo: you repeated a whitespace" => "Faute de frappe possible : une espace est répétée",
        "Possible typo: you repeated a word" => "Faute de frappe possible : un mot est répété",
        "Add a space between sentences." => "Espace manquante entre les phrases",
        _ => {
            let symbol = message.strip_prefix("Unpaired symbol: ")?.strip_suffix(" seems to be missing")?;
            let symbol = symbol.trim_matches('\'');
            return Some(format!("Pas de correspondance fermante ou ouvrante pour le caractère « {} »", symbol));
        }
    };
    Some(french.to_string())
}

/// The same for texts in Spanish.
fn translate_to_spanish(message: &str) -> Option<String> {
    let spanish = match message.trim_end_matches('.') {
        "This sentence does not start with an uppercase letter" => "Esta frase no empieza con mayúscula.",
        "Possible spelling mistake found" => "Se ha encontrado un posible error ortográfico.",
        "Put a space after the comma" => "Deje un espacio después de coma.",
        "Put a space after the comma, but not before the comma" => {
            "Se deja un espacio después de coma y nunca antes del signo ortográfico."
        }
        "Don't put a space before the full stop" => "No se deja un espacio antes del punto.",
        "Don't put a space after the opening parenthesis" => {
            "No se deja un espacio después de un paréntesis izquierdo."
        }
        "Don't put a space before the closing parenthesis" => {
            "No se deja un espacio antes de un paréntesis derecho."
        }
        "Don't put a space on both sides of a quote symbol" => "No se deja un espacio a ambos lados de las comillas.",
        "Two consecutive commas" => "Dos comas consecutivas",
        "Two consecutive dots" => "Dos puntos consecutivos",
        "Possible typo: you repeated a whitespace" => "Posible error tipográfico: múltiples espacios en blanco",
        "Possible typo: you repeated a word" => "Posible error: repetición de una palabra",
        _ => {
            let symbol = message.strip_prefix("Unpaired symbol: '")?.strip_suffix("' seems to be missing")?;
            return Some(format!("Símbolo desparejado: Parece que falta un ‘{}’.", symbol));
        }
    };
    Some(spanish.to_string())
}

/// The same for texts in Italian. LanguageTool's own words are wrong about the spaces before a full stop and a closing
/// parenthesis, and about an opening one which is missing, and there are none about quotation marks.
fn translate_to_italian(message: &str) -> Option<String> {
    let italian = match message.trim_end_matches('.') {
        "This sentence does not start with an uppercase letter" => "Questa frase non inizia con una maiuscola.",
        "Possible spelling mistake found" => "Trovato un probabile errore di battitura.",
        "Put a space after the comma" => "Inserire uno spazio dopo la virgola.",
        "Put a space after the comma, but not before the comma" => "Inserire lo spazio dopo la virgola e non prima.",
        "Don't put a space before the full stop" => "Non inserire uno spazio prima del punto.",
        "Don't put a space after the opening parenthesis" => "Non inserire uno spazio dopo l'apertura di parentesi.",
        "Don't put a space before the closing parenthesis" => {
            "Non inserire uno spazio prima della chiusura di parentesi."
        }
        "Don't put a space on both sides of a quote symbol" => {
            "Non inserire uno spazio da entrambi i lati delle virgolette."
        }
        "Don't put a space before the colon" => "Non inserire uno spazio prima dei due punti.",
        "Don't put a space before the semicolon" => "Non inserire uno spazio prima del punto e virgola.",
        "Don't put a space before the percent sign" => "Non inserire uno spazio prima del segno di percentuale.",
        "Two consecutive commas" => "Due virgole consecutive",
        "Two consecutive dots" => "Due punti consecutivi",
        "Possible typo: you repeated a whitespace" => "Probabile errore: ripetizione di spazio",
        "Possible typo: you repeated a word" => "Possibile errore di battitura: parola ripetuta",
        _ => {
            let symbol = message.strip_prefix("Unpaired symbol: '")?.strip_suffix("' seems to be missing")?;
            return Some(format!("Segno senza il suo corrispondente: “{}” sembra mancare", symbol));
        }
    };
    Some(italian.to_string())
}

/// The same for texts in Dutch.
fn translate_to_dutch(message: &str) -> Option<String> {
    let dutch = match message.trim_end_matches('.') {
        "This sentence does not start with an uppercase letter" => "Deze zin begint niet met een hoofdletter",
        "Possible spelling mistake found" => "Er is een mogelijke spelfout gevonden.",
        "Put a space after the comma" => "Zet een spatie na de komma",
        "Put a space after the comma, but not before the comma" => "Zet een spatie na een komma, maar niet ervoor",
        "Don't put a space before the full stop" => "Zet geen spatie voor een punt",
        "Don't put a space after the opening parenthesis" => "Zet geen spatie na een haakje openen",
        "Don't put a space before the closing parenthesis" => "Zet geen spatie voor een haakje sluiten",
        "Don't put a space on both sides of a quote symbol" => {
            "Gebruik geen spatie aan beide zijden van een aanhalingsteken"
        }
        "Two consecutive commas" => "Twee opeenvolgende komma's",
        "Two consecutive dots" => "Twee of meer opeenvolgende punten; 1 of 3 is gebruikelijk.",
        "Possible typo: you repeated a whitespace" => "Te veel witruimte",
        "Possible typo: you repeated a word" => "Mogelijke typefout: herhaling van woord",
        "Add a space between sentences" => "Tussen twee zinnen hoort witruimte",
        _ => {
            let symbol = message.strip_prefix("Unpaired symbol: '")?.strip_suffix("' seems to be missing")?;
            return Some(format!("Niet-gecombineerd symbool: “{}” lijkt te ontbreken", symbol));
        }
    };
    Some(dutch.to_string())
}

/// The same for texts in Polish. LanguageTool has no Polish words about the spaces around a quotation mark.
fn translate_to_polish(message: &str) -> Option<String> {
    let polish = match message.trim_end_matches('.') {
        "This sentence does not start with an uppercase letter" => "To zdanie nie zaczyna się wielką literą",
        "Possible spelling mistake found" => "Wykryto prawdopodobny błąd pisowni",
        "Put a space after the comma" => "Po przecinku wstawiamy spację",
        "Put a space after the comma, but not before the comma" => "Spację wstawiamy po przecinku, nie przed przecinkiem",
        "Don't put a space before the full stop" => "Nie wstawiamy spacji przed kropką",
        "Don't put a space after the opening parenthesis" => "Nie wstawiamy spacji po nawiasie otwierającym",
        "Don't put a space before the closing parenthesis" => "Nie wstawiamy spacji przed nawiasem zamykającym",
        "Don't put a space on both sides of a quote symbol" => "Nie wstawiamy spacji po obu stronach cudzysłowu",
        "Two consecutive commas" => "Dwa przecinki",
        "Two consecutive dots" => "Dwie kropki",
        "Possible typo: you repeated a whitespace" => "Prawdopodobna literówka: wiele spacji z rzędu",
        "Possible typo: you repeated a word" => "Prawdopodobna literówka: powtórzony wyraz",
        "Add a space between sentences" => "Brak spacji między zdaniami",
        _ => {
            let symbol = message.strip_prefix("Unpaired symbol: '")?.strip_suffix("' seems to be missing")?;
            return Some(format!("Brak niesparowanego symbolu: „{}”", symbol));
        }
    };
    Some(polish.to_string())
}

/// The apostrophes of short words, also in the corrections and before a quotation mark
static FRENCH_APOSTROPHES: Lazy<Vec<Replacement>> = Lazy::new(|| {
    let words = r"\b([cjnmtsldCJNMTSLD]|(?:qu|jusqu|lorsqu|puisqu|quoiqu|Qu|Jusqu|Lorsqu|Puisqu|Quoiqu|QU|JUSQU|LORSQU|PUISQU|QUOIQU))";
    all(&[
        (&format!("{}'", words), "$1’"),
        (&format!("{}’\"", words), "$1’«"),
        (&format!("{}’'", words), "$1’‘"),
    ])
});

/// The spaces of French punctuation, which do not break: narrow ones before ";", "!" and "?".
fn space_like_french(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 8);
    let is_space = |char: char| matches!(char, ' ' | '\u{a0}' | '\u{202f}');
    let mut after_opening = false;
    for char in text.chars() {
        let space = match char {
            ';' | '!' | '?' => Some('\u{202f}'),
            ':' | '»' => Some('\u{a0}'),
            _ => None,
        };
        if let Some(space) = space {
            out.truncate(out.trim_end_matches(is_space).len());
            out.push(space);
        } else if after_opening {
            out.push('\u{a0}');
            if is_space(char) {
                after_opening = false;
                continue;
            }
        }
        out.push(char);
        after_opening = char == '«';
    }
    out
}

/// The message as it is shown.
pub(crate) fn finish(message: &str, language: Option<&str>) -> String {
    let translated = match language {
        Some("de") => translate_to_german(message),
        Some("fr") => translate_to_french(message),
        Some("es") => translate_to_spanish(message),
        Some("it") => translate_to_italian(message),
        Some("nl") => translate_to_dutch(message),
        Some("pl") => translate_to_polish(message),
        _ => None,
    };
    let message = translated.as_deref().unwrap_or(message);
    let is_french = language == Some("fr");
    let has_corrections = message.contains(START);
    if !is_french && !has_corrections && !message.contains(|char| matches!(char, '\'' | '"' | '.')) {
        return message.to_string();
    }
    let marks = match language {
        Some("de") => Marks { double: ("„", "“"), single: ("‚", "‘") },
        Some("en") | Some("it") | Some("nl") => Marks { double: ("“", "”"), single: ("‘", "’") },
        Some("pl") => Marks { double: ("„", "”"), single: ("‚", "’") },
        Some("fr") | Some("es") => Marks { double: ("«", "»"), single: ("‘", "’") },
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
    if language == Some("nl") {
        text = ELISION.replace_all(&text, "’$1$2");
    }
    if language == Some("de") {
        for _ in 0..2 {
            text = GERMAN_ABBREVIATION.replace_all(&text, "$1\u{a0}$2");
        }
    }
    if is_french {
        for (regex, replacement) in FRENCH_APOSTROPHES.iter() {
            text = regex.replace_all(&text, replacement);
        }
        text = space_like_french(&text);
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
        assert_eq!(finish("\u{E000}a\u{E001}?", Some("sv")), "“a”?");
        assert_eq!(finish("Two consecutive commas", Some("nl")), "Twee opeenvolgende komma’s");
        assert_eq!(finish("Bedoelt u \u{E000}is 't\u{E001}, 'het' of 'n?", Some("nl")), "Bedoelt u “is 't”, ‘het’ of ’n?");
        assert_eq!(finish("Czy chodziło o \u{E000}mniej\u{E001}?", Some("pl")), "Czy chodziło o „mniej”?");
        let french = |text: &str| finish(text, Some("fr")).replace('\u{a0}', "~").replace('\u{202f}', "|");
        assert_eq!(french("Voulez-vous écrire \u{E000}sa\u{E001} ? L'« a » d'\"eau\"; non!"), "Voulez-vous écrire «~sa~»|? L’«~a~» d’«~eau~»|; non|!");
        assert_eq!(french("Après \"n'\", écrivez \u{E000}s'il\u{E001}."), "Après «~n’~», écrivez «~s’il~».");
        assert_eq!(french("Possible spelling mistake found."), "Faute de frappe possible trouvée.");
        let spanish = |text: &str| finish(text, Some("es"));
        assert_eq!(spanish("¿Quería decir \u{E000}a ver\u{E001} ('mirar')?"), "¿Quería decir «a ver» (‘mirar’)?");
        assert_eq!(spanish("Unpaired symbol: '\"' seems to be missing"), "Símbolo desparejado: Parece que falta un ‘\"’.");
        let italian = |text: &str| finish(text, Some("it"));
        assert_eq!(italian("L'uso della 'd': \u{E000}e io\u{E001}."), "L’uso della ‘d’: “e io”.");
        assert_eq!(italian("Possible typo: you repeated a word."), "Possibile errore di battitura: parola ripetuta");
        assert_eq!(
            italian("Unpaired symbol: '(' seems to be missing"),
            "Segno senza il suo corrispondente: “(” sembra mancare"
        );
        let unpaired = "Unpaired symbol: ')' seems to be missing";
        assert_eq!(finish(unpaired, Some("de")), "Zeichen ohne sein Gegenstück: ‚)‘ scheint zu fehlen");
    }
}
