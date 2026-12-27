//! Rules about punctuation, whitespace and repeated words which many languages share.
//! Ports of the Java rules of [LanguageTool](https://languagetool.org) (LGPL 2.1 or later). Languages which are not in
//! [Config::of] still use the older versions in `builtins`.

use crate::types::*;
use crate::utils::regex::Regex;
use once_cell::sync::Lazy;

/// Which of the rules a language has, see `getRelevantRules` of its class
struct Config {
    /// `CommaWhitespaceRule`, and whether it checks the space around quotes
    comma_whitespace: Option<bool>,
    /// The subclasses of `CommaWhitespaceRule` for other characters than the comma: their IDs and characters
    other_commas: &'static [(&'static str, &'static str)],
    double_punctuation: bool,
    /// `MultipleWhitespaceRule`
    multiple_whitespace: bool,
    word_repeat: bool,
    /// `GenericUnpairedBracketsRule`: its ID and the pairs
    brackets: Option<(&'static str, &'static [(&'static str, &'static str)])>,
    french_whitespace: bool,
    /// `SentenceWhitespaceRule`
    sentence_whitespace: bool,
    /// `WhitespaceBeforePunctuationRule`
    whitespace_before_punctuation: bool,
    /// `QuestionMarkRule` of Spanish
    inverted_marks: bool,
    /// `GenericUnpairedQuotesRule`: its ID and the pairs
    quotes: Option<(&'static str, &'static [(&'static str, &'static str)])>,
    /// `DuUpperLowerCaseRule` of German
    german_pronouns: bool,
    /// `AvsAnRule` of English
    english_articles: bool,
}

const IBERIAN_BRACKETS: &[(&str, &str)] =
    &[("[", "]"), ("(", ")"), ("{", "}"), ("“", "”"), ("«", "»"), ("\"", "\""), ("'", "'"), ("‘", "’")];

const DEFAULT_BRACKETS: &[(&str, &str)] = &[("[", "]"), ("(", ")"), ("{", "}"), ("\"", "\""), ("'", "'")];

impl Config {
    fn of(language: &str) -> Option<Self> {
        let config = Config {
            comma_whitespace: Some(true),
            other_commas: &[],
            double_punctuation: true,
            multiple_whitespace: true,
            word_repeat: false,
            brackets: None,
            french_whitespace: false,
            sentence_whitespace: true,
            whitespace_before_punctuation: false,
            inverted_marks: false,
            quotes: None,
            german_pronouns: false,
            english_articles: false,
        };
        Some(match language {
            "fr" => Config {
                comma_whitespace: Some(false),
                brackets: Some(("UNPAIRED_BRACKETS", &[("[", "]"), ("(", ")"), ("{", "}")])),
                french_whitespace: true,
                ..config
            },
            "pl" => Config {
                double_punctuation: false,
                word_repeat: true,
                brackets: Some((
                    "PL_UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("„", "”"), ("»", "«"), ("\"", "\"")],
                )),
                ..config
            },
            "br" => config,
            "en" => Config {
                word_repeat: true,
                brackets: Some(("EN_UNPAIRED_BRACKETS", &[("[", "]"), ("(", ")"), ("{", "}")])),
                quotes: Some(("EN_UNPAIRED_QUOTES", &[("“", "”"), ("\"", "\""), ("'", "'"), ("‘", "’")])),
                english_articles: true,
                ..config
            },
            // the rule for repeated words is in `german`
            "de" => Config {
                brackets: Some(("UNPAIRED_BRACKETS", &[("[", "]"), ("(", ")"), ("{", "}")])),
                quotes: Some((
                    "DE_UNPAIRED_QUOTES",
                    &[
                        ("„", "“"), ("»", "«"), ("«", "»"), ("\"", "\""), ("'", "'"), ("‚", "‘"), ("›", "‹"), ("‹", "›"),
                    ],
                )),
                german_pronouns: true,
                ..config
            },
            "nl" => Config {
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("“", "”"), ("‹", "›"), ("„", "”"), ("\"", "\"")],
                )),
                ..config
            },
            "da" => Config {
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("\"", "\""), ("”", "”")],
                )),
                sentence_whitespace: false,
                ..config
            },
            "sv" => Config { word_repeat: true, brackets: Some(("UNPAIRED_BRACKETS", DEFAULT_BRACKETS)), ..config },
            "tl" => Config {
                brackets: Some(("UNPAIRED_BRACKETS", DEFAULT_BRACKETS)),
                sentence_whitespace: false,
                ..config
            },
            "crh" => config,
            "eo" => Config {
                word_repeat: true,
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("\"", "\""), ("'", "'")],
                )),
                ..config
            },
            "ga" => Config {
                word_repeat: true,
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("\"", "\""), ("“", "”")],
                )),
                ..config
            },
            "pt" => Config {
                word_repeat: true,
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("\"", "\""), ("“", "”")],
                )),
                ..config
            },
            "es" => Config {
                word_repeat: true,
                brackets: Some(("ES_UNPAIRED_BRACKETS", IBERIAN_BRACKETS)),
                sentence_whitespace: false,
                inverted_marks: true,
                ..config
            },
            "ca" => Config {
                word_repeat: true,
                brackets: Some(("UNPAIRED_BRACKETS", IBERIAN_BRACKETS)),
                ..config
            },
            "gl" => Config {
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[
                        ("[", "]"), ("(", ")"), ("{", "}"), ("“", "”"), ("«", "»"), ("»", "«"), ("‘", "’"),
                        ("\"", "\""), ("'", "'"),
                    ],
                )),
                ..config
            },
            "it" => Config {
                word_repeat: true,
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("»", "«"), ("«", "»")],
                )),
                sentence_whitespace: false,
                whitespace_before_punctuation: true,
                ..config
            },
            "ro" => Config {
                word_repeat: true,
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("„", "”"), ("«", "»"), ("»", "«")],
                )),
                sentence_whitespace: false,
                ..config
            },
            "ast" => Config {
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("\"", "\""), ("'", "'")],
                )),
                sentence_whitespace: false,
                ..config
            },
            "be" => config,
            "ru" => Config {
                double_punctuation: false,
                word_repeat: true,
                brackets: Some((
                    "RU_UNPAIRED_BRACKETS",
                    &[("(", ")"), ("{", "}"), ("„", "“"), ("\"", "\""), ("'", "'"), ("“", "”")],
                )),
                ..config
            },
            "uk" => Config {
                double_punctuation: false,
                sentence_whitespace: false,
                word_repeat: true,
                ..config
            },
            "sk" => Config {
                sentence_whitespace: false,
                word_repeat: true,
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("„", "“"), ("»", "«"), ("«", "»"), ("\"", "\"")],
                )),
                ..config
            },
            "sl" => Config {
                sentence_whitespace: false,
                word_repeat: true,
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("„", "”"), ("»", "«"), ("«", "»"), ("\"", "\"")],
                )),
                ..config
            },
            "sr" => Config {
                word_repeat: true,
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("„", "”"), ("„", "“"), ("\"", "\"")],
                )),
                ..config
            },
            "lt" => Config {
                sentence_whitespace: false,
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("\"", "\""), ("'", "'")],
                )),
                ..config
            },
            "el" => Config {
                sentence_whitespace: false,
                word_repeat: true,
                brackets: Some((
                    "EL_UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("“", "”"), ("\"", "\""), ("«", "»")],
                )),
                ..config
            },
            "ar" => Config {
                other_commas: &[
                    ("ARABIC_COMMA_PARENTHESIS_WHITESPACE", "،"), ("ARABIC_QM_WHITESPACE", "؟"),
                    ("ARABIC_SC_WHITESPACE", "؛"),
                ],
                word_repeat: true,
                brackets: Some((
                    "UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("«", "»"), ("﴾", "﴿"), ("\"", "\""), ("'", "'")],
                )),
                ..config
            },
            "km" => Config {
                comma_whitespace: None,
                double_punctuation: false,
                multiple_whitespace: false,
                word_repeat: true,
                brackets: Some((
                    "KM_UNPAIRED_BRACKETS",
                    &[("[", "]"), ("(", ")"), ("{", "}"), ("“", "”"), ("\"", "\""), ("'", "'"), ("«", "»")],
                )),
                sentence_whitespace: false,
                ..config
            },
            _ => return None,
        })
    }
}

