//! Splits sentences into words. Port of the word tokenizers of LanguageTool (LGPL 2.1 or later), which are different for
//! many languages.

use super::tag::Tagger;
use crate::utils::regex::Regex;
use once_cell::sync::Lazy;
use std::{borrow::Cow, ops::Range};

/// The characters which separate words in most languages. Each one is a token.
const SEPARATORS: &str = "\u{0020}\u{00A0}\u{115f}\u{1160}\u{1680}\
    \u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\
    \u{2008}\u{2009}\u{200A}\u{200B}\u{200c}\u{200d}\u{200e}\u{200f}\
    \u{2028}\u{2029}\u{202a}\u{202b}\u{202c}\u{202d}\u{202e}\u{202f}\
    \u{205F}\u{2060}\u{2061}\u{2062}\u{2063}\u{206A}\u{206b}\u{206c}\u{206d}\
    \u{206E}\u{206F}\u{3000}\u{3164}\u{feff}\u{ffa0}\u{fff9}\u{fffa}\u{fffb}\
    ¦‖∣|,.;()[]{}=*#∗+×·÷<>!?:~/\\\"'«»„”“‘’`´‛′›‹…¿¡‼⁇⁈⁉™®\u{203d}\u{00B6}\u{FFEB}\u{2E2E}\
    \u{2012}\u{2013}\u{2014}\u{2015}\
    \u{2500}\u{3161}\u{2713}\
    \u{25CF}\u{25CB}\u{25C6}\u{27A2}\u{25A0}\u{25A1}\u{2605}\u{274F}\u{2794}\u{21B5}\u{2756}\u{25AA}\u{2751}\u{2022}\
    \u{2B9A}\u{2265}\u{2192}\u{21FE}\u{21C9}\u{21D2}\u{21E8}\u{21DB}\
    \u{00b9}\u{00b2}\u{00b3}\u{2070}\u{2071}\u{2074}\u{2075}\u{2076}\u{2077}\u{2078}\u{2079}\
    \t\n\r\u{000B}";

/// The invisible separators which languages with their own list of separators have in common.
const SPACES: &str = "\u{0020}\u{00A0}\u{115f}\u{1160}\u{1680}\
    \u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\
    \u{2008}\u{2009}\u{200A}\u{200B}\u{200c}\u{200d}\u{200e}\u{200f}\
    \u{2028}\u{2029}\u{202a}\u{202b}\u{202c}\u{202d}\u{202e}\u{202f}\
    \u{205F}\u{2060}\u{2061}\u{2062}\u{2063}\u{206A}\u{206b}\u{206c}\u{206d}\
    \u{206E}\u{206F}\u{3000}\u{3164}\u{feff}\u{ffa0}\u{fff9}\u{fffa}\u{fffb}";

// Stand for characters which must not separate words. They are only used while splitting.
const DOT: &str = "\u{E003}";
const COMMA: &str = "\u{E001}";
const SPACE: &str = "\u{E002}";
const COLON: &str = "\u{E004}";
const APOSTROPHE: &str = "\u{E00A}";
const CURLY_APOSTROPHE: &str = "\u{E00B}";
const SLASH: &str = "\u{E007}";
const MASKED: &[(&str, &str)] = &[
    (DOT, "."),
    (COMMA, ","),
    (SPACE, " "),
    (COLON, ":"),
    (APOSTROPHE, "'"),
    (CURLY_APOSTROPHE, "’"),
    (SLASH, "/"),
];

/// Words with a hyphen which are not split even though they are not in the dictionary, in lowercase
const COMPOUNDS: &[&str] = &[
    "mers-cov", "mcgraw-hill", "sars-cov-2", "sars-cov", "ph-metre", "ph-metres", "anti-ivg", "anti-uv", "anti-vih",
    "al-qaïda", "al-qaida",
];

fn unmask(text: &str) -> String {
    let mut text = text.to_string();
    if text.contains(|char| ('\u{E001}'..='\u{E00B}').contains(&char)) {
        for (mask, original) in MASKED {
            text = text.replace(mask, original);
        }
    }
    text
}

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern.to_string())
}

/// The same for uppercase and lowercase letters
fn regex_ignoring_case(pattern: &str) -> Regex {
    Regex::new(format!("{}(?i)", pattern))
}

/// Replacements which hide characters from the splitting.
struct Masks(Vec<(Regex, String)>);

impl Masks {
    fn new(masks: &[(&str, &str)]) -> Self {
        Masks(
            masks
                .iter()
                .map(|(pattern, replacement)| (regex(pattern), replacement.to_string()))
                .collect(),
        )
    }

    fn apply(&self, text: &str) -> String {
        self.0
            .iter()
            .fold(text.to_string(), |text, (regex, replacement)| {
                regex.replace_all(&text, replacement)
            })
    }
}

/// Splits the text before and after each separator.
fn split_at<'t>(text: &'t str, is_separator: impl Fn(char) -> bool) -> Vec<&'t str> {
    let mut parts = Vec::new();
    let mut start = 0;
    for (position, separator) in text.char_indices().filter(|(_, char)| is_separator(*char)) {
        if start < position {
            parts.push(&text[start..position]);
        }
        start = position + separator.len_utf8();
        parts.push(&text[position..start]);
    }
    if start < text.len() {
        parts.push(&text[start..]);
    }
    parts
}

