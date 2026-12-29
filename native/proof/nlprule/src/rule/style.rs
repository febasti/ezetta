//! Rules about style which look at several sentences or at a whole one, for German, English and Spanish.
//!
//! The logic is a port of LanguageTool's `WordRepeatBeginningRule`, `LongSentenceRule` and
//! `PunctuationMarkAtParagraphEnd` with their versions for these languages, and of `RepeatedPatternRuleTransformer`
//! (LGPL 2.1 or later).

use crate::builtins::is_url;
use crate::guard;
use crate::types::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// When a rule in the XML files for repeated phrases reports one.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(crate) struct Repetition {
    /// How many matches there have to be before
    pub previous: usize,
    /// The most tokens between these matches
    pub distance: usize,
}

/// The matches of the rules for repeated phrases in the sentences of a text so far, by the ID of the rule.
#[derive(Debug, Default)]
pub(crate) struct Repetitions {
    tokens: usize,
    /// Number of matches, position of the last one, and the distances between all
    seen: HashMap<String, (usize, usize, Vec<usize>)>,
}

impl Repetitions {
    /// Takes note of a match, and returns whether it is reported.
    pub fn add(&mut self, id: &str, repetition: Repetition, sentence: &Sentence, suggestion: &Suggestion) -> bool {
        let start = suggestion.span().start().byte;
        // the start of the sentence is a token, too
        let before = 1 + sentence.iter().take_while(|token| token.span().start().byte < start).count();
        let position = self.tokens + before;
        let (count, last, distances) = self.seen.entry(id.to_string()).or_default();
        distances.push(position - *last);
        let distance: usize = distances.iter().rev().take(repetition.previous).sum();
        let is_reported = *count >= repetition.previous && distance < repetition.distance;
        *last = position;
        *count += 1;
        is_reported
    }

    /// Goes on to the next sentence.
    pub fn end_sentence(&mut self, sentence: &Sentence) {
        self.tokens += sentence.tokens().len();
    }
}

/// Adverbs with the same meaning at the start of a sentence, and what is suggested in place of one of them
struct Adverbs {
    words: &'static [&'static str],
    /// Whether the other adverbs are suggested
    suggests_others: bool,
    phrases: &'static [&'static str],
}

/// What differs between the languages
struct Config {
    beginning_id: &'static str,
    three_same_words: &'static str,
    two_same_adverbs: &'static str,
    beginning_advice: &'static str,
    adverbs: &'static [Adverbs],
    /// Whether all adverbs are written once in a row, not only those of the list
    knows_all_adverbs: bool,
    /// Whether the word is a pronoun, and what can stand before it
    is_pronoun: fn(&Token) -> bool,
    before_pronoun: &'static [&'static str],
    /// Words which often start a sentence
    is_frequent: fn(&str) -> bool,
    /// The starts of sentences which are never compared, in lowercase
    ignored_starts: &'static [&'static str],
    long_sentence_id: &'static str,
    long_sentence: &'static str,
    /// The most words of a sentence which is not too long
    max_words: usize,
    paragraph_end: Option<&'static str>,
}

const GERMAN: Config = Config {
    beginning_id: "GERMAN_WORD_REPEAT_BEGINNING_RULE",
    three_same_words: "Drei aufeinanderfolgende Sätze beginnen mit dem gleichen Wort.",
    two_same_adverbs: "Zwei aufeinanderfolgende Sätze beginnen mit dem gleichen Adverb.",
    beginning_advice: "Evtl. können Sie den Satz umformulieren, zum Beispiel, indem Sie ein Synonym nutzen.",
    adverbs: &[Adverbs {
        words: &[
            "Auch", "Anschließend", "Außerdem", "Danach", "Ferner", "Nebenher", "Nebenbei", "Überdies", "Weiterführend",
            "Zudem", "Zusätzlich",
        ],
        suggests_others: false,
        phrases: &[],
    }],
    knows_all_adverbs: false,
    is_pronoun: |_| false,
    before_pronoun: &[],
    is_frequent: |_| false,
    ignored_starts: &[],
    long_sentence_id: "TOO_LONG_SENTENCE_DE",
    long_sentence: "Dieser Satz hat mehr als 40 Wörter. Kürzen Sie den Satz oder teilen Sie ihn, um die Lesbarkeit zu \
                    verbessern.",
    max_words: 40,
    paragraph_end: Some("Bitte ein Satzzeichen am Ende des Absatzes einfügen."),
};