/// Whether the rules of this module are used for the language
pub(crate) fn is_supported(language: Option<&str>) -> bool {
    language.map_or(false, |language| Config::of(language).is_some())
}

/// The IDs of the rules of a language
pub(crate) fn ids(language: Option<&str>) -> Vec<&'static str> {
    let config = match language.and_then(Config::of) {
        Some(config) => config,
        None => return Vec::new(),
    };
    let rules = [
        (config.multiple_whitespace, "WHITESPACE_RULE"),
        (config.sentence_whitespace, sentence_whitespace_id(language)),
        (config.comma_whitespace.is_some(), "COMMA_PARENTHESIS_WHITESPACE"),
        (config.double_punctuation, double_punctuation_id(language)),
        (config.word_repeat, crate::builtins::repeat_rule_id(language)),
        (config.french_whitespace, "FRENCH_WHITESPACE"),
        (config.whitespace_before_punctuation, "WHITESPACE_PUNCTUATION"),
        (config.inverted_marks, "ES_QUESTION_MARK"),
        (config.german_pronouns, "DE_DU_UPPER_LOWER"),
        (config.english_articles, "EN_A_VS_AN"),
    ];
    let mut ids: Vec<_> = rules.iter().filter(|(is_used, _)| *is_used).map(|(_, id)| *id).collect();
    ids.extend(config.other_commas.iter().map(|(id, _)| *id));
    ids.extend(config.brackets.map(|(id, _)| id));
    ids.extend(config.quotes.map(|(id, _)| id));
    ids
}

fn sentence_whitespace_id(language: Option<&str>) -> &'static str {
    match language {
        Some("de") => "DE_SENTENCE_WHITESPACE",
        _ => "SENTENCE_WHITESPACE",
    }
}

fn double_punctuation_id(language: Option<&str>) -> &'static str {
    match language {
        Some("de") => "DE_DOUBLE_PUNCTUATION",
        Some("ar") => "ARABIC_DOUBLE_PUNCTUATION",
        _ => "DOUBLE_PUNCTUATION",
    }
}

/// A word or a single whitespace character
pub(super) struct Part<'t> {
    pub(super) text: &'t str,
    pub(super) start: Position,
    pub(super) end: Position,
    is_whitespace: bool,
    /// `None` for whitespace
    pub(super) token: Option<&'t Token<'t>>,
}

impl Part<'_> {
    fn is_immunized(&self) -> bool {
        self.token.map_or(false, has_immunity)
    }
}

fn has_immunity(token: &Token) -> bool {
    token.chunks().iter().any(|chunk| chunk == "_immunized")
}

/// The words and the whitespace of a sentence, like `getTokens` of LanguageTool
fn parts<'t>(sentence: &'t Sentence<'t>) -> Vec<Part<'t>> {
    let mut parts = Vec::new();
    let mut tokens = sentence.iter().peekable();
    let mut position = sentence.span().start();
    let text = sentence.text();
    let offset = position.byte;

    while position.byte - offset < text.len() {
        let index = position.byte - offset;
        if tokens.peek().map_or(false, |token| token.span().byte().start <= position.byte) {
            let token = tokens.next().unwrap();
            let end = token.span().end();
            parts.push(Part {
                text: token.word().as_str(),
                start: token.span().start(),
                end,
                is_whitespace: false,
                token: Some(token),
            });
            position = end;
            // the span of a word can end inside a variation selector
            while !text.is_char_boundary(position.byte - offset) {
                position.byte += 1;
            }
            continue;
        }
        let char = text[index..].chars().next().unwrap();
        let end = Position {
            byte: position.byte + char.len_utf8(),
            char: position.char + 1,
        };
        if char != '\u{200b}' {
            parts.push(Part {
                text: &text[index..index + char.len_utf8()],
                start: position,
                end,
                is_whitespace: true,
                token: None,
            });
        }
        position = end;
    }
    parts
}

pub(super) fn suggestion(id: &str, message: &str, start: Position, end: Position, replacements: Vec<String>) -> Suggestion {
    Suggestion::new(
        id.to_string(),
        message.to_string(),
        Span::from_positions(start, end),
        replacements,
    )
}

