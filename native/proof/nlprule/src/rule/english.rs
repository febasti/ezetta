//! Rules which only English has. Ports of `AvsAnRule`, `EnglishWordRepeatRule` and `EnglishUnpairedQuotesRule` of
//! [LanguageTool](https://languagetool.org) (LGPL 2.1 or later).

use super::text::Part;
use crate::types::*;
use once_cell::sync::Lazy;
use std::collections::HashSet;

/// Words which can always be repeated: "aye aye", "Walla Walla"
const REPEATABLE: &str = " aye blah mau uh paw cha yum wop woop fnarr fnar ha omg boo tick twinkle ta la x hi ho heh jay \
    walla sri hey hah oh ouh chop ring beep bleep yeah gout quack meow squawk whoa si honk brum chi santorio lapu chow \
    shh yummy boom bye ah aah bang woof wink yes tsk hush ding choo miu tuk yadda doo sapiens tse no bora ";

pub(super) fn has_tag(token: Option<&Token>, is_wanted: impl Fn(&str) -> bool) -> bool {
    token.map_or(false, |token| token.word().tags().iter().any(|reading| is_wanted(reading.pos().as_str())))
}

/// Whether the symbol is an apostrophe instead of a quote
pub(super) fn is_apostrophe(token: &Token) -> bool {
    has_tag(Some(token), |tag| matches!(tag, "_apostrophe_contraction_" | "POS" | "NNP"))
}

/// The exceptions of `EnglishWordRepeatRule`, for a word which is the same as the previous one
pub(super) fn is_wanted_repetition(words: &[&Part], i: usize) -> bool {
    let word = words[i].text.to_lowercase();
    let text = |index: usize| words.get(index).map_or("", |word| word.text);
    let before = |distance: usize| i.checked_sub(distance).map_or("", text);
    let has_partial_tag = |index: Option<usize>, tags: &[&str]| {
        let token = index.and_then(|index| words.get(index)).and_then(|word| word.token);
        has_tag(token, |tag| tags.iter().any(|part| tag.contains(part)))
    };
    let next = text(i + 1).to_lowercase();
    let is_login = |text: &str| matches!(text, "log" | "logged" | "logs" | "sign" | "signed" | "signs");
    let is_letter = |text: &str| text.len() == 1 && text.as_bytes()[0].is_ascii_alphabetic();

    let is_exception = match word.as_str() {
        "did" | "do" | "does" => next == "n't",
        "her" => has_partial_tag(i.checked_sub(2), &["VB"]) && has_partial_tag(Some(i + 1), &["NN"]),
        "had" => has_partial_tag(i.checked_sub(2), &["PRP", "NN"]),
        "that" => has_partial_tag(Some(i + 1), &["MD", "NN", "PRP$", "JJ", "VBZ", "VBD"]),
        "can" => has_partial_tag(i.checked_sub(1), &["NN"]),
        "hip" => next == "hooray",
        "bam" => next == "bigelow",
        "wild" => next == "west",
        "far" => next == "away",
        "so" => matches!(next.as_str(), "much" | "many"),
        "s" => matches!(before(2), "'" | "’" | "`" | "´" | "‘"),
        "in" => is_login(before(2)) || is_login(before(3)),
        "a" | "on" => before(2) == ".",
        "wait" => i == 1,
        _ => REPEATABLE.contains(&format!(" {} ", word)),
    };
    let is_repeated_again = next == word || before(2).to_lowercase() == word;
    let is_spelled_out = is_letter(words[i].text) && is_letter(before(2)) && is_letter(text(i + 1));
    // "May may" and "will Will", or a sentence which starts with "Will Will"
    let is_name = |name: &str| {
        let is_pair = words[i].text != before(1) && [words[i].text, before(1)].contains(&name);
        let is_lowercase_pair = [words[i].text, before(1)].contains(&word.as_str());
        is_pair && is_lowercase_pair || text(0) == name && text(1) == name
    };
    let is_name = match word.as_str() {
        "may" => is_name("May"),
        "will" => is_name("Will"),
        _ if words[i].text.ends_with("ay") => text(0) == "May" && text(1) == "May",
        _ if words[i].text.ends_with("ill") => text(0) == "Will" && text(1) == "Will",
        _ => false,
    };
    is_exception || is_repeated_again || is_spelled_out || is_name
}

/// The words after "a" or "an" whose sound is different from their first letter. Lowercase, except after "*".
struct SoundList(HashSet<String>);

impl SoundList {
    fn new(lines: &str) -> Self {
        let lines = lines.lines().map(str::trim).filter(|line| !line.is_empty() && !line.starts_with('#'));
        SoundList(lines.map(|line| line.strip_prefix('*').map_or_else(|| line.to_lowercase(), String::from)).collect())
    }