fn split_at_any(text: &str, separators: &str) -> Vec<String> {
    split_at(text, |char| separators.contains(char))
        .into_iter()
        .map(String::from)
        .collect()
}

/// Splits the text into words, which consist of the given characters or letters, and other characters.
fn split_words(text: &str, other_word_characters: &str) -> Vec<String> {
    let is_word_character = |char: char| {
        char.is_alphabetic() && is_letter(char)
            || char.is_ascii_digit()
            || ('\u{300}'..='\u{36F}').contains(&char)
            || ('\u{E001}'..='\u{E00B}').contains(&char)
            || other_word_characters.contains(char)
    };
    let mut words: Vec<String> = Vec::new();
    for part in split_at(text, |char| !is_word_character(char)) {
        match words.last_mut() {
            // variation selectors belong to the character before
            Some(last) if part.chars().all(|char| ('\u{FE00}'..='\u{FE0F}').contains(&char)) => {
                last.push_str(part)
            }
            _ => words.push(part.to_string()),
        }
    }
    words
}

/// Whether this is a letter (`\p{L}`). Some other characters are alphabetic too, like Roman numerals and vowel signs.
fn is_letter(char: char) -> bool {
    static LETTER: Lazy<Regex> = Lazy::new(|| regex(r"^\p{L}$"));
    char.is_ascii_alphabetic() || LETTER.is_match(char.encode_utf8(&mut [0; 4]))
}

/// Calls the function with the text without hyphens at its start and end, which are tokens.
fn split_hyphens(text: &str, tokens: &mut Vec<String>, split: impl FnOnce(&str, &mut Vec<String>)) {
    if text.chars().all(|char| char == '-') {
        tokens.extend(text.chars().map(String::from));
        return;
    }
    let without_start = text.trim_start_matches('-');
    let inner = without_start.trim_end_matches('-');
    tokens.extend((0..text.len() - without_start.len()).map(|_| "-".to_string()));
    split(inner, tokens);
    tokens.extend((0..without_start.len() - inner.len()).map(|_| "-".to_string()));
}

/// The groups of the first pattern which matches.
fn first_match(patterns: &[Regex], text: &str) -> Option<Vec<String>> {
    patterns.iter().find_map(|pattern| {
        let captures = pattern.captures(text)?;
        Some(
            (1..captures.len())
                .filter_map(|i| captures.get(i))
                .map(|group| group.as_str().to_string())
                .filter(|group| !group.is_empty())
                .collect(),
        )
    })
}

fn is_tagged(tagger: &Tagger, word: &str) -> bool {
    let word = word.replace('\u{AD}', "").replace('’', "'");
    has_tag(tagger, &word, |_| true)
}

fn has_tag(tagger: &Tagger, word: &str, is_match: impl Fn(&str) -> bool) -> bool {
    let has_tag = tagger.get_tags(word).any(|data| {
        let tag = data.pos().as_str();
        !matches!(tag, "" | "UNKNOWN") && is_match(tag)
    });
    has_tag
}

/// Adds a word, which is split at hyphens if it is not in the dictionary.
fn add_compound(word: &str, tagger: &Tagger, tokens: &mut Vec<String>) {
    if !word.contains('-') || is_tagged(tagger, word) || COMPOUNDS.contains(&word.to_lowercase().as_str()) {
        tokens.push(word.to_string());
    } else {
        tokens.extend(split_at_any(word, "-"));
    }
}

/// The word without characters which LanguageTool ignores in this language: soft hyphens and accents. All apostrophes
/// are the same one, which is the typographic one in Breton.
pub(super) fn clean<'t>(word: &'t str, language: &str) -> Cow<'t, str> {
    let is_ignored = |char| match char {
        '\u{AD}' => true,
        '\u{301}' => matches!(language, "be" | "ru" | "uk"),
        '\u{300}' => matches!(language, "be" | "ru"),
        _ => false,
    };
    let is_other_apostrophe = |char| match char {
        '\u{2019}' => matches!(language, "be" | "en" | "uk"),
        '\u{2BC}' => language == "uk",
        _ => false,
    };
    if language == "br" {
        const OTHER_APOSTROPHES: &[char] = &['\'', '‘', 'ʼ'];
        return if word.contains(OTHER_APOSTROPHES) && word.chars().nth(1).is_some() {
            word.replace(OTHER_APOSTROPHES, "’").into()
        } else {
            word.into()
        };
    }
    let has_other_apostrophe = word.contains(is_other_apostrophe);
    if !has_other_apostrophe && !word.contains(is_ignored) || word.chars().all(is_ignored) || word == "\u{2019}" {
        return word.into();
    }
    let word = word.replace(is_ignored, "");
    if has_other_apostrophe {
        word.replace(is_other_apostrophe, "'").into()
    } else {
        word.into()
    }
}

