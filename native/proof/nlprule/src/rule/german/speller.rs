//! `GERMAN_SPELLER_RULE`. Port of LanguageTool's `GermanSpellerRule` and the classes it is based on
//! (`CompoundAwareHunspellRule`, `HunspellRule`).

use super::*;
use crate::rule::compound::{MIDDLE, START};
use crate::utils::regex::Regex;
use lazy_static::lazy_static;

/// Says when "ß" is written, if this is the only mistake.
fn eszett_message(word: &str, correction: &str) -> Option<String> {
    let is_vowel = |char: &char| "aeiouyäöüAEIOUYÄÖÜ".contains(*char);
    let before = &word[..word.find("ss").filter(|_| word.replacen("ss", "ß", 1) == correction)?];
    let mut letters = before.chars().rev();
    let (last, before_last) = (letters.next()?, letters.next()?);
    Some(match is_vowel(&last) && is_vowel(&before_last) {
        true => format!("Nach einer Silbe aus zwei Vokalen (hier: {}{}) schreibt man 'ß' statt 'ss'.", before_last, last),
        false => format!("Nach einer lang gesprochenen Silbe (hier: {}) schreibt man 'ß' statt 'ss'.", last),
    })
}

const RULE: &str = "GERMAN_SPELLER_RULE";
const AUSTRIAN_RULE: &str = "AUSTRIAN_GERMAN_SPELLER_RULE";
const SWISS_RULE: &str = "SWISS_GERMAN_SPELLER_RULE";
const MESSAGE: &str = "Möglicher Tippfehler gefunden.";
const MAX_DISTANCE: usize = 2;
const MAX_SUGGESTIONS: usize = 20;
const MAX_WORD_LENGTH: usize = 200;
/// No similar words are searched for longer words
const MAX_LENGTH_FOR_SUGGESTIONS: usize = 50;

/// See `Speller::cost`
const MISTAKE_COST: i32 = 100;
const DOUBLE_COST: i32 = 70;
const SWAP_COST: i32 = 80;
const FIRST_LETTER_COST: i32 = 30;
const CASING_COST: i32 = 20;
const FREQUENCY_GAIN: i32 = 6;

/// "ha ben" can be a wrongly split "haben", but not next to these words
const COMMON_WORDS: &[&str] = &[
    "-", "das", "sein", "mein", "meine", "meinen", "meines", "meiner", "haben", "kein", "keine",
    "keinen", "keinem", "keines", "keiner", "ein", "eines", "eins", "einen", "einem", "eine",
    "einer", "rund", "sehr", "mach", "noch", "nein", "ja", "hallo", "hi", "die", "der", "den",
    "dem", "des", "nacht", "diesen", "dieser", "dies", "dieses", "diesem", "zum", "zur", "beim",
    "nichts", "aufs", "aufm", "aufn", "ausn", "ausm", "aus", "fürs", "für", "osten", "rein",
    "raus", "namen", "shippen", "amt", "wir",
];
const ELATIVE_STARTS: &[&str] = &[
    "bitter", "dunkel", "erz", "extra", "früh", "gemein", "hyper", "lau", "mega", "minder", "stock",
    "super", "tod", "ultra", "ur",
];
/// Offensive words
const NOT_SUGGESTED_PARTS: &[&str] = &[
    "verjude", "entjude", "auschwitzmythos", "judensipp", "nigger", "neger", "rassejud", "rassejüd",
    "möse", "fotze", "judenfrei", "judenrein", "judenmord", "judenmörder",
];
/// Endings of adjectives which are attached to nouns with the wrong or without interfix
const ADJECTIVE_ENDS: &str = "affin|basiert|konform|widrig|fähig|haltig|bedingt|gerecht|würdig|relevant|\
    übergreifend|tauglich|untauglich|artig|bezogen|orientiert|fremd|liebend|hassend|bildend|hemmend|abhängig|\
    zentriert|förmig|mäßig|pflichtig|ähnlich|spezifisch|verträglich|technisch|typisch|frei|arm|freundlich|feindlich|\
    gemäß|neutral|seitig|begeistert|geeignet|ungeeignet|berechtigt|sicher|süchtig|resistent|verachtend|schädigend";