/// The matches of the rules which look at one sentence
pub(crate) fn apply(sentence: &Sentence, language: Option<&str>) -> Vec<Suggestion> {
    let config = match language.and_then(Config::of) {
        Some(config) => config,
        None => return Vec::new(),
    };
    let parts = parts(sentence);
    let words: Vec<&Part> = parts.iter().filter(|part| !part.is_whitespace).collect();

    let mut matches = Vec::new();
    if let Some(checks_quotes) = config.comma_whitespace {
        comma_whitespace(&parts, ("COMMA_PARENTHESIS_WHITESPACE", ","), checks_quotes, language, &mut matches);
    }
    for rule in config.other_commas {
        comma_whitespace(&parts, *rule, true, language, &mut matches);
    }
    if config.double_punctuation {
        let comma = if language == Some("ar") { "،" } else { "," };
        double_punctuation(&words, double_punctuation_id(language), comma, &mut matches);
    }
    if config.word_repeat {
        word_repeat(&words, language.unwrap_or(""), &mut matches);
    }
    if config.english_articles {
        super::english::a_or_an(&words, &mut matches);
    }
    if config.french_whitespace {
        french_whitespace(&parts, &mut matches);
    }
    if config.whitespace_before_punctuation {
        whitespace_before_punctuation(&parts, &mut matches);
    }
    if config.inverted_marks {
        inverted_marks(&words, &mut matches);
    }
    if config.multiple_whitespace {
        multiple_whitespace(&parts, &mut matches);
    }
    matches
}

/// The matches of the rules which look at the whole text
pub(crate) fn apply_to_text(sentences: &[Sentence], language: Option<&str>) -> Vec<Suggestion> {
    let mut matches = Vec::new();
    if let Some(config) = language.and_then(Config::of) {
        if let Some((id, symbols)) = config.brackets {
            unpaired_brackets(sentences, language.unwrap_or(""), id, symbols, &mut matches);
        }
        if config.sentence_whitespace {
            sentence_whitespace(sentences, sentence_whitespace_id(language), &mut matches);
        }
        if let Some((id, symbols)) = config.quotes {
            unpaired_quotes(sentences, language.unwrap_or(""), id, symbols, &mut matches);
        }
        if config.german_pronouns {
            matches.extend(super::german::du_casing(sentences));
        }
    }
    matches
}

fn has_tag(token: Option<&Token>, is_wanted: impl Fn(&str) -> bool) -> bool {
    token.map_or(false, |token| {
        token.word().tags().iter().any(|reading| is_wanted(reading.pos().as_str()))
    })
}

fn has_digit(text: &str) -> bool {
    text.chars().any(|char| char.is_numeric())
}

/// `CommaWhitespaceRule`, for the character which is used as comma
fn comma_whitespace(
    parts: &[Part],
    (id, comma): (&str, &str),
    checks_quotes: bool,
    language: Option<&str>,
    matches: &mut Vec<Suggestion>,
) {
    static DOMAIN: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\A(com|org|net|int|edu|gov|mil|[a-z]{2})\z".into()));
    static FILE_EXTENSION: Lazy<Regex> = Lazy::new(|| Regex::new(r"\A([a-z]{3,4}|[A-Z]{3,4}|ai|mp[34]|MP[34])(-.+)?\z".into()));
    let is_quote = |text: &str| matches!(text, "'" | "\"" | "’" | "”" | "“" | "«" | "»");
    let text = |index: usize| parts.get(index).map_or("", |part| part.text);
    let (mut previous, mut before_previous) = ("", "");

    for (i, part) in parts.iter().enumerate() {
        let after_space = i > 0 && parts[i - 1].is_whitespace;
        let next = text(i + 1);
        let mut found: Option<(&str, String)> = None;
        // `UkrainianCommaWhitespaceRule`
        let is_exception = language == Some("uk") && matches!(part.text, "–" | "—");

        if part.is_whitespace && previous == "(" {
            found = Some(("Don't put a space after the opening parenthesis.", previous.to_string()));
        } else if part.is_whitespace && is_quote(previous) && checks_quotes && before_previous == " " {
            matches.push(suggestion(
                id,
                "Don't put a space on both sides of a quote symbol.",
                parts[i - 2].start,
                part.end,
                vec![format!("{} ", previous), format!(" {}", previous)],
            ));
        } else if !part.is_whitespace
            && previous == comma
            && !is_quote(part.text)
            && !matches!(part.text, "-" | ",")
            && !has_digit(before_previous)
            && !has_digit(part.text)
            && before_previous != ","
        {
            found = Some(("Put a space after the comma.", format!("{} {}", comma, part.text)));
        } else if after_space {
            match part.text {
                ")" => found = Some(("Don't put a space before the closing parenthesis.", ")".to_string())),
                text if text == comma && next != comma => {
                    let is_glued = parts.get(i + 1).map_or(false, |next| !next.is_whitespace);
                    let replacement = format!("{}{}", comma, if is_glued { " " } else { "" });
                    found = Some(("Put a space after the comma, but not before the comma.", replacement));
                }
                "." => {
                    let is_name = part.token.map_or(false, |token| {
                        token.word().tags().iter().any(|reading| reading.pos().as_str().starts_with("NP"))
                    });
                    let is_number = next.starts_with(|char: char| char == '.' || char.is_numeric());
                    let is_command = next == "/"
                        && !text(i + 2).is_empty()
                        && text(i + 2).chars().all(|char| char.is_ascii_alphabetic());
                    // ". de-Domain"
                    let is_domain = next.split_once('-').map_or(false, |(name, rest)| {
                        matches!(rest, "Domain" | "Domains") && name.len() > 1 && name.bytes().all(|byte| byte.is_ascii_lowercase())
                    });
                    if !(is_name || is_number || is_command || is_domain || DOMAIN.is_match(next) || FILE_EXTENSION.is_match(next)) {
                        found = Some(("Don't put a space before the full stop.", ".".to_string()));
                    }
                }
                _ => {}
            }
        }

        if let Some((message, replacement)) = found.filter(|_| !part.is_immunized() && !is_exception) {
            matches.push(suggestion(
                id,
                message,
                parts[i - 1].start,
                part.end,
                vec![replacement],
            ));
        }
        before_previous = previous;
        previous = part.text;
    }
}