/// Splits a sentence into words, separators and whitespace, in the way of the language.
pub(crate) fn split(text: &str, language: &str, tagger: &Tagger) -> Vec<Range<usize>> {
    let tokens = match language {
        "ar" => split_at_any(text, &format!("{}،؟؛-", SEPARATORS)),
        "be" => split_at(text, |char| SEPARATORS.contains(char) && !"'’".contains(char))
            .into_iter()
            .map(String::from)
            .collect(),
        "br" => breton(text),
        "ca" => catalan(text, tagger),
        "crh" => crimean_tatar(text),
        "de" | "de-DE-x-simple-language" => split_at_any(text, &format!("{}_‚", SEPARATORS)),
        "en" => english(text, tagger),
        "eo" => esperanto(text),
        "es" => spanish(text, tagger),
        "fa" => split_at_any(text, &format!("{}،؟؛", SEPARATORS)),
        "fr" => french(text, tagger),
        "gl" => galician(text),
        "km" => split_at_any(text, &format!("{}\u{17D4}\u{17D5},.;()[]{{}}«»!?:\"'’‘„“”…\\/\t\n", SPACES)),
        "ml" => split_at_any(text, "\u{0020}\u{00A0}\u{115f}\u{1160}\u{1680},.;()[]{}!?:\"'’‘„“”…\\/\t\n"),
        "nl" => dutch(text),
        "pl" => polish(text, tagger),
        "pt" => portuguese(text, tagger),
        "ro" => split_at_any(text, &format!("{},.;()[]{{}}!?:\"'’‘„“”…\\/\t\n\r«»<>%°-|=", SPACES)),
        "ru" => russian(text),
        "tl" => split_at_any(text, &format!("{}-", SEPARATORS)),
        "uk" => super::ukrainian::split(text),
        _ => split_at_any(text, SEPARATORS),
    };
    let tokens = if language == "ml" || language == "uk" {
        tokens
    } else {
        join_urls(join_emails(tokens))
    };

    // some characters are replaced by others, but their number stays the same
    let mut rest = text.char_indices().map(|(position, _)| position).chain(Some(text.len()));
    let mut start = rest.next().unwrap_or(0);
    let ranges: Vec<_> = tokens
        .iter()
        .filter(|token| !token.is_empty())
        .map(|token| {
            let end = rest.nth(token.chars().count() - 1).unwrap_or(text.len());
            let range = start..end;
            start = end;
            range
        })
        .collect();
    debug_assert_eq!(start, text.len(), "{:?}: {:?}", text, tokens);
    ranges
}

/// Whether a "’" between these two texts is an apostrophe, and not the end of a quotation in ‘single marks’.
pub(super) fn is_apostrophe(before: &str, after: &str) -> bool {
    let is_in_word = |after: &str| after.starts_with(char::is_alphabetic);
    let is_quoted = before.rfind('‘').map_or(false, |opening| {
        !before[opening..].match_indices('’').any(|(i, mark)| !is_in_word(&before[opening + i + mark.len()..]))
    });
    is_in_word(after) || !is_quoted
}

fn breton(text: &str) -> Vec<String> {
    // "c’h" is a letter, other apostrophes end a word: "n’eo" -> "n’", "eo"
    static LETTER: Lazy<Masks> = Lazy::new(|| Masks::new(&[(r"([Cc])['’‘ʼ]([Hh])", "$1\u{E00A}$2")]));
    static END: Lazy<Regex> = Lazy::new(|| regex(r"(\p{L})['’‘ʼ]"));
    const SPLIT: &str = "\u{E010}";
    let text = END.replace_all(&LETTER.apply(text), &format!("$1{}{}", APOSTROPHE, SPLIT));
    split_at_any(&text, &format!("{}{}", SEPARATORS, SPLIT))
        .into_iter()
        .filter(|token| token != SPLIT)
        .map(|token| unmask(&token))
        .collect()
}

fn esperanto(text: &str) -> Vec<String> {
    // "dank'" is one word, "l'espero" two
    static END: Lazy<Regex> =
        Lazy::new(|| regex("(?<!')\\b([a-zA-ZĉĝĥĵŝŭĈĜĤĴŜŬ]+)'(?![a-zA-ZĉĝĥĵŝŭĈĜĤĴŜŬ-])"));
    static INSIDE: Lazy<Regex> =
        Lazy::new(|| regex("(?<!')\\b([a-zA-ZĉĝĥĵŝŭĈĜĤĴŜŬ]+)'(?=[a-zA-ZĉĝĥĵŝŭĈĜĤĴŜŬ-])"));
    const SPLIT: &str = "\u{E010}";
    let text = END.replace_all(text, &format!("$1{}", APOSTROPHE));
    let text = INSIDE.replace_all(&text, &format!("$1{}{}", APOSTROPHE, SPLIT));
    split_at_any(&text, &format!("{}{}", SEPARATORS, SPLIT))
        .into_iter()
        .filter(|token| token != SPLIT)
        .map(|token| unmask(&token))
        .collect()
}

fn crimean_tatar(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    for token in split_at_any(text, SEPARATORS) {
        match token.strip_suffix('-') {
            Some(word) if !word.is_empty() => tokens.extend(vec![word.to_string(), "-".to_string()]),
            _ => tokens.push(token),
        }
    }
    tokens
}