const FILE_TYPES: &str = "jpe?g|gif|png|bmp|svg|ai|sketch|ico|psd?|tiff?|mp3|wav|midi?|aif|mpa|ogg|wma|wpl|cda|7z|arj|\
    deb|pkg|plist|rar|rpm|tar|zip|bin|dmg|iso|toast|vcd|csv|dat|db|log|mdb|sav|sql|xml|apk|bat|cgi|com|exe|gadget|jar|\
    py|jsx?|json|wsf|tsx?|fnt|fon|otf|ttf|woff2?|rb|java|php|html?|aspx?|cer|cfm|pl|s?css|jsp|part|rss|xhtml|key|odp|\
    pps|pptx?|class|cpp|cs|h|sh|swift|vb|ods|odt|xlr|xlsx?|xltx?|bak|cab|cfg|cpl|cur|dll|dmp|msi|ini|tmp|3g2|3gp|avi|\
    flv|h264|m4v|mkv|mov|mp4|mpe?g|rm|swf|vob|wmv|docx?|dotx?|pdf|rtf|srx|text?|wks|wps|wpd|txt|ya?ml|csl|md|adm|web[mp]";
/// Corrections of a part which are only suggested if the result is a word
const PART_CORRECTIONS: &[(&str, &str)] = &[
    ("Bundstift", "Buntstift"), ("koregier", "korrigier"), ("eschaschier", "echerchier"),
    ("diagnosier", "diagnostizier"), ("diagnozier", "diagnostizier"), ("eiss", "eiß"),
    ("Akkupressur", "Akupressur"), ("farbend", "farben"), ("uess", "üß"),
];
const END_CORRECTIONS: &[(&str, &str)] = &[
    ("ibelkeit", "ibilität"), ("ibelheit", "ibilität"), ("aquise", "akquise"), ("standart", "standard"),
    ("standarts", "standards"), ("tips", "tipps"), ("tip", "tipp"), ("entfehlung", "empfehlung"),
    ("oullie", "ouille"), ("aborants", "aboranten"), ("derbies", "derbys"), ("stories", "storys"),
    ("parties", "partys"),
];

lazy_static! {
    static ref ADJECTIVE: Regex =
        Regex::new(format!("^([a-zöäüß]{{3,25}}?)(?:{})(?:er|es|en|em|e)?$", ADJECTIVE_ENDS));
    static ref FILE_NAME: Regex = Regex::new(format!("(?i)^.+\\.(?:{})$", FILE_TYPES));
    static ref GENDERED: Regex = Regex::new(
        "(?:[A-ZÖÄÜ][a-zöäüß]{1,25}|[A-ZÖÄÜ]{1,10}-[A-ZÖÄÜ][a-zöäüß]{1,25})[*:_][a-zöäüß]{1,25}".to_string()
    );
    static ref FILE_OR_MENTION: Regex = Regex::new(
        "[a-zA-Z0-9-]{1,25}_[a-zA-Z0-9-]{1,25}\\.[a-zA-Z]{1,5}|@[a-zA-Z0-9-]{1,25}_[a-zA-Z0-9_-]{1,25}".to_string()
    );
    static ref SHEEP: Regex = Regex::new("^.{3,}schaf(?:s|en)?$".to_string());
}

pub(super) fn apply(sentence: &Sentence, words: &[Word], resources: Resources) -> Vec<Suggestion> {
    let text = SpellerText::new(sentence, words);
    let speller = Speller::new(sentence, resources);
    let mut suggestions: Vec<Suggestion> = Vec::new();
    for index in 0..text.words.len() {
        if text.words[index].is_empty() {
            continue;
        }
        if let Some(suggestion) = speller.check(&text, index, &mut suggestions) {
            suggestions.push(suggestion);
        }
    }
    if !suggestions.is_empty() {
        speller.remove_accepted_parts(&mut suggestions);
    }
    suggestions
}

/// The words as hunspell sees them: "z.B." is one word, and there are no digits.
struct SpellerText {
    /// Between two characters which are in no word, there is an empty word.
    words: Vec<String>,
    /// For each word, the position of all characters and the end.
    positions: Vec<Vec<Position>>,
}

