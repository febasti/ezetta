//! Ports of LanguageTool's Java-only built-in rules that have no XML
//! representation. Currently: `UppercaseSentenceStartRule` (LT 6.5) and its
//! Ukrainian subclass `UkrainianUppercaseSentenceStartRule`.

use crate::types::{Sentence, Span, Suggestion};
use crate::utils::regex::Regex;
use once_cell::sync::Lazy;

/// Cross-sentence context of the text-level built-ins, mirroring the state
/// `UppercaseSentenceStartRule` carries while iterating over the sentences of
/// a text (`lastParagraphString`, `isPrevSentenceNumberedList`).
pub(crate) struct TextRuleContext {
    /// This sentence is the only sentence of the checked text
    /// (LT skips single-word one-sentence texts).
    pub is_only_sentence: bool,
    /// The last significant token of the previous sentence, if any.
    pub prev_last_token: Option<String>,
    /// The previous sentence looked like a numbered list item ("1. foo").
    pub prev_numbered_list: bool,
    /// Matches of the rules which need the whole text, for all sentences.
    pub text_suggestions: std::rc::Rc<Vec<Suggestion>>,
}

impl Default for TextRuleContext {
    fn default() -> Self {
        TextRuleContext {
            is_only_sentence: false,
            prev_last_token: None,
            prev_numbered_list: false,
            text_suggestions: Default::default(),
        }
    }
}

// Java's Pattern.matches() is a full match; the anchors keep onig equivalent.
static NUMERALS_EN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\A(?:[a-z]|m{0,4}(?:c[md]|d?c{0,3})(?:x[cl]|l?x{0,3})(?:i[xv]|v?i{0,3}))\z".to_string())
});
static ONLY_LOWERCASE_START: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\A[a-z][A-Z].*\z".to_string()));
static CAMEL_CASE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\A[a-z]+[A-Z][A-Za-z]+\z".to_string()));
static NO_PROTOCOL_URL: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"\A(?:[a-zA-Z0-9][a-zA-Z0-9-]+\.)?[a-zA-Z0-9][a-zA-Z0-9-]+\.[a-zA-Z0-9][a-zA-Z0-9-]+/.*\z".to_string(),
    )
});
static E_MAIL: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r#"(?<!:)\A@?\b[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))\b\z"#.to_string(),
    )
});
static DIGIT_DOT: Lazy<Regex> = Lazy::new(|| Regex::new(r"\A\d+\. .*\z".to_string()));
static LINEBREAK_DIGIT_DOT: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\A.*\n\d+\. \z".to_string()));