fn english(text: &str, tagger: &Tagger) -> Vec<String> {
    static CONTRACTIONS: Lazy<Vec<Regex>> = Lazy::new(|| {
        [
            r"^(fo['’]c['’]sle|rec['’][ds]|OK['’]d|cc['’][ds]|DJ['’][d]|[pd]m['’]d|rsvp['’]d)$",
            r"^(['’]?)(are|is|were|was|do|does|did|have|has|had|wo|would|ca|could|sha|should|must|ai|ought|might|need|may|am|dare|das|dass|hai|used|use)(n['’]t)$",
            r"^(.+)(['’]m|['’]re|['’]ll|['’]ve|['’]d|['’]s)(['’-]?)$",
            r"^(['’]t)(was|were|is)$",
        ]
        .iter()
        .map(|pattern| regex_ignoring_case(pattern))
        .collect()
    });
    let has_apostrophe = |text: &str| text.contains('\'') || text.contains('’');

    let mut tokens = Vec::new();
    let words = split_words(text, "±§©@€£¥$-\u{A8}°%‰‱&\u{FFFD}\u{AD}\u{AC}\u{FF0C}\u{FF1F}'’");
    for word in words {
        let parts = if has_apostrophe(&word) {
            first_match(&CONTRACTIONS, &word)
        } else {
            None
        };
        for part in parts.unwrap_or_else(|| vec![word]) {
            split_hyphens(&part, &mut tokens, |part, tokens| {
                if !has_apostrophe(part)
                    || is_tagged(tagger, part)
                    || COMPOUNDS.contains(&part.to_lowercase().as_str())
                {
                    tokens.push(part.to_string());
                } else {
                    tokens.extend(split_at_any(part, "'’"));
                }
            });
        }
    }
    tokens
}

fn spanish(text: &str, tagger: &Tagger) -> Vec<String> {
    static MASKS: Lazy<Masks> = Lazy::new(|| {
        Masks::new(&[
            (r"([0-9])\.([0-9])", "$1\u{E003}$2"),
            (r"([0-9]),([0-9])", "$1\u{E001}$2"),
            (r"\b([0-9]+)\.(º|ª|o|a|er|os|as)\b(?i)", "$1\u{E003}$2"),
        ])
    });
    let text = MASKS.apply(&text.replace(|char| "\u{2010}\u{2011}".contains(char), "-"));
    let mut tokens = Vec::new();
    for word in split_words(&text, ROMANCE_WORD_CHARACTERS) {
        let word = unmask(&word);
        // "económico-social" is only known to the tagger of Spanish
        if word.contains('-') && !super::spanish::tags(tagger, &word.replace('\u{AD}', "")).is_empty() {
            tokens.push(word);
        } else {
            add_compound(&word, tagger, &mut tokens);
        }
    }
    tokens
}

/// Characters of words in Spanish and Catalan besides letters and digits. French has the same ones except "·".
const ROMANCE_WORD_CHARACTERS: &str = "§©@€£$_·-\u{A8}\u{2070}\u{2071}\u{2072}\u{2073}\u{2074}\u{2075}\u{2076}\u{2077}\
    \u{2078}\u{2079}\u{207A}\u{207B}\u{207C}\u{207D}\u{207E}\u{207F}\u{2080}\u{2081}\u{2082}\u{2083}\u{2084}\u{2085}\
    \u{2086}\u{2087}\u{2088}\u{2089}\u{208A}\u{208B}\u{208C}\u{208D}\u{208E}\u{208F}\u{2090}\u{2091}\u{2092}\u{2093}\
    \u{2094}\u{2095}\u{2096}\u{2097}\u{2098}\u{2099}\u{209A}\u{209B}\u{209C}\u{209D}\u{209E}\u{209F}\
    °%‰‱&\u{FFFD}\u{AD}\u{AC}";

fn french(text: &str, tagger: &Tagger) -> Vec<String> {
    static MASKS: Lazy<Masks> = Lazy::new(|| {
        Masks::new(&[
            ("(\\p{L})'([\\p{L}1\"‘“«])", "$1\u{E00A}$2"),
            ("(\\p{L})’([\\p{L}1\"‘“«])", "$1\u{E00B}$2"),
            (r"([0-9])\.([0-9])", "$1\u{E003}$2"),
            (r"([0-9]),([0-9])", "$1\u{E001}$2"),
            (r"([0-9]) ([0-9]{3}) ([0-9]{3})\b", "$1\u{E002}$2\u{E002}$3"),
            // no thousands separator after four digits
            (r"(?<![0-9]{4})(?<=[0-9]) ([0-9]{3})\b", "\u{E002}$1"),
        ])
    });
    static PATTERNS: Lazy<Vec<Regex>> = Lazy::new(|| {
        const ELISIONS: &str = "([cç]['’]|j['’]|n['’]|m['’]|t['’]|s['’]|l['’]|d['’]|qu['’]|jusqu['’]|lorsqu['’]|puisqu['’]|quoiqu['’])";
        const PRONOUNS: &str = "(-ce|-elle|-t-elle|-elles|-t-elles|-en|-il|-t-il|-ils|-t-ils|-je|-la|-le|-les|-leur|-lui|-moi|-nous|-on|-t-on|-toi|-tu|-vous|-vs|-y)";
        vec![
            // words not to be split
            regex_ignoring_case("^(c['’]te?|m['’]as-tu-vu|c['’]est-à-dire|add-on|add-ons|rendez-vous|garde-à-vous|chez-eux|chez-moi|chez-nous|chez-soi|chez-toi|chez-vous)$"),
            regex_ignoring_case(&format!("^{}([^-]*){}$", ELISIONS, PRONOUNS)),
            // "l'homme" -> "l'", "homme"
            regex_ignoring_case(&format!("^{}([^'’-].*)$", ELISIONS)),
            regex_ignoring_case(&format!("^([^0-9-]+){}{}$", PRONOUNS, PRONOUNS)),
            regex_ignoring_case("^([^-]*)(-t|-m)(['’]en|['’]y)$"),
            regex_ignoring_case("^(.*)(-t-elle|-t-elles|-t-il|-t-ils|-t-on)$"),
            regex_ignoring_case(&format!("^(.*){}$", PRONOUNS)),
        ]
    });
    const NOT_SPLIT: &[&str] = &[
        "c'est-à-dire", "add-on", "add-ons", "rendez-vous", "garde-à-vous", "chez-eux", "chez-moi", "chez-nous",
        "chez-soi", "chez-toi", "chez-vous", "m'as-tu-vu",
    ];

    let text = MASKS.apply(&text.replace(|char| "\u{2010}\u{2011}".contains(char), "-"));
    let mut tokens = Vec::new();
    for word in split_words(&text, &ROMANCE_WORD_CHARACTERS.replace('·', "")) {
        split_hyphens(&unmask(&word), &mut tokens, |word, tokens| {
            for part in first_match(&PATTERNS, word).unwrap_or_else(|| vec![word.to_string()]) {
                if NOT_SPLIT.contains(&part.to_lowercase().as_str()) {
                    tokens.push(part);
                } else {
                    // words with a prefix which only the tagger of French knows are not split
                    let plain = part.replace('\u{AD}', "").replace('’', "'");
                    if super::french::tags(tagger, &plain).is_empty() {
                        add_compound(&part, tagger, tokens);
                    } else {
                        tokens.push(part);
                    }
                }
            }
        });
    }
    tokens
}