impl SpellerText {
    fn new(sentence: &Sentence, words: &[Word]) -> Self {
        let start = sentence.span().start();
        let mut characters: Vec<(char, Position)> = Vec::new();
        let mut position = start;
        let text = sentence.slice(start.byte, sentence.span().end().byte);
        let mut ignored = words
            .iter()
            .enumerate()
            .filter_map(|(index, word)| {
                let span = word.span.char().clone();
                let is_ignored = word.immunized
                    || word.ignored_by_speller
                    || word.has_tag("_english_ignore_")
                    || is_address(&word.text);
                if is_quoted_compound(&words[..=index]) {
                    // only the hyphen
                    Some(span.start..span.start + 1)
                } else {
                    Some(span).filter(|_| is_ignored)
                }
            })
            .peekable();
        for char in text.chars() {
            while ignored.peek().map_or(false, |span| span.end <= position.char) {
                ignored.next();
            }
            let is_ignored = ignored.peek().map_or(false, |span| span.start <= position.char);
            // the soft hyphen
            if char != '\u{AD}' {
                characters.push((if is_ignored { ' ' } else { char }, position));
            }
            position.byte += char.len_utf8();
            position.char += 1;
        }
        let end = position;

        let mut text = SpellerText { words: vec![String::new()], positions: vec![Vec::new()] };
        for (index, (char, position)) in characters.iter().enumerate() {
            let is_digit = |char: char| char.is_ascii_digit();
            let is_separator = if *char == '-' {
                index > 0 && (is_digit(characters[index - 1].0) || characters[index - 1].0 == '°')
                    || characters.get(index + 1).map_or(false, |next| is_digit(next.0))
            } else {
                !char.is_alphabetic() && *char != '.'
            };
            if is_separator {
                text.positions.last_mut().expect("there is a word").push(*position);
                text.words.push(String::new());
                text.positions.push(Vec::new());
            } else {
                text.words.last_mut().expect("there is a word").push(*char);
                text.positions.last_mut().expect("there is a word").push(*position);
            }
        }
        text.positions.last_mut().expect("there is a word").push(end);
        text
    }

    /// The span of a part of a word, in characters.
    fn span(&self, word: usize, start: usize, end: usize) -> Span {
        Span::from_positions(self.positions[word][start], self.positions[word][end])
    }
}

/// Whether the last word belongs to a word in quotation marks: "„Spiegel“-Leser"
fn is_quoted_compound(words: &[Word]) -> bool {
    match words {
        [.., open, quoted, close, word] => {
            word.text.starts_with('-')
                && matches!(open.text.as_str(), "„" | "\"")
                && matches!(close.text.as_str(), "“" | "\"")
                && [(open, quoted), (quoted, close), (close, word)]
                    .iter()
                    .all(|(word, next)| word.span.char().end == next.span.char().start)
        }
        _ => false,
    }
}

fn is_address(text: &str) -> bool {
    text.contains("://") || text.starts_with("www.") || text.contains('@')
}

fn without_dot(word: &str) -> &str {
    word.strip_suffix('.').unwrap_or(word)
}

fn is_all_uppercase(word: &str) -> bool {
    word.chars().any(char::is_alphabetic) && !word.chars().any(char::is_lowercase)
}

/// The weighted number of mistakes between two words: changed, missing, additional and swapped letters.
fn typing_distance(wrong: &str, right: &str) -> i32 {
    let (wrong, right) = (wrong.replace('ß', "ss"), right.replace('ß', "ss"));
    let (wrong, right): (Vec<char>, Vec<char>) = (wrong.chars().collect(), right.chars().collect());
    let is_double = |word: &[char], i: usize| i > 0 && word[i] == word[i - 1];
    let mut rows = vec![vec![0; right.len() + 1]; wrong.len() + 1];
    for i in 0..=wrong.len() {
        for j in 0..=right.len() {
            let mut costs = Vec::with_capacity(4);
            // the first letter is rarely wrong
            let change = if i <= 1 && j <= 1 { MISTAKE_COST + FIRST_LETTER_COST } else { MISTAKE_COST };
            if i > 0 {
                costs.push(rows[i - 1][j] + if is_double(&wrong, i - 1) { DOUBLE_COST } else { change });
            }
            if j > 0 {
                costs.push(rows[i][j - 1] + if is_double(&right, j - 1) { DOUBLE_COST } else { change });
            }
            if i > 0 && j > 0 {
                let is_umlaut = |first: char, second: char| {
                    matches!((first, second), ('a', 'ä') | ('o', 'ö') | ('u', 'ü') | ('e', 'ä'))
                };
                let (first, second) = (wrong[i - 1], right[j - 1]);
                let cost = if first == second {
                    0
                } else if is_umlaut(first, second) || is_umlaut(second, first) {
                    DOUBLE_COST
                } else {
                    change
                };
                costs.push(rows[i - 1][j - 1] + cost);
            }
            if i > 1 && j > 1 && wrong[i - 1] == right[j - 2] && wrong[i - 2] == right[j - 1] {
                costs.push(rows[i - 2][j - 2] + SWAP_COST);
            }
            rows[i][j] = costs.into_iter().min().unwrap_or(0);
        }
    }
    rows[wrong.len()][right.len()]
}

fn char_count(text: &str) -> usize {
    text.chars().count()
}

/// Whether an "s" is usual after this word as first part of a compound.
fn needs_interfix(word: &str) -> bool {
    ["tum", "ling", "ion", "tät", "keit", "schaft", "sicht", "ung", "en"].iter().any(|end| word.ends_with(end))
}

pub(super) struct Speller<'a, 's> {
    sentence: &'a Sentence<'s>,
    resources: Resources<'a>,
}