/// `DoublePunctuationRule`
fn double_punctuation(words: &[&Part], id: &str, comma: &str, matches: &mut Vec<Suggestion>) {
    let text = |index: Option<usize>| index.and_then(|index| words.get(index)).map_or("", |word| word.text);
    let (mut dots, mut commas) = (0, 0);

    for (i, word) in words.iter().enumerate() {
        match word.text {
            "." => {
                dots += 1;
                commas = 0;
            }
            text if text == comma => {
                commas += 1;
                dots = 0;
            }
            _ => {
                dots = 0;
                commas = 0;
            }
        }
        let next = text(Some(i + 1));
        let before_previous = text(i.checked_sub(2));
        let (message, replacements) = if dots == 2
            && !matches!(next, "." | "…" | "/" | "\\")
            && !matches!(before_previous, "?" | "!" | "…" | ".")
        {
            dots = 0;
            ("Two consecutive dots", vec![".".to_string(), "…".to_string()])
        } else if commas == 2 && next != comma {
            commas = 0;
            ("Two consecutive commas", vec![comma.to_string()])
        } else {
            continue;
        };
        // the character before the second one
        let start = Position {
            byte: words[i - 1].end.byte.max(word.start.byte - 1),
            char: words[i - 1].end.char.max(word.start.char - 1),
        };
        let start = if start == word.start { words[i - 1].start } else { start };
        matches.push(suggestion(id, message, start, word.end, replacements));
    }
}

/// Names like "Duran Duran"
pub(crate) const REPEATED_NAMES: [&str; 9] = ["Phi", "Li", "Xiao", "Duran", "Wagga", "Abdullah", "Nwe", "Pago", "Cao"];

/// Whether the text is a word, so that it can be a mistake to repeat it
pub(crate) fn is_repeatable(text: &str) -> bool {
    let is_emoji = text.chars().any(|char| char.len_utf16() > 1) && !text.chars().all(char::is_alphanumeric);
    let is_symbol = text.chars().count() == 1 && !text.chars().all(char::is_alphabetic);
    !is_emoji && !is_symbol && !text.chars().all(char::is_numeric)
}

/// `WordRepeatRule`
fn word_repeat(words: &[&Part], language: &str, matches: &mut Vec<Suggestion>) {
    for i in 1..words.len() {
        let (previous, word) = (words[i - 1], words[i]);
        let is_name = previous.text == word.text && REPEATED_NAMES.contains(&word.text);
        if !previous.is_immunized()
            && !word.is_immunized()
            && is_repeatable(word.text)
            && previous.text.to_lowercase() == word.text.to_lowercase()
            && !is_name
            && !is_wanted_repetition(words, i, language)
        {
            let mut replacements = vec![previous.text.to_string()];
            // the first one can be the Roman number
            if language == "uk" && previous.text == "І" && word.text == "і" {
                replacements.push("I і".to_string());
            }
            if language == "km" {
                replacements = vec![
                    format!("{} {}", previous.text, word.text),
                    previous.text.to_string(),
                    format!("{}ៗ", previous.text),
                ];
            }
            matches.push(suggestion(
                crate::builtins::repeat_rule_id(Some(language)),
                "Possible typo: you repeated a word.",
                previous.start,
                word.end,
                replacements,
            ));
        }
    }
}

/// The exceptions of the subclasses of `WordRepeatRule`, for a word which is the same as the previous one
fn is_wanted_repetition(words: &[&Part], i: usize, language: &str) -> bool {
    let (previous, word) = (words[i - 1], words[i]);
    let lowercase = word.text.to_lowercase();
    match language {
        "en" => super::english::is_wanted_repetition(words, i),
        "es" | "ca" => {
            [previous, word].iter().any(|part| has_tag(part.token, |tag| tag == "_allow_repeat"))
                || (language == "ca" && has_tag(word.token, |tag| tag == "LOC_ADV"))
        }
        "it" => previous.text == word.text && matches!(word.text, "così" | "passo" | "piano" | "via"),
        "pt" => {
            let is_after_hyphen = i >= 2 && words[i - 2].text == "-" && previous.start == words[i - 2].end;
            let is_pronoun =
                matches!(word.text, "mas" | "a" | "o" | "as" | "os" | "na" | "no" | "nas" | "nos" | "se");
            // names of species like "Vulpes vulpes"; LanguageTool has a list of them
            let is_species = previous.text != previous.text.to_lowercase()
                && word.text == lowercase
                && i >= 2
                && !matches!(words[i - 2].text, "." | "!" | "?" | "…")
                && has_tag(word.token, str::is_empty);
            (previous.text == word.text && matches!(word.text, "blá" | "se" | "sapiens" | "tuk"))
                || matches!(lowercase.as_str(), "já" | "logo" | "fácil")
                || (is_after_hyphen && is_pronoun)
                || is_species
        }
        "ar" => previous.text == word.text && matches!(word.text, "خطوة" | "رويدا"),
        // the parts are only separated by invisible spaces
        "km" => word.token.map_or(false, |token| token.has_space_before()),
        "ru" => is_russian_repetition(previous.text, word.text),
        "uk" => is_ukrainian_repetition(words, i),
        _ => false,
    }
}

/// `WhitespaceBeforePunctuationRule`
fn whitespace_before_punctuation(parts: &[Part], matches: &mut Vec<Suggestion>) {
    let starts_with_digit = |index: usize| {
        parts.get(index).map_or(false, |part| part.text.starts_with(|char: char| char.is_numeric()))
    };
    for i in 1..parts.len() {
        if !parts[i - 1].is_whitespace {
            continue;
        }
        let message = match parts[i].text {
            ":" if !(parts.get(i + 1).map_or(false, |next| next.is_whitespace) && starts_with_digit(i + 2)) => {
                "Don't put a space before the colon."
            }
            ";" => "Don't put a space before the semicolon.",
            "%" if i > 1 && starts_with_digit(i - 2) => "Don't put a space before the percent sign.",
            _ => continue,
        };
        matches.push(suggestion(
            "WHITESPACE_PUNCTUATION",
            message,
            parts[i - 1].start,
            parts[i].end,
            vec![parts[i].text.to_string()],
        ));
    }
}