const ENGLISH: Config = Config {
    beginning_id: "ENGLISH_WORD_REPEAT_BEGINNING_RULE",
    three_same_words: "Three successive sentences begin with the same word.",
    two_same_adverbs: "Two successive sentences begin with the same adverb.",
    beginning_advice: "Consider rewording the sentence or use a thesaurus to find a synonym.",
    adverbs: &[
        Adverbs {
            words: &["Besides", "Moreover", "Also", "Additionally", "Furthermore"],
            suggests_others: true,
            phrases: &["In addition", "As well as"],
        },
        Adverbs {
            words: &["Nonetheless", "Alternatively", "Nevertheless"],
            suggests_others: true,
            phrases: &["Even so", "On the other hand"],
        },
        Adverbs {
            words: &["Absolutely", "Clearly", "Obviously", "Definitely", "Indeed", "Importantly", "Undoubtedly"],
            suggests_others: true,
            phrases: &[],
        },
        Adverbs { words: &["Especially", "Specifically", "Particularly"], suggests_others: true, phrases: &[] },
    ],
    knows_all_adverbs: false,
    is_pronoun: |token| token.word().tags().iter().any(|data| data.pos().as_str() == "PRP"),
    before_pronoun: &["Furthermore,", "Likewise,", "Not only that, but"],
    is_frequent: |text| matches!(text, "The" | "A" | "An"),
    ignored_starts: &[],
    long_sentence_id: "TOO_LONG_SENTENCE",
    long_sentence: "This sentence is over 40 words long. Consider splitting it up, as shorter sentences make the text \
                    easier to read.",
    max_words: 40,
    paragraph_end: Some("Please add a punctuation mark at the end of paragraph."),
};

const SPANISH: Config = Config {
    beginning_id: "SPANISH_WORD_REPEAT_BEGINNING_RULE",
    three_same_words: "Tres frases consecutivas comienzan con la misma palabra.",
    two_same_adverbs: "Dos frases consecutivas comienzan con el mismo elemento.",
    beginning_advice: "Considere reescribir la frase o usar un sinónimo.",
    adverbs: &[
        Adverbs {
            words: &["Adicionalmente", "También", "Asimismo", "Además", "Igualmente"],
            suggests_others: true,
            phrases: &["Así mismo"],
        },
        Adverbs {
            words: &["Pero", "Empero", "Mas"],
            suggests_others: false,
            phrases: &["Aun así", "Por otra parte", "Sin embargo"],
        },
        Adverbs {
            words: &["Claramente", "Obviamente", "Definitivamente", "Absolutamente"],
            suggests_others: true,
            phrases: &[],
        },
        Adverbs {
            words: &["Específicamente", "Particularmente", "Concretamente", "Precisamente"],
            suggests_others: true,
            phrases: &[],
        },
    ],
    knows_all_adverbs: true,
    is_pronoun: |token| {
        const PRONOUNS: [&str; 12] = [
            "yo", "tú", "él", "ella", "usted", "nosotros", "nosotras", "vosotros", "vosotras", "ellos", "ellas", "ustedes",
        ];
        PRONOUNS.contains(&text_of(token).to_lowercase().as_str())
    },
    before_pronoun: &["Además,", "Igualmente,", "No solo eso, sino que"],
    is_frequent: |text| {
        const FREQUENT: [&str; 12] =
            ["el", "la", "los", "las", "punto", "artículo", "módulo", "parte", "sesión", "unidad", "tema", "n"];
        text.starts_with(char::is_numeric) || FREQUENT.contains(&text.to_lowercase().as_str())
    },
    ignored_starts: &["por un", "por otro", "por otra", "por una"],
    long_sentence_id: "TOO_LONG_SENTENCE",
    long_sentence: "Esta frase tiene más de 60 palabras. Considere la posibilidad de revisarla.",
    max_words: 60,
    paragraph_end: None,
};

/// Only the rule for long sentences
const DUTCH: Config = Config {
    beginning_id: "",
    three_same_words: "",
    two_same_adverbs: "",
    beginning_advice: "",
    adverbs: &[],
    knows_all_adverbs: false,
    is_pronoun: |_| false,
    before_pronoun: &[],
    is_frequent: |_| false,
    ignored_starts: &[],
    long_sentence_id: "TOO_LONG_SENTENCE",
    long_sentence: "Deze zin heeft meer dan 40 woorden. Overweeg herformulering.",
    max_words: 40,
    paragraph_end: None,
};