impl<'a, 's> Speller<'a, 's> {
    pub(super) fn new(sentence: &'a Sentence<'s>, resources: Resources<'a>) -> Self {
        Speller { sentence, resources }
    }

    /// Whether the word is right wherever it stands: known, or a compound of known words
    pub(super) fn is_accepted(&self, word: &str) -> bool {
        !self.has_wrong_eszett(word) && (!self.is_misspelled(word) || super::compounds::is_probable_compound(self, word))
    }

    fn check(&self, text: &SpellerText, index: usize, suggestions: &mut Vec<Suggestion>) -> Option<Suggestion> {
        let word = text.words[index].as_str();
        // the vocabulary also has the words with "ß"
        let is_ignored =
            || self.is_ignored_in_context(&text.words, index) && !self.is_prohibited(without_dot(word));
        if self.is_accepted(word) || !self.has_wrong_eszett(word) && is_ignored() {
            return None;
        }
        let clean = without_dot(word);
        let mut start = 0;
        if let Some(rest) = clean.strip_prefix('-') {
            if rest.chars().all(|char| char == '-') || !self.is_misspelled(rest) || self.is_known(&uppercase_first(rest)) {
                return None;
            }
            start = 1;
        }
        if index > 0 {
            self.check_split(text, index, suggestions);
        }
        let end = char_count(clean);
        if start >= end {
            return None;
        }
        let word = &clean[start..];
        let mut replacements = self.corrections(word);
        // "Freude" for "freude" at the start of a sentence
        if text.words[..index].iter().all(String::is_empty) && starts_uppercase(word) {
            for replacement in replacements.iter_mut() {
                *replacement = uppercase_first(replacement);
            }
        }
        let message = eszett_message(word, replacements.first().map_or("", String::as_str));
        let mut suggestion = self.suggestion(text.span(index, start, end), replacements);
        if let Some(message) = message {
            suggestion.set_message(message);
        }
        Some(suggestion)
    }

    fn suggestion(&self, span: Span, replacements: Vec<String>) -> Suggestion {
        let rule = match self.resources.speller.variant() {
            Some("de-AT") => AUSTRIAN_RULE,
            Some("de-CH") => SWISS_RULE,
            _ => RULE,
        };
        Suggestion::new(rule.to_string(), MESSAGE.to_string(), span, replacements)
    }

    /// Whether the word has a "ß", which is not used in Switzerland.
    fn has_wrong_eszett(&self, word: &str) -> bool {
        self.resources.speller.is_swiss() && word.contains(|char| char == 'ß' || char == 'ẞ')
    }

    /// "ichh abe" -> "ich habe"
    fn check_split(&self, text: &SpellerText, index: usize, suggestions: &mut Vec<Suggestion>) {
        let (previous, word) = (text.words[index - 1].as_str(), text.words[index].as_str());
        let is_common = |word: &str| COMMON_WORDS.contains(&word.to_lowercase().as_str());
        if previous.is_empty() || is_common(previous) || is_common(word) {
            return;
        }
        let last = previous.char_indices().last().map_or(0, |(position, _)| position);
        let second = word.char_indices().nth(1).map_or(word.len(), |(position, _)| position);
        let moved = [
            (previous[..last].to_string(), without_dot(&format!("{}{}", &previous[last..], word)).to_string()),
            (format!("{}{}", previous, &word[..second]), without_dot(&word[second..]).to_string()),
        ];
        for (first, second) in moved.iter() {
            if char_count(first) < 2 || char_count(second) < 2 || self.is_misspelled(first) || self.is_misspelled(second) {
                continue;
            }
            let span = Span::from_positions(
                text.positions[index - 1][0],
                text.positions[index][char_count(without_dot(word))],
            );
            suggestions.retain(|suggestion| suggestion.span().start() != span.start());
            suggestions.push(self.suggestion(span, vec![format!("{} {}", first, second)]));
        }
    }

    /// Whether hunspell knows the word. Words are split at "-" and ".".
    pub(super) fn is_known(&self, word: &str) -> bool {
        let speller = self.resources.speller;
        if self.has_wrong_eszett(word) {
            return false;
        }
        if word.is_empty() || speller.is_known(word) {
            return true;
        }
        if is_all_uppercase(word) && word.contains("SS") && speller.is_known(&uppercase_first(&word.to_lowercase().replace("ss", "ß"))) {
            return true;
        }
        // the end of the sentence
        if let Some(start) = word.strip_suffix('.') {
            return self.is_known(start);
        }
        word.char_indices()
            .filter(|(position, char)| matches!(char, '-' | '.') && *position > 0 && position + 1 < word.len())
            .any(|(position, char)| {
                let (start, end) = (&word[..position], &word[position + 1..]);
                // "Forschungs-Institut"
                let is_start = char == '-' && starts_uppercase(start) && starts_uppercase(end) && self.is_first_part(start);
                (is_start || speller.is_known(start)) && self.is_known(end)
            })
    }