/// `QuestionMarkRule` of Spanish: questions and exclamations start with "¿" and "¡"
fn inverted_marks(words: &[&Part], matches: &mut Vec<Suggestion>) {
    static PUNCTUATION: Lazy<Regex> = Lazy::new(|| Regex::new(r"\A[\p{P}']\z".into()));
    let is_punctuation = |word: &Part| PUNCTUATION.is_match(word.text);
    // marks inside a word, as in addresses, don't count
    let last_mark = |mark: &str| {
        (1..words.len()).rev().find(|i| {
            let is_glued = words.get(i + 1).map_or(false, |next| next.start == words[*i].end && !is_punctuation(next));
            words[*i].text == mark && !is_glued
        })
    };
    let (mark, inverted) = match (last_mark("?"), last_mark("!")) {
        (Some(question), None) => (question, "¿"),
        (None, Some(exclamation)) => (exclamation, "¡"),
        _ => return,
    };
    if words[..mark].iter().any(|word| word.text == inverted) {
        return;
    }

    let has = |index: usize, tag: &str| has_tag(words[index].token, |reading| reading == tag);
    let is_question_word =
        |index: usize| has_tag(words[index].token, |tag| tag.starts_with("PT") || tag.starts_with("DT"));
    let mut first = None;
    for (i, word) in words.iter().enumerate() {
        if first.is_none() && !is_punctuation(word) {
            first = Some(*word);
        }
        if i < 2 || words[i - 1].text != "," {
            continue;
        }
        // "..., ¿de qué", "..., ¿y para cuál", "..., ¿no"
        let starts_question = i + 2 < words.len()
            && (is_question_word(i)
                || ((has(i, "CC") || has(i, "SPS00")) && is_question_word(i + 1))
                || (has(i, "CC") && has(i + 1, "SPS00") && is_question_word(i + 2))
                || (has(i, "CC") && matches!(words[i + 1].text, "no" | "sí")));
        if starts_question || matches!(word.text, "no" | "sí" | "eh") {
            first = Some(*word);
        }
    }
    if let Some(first) = first.filter(|first| !has_tag(first.token, |tag| tag == "_english_ignore_")) {
        matches.push(suggestion(
            "ES_QUESTION_MARK",
            &format!("Símbolo desparejado: Parece que falta un '{}'", inverted),
            first.start,
            first.end,
            vec![format!("{}{}", inverted, first.text)],
        ));
    }
}

/// Whether this is a correct repetition, `RussianSimpleWordRepeatRule`
fn is_russian_repetition(previous: &str, word: &str) -> bool {
    let is_letter = |text: &str| {
        let mut chars = text.chars();
        let is_first = chars.next().map_or(false, |char| char.is_ascii_alphabetic() || matches!(char, 'а'..='я' | 'А'..='Я' | 'ё' | 'Ё'));
        is_first && chars.next().is_none()
    };
    (previous == word && matches!(word, "-" | "и" | "по" | "что"))
        || matches!((previous, word), ("ПО", "по") | ("по", "ПО"))
        || (is_letter(previous) && is_letter(word))
}

/// Whether this is a correct repetition, `UkrainianWordRepeatRule`
fn is_ukrainian_repetition(words: &[&Part], i: usize) -> bool {
    let text = |distance: usize| i.checked_sub(distance).map_or(String::new(), |index| words[index].text.to_lowercase());
    let word = words[i];
    let is_phrase = match word.text {
        "добра" => text(2) == "від",
        "що" => text(2) == "тому",
        "ні" => text(2) == "," && text(3) == "так",
        "Джей" | "Бі" | "Сі" | "Ла" => true,
        _ => word.text.to_lowercase() == "ст.",
    };
    let is_initial = word.text.chars().count() == 1
        && word.text.chars().all(char::is_uppercase)
        && words.get(i + 1).map_or(false, |next| next.text == ".");
    let readings = word.token.map_or(&[][..], |token| token.word().tags());
    let tags: Vec<&str> = readings.iter().map(|reading| reading.pos().as_str()).collect();
    let is_number = tags.iter().any(|tag| matches!(*tag, "date" | "time") || tag.starts_with("number"));
    let is_word = tags
        .iter()
        .any(|tag| !matches!(*tag, "" | "UNKNOWN" | "SENT_END") && !tag.contains("abbr") && !is_initial);
    is_phrase || is_number || !is_word
}

/// `MultipleWhitespaceRule`
fn multiple_whitespace(parts: &[Part], matches: &mut Vec<Suggestion>) {
    let is_line_break = |part: &Part| matches!(part.text, "\n" | "\r");
    let is_invisible = |part: &Part| matches!(part.text, "\u{feff}" | "\u{2060}");
    let is_removable = |part: &Part| {
        part.is_whitespace && !is_line_break(part) && part.text != "\t" && !is_invisible(part)
    };

    let mut i = 0;
    while i < parts.len() {
        let first = i;
        i += 1;
        if !parts[first].is_whitespace || is_invisible(&parts[first]) {
            continue;
        }
        while i < parts.len() && is_removable(&parts[i]) {
            i += 1;
        }
        if i > first + 1 && !is_line_break(&parts[first]) {
            matches.push(suggestion(
                "WHITESPACE_RULE",
                "Possible typo: you repeated a whitespace",
                parts[first].start,
                parts[i - 1].end,
                vec![parts[first].text.to_string()],
            ));
        }
    }
}

/// A part of `SentenceWhitespaceRule`: the missing space between two sentences
fn sentence_whitespace(sentences: &[Sentence], id: &str, matches: &mut Vec<Suggestion>) {
    for pair in sentences.windows(2) {
        let (previous, sentence) = (&pair[0], &pair[1]);
        let is_separated =
            previous.text().ends_with(char::is_whitespace) || sentence.text().starts_with(char::is_whitespace);
        if let Some(word) = sentence.iter().next().filter(|_| !is_separated) {
            matches.push(suggestion(
                id,
                "Add a space between sentences.",
                word.span().start(),
                word.span().end(),
                vec![format!(" {}", word.word().as_str())],
            ));
        }
    }
}

/// A bracket or quote without its counterpart so far
struct Symbol<'t> {
    text: &'t str,
    is_opening: bool,
    start: Position,
    end: Position,
    sentence: usize,
}