/// The matches of the rules in a text.
pub(crate) fn apply_to_text(sentences: &[Sentence], language: Option<&str>) -> Vec<Suggestion> {
    let config = match language {
        Some("de") => &GERMAN,
        Some("en") => &ENGLISH,
        Some("es") => &SPANISH,
        Some("nl") => &DUTCH,
        _ => return Vec::new(),
    };
    let mut matches = Vec::new();
    if !config.beginning_id.is_empty() {
        matches.extend(guard::run(config.beginning_id, || same_beginnings(sentences, config)));
    }
    matches.extend(guard::run(config.long_sentence_id, || {
        sentences.iter().filter_map(|sentence| long_sentence(sentence, config)).collect::<Vec<_>>()
    }));
    if let Some(message) = config.paragraph_end {
        matches.extend(guard::run("PUNCTUATION_PARAGRAPH_END", || paragraph_ends(sentences, message)));
    }
    matches
}

fn text_of<'a>(token: &'a Token) -> &'a str {
    token.word().as_str()
}

/// Three sentences which begin with the same word, or two with the same adverb.
fn same_beginnings(sentences: &[Sentence], config: &Config) -> Vec<Suggestion> {
    let is_exception = |text: &str| {
        matches!(text, ":" | "–" | "-" | "✔️" | "➡️" | "—" | "⭐️" | "⚠️") || (config.is_frequent)(text)
    };
    let mut matches = Vec::new();
    let (mut last, mut before_last) = ("", "");
    let mut previous: Option<&Sentence> = None;
    for sentence in sentences {
        let has_ignored_start = !config.ignored_starts.is_empty() && {
            let text = sentence.text().to_lowercase();
            config.ignored_starts.iter().any(|start| text.starts_with(start))
        };
        if has_ignored_start {
            previous = None;
            continue;
        }
        let tokens = sentence.tokens();
        let first = tokens.first().map_or("", text_of);
        let is_word = first.chars().nth(1).is_some() || first.chars().all(char::is_alphabetic);
        let ends = |sentence: &Sentence| {
            let text = sentence.text().trim();
            text.chars().count() > 1 && !text.contains('\n') && text.ends_with(|char| ".?!".contains(char))
        };
        if tokens.len() > 2
            && is_word
            && first == last
            && !tokens[..3].iter().any(|token| is_exception(text_of(token)))
            && previous.map_or(false, ends)
        {
            let group = config.adverbs.iter().find(|group| group.words.contains(&first));
            let is_tagged_adverb = || {
                let mut tags = tokens[0].word().tags().iter().map(|data| data.pos().as_str());
                config.knows_all_adverbs && tags.any(|tag| matches!(tag, "RG" | "LOC_ADV"))
            };
            let is_adverb = group.is_some() || is_tagged_adverb();
            let problem = if is_adverb {
                Some(config.two_same_adverbs)
            } else if before_last == first {
                Some(config.three_same_words)
            } else {
                None
            };
            let replacements = if (config.is_pronoun)(&tokens[0]) {
                let pronoun = if first == "I" { first.to_string() } else { first.to_lowercase() };
                config.before_pronoun.iter().map(|start| format!("{} {}", start, pronoun)).collect()
            } else if let Some(group) = group {
                let others = group.words.iter().filter(|word| group.suggests_others && **word != first);
                others.chain(group.phrases.iter()).map(|text| text.to_string()).collect()
            } else {
                Vec::new()
            };
            if let Some(problem) = problem {
                let mut suggestion = Suggestion::new(
                    config.beginning_id.to_string(),
                    format!("{} {}", problem, config.beginning_advice),
                    tokens[0].span().clone(),
                    replacements,
                );
                suggestion.set_short(Some(problem.to_string()));
                matches.push(suggestion);
            }
        }
        before_last = last;
        last = first;
        previous = Some(sentence);
    }
    matches
}