fn catalan(text: &str, tagger: &Tagger) -> Vec<String> {
    static MASKS: Lazy<Masks> = Lazy::new(|| {
        Masks::new(&[
            // wrong "l·l"
            ("([aeiouàéèíóòúïüAEIOUÀÈÉÍÒÓÚÏÜ]l)\\.(l[aeiouàéèíóòúïü])", "$1\u{E003}$2"),
            ("([AEIOUÀÈÉÍÒÓÚÏÜ]L)\\.(L[AEIOUÀÈÉÍÒÓÚÏÜ])", "$1\u{E003}$2"),
            ("(\\p{L})'([\\p{L}\"‘“«])", "$1\u{E00A}$2"),
            ("([dlDL])'([0-9])", "$1\u{E00A}$2"),
            ("(\\p{L})’([\\p{L}\"‘“«])", "$1\u{E00B}$2"),
            ("([dlDL])’([0-9])", "$1\u{E00B}$2"),
            (r"([0-9])\.([0-9])", "$1\u{E003}$2"),
            (r"([0-9]),([0-9])", "$1\u{E001}$2"),
            (r"([0-9]) ([0-9]{3}) ([0-9]{3})", "$1\u{E002}$2\u{E002}$3"),
            // no thousands separator after four digits
            (r"(?<![0-9]{4})(?<=[0-9]) ([0-9]{3})", "\u{E002}$1"),
        ])
    });
    static PATTERNS: Lazy<Vec<Regex>> = Lazy::new(|| {
        // the pronouns after a verb
        const PRONOUN: &str = "(['’]en|['’]hi|['’]ho|['’]l|['’]ls|['’]m|['’]n|['’]ns|['’]s|['’]t|-el|-els|-em|-en|-ens|-hi|-ho|-l|-la|-les|-li|-lo|-los|-m|-me|-n|-ne|-nos|-s|-se|-t|-te|-us|-vos)";
        const ELISION: &str = "([lnmtsd]['’])";
        let mut patterns = vec![
            // "l'home" -> "l'", "home"
            regex_ignoring_case(&format!("^{}([^'’-]*)$", ELISION)),
            regex_ignoring_case("^(qui-sap-lo|qui-sap-la|qui-sap-los|qui-sap-les)|(Castella)(-)(la)$"),
        ];
        // "Emporta-te'ls-hi" -> "Emporta", "-te", "'ls", "-hi"
        for count in [3, 2].iter() {
            let pronouns = PRONOUN.repeat(*count);
            patterns.push(regex_ignoring_case(&format!("^{}(.{{2,}}){}$", ELISION, pronouns)));
            patterns.push(regex_ignoring_case(&format!("^(.{{2,}}){}$", pronouns)));
        }
        patterns.push(regex_ignoring_case(&format!("^{}(.{{2,}}){}$", ELISION, PRONOUN)));
        patterns.push(regex_ignoring_case(&format!("^(.+[^wo]){}$", PRONOUN)));
        patterns.push(regex_ignoring_case(&format!("^{}(.*)$", ELISION)));
        patterns
    });

    let text = text
        .replace(|char| "\u{2010}\u{2011}".contains(char), "-")
        .replace('\u{2BC}', "’");
    let mut tokens = Vec::new();
    for word in split_words(&MASKS.apply(&text), ROMANCE_WORD_CHARACTERS) {
        split_hyphens(&unmask(&word), &mut tokens, |word, tokens| {
            // contractions of a preposition and an article
            let preposition = match word.to_lowercase().as_str() {
                "al" | "als" => 1,
                "del" | "dels" | "pel" | "pels" | "can" => 2,
                _ => 0,
            };
            if preposition > 0 {
                tokens.push(word[..preposition].to_string());
                tokens.push(word[preposition..].to_string());
            } else if word.contains(|char| "'’-".contains(char)) {
                for part in first_match(&PATTERNS, word).unwrap_or_else(|| vec![word.to_string()]) {
                    add_catalan(&part, tagger, tokens);
                }
            } else {
                tokens.push(word.to_string());
            }
        });
    }
    tokens
}