/// `GenericUnpairedBracketsRule`
fn unpaired_brackets(
    sentences: &[Sentence],
    language: &str,
    id: &str,
    symbols: &[(&str, &str)],
    matches: &mut Vec<Suggestion>,
) {
    static NUMERALS: Lazy<Regex> = Lazy::new(|| {
        let numerals = r"(?i)\A(?:\d{1,2}?[a-z']*|M*(D?C{0,3}|C[DM])(L?X{0,3}|X[LC])(V?I{0,3}|I[VX]))\z";
        Regex::new(numerals.into())
    });
    static NUMERALS_RU: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\A(?:\d{1,2}?[а-я]*|[а-я]{1,2})\z".into()));
    let is_numeral = |text: &str| NUMERALS.is_match(text) || language == "ru" && NUMERALS_RU.is_match(text);
    let mut stack: Vec<Symbol> = Vec::new();
    for (index, sentence) in sentences.iter().enumerate() {
        let tokens = sentence.tokens();
        for i in 0..tokens.len() {
            if matches!(language, "es" | "ca") && is_no_symbol(tokens, i, language) {
                continue;
            }
            for (opening, closing) in symbols {
                if push_symbol(tokens, i, opening, closing, symbols, index, &is_numeral, &mut stack) {
                    break;
                }
            }
        }
    }

    // only the symbol in the middle is wrong in ({"})
    let is_closed_by = |opening: &str, closing: &str| symbols.contains(&(opening, closing));
    let last = stack.last().map_or("", |symbol| symbol.text);
    let half = stack.len() / 2;
    let is_symmetric =
        stack.len() > 2 && stack.len() % 2 == 1 && stack[..half].iter().all(|symbol| is_closed_by(symbol.text, last));
    if is_symmetric {
        stack = vec![stack.swap_remove(half)];
    }

    // a symbol after its counterpart in the list of errors removes both
    let mut errors: Vec<&Symbol> = Vec::new();
    let mut unpaired: Vec<(&Symbol, usize)> = Vec::new();
    for symbol in &stack {
        if let Some((previous, index)) = unpaired.last() {
            if is_closed_by(previous.text, symbol.text) && errors.len() > *index {
                errors.remove(*index);
                unpaired.pop();
                continue;
            }
        }
        unpaired.push((symbol, errors.len()));
        let ends_sentence = sentences[symbol.sentence].text().trim_end().ends_with(|char| ".?!".contains(char));
        let is_reported = is_symmetric || !symbol.is_opening || ends_sentence || symbol.sentence + 1 < sentences.len();
        if is_reported && !is_list_item(sentences, symbol) {
            errors.push(symbol);
        }
    }

    for symbol in errors {
        let counterpart = symbols.iter().find_map(|(opening, closing)| {
            if *opening == symbol.text {
                Some(*closing)
            } else if *closing == symbol.text {
                Some(*opening)
            } else {
                None
            }
        });
        // the writer moves the added symbol
        let replacements = match counterpart.filter(|_| matches!(language, "es" | "ca")) {
            Some(counterpart) if symbol.is_opening => vec![format!("{}{}", symbol.text, counterpart), String::new()],
            Some(counterpart) => vec![format!("{}{}", counterpart, symbol.text), String::new()],
            None => Vec::new(),
        };
        let message = format!("Unpaired symbol: '{}' seems to be missing", counterpart.unwrap_or(""));
        matches.push(suggestion(id, &message, symbol.start, symbol.end, replacements));
    }
}

/// `GenericUnpairedQuotesRule`
fn unpaired_quotes(
    sentences: &[Sentence],
    language: &str,
    id: &str,
    symbols: &[(&str, &str)],
    matches: &mut Vec<Suggestion>,
) {
    let counterpart = |text: &str| {
        let is_opening = symbols.iter().find(|(opening, _)| *opening == text).map(|(_, closing)| *closing);
        is_opening.or_else(|| symbols.iter().find(|(_, closing)| *closing == text).map(|(opening, _)| *opening))
    };
    let mut report = |quote: &Token, text: &str| {
        let message = format!("Unpaired symbol: '{}' seems to be missing", counterpart(text).unwrap_or(""));
        matches.push(suggestion(id, &message, quote.span().start(), quote.span().end(), Vec::new()));
    };
    let mut open: Vec<(&str, &Token)> = Vec::new();
    let mut last_apostrophe: Option<&str> = None;
    let mut was_inch = false;
    for sentence in sentences {
        let has_inch = sentence.text().as_bytes().windows(2).any(|pair| pair[0].is_ascii_digit() && pair[1] == b'"');
        let tokens = sentence.tokens();
        for (i, token) in tokens.iter().enumerate() {
            let text = token.word().as_str();
            let is_apostrophe = matches!(text, "‘" | "’" | "'");
            let is_glued = tokens.get(i + 1).map_or(false, |next| !next.has_space_before() && !is_no_word(next));
            // `isNotBeginningApostrophe` and `isNotEndingApostrophe`
            let (starts_word, ends_word) = if language == "en" {
                let is_apostrophe = super::english::is_apostrophe(token);
                (is_apostrophe, is_apostrophe)
            } else {
                let is_after_word = !token.has_space_before() && i > 0 && !is_no_word(&tokens[i - 1]);
                (is_apostrophe && is_glued, is_apostrophe && is_after_word)
            };
            if is_opening_quote(tokens, i, symbols) {
                if starts_word {
                    last_apostrophe = Some(text);
                    continue;
                }
                was_inch &= text != "\"";
                last_apostrophe = last_apostrophe.filter(|last| *last != text);
                if let Some(index) = open.iter().position(|(quote, _)| *quote == text) {
                    for (text, quote) in open.drain(index..).rev() {
                        report(quote, text);
                    }
                }
                open.push((text, token));
            } else if is_closing_quote(tokens, i, symbols, &open) {
                if starts_word {
                    last_apostrophe = Some(text);
                    continue;
                }
                let is_inch = text == "\"" && has_inch;
                let opening = counterpart(text).unwrap_or("");
                if let Some(index) = open.iter().position(|(quote, _)| *quote == opening) {
                    for (text, quote) in open.drain(index + 1..).rev() {
                        report(quote, text);
                    }
                    open.pop();
                    last_apostrophe = last_apostrophe.filter(|last| *last != opening);
                    was_inch |= is_inch;
                } else if !ends_word {
                    if is_inch || text == "\"" && was_inch {
                        was_inch = false;
                    } else if last_apostrophe == Some(text) {
                        last_apostrophe = None;
                    } else {
                        report(token, text);
                    }
                }
            }
        }
    }
    for (text, quote) in open.into_iter().rev() {
        report(quote, text);
    }
}

/// `isNonWord` of LanguageTool
fn is_no_word(token: &Token) -> bool {
    is_single_char_of(token.word().as_str(), ".?!…:;,~’'\"„“”»«‚‘›‹()[]-–—*×∗·+÷/=")
}

fn is_single_char_of(text: &str, chars: &str) -> bool {
    let mut text = text.chars();
    text.next().map_or(false, |char| chars.contains(char)) && text.next().is_none()
}

fn is_punctuation_beside_quote(token: &Token) -> bool {
    is_single_char_of(token.word().as_str(), "!#$%&()*+,-./:;<=>?@[\\]^`{|}~…–—")
}