/// A sentence with more than `max_words` words, not counting those in quotation marks or brackets. A colon, a semicolon
/// or the end of a line starts a new one.
fn long_sentence(sentence: &Sentence, config: &Config) -> Option<Suggestion> {
    const OPENING: [&str; 8] = ["\"", "“", "„", "«", "(", "[", "{", "—"];
    const CLOSING: [&str; 8] = ["\"", "”", "“", "»", ")", "]", "}", "—"];
    let tokens = sentence.tokens();
    if tokens.len() < config.max_words {
        return None;
    }
    let chars: Vec<char> = sentence.text().chars().collect();
    if chars.windows(2).any(|pair| "?!.".contains(pair[0]) && "\"“”„»«".contains(pair[1])) {
        return None;
    }
    let is_word = |token: &Token| text_of(token).chars().next().map_or(false, char::is_alphabetic);
    let mut first_word = None;
    let mut words = 0;
    let mut quote: Option<usize> = None;
    let mut last_end = sentence.span().start().byte;
    for token in tokens {
        let text = text_of(token);
        let is_new_line = sentence.slice(last_end, token.span().start().byte).contains('\n');
        last_end = token.span().end().byte;
        if is_new_line {
            words = 0;
        }
        if text == ":" || text == ";" {
            words = 0;
            continue;
        }
        match quote {
            None => quote = OPENING.iter().position(|mark| *mark == text),
            Some(index) if CLOSING.iter().position(|mark| *mark == text) == Some(index) => quote = None,
            Some(_) => {}
        }
        if quote.is_some() || !is_word(token) {
            continue;
        }
        let first = *first_word.get_or_insert(token);
        if words == config.max_words {
            let last = tokens.iter().rposition(|token| is_word(token))?;
            let is_end = |token: &&Token| matches!(text_of(token), "." | "?" | "!");
            let last = tokens.get(last + 1).filter(is_end).unwrap_or(&tokens[last]);
            let span = Span::from_positions(first.span().start(), last.span().end());
            let id = config.long_sentence_id.to_string();
            return Some(Suggestion::new(id, config.long_sentence.to_string(), span, Vec::new()));
        }
        words += 1;
    }
    None
}

/// Paragraphs of several sentences whose last one has no end.
fn paragraph_ends(sentences: &[Sentence], message: &str) -> Vec<Suggestion> {
    const MARKS: [&str; 6] = [".", "!", "?", ":", ",", ";"];
    let is_mark = |token: &Token| MARKS.contains(&text_of(token));
    let is_quote = |token: &Token| {
        matches!(text_of(token), "„" | "»" | "«" | "\"" | "”" | "″" | "’" | "‚" | "‘" | "›" | "‹" | "′" | "'")
    };
    let is_word = |token: &Token| text_of(token).chars().next().map_or(false, char::is_alphabetic);
    let is_number = |sentence: &Sentence| {
        let text = sentence.text().trim();
        !text.is_empty() && text.chars().all(|char| char.is_ascii_digit() || char == '.')
    };
    let mut matches = Vec::new();
    let mut sentences_before = 0;
    for (i, sentence) in sentences.iter().enumerate() {
        let is_end = sentences.get(i + 1).map_or(true, |next| {
            let text = sentence.text();
            text.ends_with("\n\n") || text.ends_with("\r\n\r\n") || next.text().starts_with(|char| "\r\n".contains(char))
        });
        if !is_end {
            sentences_before += 1;
            continue;
        }
        let has_others = std::mem::take(&mut sentences_before) > 0;
        let tokens = sentence.tokens();
        if !has_others || tokens.len() < 2 || is_number(&sentences[i - 1]) {
            continue;
        }
        let starts_with_word = is_word(&tokens[0]) && !is_mark(&tokens[1])
            || tokens.len() > 2 && is_quote(&tokens[0]) && is_word(&tokens[1]) && !is_mark(&tokens[2]);
        let (before_last, last) = (&tokens[tokens.len() - 2], &tokens[tokens.len() - 1]);
        let is_address = text_of(before_last) == ":" && is_url(text_of(last));
        if starts_with_word && !is_address && (is_word(last) || is_quote(last) && is_word(before_last)) {
            matches.push(Suggestion::new(
                "PUNCTUATION_PARAGRAPH_END".to_string(),
                message.to_string(),
                last.span().clone(),
                MARKS.iter().map(|mark| format!("{}{}", text_of(last), mark)).collect(),
            ));
        }
    }
    matches
}