static EXCEPTIONS: Lazy<[&'static str; 7]> =
    Lazy::new(|| ["n", "w", "x86", "ⓒ", "ø", "cc", "pH"]);

/// Whether the text starts with "1. " (numbered list detection for the next sentence).
pub(crate) fn is_numbered_list_item(sentence_text: &str) -> bool {
    DIGIT_DOT.is_match(sentence_text) || LINEBREAK_DIGIT_DOT.is_match(sentence_text)
}

/// The last significant (non trailing whitespace/quote) token of a sentence,
/// as `UppercaseSentenceStartRule` tracks between sentences.
pub(crate) fn last_significant_token(sentence: &Sentence) -> Option<String> {
    let tokens: Vec<_> = sentence.iter().collect();
    if tokens.is_empty() {
        return None;
    }
    let last = tokens[tokens.len() - 1].word().as_str().to_string();
    if is_whitespace_or_quote(&last) && tokens.len() >= 2 {
        Some(tokens[tokens.len() - 2].word().as_str().to_string())
    } else {
        Some(last)
    }
}

fn is_whitespace_or_quote(token: &str) -> bool {
    // Java WHITESPACE_OR_QUOTE is a single-char class used with matches()
    let mut chars = token.chars();
    match chars.next() {
        Some(c) => chars.next().is_none() && is_ws_or_quote_char(c),
        None => false,
    }
}

fn is_ws_or_quote_char(c: char) -> bool {
    matches!(
        c,
        ' ' | '"' | '\'' | '„' | '«' | '»' | '‘' | '’' | '“' | '”' | '\n'
    )
}

fn is_quote_start(token: &str, lang: Option<&str>) -> bool {
    let base = [
        "\"", "'", "„", "»", "«", "“", "‘", "¡", "¿",
    ];
    if lang == Some("pt") {
        // pt-BR uses dashes to introduce dialogue
        matches!(token, "\"" | "'" | "„" | "»" | "«" | "“" | "‘" | "¡" | "¿" | "-" | "–" | "—")
    } else {
        base.contains(&token)
    }
}

fn is_dutch_initial(token: &str) -> bool {
    matches!(token, "k" | "m" | "n" | "r" | "s" | "t")
}

pub(crate) fn is_url(token: &str) -> bool {
    for protocol in ["http", "https", "ftp"] {
        if token.starts_with(&format!("{protocol}://")) {
            return true;
        }
    }
    token.starts_with("www.") || NO_PROTOCOL_URL.is_match(token)
}

pub(crate) fn is_email(token: &str) -> bool {
    E_MAIL.is_match(token)
}

fn contains_digit(token: &str) -> bool {
    token.chars().any(|c| c.is_ascii_digit())
}

fn is_ukrainian_list_letter(token: &str) -> bool {
    let mut chars = token.chars();
    match chars.next() {
        Some(c) => {
            chars.next().is_none() && matches!(c, 'а'..='я' | 'і' | 'ї' | 'є' | 'ґ')
        }
        None => false,
    }
}

/// Port of `StringTools.uppercaseFirstChar` (the one-argument version; LT's
/// rule does not use the Dutch IJ variant).
pub(crate) fn uppercase_first_char(s: &str) -> String {
    if s.is_empty() {
        return s.to_string();
    }
    let chars: Vec<char> = s.chars().collect();
    if chars.len() == 1 {
        // Java: str.toUpperCase(Locale.ENGLISH) - a full string uppercasing
        return chars[0].to_uppercase().collect();
    }
    let len = chars.len() - 1;
    let mut pos = 0;
    while len > pos && !chars[pos].is_alphanumeric() {
        pos += 1;
    }
    let first = chars[pos];
    // Java's Character.toUpperCase is a single-character mapping: characters
    // whose uppercase form is multi-char (e.g. ß -> SS) are returned unchanged
    let upper = {
        let mut it = first.to_uppercase();
        let len = it.len();
        match (len, it.next()) {
            (1, Some(c)) => c,
            _ => first,
        }
    };
    let mut out: String = chars[..pos].iter().collect();
    out.push(upper);
    out.extend(chars[pos + 1..].iter());
    out
}

fn is_immunized(token: &crate::types::Token) -> bool {
    token.chunks().iter().any(|c| c == "_immunized")
}

pub(crate) fn is_spelling_ignored_token(token: &crate::types::Token) -> bool {
    token
        .chunks()
        .iter()
        .any(|c| c == "_ignore_spelling" || c == "_immunized")
}

/// Port of `UppercaseSentenceStartRule.match` for a single sentence with the
/// text-level state of the previous sentence.
pub(crate) fn uppercase_sentence_start(
    sentence: &Sentence,
    lang: Option<&str>,
    ctx: &TextRuleContext,
) -> Vec<Suggestion> {
    let tokens: Vec<_> = sentence.iter().collect();
    // LT bails out if there is no real token next to SENT_START
    if tokens.is_empty() {
        return Vec::new();
    }
    // Not useful to complain about a single-word single-sentence text
    if ctx.is_only_sentence && tokens.len() == 1 {
        return Vec::new();
    }

    let first = tokens[0].word().as_str();
    let second = tokens.get(1).map(|t| t.word().as_str());

    // real-token index LT checks (its matchTokenPos minus the SENT_START token)
    let mut idx = 0usize;
    // ignore leading quote characters (tokens.length >= 3 there => 2 real tokens)
    if tokens.len() >= 2 && is_quote_start(first, lang) {
        idx = 1;
    }
    // 't kofschip-style Dutch contractions: "'k heb..." -> check the third token
    if lang == Some("nl")
        && tokens.len() > 2
        && first == "'"
        && second.map_or(false, is_dutch_initial)
    {
        idx = 2;
    }

    let check_token = tokens[idx].word().as_str();

    // UkrainianUppercaseSentenceStartRule: lists like "а) б) в)"
    if lang == Some("uk") && idx == 0 && tokens.len() > 1 {
        if is_ukrainian_list_letter(check_token) && tokens[1].word().as_str() == ")" {
            return Vec::new();
        }
    }

    // the last significant token of this sentence (trailing whitespace or
    // quote ignored)
    let mut last_token = tokens[tokens.len() - 1].word().as_str().to_string();
    if is_whitespace_or_quote(&last_token) && tokens.len() >= 2 {
        last_token = tokens[tokens.len() - 2].word().as_str().to_string();
    }

    let mut prevent_error = false;
    if ctx.prev_last_token.as_deref() == Some(",") || ctx.prev_last_token.as_deref() == Some(";") {
        prevent_error = true;
    }
    if contains_digit(check_token) {
        prevent_error = true;
    }
    // Java's SENTENCE_END1 = "[.?!…]|": matches only the empty string or a
    // single end punctuation. If the previous sentence ended with a real
    // word, this sentence must end with ./?/!/… for the error to count.
    let prev_is_empty_or_punct = match ctx.prev_last_token.as_deref() {
        None => true,
        Some("") => true,
        Some(t) => t.chars().count() == 1 && matches!(t, "." | "?" | "!" | "…"),
    };
    if !prev_is_empty_or_punct && !matches!(last_token.as_str(), "." | "?" | "!" | "…") {
        prevent_error = true;
    }
    // allow lowercase enumerations like "a)" and "iv."
    if idx + 1 < tokens.len() {
        let next = tokens[idx + 1].word().as_str();
        if NUMERALS_EN.is_match(check_token) && (next == "." || next == ")") {
            prevent_error = true;
        }
    }
    if ctx.prev_numbered_list
        || is_url(check_token)
        || is_email(check_token)
        || is_immunized(tokens[0])
    {
        prevent_error = true;
    }

    if !check_token.is_empty() {
        let first_char = check_token.chars().next().unwrap();
        let capitalized = uppercase_first_char(check_token);
        if capitalized != check_token
            && !prevent_error
            && first_char.is_lowercase()
            && !ONLY_LOWERCASE_START.is_match(check_token)
            && !EXCEPTIONS.contains(&check_token)
            && !CAMEL_CASE.is_match(check_token)
        {
            let span = Span::from_positions(tokens[idx].span().start(), tokens[idx].span().end());
            return vec![Suggestion::new(
                "UPPERCASE_SENTENCE_START".to_string(),
                "This sentence does not start with an uppercase letter.".to_string(),
                span,
                vec![capitalized],
            )];
        }
    }

    Vec::new()
}

/// Port of LT's `KhmerSpaceBeforeRule` (AbstractSpaceBeforeRule): a missing
/// real space before the conjunctions ដើម្បី/និង/ពីព្រោះ. LT iterates its
/// token list from index 1 (index 0 is the artificial SENT_START, which
/// never equals " " or "("), so a sentence-initial conjunction fires too;
/// a preceding "(" suppresses the match.
pub(crate) fn khmer_space_before(sentence: &Sentence) -> Vec<Suggestion> {
    const CONJUNCTIONS: [&str; 3] = ["ដើម្បី", "និង", "ពីព្រោះ"];
    let tokens: Vec<_> = sentence.iter().collect();
    let mut out = Vec::new();
    for (idx, token) in tokens.iter().enumerate() {
        let word = token.word().as_str();
        if !CONJUNCTIONS.contains(&word) {
            continue;
        }
        // LT's previous token is " " exactly when real whitespace precedes;
        // our has_space_before covers any whitespace char. "(" suppresses.
        let prev_is_open_paren = idx > 0 && tokens[idx - 1].word().as_str() == "(";
        let missing_space = idx == 0 || (!token.has_space_before() && !prev_is_open_paren);
        if !missing_space {
            continue;
        }
        let span = Span::from_positions(token.span().start(), token.span().end());
        out.push(Suggestion::new(
            "KM_SPACE_BEFORE_CONJUNCTION".to_string(),
            "Missing space before conjunction.".to_string(),
            span,
            vec![format!(" {}", word)],
        ));
    }
    out
}
// ---------------------------------------------------------------------------
// MorfologikSpellerRule / SpellingCheckRule port (LT 6.5)
// ---------------------------------------------------------------------------

/// A word list embedded from `configs/speller/<lang>/`.
fn wordlist(text: &'static str) -> Vec<&'static str> {
    text.lines()
        .map(|l| l.split('#').next().unwrap_or("").trim())
        .filter(|l| !l.is_empty())
        .collect()
}

// include_str with a trailing "\n" appended so concatenated files don't bleed
// their last word together; `wordlist` strips it again via line splitting.
macro_rules! static_ref {
    ($ty:ty = $expr:expr) => {{
        static LIST: Lazy<$ty> = Lazy::new(|| $expr);
        &*LIST
    }};
}

struct SpellingRuleConfig {
    id: &'static str,
    latin_script: bool,
}

/// Rule id the WORD_REPEAT family emits for a language (LT renames it
/// per language). Keep in sync with `builtin_suggestions`.
pub(crate) fn repeat_rule_id(lang: Option<&str>) -> &'static str {
    match lang {
        Some("de") => "GERMAN_WORD_REPEAT_RULE",
        Some("es") => "SPANISH_WORD_REPEAT_RULE",
        Some("fr") => "FRENCH_WORD_REPEAT_RULE",
        Some("uk") => "UKRAINIAN_WORD_REPEAT_RULE",
        Some("ca") => "CATALAN_WORD_REPEAT_RULE",
        Some("pt") => "PORTUGUESE_WORD_REPEAT_RULE",
        Some("it") => "ITALIAN_WORD_REPEAT_RULE",
        Some("en") => "ENGLISH_WORD_REPEAT_RULE",
        Some("ar") => "ARABIC_WORD_REPEAT_RULE",
        Some("fa") => "PERSIAN_WORD_REPEAT_RULE",
        _ => "WORD_REPEAT_RULE",
    }
}

/// Languages whose LT 6.5 configuration registers NO WordRepeatRule
/// (verified empirically: noun-repeat probes never fire) — the port must
/// not emit a repeat suggestion there either.
const NO_REPEAT_LANGS: &[&str] = &["ast", "crh", "da", "ja", "km", "ta", "tl", "zh"];

/// LT `WordRepeatRule` and per-language subclasses: adjacent identical
/// words. English only flags case-different repetitions (its subclass
/// suppresses identical lowercase repeats like "word word"); German has
/// case-pair exceptions.
pub(crate) fn word_repeat(sentence: &Sentence, lang: Option<&str>) -> Vec<Suggestion> {
    let lang = match lang {
        Some(l) if !NO_REPEAT_LANGS.contains(&l) && !crate::rule::text::is_supported(lang) => l,
        _ => return Vec::new(),
    };
    let tokens: Vec<_> = sentence.iter().collect();
    if tokens.len() < 2 {
        return Vec::new();
    }
    let mut out = Vec::new();
    for pair in tokens.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        let ta = a.word().as_str();
        let tb = b.word().as_str();
        if !b.has_space_before() || ta.chars().count() < 2 {
            continue;
        }
        if !ta.chars().all(char::is_alphabetic) || !ta.eq_ignore_ascii_case(tb) {
            continue;
        }
        // GermanWordRepeatRule.ignore: case-specific exceptions
        if lang == "de" && matches!((ta, tb), ("Sie", "sie") | ("sie", "Sie") | ("Waren", "waren") | ("waren", "Waren")) {
            continue;
        }
        let span = Span::from_positions(a.span().start(), b.span().end());
        out.push(Suggestion::new(
            repeat_rule_id(Some(lang)).to_string(),
            "Possible typo: you repeated a word".to_string(),
            span,
            vec![ta.to_string()],
        ));
    }
    out
}