/// Whether the symbol stands alone, or between punctuation
fn is_no_quote(tokens: &[Token], i: usize, is_same: bool) -> bool {
    let has_space_after = tokens.get(i + 1).map_or(true, |next| next.has_space_before());
    if (i == 0 || tokens[i].has_space_before()) && has_space_after {
        return true;
    }
    is_same
        && i > 0
        && !tokens[i].has_space_before()
        && !has_space_after
        && is_punctuation_beside_quote(&tokens[i - 1])
        && tokens[i + 1].word().as_str() != "."
        && is_punctuation_beside_quote(&tokens[i + 1])
}

fn is_opening_quote(tokens: &[Token], i: usize, symbols: &[(&str, &str)]) -> bool {
    let text = tokens[i].word().as_str();
    let is_same = match symbols.iter().find(|(opening, _)| *opening == text) {
        Some((opening, closing)) => opening == closing,
        None => return false,
    };
    if is_no_quote(tokens, i, is_same) {
        return false;
    }
    if !symbols.iter().any(|(_, closing)| *closing == text) || i == 0 || tokens[i].has_space_before() {
        return true;
    }
    let previous = &tokens[i - 1];
    let starts_after_punctuation = tokens.get(i + 1).map_or(false, |next| {
        !next.has_space_before()
            && (!matches!(next.word().as_str(), "?" | "." | "!" | ",") && is_punctuation_beside_quote(previous)
                || previous.word().as_str().ends_with('-'))
    });
    // only other opening quotes since the last space
    let is_after_opening = (0..i)
        .rev()
        .find_map(|before| {
            let other = tokens[before].word().as_str();
            let is_opening = other != text && symbols.iter().any(|(opening, _)| *opening == other);
            match is_opening {
                false => Some(false),
                true if before == 0 || tokens[before].has_space_before() => Some(true),
                true => None,
            }
        })
        .unwrap_or(true);
    starts_after_punctuation || is_after_opening
}

fn is_closing_quote(tokens: &[Token], i: usize, symbols: &[(&str, &str)], open: &[(&str, &Token)]) -> bool {
    let text = tokens[i].word().as_str();
    symbols.iter().find(|(_, closing)| *closing == text).map_or(false, |(opening, closing)| {
        let is_same = opening == closing;
        let is_open = is_same && open.iter().any(|(quote, _)| quote == closing);
        is_open || !is_no_quote(tokens, i, is_same)
    })
}

/// Whether this is the bracket of "a)" at the start of a line
fn is_list_item(sentences: &[Sentence], symbol: &Symbol) -> bool {
    let sentence = &sentences[symbol.sentence];
    let before = &sentence.text()[..symbol.start.byte - sentence.span().start().byte];
    let mut chars = before.chars().rev();
    let is_letter = chars.next().map_or(false, |char| char.is_ascii_alphabetic());
    let is_line_start = match chars.next() {
        Some(char) => char == '\n',
        None => symbol.sentence == 0 || sentences[symbol.sentence - 1].text().ends_with('\n'),
    };
    symbol.text == ")" && is_letter && is_line_start
}

/// The exceptions of `SpanishUnpairedBracketsRule` and `CatalanUnpairedBracketsRule`
fn is_no_symbol(tokens: &[Token], i: usize, language: &str) -> bool {
    static NUMBER: Lazy<Regex> = Lazy::new(|| Regex::new(r"\A(\d[\d., ]+\d|\d{1,2})\z".into()));
    let text = |index: usize| tokens[index].word().as_str();
    let word = text(i);
    if language == "ca" && has_tag(Some(&tokens[i]), |tag| tag.starts_with("NP") || tag.starts_with("allow_saxon_genitive")) {
        return true;
    }
    if matches!(word, "’" | "'") {
        let is_apostrophe =
            |tag: &str| tag.starts_with('N') || tag.starts_with('A') || (language == "es" && tag == "_allow_apostrophe");
        if has_tag(Some(&tokens[i]), is_apostrophe) {
            return true;
        }
        if language == "es" && i + 1 < tokens.len() && text(i + 1).eq_ignore_ascii_case("s") {
            return true;
        }
    }
    let has_degrees = |distance: usize| i >= distance && text(i - distance).contains(|char| matches!(char, 'º' | '°'));
    if matches!(word, "\"" | "'") && i > 0 && NUMBER.is_match(text(i - 1)) && !tokens[i].has_space_before() {
        return has_degrees(2) || has_degrees(4);
    }
    if word == ")" && i > 0 {
        let is_open = (0..i).rev().map(text).find(|word| matches!(*word, "(" | ")")) == Some("(");
        let before = text(i - 1);
        let is_item = before.bytes().all(|byte| byte.is_ascii_digit())
            || (before.chars().count() == 1 && before.chars().all(|char| char.is_ascii_alphabetic()));
        return !is_open && is_item;
    }
    word == "»" && i == 0
}

/// Whether the word was used as this symbol
fn push_symbol<'t>(
    tokens: &'t [Token<'t>],
    i: usize,
    opening: &str,
    closing: &str,
    symbols: &[(&str, &str)],
    sentence: usize,
    is_numeral: &dyn Fn(&str) -> bool,
    stack: &mut Vec<Symbol<'t>>,
) -> bool {
    let is_punctuation = |text: &str| {
        let mut chars = text.chars();
        let is_symbol = chars.next().map_or(false, |char| char.is_ascii_punctuation() || matches!(char, '…' | '–' | '—'));
        is_symbol && chars.next().is_none()
    };
    let is_elided = |text: &str| text.len() == 2 && text.ends_with('\'') && text.starts_with(|char| "ldmnstLDMNST".contains(char));
    let text = |index: usize| tokens[index].word().as_str();

    let word = text(i);
    if word != opening && word != closing {
        return false;
    }

    let is_smiley = matches!(word, "(" | ")")
        && ((i >= 2 && matches!(text(i - 2), ":" | ";") && text(i - 1) == "-")
            || (i >= 1 && matches!(text(i - 1), ":" | ";") && !tokens[i].has_space_before()));
    let is_url = i >= 1 && text(i - 1).starts_with("http") && text(i - 1).contains("://") && text(i - 1).contains('(');
    if is_smiley || is_url {
        return false;
    }

    let is_same = opening == closing;
    let can_open = !is_same
        || i == 0
        || tokens[i].has_space_before()
        || (is_punctuation(text(i - 1)) && !matches!(text(i - 1), "." | "…"))
        || is_elided(text(i - 1))
        || symbols.iter().any(|(opening, _)| *opening == text(i - 1));
    let can_close = !is_same
        || i + 1 == tokens.len()
        || tokens[i + 1].has_space_before()
        || is_punctuation(text(i + 1))
        || symbols.iter().any(|(_, closing)| *closing == text(i + 1))
        || (i >= 1 && text(i - 1).ends_with('-'))
        || text(i + 1).starts_with('-')
        || text(i + 1) == "s";

    let symbol = |is_opening: bool| Symbol {
        text: word,
        is_opening,
        start: tokens[i].span().start(),
        end: tokens[i].span().end(),
        sentence,
    };
    if can_open && word == opening {
        stack.push(symbol(true));
        return true;
    }
    if !can_close || word != closing {
        return false;
    }

    // enumerations like "a)" and "1.)"
    if closing == ")" && stack.last().map_or(true, |last| last.text != "(") {
        let is_numeral = |index: usize| is_numeral(text(index));
        let after_dot = i >= 2
            && text(i - 1) == "."
            && (i == 2 || tokens[i - 2].has_space_before())
            && is_numeral(i - 2);
        if after_dot || (i >= 1 && is_numeral(i - 1)) {
            return false;
        }
    }
    match stack.last() {
        Some(last) if last.text == opening => {
            stack.pop();
        }
        // “” and „” have the same closing symbol, which can still belong to the next pair
        Some(_)
            if symbols.iter().filter(|(_, other)| *other == closing).count() > 1
                && symbols.last() != Some(&(opening, closing)) =>
        {
            return false;
        }
        _ => stack.push(symbol(false)),
    }
    true
}