    pub(super) fn is_similar_to_compound_part(&self, word: &str) -> bool {
        super::streets::variants(word).any(|variant| self.resources.speller.compound_flags(&variant) != 0)
    }

    /// Whether the word can be the first part of a compound.
    pub(super) fn is_start(&self, word: &str) -> bool {
        self.resources.speller.compound_flags(&word.to_lowercase()) & START != 0 || self.is_known(word)
    }

    /// The parts of a compound
    pub(super) fn split(&self, word: &str, is_strict: bool) -> Vec<String> {
        let splitter = self.sentence.tagger().splitter.as_ref();
        splitter.map_or_else(|| vec![word.to_string()], |splitter| splitter.split(word, is_strict))
    }

    pub(super) fn is_prohibited(&self, word: &str) -> bool {
        self.resources.speller.is_prohibited(word)
    }

    pub(super) fn is_misspelled(&self, word: &str) -> bool {
        if SHEEP.is_match(word) && !self.is_in_list("sheep", word) {
            // "Freundschaf"
            let stem = &word[..word.rfind("schaf").expect("the regex matched") + "schaf".len()];
            let end = if word.ends_with("en") { "ten" } else { "t" };
            if !self.is_misspelled(&format!("{}{}", stem, end)) {
                return true;
            }
        }
        if word.ends_with("schafte") && starts_uppercase(word) {
            return true;
        }
        if word.starts_with("Standart") && !word.starts_with("Standarte") {
            return true;
        }
        self.is_prohibited(without_dot(word)) || !(self.is_ignored(word) || self.is_known(word))
    }

    /// Words without letters, and with one letter
    fn is_ignored(&self, word: &str) -> bool {
        !word.chars().any(char::is_alphabetic)
            || char_count(without_dot(word)) <= 1
            || char_count(word) > MAX_WORD_LENGTH
    }

    fn is_ignored_in_context(&self, words: &[String], index: usize) -> bool {
        let word = words[index].as_str();
        let after_number = index > 0 && words[index - 1].is_empty();
        if self.is_ignored(word) || FILE_NAME.is_match(word) {
            return true;
        }
        // the first word, or the first one after an invisible character
        if index == 0 && self.is_known(&lowercase_first(word)) {
            return true;
        }
        if after_number {
            // "100stel-Millimeter", "5tel"
            for start in ["stel-", "tel-"].iter() {
                if let Some(rest) = word.strip_prefix(start) {
                    return !self.is_misspelled(rest);
                }
            }
            if ["sat", "stel", "tel", "stels", "tels"].contains(&word) {
                return true;
            }
        }
        if word.ends_with('-') {
            return self.is_hanging(word, &words[index + 1..]);
        }
        if let Some(start) = word.strip_suffix("mitarbeitende").or_else(|| word.strip_suffix("mitarbeitenden")) {
            if self.is_known(&format!("{}mitarbeiter", start)) {
                return true;
            }
        }
        self.is_compound_of_listed(word)
            || self.is_adjective_compound(word)
            || self.is_elative(word)
            || !self.is_known(word) && super::streets::is_street(self, words, index)
    }

    /// "Stil- und Grammatikprüfung", not "Um- und Zustände"
    fn is_hanging(&self, word: &str, following: &[String]) -> bool {
        const BETWEEN: &[&str] = &["", "und", "oder", "bzw.", "beziehungsweise", "sowie", "statt"];
        let next = following.iter().find(|word| !word.ends_with('-') && !BETWEEN.contains(&word.as_str()));
        let is_compound = next.map(|next| next.strip_suffix('.').unwrap_or(next)).map_or(false, |next| {
            super::compounds::has_parts(self, next)
                || next.find('-').map_or(false, |position| position > 0)
                || char_count(next) >= 5
                    && starts_uppercase(next)
                    && next.chars().skip(1).all(char::is_lowercase)
                    && (next.ends_with("ei") || next.ends_with("öl"))
        });
        let word = word.strip_suffix('-').unwrap_or(word);
        self.is_first_part(word)
            || is_compound
            && (self.is_known(word)
                || self.is_in_list("before_hyphen", word)
                || word.strip_suffix('s').map_or(false, |word| needs_interfix(word) && self.is_known(word)))
    }

    /// Whether hunspell knows the word with a hyphen at its end: "Haus-", "Forschungs-", "kurz-", but not "Forschung-"
    fn is_first_part(&self, word: &str) -> bool {
        let lower = word.to_lowercase();
        let flags = |part: &str| self.resources.speller.compound_flags(part);
        flags(&lower) & START != 0
            || starts_uppercase(word)
                && crate::rule::compound::is_compound(&lower, flags, |part| flags(part) & (START | MIDDLE) != 0)
    }