/// Inventory of the rule ids the built-in (Java-only in LT) families can
/// emit for this language. Mirrors the arms of `Rules::builtin_suggestions`;
/// keep in sync when porting new builtin families.
pub(crate) fn builtin_ids(
    lang: Option<&str>,
    filter_data: &crate::rule::filter_data::FilterData,
) -> Vec<String> {
    let mut out = Vec::new();
    if filter_data.speller.is_some()
        && lang.map_or(false, |l| spelling_config(l).is_some())
    {
        out.push(spelling_config(lang.unwrap()).unwrap().id.to_string());
    }
    out.extend(filter_data.spelling.as_ref().map(|spelling| spelling.id().to_string()));
    out.extend(filter_data.hunspell.as_ref().map(|hunspell| hunspell.id().to_string()));
    out.push("UPPERCASE_SENTENCE_START".to_string());
    if lang == Some("km") {
        out.push("KM_SPACE_BEFORE_CONJUNCTION".to_string());
    }
    if crate::rule::text::is_supported(lang) {
        out.extend(crate::rule::text::ids(lang).into_iter().map(String::from));
    } else {
        out.push(repeat_rule_id(lang).to_string());
    }
    for id in text_family_ids(lang) {
        out.push(id.to_string());
    }
    if let Some(table) = filter_data.simple_replace.as_ref() {
        out.push(table.prefix.clone());
    }
    out
}