/// `QuestionWhitespaceRule` of French
fn french_whitespace(parts: &[Part], matches: &mut Vec<Suggestion>) {
    const NARROW_SPACE: char = '\u{202f}';
    const SPACE: char = '\u{a0}';
    static URL_SCHEME: Lazy<Regex> = Lazy::new(|| {
        let schemes = r"\A(file|s?ftp|finger|git|gopher|hdl|https?|shttp|imap|mailto|mms|nntp|s?news(post|reply)?|prospero|rsync|rtspu|sips?|svn|svn\+ssh|telnet|wais)\z";
        Regex::new(schemes.into())
    });
    let exceptions = french_whitespace_exceptions(parts);
    let text = |index: Option<usize>| index.and_then(|index| parts.get(index)).map_or("", |part| part.text);

    for (i, part) in parts.iter().enumerate() {
        let previous = text(i.checked_sub(1));
        let before_previous = text(i.checked_sub(2));
        if part.is_immunized() || exceptions[i] || matches!(previous, "(" | "[") {
            continue;
        }
        let mut found = None;
        if i > 0 && !parts[i - 1].is_whitespace {
            let (space, message) = match part.text {
                "?" if previous != "!" => (NARROW_SPACE, "Le point d'interrogation est précédé d'une espace fine insécable."),
                "!" if previous != "?" => (NARROW_SPACE, "Le point d'exclamation est précédé d'une espace fine insécable."),
                ";" => (NARROW_SPACE, "Le point-virgule est précédé d'une espace fine insécable."),
                ":" if !URL_SCHEME.is_match(previous) => (SPACE, "Les deux-points sont précédés d'une espace insécable."),
                "»" => (SPACE, "Le guillemet fermant est précédé d'une espace insécable."),
                _ => (SPACE, ""),
            };
            if part.text == "»" && before_previous == "«" {
                let replacement = format!("«{}{}{}»", SPACE, previous, SPACE);
                found = Some((i - 2, "Les guillemets sont toujours accompagnés d'une espace insécable.", replacement));
            } else if !message.is_empty() {
                found = Some((i - 1, message, format!("{}{}{}", previous, space, part.text)));
            }
        }
        if previous == "«" && !part.is_whitespace && text(Some(i + 1)) != "»" {
            let message = "Le guillemet ouvrant est suivi d'une espace insécable.";
            found = Some((i - 1, message, format!("«{}{}", SPACE, part.text)));
        }
        if let Some((first, message, replacement)) = found {
            matches.push(suggestion("FRENCH_WHITESPACE", message, parts[first].start, part.end, vec![replacement]));
        }
    }
}

/// The parts in smileys, times and the like, `ANTI_PATTERNS` of the rule
fn french_whitespace_exceptions(parts: &[Part]) -> Vec<bool> {
    type Pattern = Vec<(fn(&str) -> bool, bool)>;
    let is_eyes: fn(&str) -> bool = |text| matches!(text, ":" | ";");
    let is_mouth: fn(&str) -> bool = |text| matches!(text, "(" | ")" | "D" | "d");
    let is_minutes: fn(&str) -> bool = |text| (1..=2).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_digit());
    let is_time: fn(&str) -> bool = |text| text.ends_with(|char: char| char.is_ascii_digit());
    let is_mark: fn(&str) -> bool = |text| matches!(text, "?" | "!");
    let is_address: fn(&str) -> bool = |text| text.len() == 2 && text.bytes().all(|byte| byte.is_ascii_alphanumeric());
    let is_colon: fn(&str) -> bool = |text| text == ":";
    let is_semicolon: fn(&str) -> bool = |text| text == ";";
    let is_any: fn(&str) -> bool = |_| true;
    // what the words are and whether they must follow without a space
    let patterns: Vec<Pattern> = vec![
        vec![(is_eyes, false), (|text| text == "-", true), (is_mouth, true)],
        vec![(is_eyes, false), (is_mouth, true)],
        vec![(is_time, false), (is_colon, false), (is_minutes, false)],
        vec![(is_mark, false), (is_mark, false)],
        vec![(is_address, false), (is_colon, false), (is_address, false), (is_colon, false), (is_address, false)],
        vec![(is_semicolon, false), (is_any, true), (is_semicolon, true)],
        vec![(is_any, true), (is_semicolon, true), (is_any, true)],
    ];

    let words: Vec<usize> = (0..parts.len()).filter(|i| !parts[*i].is_whitespace).collect();
    let has_space_before = |index: usize| index > 0 && parts[index - 1].is_whitespace;
    let mut exceptions = vec![false; parts.len()];
    for first in 0..words.len() {
        for pattern in &patterns {
            let matched = words.get(first..first + pattern.len()).filter(|matched| {
                matched.iter().zip(pattern).all(|(index, (is_match, is_glued))| {
                    is_match(parts[*index].text) && !(*is_glued && has_space_before(*index))
                })
            });
            for index in matched.unwrap_or(&[]) {
                exceptions[*index] = true;
            }
        }
    }
    exceptions
}