    /// "stocknüchtern"
    fn is_elative(&self, word: &str) -> bool {
        ELATIVE_STARTS
            .iter()
            .filter_map(|start| word.strip_prefix(start))
            .any(|rest| char_count(rest) >= 3 && !self.is_misspelled(rest))
    }

    /// "zwiebackartig"
    fn is_adjective_compound(&self, word: &str) -> bool {
        let noun = match ADJECTIVE.captures(word).and_then(|captures| captures.get(1).map(|noun| noun.end())) {
            Some(end) => uppercase_first(&word[..end]),
            None => return false,
        };
        const ENDS_WITH_INTERFIX: &[&str] =
            &["tum", "ing", "ling", "heit", "keit", "schaft", "ung", "ion", "tät", "at", "um"];
        let has_end = |noun: &str| ENDS_WITH_INTERFIX.iter().any(|end| noun.ends_with(end));
        let is_allowed = |noun: &str| {
            !self.is_misspelled(noun) && self.has_only_tags(noun, "SUB:")
        };
        // with the interfix as in other compounds
        self.is_known(&format!("{}test", noun))
            && (is_allowed(&noun) && !has_end(&noun)
                || noun.strip_suffix('s').map_or(false, |noun| has_end(noun) && is_allowed(noun)))
    }

    /// Compounds with names and other words from LanguageTool's lists: "Feynmandiagramm", "Feynman-Diagramm"
    fn is_compound_of_listed(&self, word: &str) -> bool {
        const DIRECTIONS: &[&str] = &["nord", "west", "ost", "süd"];
        let word = without_dot(word);
        let direction = DIRECTIONS.iter().find(|direction| word.starts_with(**direction));
        if !starts_uppercase(word) && direction.is_none() {
            return false;
        }
        let parts: Vec<&str> = word.split('-').collect();
        if parts.len() > 1 {
            let is_listed = |part: &str| self.is_in_list("before_hyphen", part);
            return parts.iter().any(|part| is_listed(part)) && parts.iter().all(|part| is_listed(part) || self.is_known(part))
                || (1..parts.len()).any(|count| {
                    let (start, end) = (parts[..count].join("-"), parts[count..].join("-"));
                    is_listed(&start) && self.is_known(&end) || is_listed(&end) && self.is_known(&start)
                });
        }
        let end = match (self.resources.speller.listed_start(word), direction) {
            (end, _) if char_count(&word[..end]) >= 3 => end,
            (_, Some(direction)) => direction.len(),
            _ => return false,
        };
        let (start, rest) = word.split_at(end);
        if char_count(rest) <= 2 || is_all_uppercase(start) || rest.chars().any(|char| !char.is_lowercase()) {
            return false;
        }
        let is_adjective = || {
            let stem = rest.trim_end_matches(|char| "mnrs".contains(char)).trim_end_matches('e');
            DIRECTIONS.contains(&start) && (self.has_tag(start, "ADJ:") || stem.ends_with("isch"))
        };
        if !self.has_tag(&uppercase_first(rest), "SUB:") && !self.has_tag(rest, "SUB:") && !is_adjective() {
            return false;
        }
        let rest = if needs_interfix(start) { rest.strip_prefix('s').unwrap_or(rest) } else { rest };
        self.is_known(rest) || self.is_known(&uppercase_first(rest))
    }

    pub(super) fn is_in_list(&self, list: &str, word: &str) -> bool {
        self.resources.word_lists.get(list).map_or(false, |list| list.contains(word))
    }

    pub(super) fn tags(&self, word: &str) -> Vec<Reading> {
        let readings: Vec<WordData> = self.sentence.tagger().get_tags(word).collect();
        read_readings(readings.iter())
    }

    pub(super) fn has_tag(&self, word: &str, start: &str) -> bool {
        self.tags(word).iter().any(|reading| reading.tag.starts_with(start))
    }

    fn has_only_tags(&self, word: &str, start: &str) -> bool {
        let readings = self.tags(word);
        !readings.is_empty() && readings.iter().all(|reading| reading.tag.starts_with(start))
    }