/// Ids of the text-level families (`DOUBLE_PUNCTUATION`, `WHITESPACE_RULE`,
/// `COMMA_PARENTHESIS_WHITESPACE`, `UNPAIRED_BRACKETS`/`EN_UNPAIRED_QUOTES`)
/// that LT 6.5 runs for this language at the default level — must mirror
/// the gate tables of the four ported functions.
pub(crate) fn text_family_ids(lang: Option<&str>) -> Vec<&'static str> {
    let mut out = Vec::new();
    let lang = match lang {
        Some(l) => l,
        None => return out,
    };
    if let Some(cfg) = text_cfg(lang) {
        if !cfg.dbl.is_empty() {
            out.push(cfg.dbl);
        }
        if cfg.ws {
            out.push("WHITESPACE_RULE");
        }
        for id in [cfg.comma, cfg.comma_close_bracket, cfg.comma_open_bracket] {
            if !id.is_empty() && !out.contains(&id) {
                out.push(id);
            }
        }
        if let Some(u) = cfg.unp {
            if u.brackets && !out.contains(&u.bracket_id) {
                out.push(u.bracket_id);
            }
            if u.quotes && !out.contains(&u.quote_id) {
                out.push(u.quote_id);
            }
        }
    }
    if lang == "de" {
        out.push("DE_AGREEMENT");
        out.push("DE_AGREEMENT2");
        out.push("DE_VERBAGREEMENT");
        out.push("DE_CASE");
        out.push("DE_SUBJECT_VERB_AGREEMENT");
    }
    if lang == "ru" {
        out.push("RU_VERB_CONJUGATION");
    }
    if lang == "br" {
        out.push("BR_TOPO");
    }
    out
}

fn spelling_config(lang: &str) -> Option<SpellingRuleConfig> {
    Some(match lang {
        "es" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_ES",
            latin_script: true,
        },
        "ca" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_CA_ES",
            latin_script: true,
        },
        "fr" => SpellingRuleConfig {
            id: "FR_SPELLING_RULE",
            latin_script: true,
        },
        "nl" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_NL_NL",
            latin_script: true,
        },
        "de" => SpellingRuleConfig {
            id: "GERMAN_SPELLER_RULE",
            latin_script: true,
        },
        // it: Morfologik it_IT dictionary + hunspell ignore/spelling lists
        // (the local LT 6.5 fires MORFOLOGIK_RULE_IT_IT)
        "it" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_IT_IT",
            latin_script: true,
        },
        // ga: Morfologik ga_IE dictionary (local LT fires MORFOLOGIK_RULE_GA_IE)
        "ga" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_GA_IE",
            latin_script: true,
        },
        // br: Morfologik br_FR dictionary (local LT fires MORFOLOGIK_RULE_BR_FR)
        "br" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_BR_FR",
            latin_script: true,
        },
        // gl: Galician speller with the generic HunspellRule id
        // (local LT fires HUNSPELL_RULE for gl)
        "gl" => SpellingRuleConfig {
            id: "HUNSPELL_RULE",
            latin_script: true,
        },
        // spellers that fire in the local LT 6.5 corpus measurement
        // (wordlists dumped from their morfologik/hunspell dictionaries)
        "crh" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_CRH_UA",
            latin_script: true,
        },
        "ro" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_RO_RO",
            latin_script: true,
        },
        "tl" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_TL",
            latin_script: true,
        },
        "ast" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_AST",
            latin_script: true,
        },
        "en" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_EN_US",
            latin_script: true,
        },
        "pt" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_PT",
            latin_script: true,
        },
        // MorfologikPolishSpellerRule: pl/hunspell/pl_PL.dict + ignore/
        // spelling/prohibit lists; compound-adjective suppression
        // (isNotCompound) not ported yet
        "pl" => SpellingRuleConfig {
            id: "MORFOLOGIK_RULE_PL_PL",
            latin_script: true,
        },
        _ => return None,
    })
}

/// Port of `SpellingCheckRule.ignoreWord` + `MorfologikSpellerRule.canBeIgnored`.
fn spelling_ignored(word: &str, config: &SpellingRuleConfig) -> bool {
    if word.chars().count() > 200 {
        return true;
    }
    // Tokens with no letters cannot have spelling errors
    let has_letter = if config.latin_script {
        word.chars().any(|c| c.is_alphabetic() && is_latin(c))
    } else {
        word.chars().any(char::is_alphabetic)
    };
    if !has_letter {
        return true;
    }
    // LT's spellers ignore mixed digit-letter tokens ("25°C", "3rd")
    if word.chars().any(|c| c.is_ascii_digit()) {
        return true;
    }
    false
}

/// Whether each part of a word with hyphens is known.
pub(crate) fn parts_known(word: &str, speller: &crate::rule::filter_data::SpellerDict) -> bool {
    let parts: Vec<&str> = word.split('-').collect();
    // the first letter of any part can be in uppercase: "In-den-Tag-hinein-Leben"
    parts.len() > 1
        && parts.iter().all(|part| {
            // single letters as in "E-Mail" and "x-beliebig"
            part.chars().count() == 1
                || part.chars().all(|char| char.is_ascii_digit())
                || is_all_uppercase(part)
                || speller.is_known(part.trim_end_matches('.'))
        })
}

fn is_all_uppercase(word: &str) -> bool {
    word.chars().any(char::is_alphabetic) && !word.chars().any(char::is_lowercase)
}