fn add_catalan(word: &str, tagger: &Tagger, tokens: &mut Vec<String>) {
    // "Sàsser-l'Alguer"
    static HYPHEN_ARTICLE: Lazy<Regex> = Lazy::new(|| regex(r"^(\p{L}+)(-)([Ll]['’])(\p{L}+)$"));
    let last = word.chars().last().filter(|last| "'’".contains(*last));
    if !word.contains('-') && last.is_none()
        || is_tagged(tagger, word)
        // wrong "l·l"
        || is_tagged(tagger, &word.replace("l-l", "l·l"))
    {
        tokens.push(word.to_string());
    } else if let Some(last) = last.filter(|last| word.len() > last.len_utf8()) {
        add_catalan(&word[..word.len() - last.len_utf8()], tagger, tokens);
        tokens.push(last.to_string());
    } else if let Some(parts) = first_match(std::slice::from_ref(&HYPHEN_ARTICLE), word) {
        for part in parts {
            add_catalan(&part, tagger, tokens);
        }
    } else {
        add_compound(word, tagger, tokens);
    }
}

/// Numbers, times and ordinals which are one token in Galician and Portuguese
static NUMBERS: Lazy<Masks> = Lazy::new(|| {
    Masks::new(&[
        (r"([0-9]),([0-9])", "$1\u{E001}$2"),
        (r"([0-9]{2})\.([0-9]{2})\.([0-9]{4})", "$1\u{E003}$2\u{E003}$3"),
        (r"([0-9])\.([0-9])", "$1\u{E003}$2"),
        (r"([0-9])\.([aoªºᵃᵒ][sˢ]?)(?i)", "$1\u{E003}$2"),
        (r"([0-9]):([0-9])", "$1\u{E004}$2"),
    ])
});

/// Masks the spaces in "2 000 000".
fn mask_number_spaces(text: &str, number: &Regex) -> String {
    let mut masked = String::with_capacity(text.len());
    let mut last_end = 0;
    for number in number.find_iter(text) {
        masked.push_str(&text[last_end..number.start()]);
        masked.push_str(&number.as_str().replace(' ', SPACE));
        last_end = number.end();
    }
    masked.push_str(&text[last_end..]);
    masked
}

fn galician(text: &str) -> Vec<String> {
    static SPACED: Lazy<Regex> =
        Lazy::new(|| regex(r"(?:(?<=^)|(?<=[\s(]))[0-9]{1,3}(?: [0-9]{3})+(?=[\s(]|$)"));
    let separators = format!(
        "{}-\u{2013}\u{2014}\u{2015}*+×∗·÷:=≠≂≃≄≅≆≇≈≉≤≥≪≫∧∨∩∪∈∉∊∋∌∍,.;<>()[]{{}}¿¡!?:\"«»`'’‘„“”…\\/\t\r\n",
        SPACES
    );
    split_at_any(&mask_number_spaces(&NUMBERS.apply(text), &SPACED), &separators)
        .iter()
        .map(|token| unmask(token))
        .collect()
}

fn portuguese(text: &str, tagger: &Tagger) -> Vec<String> {
    static SPACED: Lazy<Regex> = Lazy::new(|| {
        regex("(?:(?<=^)|(?<=[\\s(]))[0-9]{1,3}(?: [0-9]{3})+(?:[\u{E001}\u{E003}][0-9]+)?(?=[^0-9]|$)")
    });
    static WORD: Lazy<Regex> = Lazy::new(|| {
        const CHARACTERS: &str = "°^\\-\\p{L}0-9\u{300}-\u{36F}\u{A8}\u{2070}-\u{209F}\u{E001}-\u{E004}_";
        regex(&format!(
            "[−@€£$¢¥¤]?[{0}]+[€£$%‰‱ºªᵃᵒˢ]?|[^{0}]",
            CHARACTERS.replace("°^", "°\\^")
        ))
    });
    static CURRENCY: Lazy<Regex> = Lazy::new(|| {
        const SYMBOL: &str = "([A-Z]*[฿₿₵¢₡$₫֏€ƒ₲₴₭₾₺₼₦₱£៛₽₹₪৳₸₮₩¥¤])";
        const VALUE: &str = r"([0-9]+(?:[.,][0-9]+)*)";
        regex(&format!("^(?:{0}{1}|{1}{0})$", SYMBOL, VALUE))
    });

    let text = mask_number_spaces(&NUMBERS.apply(text), &SPACED);
    let mut tokens: Vec<String> = Vec::new();
    for word in WORD.find_iter(&text) {
        let word = unmask(word.as_str());
        if let (Some(last), true) = (
            tokens.last_mut(),
            word.chars().all(|char| ('\u{FE00}'..='\u{FE0F}').contains(&char)),
        ) {
            last.push_str(&word);
        } else if let Some(parts) = first_match(std::slice::from_ref(&CURRENCY), &word) {
            tokens.extend(parts);
        } else {
            add_compound(&word, tagger, &mut tokens);
        }
    }
    tokens
}