    fn contains(&self, word: &str) -> bool {
        self.0.contains(word) || self.0.contains(&word.to_lowercase())
    }
}

/// The article for the word if there is only one correct one
fn article(word: &str) -> Option<&'static str> {
    static AFTER_A: Lazy<SoundList> = Lazy::new(|| SoundList::new(include_str!("../builtin_data/en/det_a.txt")));
    static AFTER_AN: Lazy<SoundList> = Lazy::new(|| SoundList::new(include_str!("../builtin_data/en/det_an.txt")));

    // only "one" matters in "one-way", but "A-levels" is no article
    let first_part = word.split(|char| matches!(char, '-' | '\'')).next().unwrap_or(word);
    let part = if first_part.eq_ignore_ascii_case("a") { word } else { first_part };
    let is_kept = |char: &char| char.is_ascii_alphanumeric() || "α.;,:'".contains(*char);
    let part: String = part.chars().filter(is_kept).collect();
    let first = part.chars().next()?;
    match (AFTER_A.contains(&part), AFTER_AN.contains(&part)) {
        (true, true) => return None,
        (true, false) => return Some("a"),
        (false, true) => return Some("an"),
        (false, false) => {}
    }

    let uppercase_count = part.chars().filter(|char| char.is_uppercase()).count();
    let is_capitalized = first.is_uppercase() && uppercase_count == 1;
    let is_all_uppercase = !part.chars().any(char::is_lowercase);
    // nobody knows how abbreviations are pronounced
    if is_all_uppercase || uppercase_count > 0 && !is_capitalized {
        return None;
    }

    let lowercase = word.to_lowercase();
    let has_only_letters = lowercase.bytes().all(|byte| byte.is_ascii_lowercase());
    let starts_with = |prefixes: &[&str], rest: usize| {
        has_only_letters && prefixes.iter().any(|prefix| lowercase.starts_with(prefix) && lowercase.len() >= prefix.len() + rest)
    };
    let has_long_u = has_only_letters
        && matches!(lowercase.as_bytes(), [b'u', b'r' | b's' | b't', b'a' | b'e' | b'i' | b'o' | b'u', ..]);
    let is_an = starts_with(&["unidentif", "unim", "unin"], 1)
        || "aeiou".contains(first.to_ascii_lowercase()) && !starts_with(&["eu", "one", "uni"], 0) && !has_long_u;
    Some(if is_an { "an" } else { "a" })
}

/// `AvsAnRule`
pub(super) fn a_or_an(words: &[&Part], matches: &mut Vec<Suggestion>) {
    let mut determiner: Option<usize> = None;
    for (i, word) in words.iter().enumerate() {
        if let Some(index) = determiner {
            let used = words[index].text;
            let lowercase = if index == 0 { used.to_lowercase() } else { used.to_string() };
            let right = article(word.text).filter(|right| matches!(lowercase.as_str(), "a" | "an") && lowercase != *right);
            if let Some(right) = right {
                let (sound, examples) = match right {
                    "an" => ("starts", "'an article', 'an hour'"),
                    _ => ("doesn't start", "'a sentence', 'a university'"),
                };
                let is_uppercase = used.starts_with(char::is_uppercase);
                let replacement = match (is_uppercase, right) {
                    (true, "an") => "An",
                    (true, _) => "A",
                    _ => right,
                };
                let message = format!(
                    "Use {}{}{} instead of '{}' if the following word {} with a vowel sound, e.g. {}.",
                    crate::rule::message::START,
                    replacement,
                    crate::rule::message::END,
                    used,
                    sound,
                    examples
                );
                let replacements = vec![replacement.to_string()];
                matches.push(super::text::suggestion(
                    "EN_A_VS_AN",
                    &message,
                    words[index].start,
                    words[index].end,
                    replacements,
                ));
            }
        }
        let is_delimiter = word.text.chars().all(|char| "-\"“'‘()[]".contains(char));
        let has_long_next = words.get(i + 1).map_or(false, |next| next.text.encode_utf16().count() > 1);
        if has_tag(word.token, |tag| tag == "DT") {
            determiner = Some(i);
        } else if !(is_delimiter && has_long_next) {
            determiner = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::article;

    /// Examples of `AvsAnRuleTest`
    #[test]
    fn articles() {
        for word in ["hour", "example", "anti-doping", "unidentified", "uninteresting", "FBI-agent"] {
            assert_ne!(article(word), Some("a"), "{}", word);
        }
        for word in ["car", "university", "European", "one-way", "user", "Eurocentrist", "used"] {
            assert_eq!(article(word), Some("a"), "{}", word);
        }
        assert_eq!(article("historical"), None);
        assert_eq!(article("NOP"), None);
        assert_eq!(article("-"), None);
    }
}