/// Whether there is an uppercase letter after a lowercase letter, as in "LaTeX".
fn is_camel_case(word: &str) -> bool {
    word.chars().zip(word.chars().skip(1)).any(|(first, second)| first.is_lowercase() && second.is_uppercase())
}


fn is_latin(c: char) -> bool {
    // approximate Java's \p{script=latin}
    let cp = c as u32;
    (0x41..=0x5A).contains(&cp)
        || (0x61..=0x7A).contains(&cp)
        || ((0xC0..=0xFF).contains(&cp) && cp != 0xD7 && cp != 0xF7)
        || (0x100..=0x24F).contains(&cp)
        || (0x1E00..=0x1EFF).contains(&cp)
}
/// Port of `MorfologikSpellerRule.match` (simplified: plain whole-token lookup,
/// no wrong-split detection, no compound handling).
pub(crate) fn morfologik_spelling(
    sentence: &Sentence,
    lang: Option<&str>,
    speller: Option<&crate::rule::filter_data::SpellerDict>,
) -> Vec<Suggestion> {
    let speller = match speller {
        Some(s) if !s.is_empty() => s,
        _ => return Vec::new(),
    };
    let lang = match lang {
        Some(l) => l,
        None => return Vec::new(),
    };
    let config = match spelling_config(lang) {
        // see `rule::german::speller`
        Some(c) if lang != "de" => c,
        Some(_) => return Vec::new(),
        None => return Vec::new(),
    };

    let tokens: Vec<_> = sentence.iter().collect();
    let mut out = Vec::new();

    // es/ca/fr/pt call setIgnoreTaggedWords(): words the tagger knows are
    // never spelling errors
    let ignore_tagged = matches!(lang, "es" | "ca" | "fr" | "pt");

    for (idx, token) in tokens.iter().enumerate() {
        let word = token.word().as_str();
        if word.is_empty() || is_url(word) || is_email(word) || is_spelling_ignored_token(token) {
            continue;
        }
        if spelling_ignored(word, &config)
            // fragments of hyphenated splits and single characters (our
            // tokenizer splits where LT's does not)
            || word.chars().count() < 2
            || word.starts_with('-')
            || word.ends_with('-')
        {
            continue;
        }
        // English speller: words containing a dot (domain-like
        // "wordpress.com") are ignored, and hyphenated words are checked
        // part by part, flagging only an unknown part
        if lang == "en" && word.contains('.') {
            continue;
        }
        // en: tokens containing an apostrophe (contractions like "don't",
        // suffix tokens like 'RE, quoted 'word) are not spelling-checked
        if lang == "en" && (word.contains('\'') || word.contains('\u{2019}')) {
            continue;
        }
        // English speller: hyphenated words are not checked as a whole
        // (LT checks dictionary compounds; empirically even unknown parts
        // like "well-xzyzing" are not flagged)
        if lang == "en" && word.contains('-') {
            continue;
        }
        // a reading with a real part-of-speech (not the empty pseudo-reading
        // and not UNKNOWN) makes the word "tagged"
        if ignore_tagged
            && token.word().tags().iter().any(|t| {
                let pos = t.pos().as_str();
                !pos.is_empty() && pos != "UNKNOWN"
            })
        {
            continue;
        }
        let prohibited = speller.is_prohibited(word);
        if speller.is_known(word) && !prohibited {
            continue;
        }
        // default options of Morfologik's `Speller`, which the dictionaries for nl and pt disable
        let is_ignored_case = match lang {
            "nl" | "pt" => false,
            _ => is_all_uppercase(word) || is_camel_case(word),
        };
        if !prohibited && is_ignored_case {
            continue;
        }
        let span = Span::from_positions(token.span().start(), token.span().end());

        // suggestion candidates by increasing edit distance, mirroring
        // speller1/2/3 tiers of MorfologikSpellerRule.calcSpellerSuggestions
        let char_len = word.chars().count();
        let max_distance = if char_len >= 5 {
            3
        } else if char_len >= 3 {
            2
        } else {
            1
        };
        let mut replacements: Vec<String> = Vec::new();
        for candidate in speller.suggest(word, max_distance) {
            if speller.is_prohibited(&candidate) {
                continue;
            }
            if !replacements.contains(&candidate) {
                replacements.push(candidate);
            }
        }
        // Capitalize the word at the sentence start (if it is not the last
        // token), like MorfologikSpellerRule does
        let is_sentence_start = idx == 0 && idx < tokens.len() - 1;
        if is_sentence_start {
            for r in replacements.iter_mut() {
                if *r == r.to_lowercase() {
                    let capitalized = uppercase_first_char(r);
                    if capitalized != *r {
                        *r = capitalized;
                    }
                }
            }
        }

        out.push(Suggestion::new(
            config.id.to_string(),
            "Possible spelling mistake found.".to_string(),
            span,
            replacements,
        ));
    }

    out
}

// ---------------------------------------------------------------------------
// Text-level builtin families ported from LT 6.5 (task-4).
// Language gating follows what the local LT 6.5 server fires at the
// default level (probed 2026-09-28, see delta_log).
// ---------------------------------------------------------------------------