fn dutch(text: &str) -> Vec<String> {
    const QUOTES: &str = "'`’‘´";
    let is_quote = |char: char| QUOTES.contains(char);
    let mut tokens = Vec::new();
    for token in split_at(text, |char| {
        (SEPARATORS.contains(char) || char == '_') && !is_quote(char)
    }) {
        // "oma's" is one word
        let without_start = token.trim_start_matches(is_quote);
        let word = without_start.trim_end_matches(is_quote);
        let start = &token[..token.len() - without_start.len()];
        let end = &without_start[word.len()..];
        if !end.is_empty() && !start.is_empty() && !word.is_empty() {
            // only one quote on each side is split off
            let first = token.chars().next().map_or(0, char::len_utf8);
            let last = token.chars().last().map_or(0, char::len_utf8);
            tokens.push(token[..first].to_string());
            tokens.push(token[first..token.len() - last].to_string());
            tokens.push(token[token.len() - last..].to_string());
        } else {
            tokens.extend(start.chars().map(String::from));
            tokens.extend(Some(word.to_string()).filter(|word| !word.is_empty()));
            tokens.extend(end.chars().map(String::from));
        }
    }
    tokens
}

fn polish(text: &str, tagger: &Tagger) -> Vec<String> {
    /// Words with these prefixes are not split
    const PREFIXES: &[&str] = &[
        "arcy", "neo", "pre", "anty", "eks", "bez", "beze", "ekstra", "hiper", "infra", "kontr", "maksi", "midi",
        "między", "mini", "nad", "nade", "około", "ponad", "post", "pro", "przeciw", "pseudo", "super", "śród",
        "ultra", "wice", "wokół", "wokoło",
    ];
    let mut tokens = Vec::new();
    for token in split_at_any(text, &format!("{}‚", SEPARATORS)) {
        if token.len() == 1 || !token.contains('-') {
            tokens.push(token);
        } else if let Some(word) = token.strip_suffix('-') {
            tokens.push(word.to_string());
            tokens.push("-".to_string());
        } else if let Some(rest) = token.strip_prefix('-') {
            tokens.push("-".to_string());
            tokens.extend(polish(rest, tagger));
        } else {
            let parts: Vec<&str> = token.split('-').collect();
            let has = |part: usize, start: &str| has_tag(tagger, parts[part], |tag| tag.contains(start));
            let is_adverbial = |part: usize| has_tag(tagger, parts[part], |tag| tag == "adja");
            let is_number = parts[parts.len() - 1].starts_with(char::is_numeric);
            let is_compound = !PREFIXES.contains(&parts[0])
                && (is_number
                    || !is_tagged(tagger, &token)
                        && match parts.len() {
                            // "niemiecko-indonezyjski", "kobieta-wojownik", "osiemnaście-dwadzieścia"
                            2 => {
                                is_adverbial(0) && has(1, "adj:")
                                    || has(0, "subst:") && has(1, "subst:")
                                    || has(0, "num:") && has(1, "num:")
                            }
                            3 => is_adverbial(0) && is_adverbial(1) && has(2, "adj:"),
                            _ => false,
                        });
            if is_compound {
                tokens.extend(split_at_any(&token, "-"));
            } else {
                tokens.push(token);
            }
        }
    }
    tokens
}

fn russian(text: &str) -> Vec<String> {
    // a dot after a space belongs to the next word (".net") unless there is another space after it
    static DOT_BEFORE_WORD: Lazy<Masks> = Lazy::new(|| Masks::new(&[(r" \.(?! |\. )", " \u{E003}")]));
    let text = text
        .replace("б/у", &format!("б{}у", SLASH))
        .replace("б/н", &format!("б{}н", SLASH));
    split_at_any(&DOT_BEFORE_WORD.apply(&text), SEPARATORS)
        .iter()
        .map(|token| unmask(token))
        .collect()
}

const PROTOCOLS: &[&str] = &[
    "http", "https", "ws", "wss", "ftp", "ftps", "sftp", "file", "mailto", "tel", "sms", "git", "ssh", "data",
    "magnet", "smb", "slack", "spotify",
];

fn join_emails(tokens: Vec<String>) -> Vec<String> {
    static EMAIL: Lazy<Regex> = Lazy::new(|| {
        regex(r"(?<!:)@?\b[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\]|(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,})\b")
    });
    if !tokens.iter().any(|token| token.contains('@')) {
        return tokens;
    }
    let text = tokens.concat();
    let mut joined = Vec::new();
    let mut tokens = tokens.into_iter();
    let mut position = 0;
    for email in EMAIL.find_iter(&text) {
        while position < email.end() {
            let token = tokens.next().expect("the text consists of the tokens");
            // the address can start or end inside of a token
            let start = position;
            position += token.len();
            if start < email.start() {
                joined.push(token[..token.len().min(email.start() - start)].to_string());
            }
            if start <= email.start() && email.start() < position {
                joined.push(email.as_str().to_string());
            }
            if position > email.end() {
                joined.push(text[email.end()..position].to_string());
            }
        }
    }
    joined.extend(tokens);
    joined
}