    /// Accepts "Jurist:innenausbildung" and "bild_1.png", whose parts were checked before.
    fn remove_accepted_parts(&self, suggestions: &mut Vec<Suggestion>) {
        let sentence_start = self.sentence.span().start().byte;
        let text = self.sentence.slice(sentence_start, self.sentence.span().end().byte);
        let gendered = GENDERED.captures_iter(text).filter_map(|captures| captures.get(0)).filter(|found| {
            !self.is_misspelled(&text[found.start()..found.end()].replace(|char| "*:_".contains(char), ""))
        });
        let names = FILE_OR_MENTION.captures_iter(text).filter_map(|captures| captures.get(0));
        for found in gendered.chain(names) {
            suggestions.retain(|suggestion| {
                let span = suggestion.span().byte();
                span.start < found.start() + sentence_start || span.end > found.end() + sentence_start
            });
        }
    }

    fn corrections(&self, word: &str) -> Vec<String> {
        let mut corrections = self.top_corrections(word);
        let similar = self.similar(word);
        let is_first_upper = starts_uppercase(word) && !is_all_uppercase(word);
        let similar_lower: Vec<String> = if is_first_upper {
            self.similar(&word.to_lowercase()).iter().map(|word| uppercase_first(word)).collect()
        } else {
            Vec::new()
        };
        let compounds = super::compounds::corrections(self, word);
        // LanguageTool only takes turns with these lists. Usual typing mistakes are found more often if the best
        // correction of all lists is the first one
        let count = similar.len().max(similar_lower.len()).max(compounds.len());
        let mixed: Vec<&String> = (0..count)
            .flat_map(|i| [&similar, &similar_lower, &compounds].iter().filter_map(|list| list.get(i)).collect::<Vec<_>>())
            .collect();
        let lower = word.to_lowercase();
        let is_only_casing = |correction: &str| correction.to_lowercase() == lower;
        corrections.extend(mixed.iter().filter(|correction| is_only_casing(correction)).map(|word| word.to_string()));
        let mut ranked = self.separate(word);
        ranked.extend(mixed.into_iter().cloned());
        ranked.sort_by_cached_key(|correction| self.cost(word, correction));
        corrections.extend(ranked);
        if corrections.is_empty() && word.contains('-') {
            corrections = self.correct_parts(word);
        }

        let mut unique: Vec<String> = Vec::new();
        for correction in corrections.into_iter().map(|correction| self.resources.speller.written(correction)) {
            let lower = correction.to_lowercase();
            if correction != word
                && !unique.contains(&correction)
                && !NOT_SUGGESTED_PARTS.iter().any(|part| lower.contains(part))
                && !self.is_prohibited(&correction)
            {
                unique.push(correction);
            }
        }
        unique.truncate(MAX_SUGGESTIONS);
        unique
    }

    /// How unlikely it is that somebody who wrote `word` meant `correction`: less for few and usual typing mistakes, and
    /// for frequent words.
    fn cost(&self, word: &str, correction: &str) -> i32 {
        let speller = self.resources.speller;
        let frequency = match correction.split_once(' ') {
            Some((first, second)) => speller.frequency(first).min(speller.frequency(second)),
            None => speller.frequency(correction),
        };
        let is_other_casing = starts_uppercase(word) != starts_uppercase(correction);
        typing_distance(&word.to_lowercase(), &correction.to_lowercase()) + is_other_casing as i32 * CASING_COST
            - frequency as i32 * FREQUENCY_GAIN
    }

    /// Similar words of the vocabulary, the best first.
    pub(super) fn similar(&self, word: &str) -> Vec<String> {
        let length = char_count(word);
        if length >= MAX_LENGTH_FOR_SUGGESTIONS {
            return Vec::new();
        }
        let speller = self.resources.speller;
        // if only the casing is wrong, no other words are suggested
        let casings = [word.to_lowercase(), word.to_uppercase(), uppercase_first(&word.to_lowercase())];
        let known: Vec<String> =
            casings.iter().filter(|casing| *casing != word && speller.is_known(casing)).take(1).cloned().collect();
        if !known.is_empty() {
            return known;
        }
        let max_distance = if length <= MAX_DISTANCE { length.saturating_sub(1) } else { MAX_DISTANCE };
        let is_upper = starts_uppercase(word);
        let mut found = speller.similar(word, max_distance);
        for similar in found.iter_mut() {
            similar.distance += (starts_uppercase(&similar.word) != is_upper) as usize;
        }
        found.retain(|similar| similar.distance <= max_distance);
        found.sort_by_cached_key(|similar| self.cost(word, &similar.word));
        let words = found.into_iter().map(|similar| similar.word);
        if is_all_uppercase(word) {
            words.map(|word| word.to_uppercase()).collect()
        } else if is_upper {
            words.map(|word| uppercase_first(&word)).collect()
        } else {
            words.collect()
        }
    }