/// LT `TopoReplaceRule` (id `BR_TOPO`, br): French place names mapped to
/// their Breton spellings (rules/br/topo.txt, `French=Breton` lines).
pub(crate) fn br_topo(sentence: &Sentence, lang: Option<&str>) -> Vec<Suggestion> {
    if lang != Some("br") {
        return Vec::new();
    }
    let map = static_ref!(
        std::collections::HashMap<String, String> = {
            let mut m = std::collections::HashMap::new();
            for line in include_str!("builtin_data/br_topo.txt").lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') || !line.contains('=') {
                    continue;
                }
                let (fr, brz) = line.split_once('=').unwrap();
                let (fr, brz) = (fr.trim(), brz.trim());
                if !fr.is_empty() && !brz.is_empty() {
                    m.insert(fr.to_string(), brz.to_string());
                }
            }
            m
        }
    );
    let tokens: Vec<_> = sentence.iter().collect();
    let mut out = Vec::new();
    for token in &tokens {
        let word = token.word().as_str();
        if let Some(brz) = map.get(word) {
            let s = token.span().start();
            let e = token.span().end();
            out.push(Suggestion::new(
                "BR_TOPO".to_string(),
                "Brezhoneg: anv-lec'h brezhonek.".to_string(),
                Span::new(s.byte..e.byte, s.char..e.char),
                vec![brz.clone()],
            ));
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Text-level builtin families (task-4), empirically aligned with the local
// LT 6.5: per-language rule IDs, glue semantics for unpaired brackets
// (brackets separated from words by whitespace are the comma-whitespace
// family's business in most languages), and language-specific comma-/
// bracket-whitespace ids. Probe tables in delta_log (`family_battery`).

struct UnpairedCfg {
    brackets: bool,
    quotes: bool,
    guillemets: bool,
    bracket_id: &'static str,
    quote_id: &'static str,
    /// only fire when the bracket/quote is glued to an adjacent word;
    /// LT's UnpairedBracketsRule ignores whitespace-separated brackets
    /// (then CommaWhitespaceRule fires instead). de/km flag spaced ones.
    glued_only: bool,
}

struct TextCfg {
    unp: Option<UnpairedCfg>,
    dbl: &'static str,
    ws: bool,
    /// whitespace before , ; : . ! ?
    comma: &'static str,
    /// whitespace before ) ] }
    comma_close_bracket: &'static str,
    /// whitespace after ( [ {
    comma_open_bracket: &'static str,
}

fn text_cfg(lang: &str) -> Option<TextCfg> {
    if crate::rule::text::is_supported(Some(lang)) {
        return None;
    }
    let generic_unp = |brackets: bool, quotes: bool| UnpairedCfg {
        brackets,
        quotes,
        guillemets: false,
        bracket_id: "UNPAIRED_BRACKETS",
        quote_id: "UNPAIRED_BRACKETS",
        glued_only: true,
    };
    let cws = "COMMA_PARENTHESIS_WHITESPACE";
    Some(match lang {
        "ca" | "eo" | "ga" | "sl" | "tl" | "ast" | "da" | "sv" | "nl" => TextCfg {
            unp: Some(generic_unp(true, true)),
            dbl: "DOUBLE_PUNCTUATION",
            ws: !matches!(lang, "nl"),
            // nl: no check before , ; : but brackets-whitespace fires CWS
            comma: if lang == "nl" { "" } else { cws },
            comma_close_bracket: cws,
            comma_open_bracket: cws,
        },
        "es" => TextCfg {
            unp: Some(UnpairedCfg {
                brackets: true,
                quotes: true,
                guillemets: true,
                bracket_id: "ES_UNPAIRED_BRACKETS",
                quote_id: "ES_UNPAIRED_BRACKETS",
                glued_only: true,
            }),
            dbl: "DOUBLE_PUNCTUATION",
            ws: true,
            comma: cws,
            comma_close_bracket: cws,
            comma_open_bracket: cws,
        },
        "el" => TextCfg {
            unp: Some(UnpairedCfg {
                brackets: true,
                quotes: true,
                guillemets: false,
                bracket_id: "EL_UNPAIRED_BRACKETS",
                quote_id: "EL_UNPAIRED_BRACKETS",
                glued_only: true,
            }),
            dbl: "DOUBLE_PUNCTUATION",
            ws: true,
            comma: cws,
            comma_close_bracket: cws,
            comma_open_bracket: cws,
        },
        "pl" => TextCfg {
            unp: Some(UnpairedCfg {
                brackets: true,
                quotes: true,
                guillemets: false,
                bracket_id: "PL_UNPAIRED_BRACKETS",
                quote_id: "PL_UNPAIRED_BRACKETS",
                glued_only: true,
            }),
            dbl: "DOUBLE_PUNCTUATION",
            ws: true,
            comma: cws,
            comma_close_bracket: cws,
            comma_open_bracket: cws,
        },
        "ru" => TextCfg {
            unp: Some(UnpairedCfg {
                brackets: true,
                quotes: true,
                guillemets: false,
                bracket_id: "RU_UNPAIRED_BRACKETS",
                quote_id: "RU_UNPAIRED_BRACKETS",
                glued_only: true,
            }),
            dbl: "DOUBLE_PUNCTUATION",
            ws: true,
            comma: cws,
            comma_close_bracket: cws,
            comma_open_bracket: cws,
        },
        // en has two rules: EN_UNPAIRED_BRACKETS (brackets) and
        // EN_UNPAIRED_QUOTES (straight quotes)
        // de flags spaced brackets as UNPAIRED too (no glue rule) and has
        // a separate quotes rule id
        "de" => TextCfg {
            unp: Some(UnpairedCfg {
                brackets: true,
                quotes: true,
                guillemets: false,
                bracket_id: "UNPAIRED_BRACKETS",
                quote_id: "DE_UNPAIRED_QUOTES",
                glued_only: false,
            }),
            dbl: "DE_DOUBLE_PUNCTUATION",
            ws: false,
            comma: cws,
            comma_close_bracket: "",
            comma_open_bracket: "",
        },
        // gl: ws before basic punctuation is SPACE_BEFORE_PUNCTUATION, no
        // check after '('
        "gl" => TextCfg {
            unp: Some(generic_unp(true, true)),
            dbl: "DOUBLE_PUNCTUATION",
            ws: true,
            comma: "SPACE_BEFORE_PUNCTUATION",
            comma_close_bracket: cws,
            comma_open_bracket: "",
        },
        // pt: SPACE_BEFORE_PUNCTUATION2 for basic punctuation
        "pt" => TextCfg {
            unp: Some(generic_unp(true, true)),
            dbl: "DOUBLE_PUNCTUATION",
            ws: false,
            comma: "SPACE_BEFORE_PUNCTUATION2",
            comma_close_bracket: cws,
            comma_open_bracket: "",
        },
        // brackets only (no straight-quote pairing)
        "fr" | "it" | "ro" | "sk" => TextCfg {
            unp: Some(generic_unp(true, false)),
            dbl: "DOUBLE_PUNCTUATION",
            ws: matches!(lang, "it" | "ro" | "sk"),
            comma: cws,
            comma_close_bracket: cws,
            comma_open_bracket: cws,
        },
        // no unpaired family
        "be" | "br" | "crh" | "ta" | "fa" => TextCfg {
            unp: None,
            dbl: if lang == "fa" {
                "PERSIAN_DOUBLE_PUNCTUATION"
            } else {
                "DOUBLE_PUNCTUATION"
            },
            ws: true,
            comma: cws,
            comma_close_bracket: cws,
            comma_open_bracket: cws,
        },
        "uk" => TextCfg {
            unp: None,
            dbl: "",
            ws: true,
            comma: cws,
            comma_close_bracket: cws,
            comma_open_bracket: cws,
        },
        _ => return None,
    })
}

/// LT `DoublePunctuationRule` family (ids vary per language).
pub(crate) fn double_punctuation(sentence: &Sentence, lang: Option<&str>) -> Vec<Suggestion> {
    let lang = match lang {
        Some(l) => l,
        _ => return Vec::new(),
    };
    let cfg = match text_cfg(lang) {
        Some(c) if !c.dbl.is_empty() => c,
        _ => return Vec::new(),
    };
    let tokens: Vec<_> = sentence.iter().collect();
    let mut out = Vec::new();
    for i in 1..tokens.len() {
        let token = tokens[i].word().as_str();
        let prev = tokens[i - 1].word().as_str();
        let prev_prev = if i >= 2 {
            tokens[i - 2].word().as_str()
        } else {
            ""
        };
        let next = tokens.get(i + 1).map(|t| t.word().as_str()).unwrap_or("");
        let flagged = match token {
            "," | ";" => token == prev,
            "." if prev == "." => {
                // "..." and longer runs of dots are an ellipsis
                !(prev_prev == "." || next == ".")
            }
            _ => false,
        };
        if !flagged {
            continue;
        }
        // numeric contexts like "1.2" / "1,000": never flag next to digits
        let prev_prev_digit = prev_prev.chars().any(|c| c.is_ascii_digit());
        let next_digit = next.chars().any(|c| c.is_ascii_digit());
        if prev_prev_digit || next_digit {
            continue;
        }
        // FrenchDoublePunctuationRule exceptions
        if lang == "fr" && matches!(next, ",") {
            continue;
        }
        let start = tokens[i - 1].span().start();
        let end = tokens[i].span().end();
        out.push(Suggestion::new(
            cfg.dbl.to_string(),
            "Double punctuation.".to_string(),
            Span::new(start.byte..end.byte, start.char..end.char),
            vec![token.to_string()],
        ));
    }
    out
}

/// LT `MultipleWhitespaceRule` (id `WHITESPACE_RULE`): a run of 2+ spaces
/// between two non-whitespace tokens.
pub(crate) fn multiple_whitespace(sentence: &Sentence, lang: Option<&str>) -> Vec<Suggestion> {
    let cfg = match lang.map_or_else(|| None, |l| text_cfg(l)) {
        Some(c) if c.ws => c,
        _ => return Vec::new(),
    };
    // the tokenizer does not emit whitespace tokens: runs of spaces live in
    // the gaps between consecutive tokens
    let tokens: Vec<_> = sentence.iter().collect();
    let mut out = Vec::new();
    for i in 0..tokens.len().saturating_sub(1) {
        let bs = tokens[i].span().end().byte;
        let be = tokens[i + 1].span().start().byte;
        if be <= bs {
            continue;
        }
        let gap = sentence.slice(bs, be);
        let spaces = gap.chars().filter(|c| *c == ' ').count();
        if spaces < 2 || !gap.chars().all(|c| c == ' ') {
            continue;
        }
        let cs = tokens[i].span().end().char;
        let ce = tokens[i + 1].span().start().char;
        out.push(Suggestion::new(
            "WHITESPACE_RULE".to_string(),
            "Multiple whitespace.".to_string(),
            Span::new(bs..be, cs..ce),
            vec![" ".to_string()],
        ));
    }
    out
}

/// LT `CommaWhitespaceRule` family: whitespace directly before closing
/// punctuation / after opening punctuation. Ids vary per language
/// (SPACE_BEFORE_PUNCTUATION for gl, SPACE_BEFORE_PUNCTUATION2 for pt,
/// ARABIC_SC_WHITESPACE for brackets in ar) and some languages check only
/// a subset of the positions.
pub(crate) fn comma_parenthesis_whitespace(
    sentence: &Sentence,
    lang: Option<&str>,
) -> Vec<Suggestion> {
    let cfg = match lang.map_or_else(|| None, |l| text_cfg(l)) {
        Some(c) => c,
        None => return Vec::new(),
    };
    let tokens: Vec<_> = sentence.iter().collect();
    let mut out = Vec::new();
    for i in 0..tokens.len().saturating_sub(1) {
        let bs = tokens[i].span().end().byte;
        let be = tokens[i + 1].span().start().byte;
        let gap = sentence.slice(bs, be);
        if gap.is_empty() || !gap.chars().all(char::is_whitespace) || gap.contains('\n') {
            continue;
        }
        let cs = tokens[i].span().end().char;
        let ce = tokens[i + 1].span().start().char;
        let prev_word = tokens[i].word().as_str();
        let next_word = tokens[i + 1].word().as_str();
        // whitespace directly before closing punctuation
        let basic = next_word.starts_with(',')
            || next_word.starts_with(';')
            || next_word.starts_with(':')
            || next_word.starts_with('.')
            || next_word.starts_with('!')
            || next_word.starts_with('?');
        let close_bracket =
            next_word.starts_with(')') || next_word.starts_with(']') || next_word.starts_with('}');
        // whitespace directly after an opening bracket
        let open_bracket = prev_word == "(" || prev_word == "[" || prev_word == "{";
        let (id, replacement) = if basic && !cfg.comma.is_empty() {
            (cfg.comma, vec![next_word.chars().take(1).collect()])
        } else if close_bracket && !cfg.comma_close_bracket.is_empty() {
            (cfg.comma_close_bracket, vec![")".to_string()])
        } else if open_bracket && !cfg.comma_open_bracket.is_empty() {
            (cfg.comma_open_bracket, Vec::new())
        } else {
            continue;
        };
        out.push(Suggestion::new(
            id.to_string(),
            "Probable falta de espacio.".to_string(),
            Span::new(bs..be, cs..ce),
            replacement,
        ));
    }
    out
}

/// LT `*UnpairedBracketsRule` families: unmatched (), [], {} (and straight
/// double quotes where the language pairs them). Per-language ids, and the
/// glue rule: in most languages the bracket must be attached to a word —
/// whitespace-separated brackets are flagged by the comma-whitespace family
/// instead. de and km flag spaced brackets themselves.
pub(crate) fn unpaired_brackets(sentence: &Sentence, lang: Option<&str>) -> Vec<Suggestion> {
    let cfg = match lang.map_or_else(|| None, |l| text_cfg(l)) {
        Some(c) => c,
        None => return Vec::new(),
    };
    let cfg = match cfg.unp {
        Some(u) => u,
        None => return Vec::new(),
    };

    let tokens: Vec<_> = sentence.iter().collect();
    // byte gap between token i and i+1 is empty => glued
    let glued_left = |i: usize| -> bool {
        i > 0 && tokens[i].span().start().byte == tokens[i - 1].span().end().byte
    };
    let glued_right = |i: usize| -> bool {
        i + 1 < tokens.len() && tokens[i + 1].span().start().byte == tokens[i].span().end().byte
    };

    let mut out = Vec::new();
    // bracket stack: (token index, closer)
    let mut stack: Vec<(usize, char)> = Vec::new();
    // straight quote pairing: even occurrence closes, odd opens
    let mut quote_open: Option<usize> = None;

    for (i, token) in tokens.iter().enumerate() {
        let word = token.word().as_str();
        for (pos, c) in word.char_indices() {
            // a char is "glued" when attached to word content in the same
            // token, or to the neighbouring token without whitespace
            let at_start = pos == 0;
            let at_end = pos + c.len_utf8() >= word.len();
            let glue_open = !at_end || glued_right(i);
            let glue_close = !at_start || glued_left(i);
            let glue_either = glue_open || glue_close;
            let mut flag = |id: &'static str, msg: &'static str| {
                let start = token.span().start();
                let end = token.span().end();
                out.push(Suggestion::new(
                    id.to_string(),
                    msg.to_string(),
                    Span::new(start.byte..end.byte, start.char..end.char),
                    Vec::new(),
                ));
            };
            if cfg.brackets {
                match c {
                    '(' if glue_open || !cfg.glued_only => stack.push((i, ')')),
                    '[' if glue_open || !cfg.glued_only => stack.push((i, ']')),
                    '{' if glue_open || !cfg.glued_only => stack.push((i, '}')),
                    ')' | ']' | '}' if glue_close || !cfg.glued_only => {
                        // pop the matching opener; unmatched closer flags here
                        if let Some(p) = stack.iter().rposition(|(_, cl)| *cl == c) {
                            stack.remove(p);
                        } else {
                            flag(cfg.bracket_id, "Unpaired closing bracket.");
                        }
                    }
                    _ => {}
                }
            }
            if cfg.quotes && c == '"' && (glue_either || !cfg.glued_only) {
                match quote_open.take() {
                    Some(_) => {}
                    None => quote_open = Some(i),
                }
            }
            if cfg.guillemets {
                match c {
                    '«' if glue_open || !cfg.glued_only => stack.push((i, '»')),
                    '»' if glue_close || !cfg.glued_only => {
                        if let Some(p) = stack.iter().rposition(|(_, cl)| *cl == c) {
                            stack.remove(p);
                        } else {
                            flag(cfg.bracket_id, "Unpaired closing guillemet.");
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    // unmatched openers remain on the stack / in quote_open
    let mut bracket_offenders: Vec<usize> = stack.iter().map(|(i, _)| *i).collect();
    bracket_offenders.sort_unstable();
    bracket_offenders.dedup();
    for i in bracket_offenders {
        let start = tokens[i].span().start();
        let end = tokens[i].span().end();
        out.push(Suggestion::new(
            cfg.bracket_id.to_string(),
            "Unpaired opening bracket.".to_string(),
            Span::new(start.byte..end.byte, start.char..end.char),
            Vec::new(),
        ));
    }
    if let Some(i) = quote_open {
        let start = tokens[i].span().start();
        let end = tokens[i].span().end();
        out.push(Suggestion::new(
            cfg.quote_id.to_string(),
            "Unpaired opening quote.".to_string(),
            Span::new(start.byte..end.byte, start.char..end.char),
            Vec::new(),
        ));
    }
    out
}