fn is_domain(token: &str) -> bool {
    token.len() > 1
        && !token.starts_with('-')
        && token.chars().all(|char| char.is_ascii_alphanumeric() || char == '-')
}

fn url_starts(tokens: &[String], i: usize) -> bool {
    let has = |offset: usize, text: &str| tokens.get(i + offset).map_or(false, |token| token == text);
    PROTOCOLS.contains(&tokens[i].as_str()) && has(1, ":") && has(2, "/") && has(3, "/")
        || has(0, "www") && has(1, ".")
        // only with a slash, "end.Start" is a missing space
        || has(1, ".") && has(3, "/") && is_domain(&tokens[i]) && is_domain(&tokens[i + 2])
        || has(1, ".") && has(3, ".") && has(5, "/")
            && is_domain(&tokens[i]) && is_domain(&tokens[i + 2]) && is_domain(&tokens[i + 4])
}

fn url_ends(tokens: &[String], i: usize, quote: Option<&String>) -> bool {
    let is_space = |token: &str| token.chars().all(char::is_whitespace);
    let token = tokens[i].as_str();
    let is_quote = quote.map_or(false, |quote| quote == token);
    let is_url_part = token.chars().all(|char| {
        char.is_ascii_alphanumeric() || ('$'..='_').contains(&char) || "ÄÖÜäöü!#~".contains(char)
    });
    if is_space(token) || token == ")" || token == "]" || !is_url_part {
        return true;
    }
    match tokens.get(i + 1) {
        Some(next) => {
            (is_space(next) || ["\"", "»", "«", "‘", "’", "“", "”", "'", "."].contains(&next.as_str()))
                && ([".", ",", ";", ":", "!", "?"].contains(&token) || is_quote)
        }
        None => token == "." || is_quote,
    }
}

fn join_urls(tokens: Vec<String>) -> Vec<String> {
    let mut joined = Vec::with_capacity(tokens.len());
    let mut url: Option<(String, Option<&String>)> = None;
    if !tokens.iter().any(|token| token == "/" || token == "www") {
        return tokens;
    }
    for i in 0..tokens.len() {
        url = match url.take() {
            None if url_starts(&tokens, i) => {
                let quote = if i > 0 { tokens.get(i - 1) } else { None };
                Some((tokens[i].clone(), quote))
            }
            None => {
                joined.push(tokens[i].clone());
                None
            }
            Some((text, quote)) if url_ends(&tokens, i, quote) => {
                joined.push(text);
                joined.push(tokens[i].clone());
                None
            }
            Some((text, quote)) => Some((text + &tokens[i], quote)),
        };
    }
    joined.extend(url.map(|(text, _)| text));
    joined
}

#[cfg(test)]
mod tests {
    use super::*;

    #[track_caller]
    fn check(language: &str, text: &str, expected: &str) {
        let tokens: Vec<_> = split(text, language, &Tagger::default())
            .into_iter()
            .map(|range| &text[range])
            .filter(|token| !token.trim().is_empty())
            .collect();
        assert_eq!(tokens.join("|"), expected);
    }

    #[test]
    fn soft_hyphens_are_no_part_of_a_word() {
        assert_eq!(clean("mas\u{AD}sive", "fr"), "massive");
        assert_eq!(clean("Haus\u{AD}halt", "de"), "Haushalt");
        // alone it stays, and an accent is a part of the word in most languages
        assert_eq!(clean("\u{AD}", "de"), "\u{AD}");
        assert_eq!(clean("e\u{301}", "fr"), "e\u{301}");
    }

    #[test]
    fn urls() {
        check("de", "Siehe https://example.org/a_b?c=1. Ende", "Siehe|https://example.org/a_b?c=1|.|Ende");
        check("it", "(www.example.org)", "(|www.example.org|)");
        check("it", "Schreib max.m@example.org, bitte", "Schreib|max.m@example.org|,|bitte");
        check("it", "fine.Inizio", "fine|.|Inizio");
    }

    #[test]
    fn apostrophes() {
        check("en", "'dog' well-known-", "'|dog|'|well-known|-");
        check("fr", "Rendez-vous qu'il l'a 1 000,5 ?", "Rendez-vous|qu'|il|l'|a|1 000,5|?");
        check("ca", "vindran al poble", "vindran|a|l|poble");
        check("nl", "'s oma's 'huis'", "'|s|oma's|'|huis|'");
        check("br", "N’eo ket c’hoazh", "N’|eo|ket|c’hoazh");
        check("eo", "l'espero dank'", "l'|espero|dank'");
    }

    #[test]
    fn numbers() {
        check("pt", "R$ 2 000,50 às 12:30.", "R$|2 000,50|às|12:30|.");
        check("es", "3.14 y 2.º", "3.14|y|2.º");
    }

    #[test]
    fn apostrophes_and_marks() {
        assert!(is_apostrophe("qual", "è"));
        assert!(is_apostrophe("un po", " di pane"));
        assert!(!is_apostrophe("si dice ‘perché", " o no"));
        assert!(is_apostrophe("si dice ‘qual", "è’"));
        assert!(is_apostrophe("‘l’ora’, un po", " prima"));
        assert!(!is_apostrophe("‘l’ora", ", un po"));
    }
}