    /// "garnicht" -> "gar nicht"
    fn separate(&self, word: &str) -> Vec<String> {
        /// Shorter parts are mostly nonsense, except frequent words like "zu"
        const MIN_LENGTH: usize = 3;
        const MIN_FREQUENCY: u8 = 18;
        let speller = self.resources.speller;
        let mut found: Vec<(u8, String)> = Vec::new();
        for (position, _) in word.char_indices().skip(2) {
            let (first, second) = word.split_at(position);
            if char_count(second) < 2 {
                break;
            }
            let frequency = |part: &str| {
                let frequency = speller.frequency(part);
                let is_usual = char_count(part) >= MIN_LENGTH || frequency >= MIN_FREQUENCY;
                if is_usual && speller.is_known(part) && !self.is_prohibited(part) { frequency } else { 0 }
            };
            let second_upper = uppercase_first(second);
            let as_noun = if speller.is_known(second) { second } else { second_upper.as_str() };
            let common = frequency(first).min(frequency(as_noun));
            // "Release Prozess" would be a compound
            if common > 0 && !(starts_uppercase(first) && starts_uppercase(as_noun)) {
                found.push((common, format!("{} {}", first, as_noun)));
            }
        }
        found.sort_by_key(|(frequency, _)| std::cmp::Reverse(*frequency));
        found.into_iter().map(|(_, words)| words).collect()
    }

    fn top_corrections(&self, word: &str) -> Vec<String> {
        let speller = self.resources.speller;
        if self.has_wrong_eszett(word) {
            let written = speller.written(word.to_string());
            if !self.is_misspelled(&written) {
                return vec![written];
            }
        }
        let corrections = speller.corrections(word);
        if !corrections.is_empty() {
            return corrections;
        }
        let ends = END_CORRECTIONS
            .iter()
            .filter_map(|(wrong, right)| word.strip_suffix(wrong).map(|start| format!("{}{}", start, right)));
        let parts = PART_CORRECTIONS
            .iter()
            .filter(|(wrong, _)| word.contains(wrong))
            .map(|(wrong, right)| word.replace(wrong, right));
        let mut changed = ends.chain(parts).map(|correction| speller.written(correction));
        if let Some(correction) = changed.find(|correction| self.is_known(correction)) {
            return vec![correction];
        }
        if let Some(rest) = word.strip_prefix("Email").filter(|rest| char_count(rest) > 4) {
            let rest = uppercase_first(rest);
            let rest = if self.is_known(&rest) { Some(rest) } else { self.similar(&rest).into_iter().next() };
            return rest.map(|rest| format!("E-Mail-{}", rest)).into_iter().collect();
        }
        if !starts_uppercase(word) {
            let uppercase = uppercase_first(word);
            if self.is_known(&uppercase) {
                return vec![uppercase];
            }
        }
        let correction = self.regular_past_tense(word).or_else(|| self.regular_participle(word));
        if correction.is_none() && char_count(word) < 5 && self.has_tag(word, "ABK") {
            return vec![format!("{}.", word)];
        }
        correction.into_iter().collect()
    }

    /// "greifte" -> "griff"
    fn regular_past_tense(&self, word: &str) -> Option<String> {
        let stem = word.strip_suffix('e')?;
        let readings = self.tags(stem);
        readings.iter().find(|reading| reading.tag.starts_with("VER:3:SIN"))?;
        self.verb_form(&readings[0].lemma, "^VER:3:SIN:PRT:.*$")
    }

    /// "geschwimmt" -> "geschwommen"
    fn regular_participle(&self, word: &str) -> Option<String> {
        let stem = word.strip_prefix("ge")?.strip_suffix('t')?;
        self.verb_form(&format!("{}en", stem), "^VER:PA2:.*$").filter(|form| self.is_known(form))
    }

    fn verb_form(&self, lemma: &str, tag: &str) -> Option<String> {
        self.resources.synthesizer.synthesize_regex(lemma, &Regex::new(tag.to_string())).into_iter().next()
    }

    /// "Netflix-Flm" -> "Netflix-Film"
    fn correct_parts(&self, word: &str) -> Vec<String> {
        const MAX_PARTS: usize = 3;
        const MAX_CORRECTIONS: usize = 5;
        let parts: Vec<&str> = word.split('-').collect();
        if parts.len() > MAX_PARTS || parts.iter().any(|part| part.is_empty()) {
            return Vec::new();
        }
        let mut corrections = vec![String::new()];
        for (i, part) in parts.iter().enumerate() {
            let options = if self.is_known(part) { vec![part.to_string()] } else { self.corrections(part) };
            let separator = if i == 0 { "" } else { "-" };
            corrections = corrections
                .iter()
                .flat_map(|start| options.iter().map(move |option| format!("{}{}{}", start, separator, option)))
                .collect();
        }
        corrections.truncate(MAX_CORRECTIONS);
        corrections
    }
}
