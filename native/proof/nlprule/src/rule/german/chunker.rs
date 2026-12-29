//! Finds noun phrases in singular (NPS) and plural (NPP) and prepositional phrases (PP). Port of LanguageTool's
//! `GermanChunker`; the expressions are in `chunks.txt`.
//!
//! An expression describes a sequence of words. `<…>` is a condition for one word: `<der>` its text, `<pos=…>` a part
//! of a tag, `<chunk=…>` a phrase found by an expression before; they are combined with `&`, `|`, `!` and parentheses.
//! Outside of `<…>`, there are groups, `|` and the usual quantifiers.

use super::Word;
use crate::utils::regex::Regex;
use once_cell::sync::Lazy;
use std::iter::Peekable;
use std::str::Chars;

/// The phrases which a word is a part of
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(super) struct Phrases(u8);

impl Phrases {
    pub const SINGULAR: Phrases = Phrases(1);
    pub const PLURAL: Phrases = Phrases(1 << 1);
    pub const PREPOSITIONAL: Phrases = Phrases(1 << 2);
    /// The first word of a simple noun phrase
    const START: Phrases = Phrases(1 << 3);
    /// The other words of a simple noun phrase
    const INSIDE: Phrases = Phrases(1 << 4);

    pub fn contains(self, other: Phrases) -> bool {
        self.0 & other.0 != 0
    }

    fn insert(&mut self, other: Phrases) {
        self.0 |= other.0;
    }

    fn from_name(name: &str) -> Self {
        match name {
            "NPS" => Phrases::SINGULAR,
            "NPP" => Phrases::PLURAL,
            "NP[SP]" => Phrases(Phrases::SINGULAR.0 | Phrases::PLURAL.0),
            "PP" => Phrases::PREPOSITIONAL,
            "B-NP" => Phrases::START,
            "I-NP" => Phrases::INSIDE,
            _ => panic!("unknown phrase {}", name),
        }
    }
}

/// A condition for one word
enum Condition {
    /// In lowercase
    Text(String),
    TextRegex(Regex),
    TagPart(String),
    TagRegex(Regex),
    Phrase(Phrases),
    Not(Box<Condition>),
    All(Vec<Condition>),
    Any(Vec<Condition>),
}

impl Condition {
    fn is_match(&self, word: &Word, lower: &str, phrases: Phrases) -> bool {
        match self {
            Condition::Text(text) => text == lower,
            Condition::TextRegex(regex) => regex.is_match(&word.text),
            Condition::TagPart(part) => word.has_tag_containing(part),
            Condition::TagRegex(regex) => {
                word.readings.iter().any(|reading| regex.is_match(&reading.tag))
            }
            Condition::Phrase(phrase) => phrases.contains(*phrase),
            Condition::Not(condition) => !condition.is_match(word, lower, phrases),
            Condition::All(conditions) => conditions
                .iter()
                .all(|condition| condition.is_match(word, lower, phrases)),
            Condition::Any(conditions) => conditions
                .iter()
                .any(|condition| condition.is_match(word, lower, phrases)),
        }
    }
}

enum Pattern {
    Word(Condition),
    Sequence(Vec<Pattern>),
    Any(Vec<Pattern>),
    Repeat(Box<Pattern>, usize, usize),
}

struct Expression {
    /// `None`: a simple noun phrase
    phrase: Option<Phrases>,
    replace: bool,
    pattern: Pattern,
}

struct Text<'a> {
    words: &'a [Word],
    lower: Vec<String>,
    phrases: Vec<Phrases>,
}

impl Pattern {
    /// All positions where a match which starts at one of the positions can end, sorted.
    fn ends(&self, text: &Text, starts: &[usize]) -> Vec<usize> {
        match self {
            Pattern::Word(condition) => starts
                .iter()
                .filter(|&&i| {
                    i < text.words.len()
                        && condition.is_match(&text.words[i], &text.lower[i], text.phrases[i])
                })
                .map(|i| i + 1)
                .collect(),
            Pattern::Sequence(patterns) => {
                let mut positions = starts.to_vec();
                for pattern in patterns {
                    if positions.is_empty() {
                        break;
                    }
                    positions = pattern.ends(text, &positions);
                }
                positions
            }
            Pattern::Any(patterns) => sorted(
                patterns
                    .iter()
                    .flat_map(|pattern| pattern.ends(text, starts))
                    .collect(),
            ),
            Pattern::Repeat(pattern, min, max) => {
                let mut current = starts.to_vec();
                let mut all = if *min == 0 { current.clone() } else { Vec::new() };
                for i in 1..=*max {
                    current = pattern.ends(text, &current);
                    if current.is_empty() {
                        break;
                    }
                    if i >= *min {
                        all.extend(&current);
                    }
                }
                sorted(all)
            }
        }
    }
}

fn sorted(mut positions: Vec<usize>) -> Vec<usize> {
    positions.sort_unstable();
    positions.dedup();
    positions
}

struct Parser<'a> {
    chars: Peekable<Chars<'a>>,
}

impl<'a> Parser<'a> {
    fn new(source: &'a str) -> Self {
        Parser {
            chars: source.chars().peekable(),
        }
    }

    fn skip(&mut self, expected: char) -> bool {
        while self.chars.peek() == Some(&' ') {
            self.chars.next();
        }
        let is_expected = self.chars.peek() == Some(&expected);
        if is_expected {
            self.chars.next();
        }
        is_expected
    }

    fn take_until(&mut self, end: &[char]) -> String {
        let mut taken = String::new();
        while let Some(next) = self.chars.peek().filter(|next| !end.contains(next)) {
            taken.push(*next);
            self.chars.next();
        }
        taken
    }

    fn pattern(&mut self) -> Pattern {
        let mut options = vec![self.sequence()];
        while self.skip('|') {
            options.push(self.sequence());
        }
        if options.len() == 1 {
            options.remove(0)
        } else {
            Pattern::Any(options)
        }
    }

    fn sequence(&mut self) -> Pattern {
        let mut parts = Vec::new();
        loop {
            let part = if self.skip('<') {
                let condition = self.any_condition();
                assert!(self.skip('>'), "'>' expected");
                Pattern::Word(condition)
            } else if self.skip('(') {
                let pattern = self.pattern();
                assert!(self.skip(')'), "')' expected");
                pattern
            } else {
                return Pattern::Sequence(parts);
            };
            let (min, max) = match self.chars.peek() {
                Some('?') => (0, 1),
                Some('*') => (0, usize::MAX),
                Some('+') => (1, usize::MAX),
                Some('{') => {
                    self.chars.next();
                    let range = self.take_until(&['}']);
                    let mut limits = range.split(',').map(|limit| limit.parse().expect("a number"));
                    (limits.next().unwrap(), limits.next().unwrap())
                }
                _ => {
                    parts.push(part);
                    continue;
                }
            };
            self.chars.next();
            parts.push(Pattern::Repeat(Box::new(part), min, max));
        }
    }

    fn any_condition(&mut self) -> Condition {
        let mut options = vec![self.all_condition()];
        while self.skip('|') {
            options.push(self.all_condition());
        }
        Condition::Any(options)
    }

    fn all_condition(&mut self) -> Condition {
        let mut parts = vec![self.condition()];
        while self.skip('&') {
            parts.push(self.condition());
        }
        Condition::All(parts)
    }

    fn condition(&mut self) -> Condition {
        if self.skip('!') {
            return Condition::Not(Box::new(self.condition()));
        }
        if self.skip('(') {
            let condition = self.any_condition();
            assert!(self.skip(')'), "')' expected");
            return condition;
        }
        // regular expressions can have groups
        let mut source = String::new();
        let mut depth = 0;
        while let Some(&next) = self.chars.peek() {
            match next {
                '(' => depth += 1,
                ')' if depth > 0 => depth -= 1,
                '&' | '|' | '>' | ')' if depth == 0 => break,
                _ => {}
            }
            source.push(next);
            self.chars.next();
        }
        let source = source.trim();
        let (kind, value) = match source.find('=') {
            Some(position) => (&source[..position], &source[position + 1..]),
            None => ("string", source),
        };
        match kind {
            "string" => Condition::Text(value.to_lowercase()),
            "regex" => Condition::TextRegex(Regex::new(format!("^(?:{})$(?i)", value))),
            "regexCS" => Condition::TextRegex(Regex::new(format!("^(?:{})$", value))),
            "pos" => Condition::TagPart(value.to_string()),
            "posre" => Condition::TagRegex(Regex::new(format!("^(?:{})$", value))),
            "chunk" => Condition::Phrase(Phrases::from_name(value)),
            _ => panic!("unknown condition {}", kind),
        }
    }
}

static EXPRESSIONS: Lazy<Vec<Expression>> = Lazy::new(|| {
    include_str!("chunks.txt")
        .lines()
        .filter(|line| !line.starts_with('#'))
        .map(|line| {
            let mut columns = line.splitn(2, '\t');
            let kind = columns.next().unwrap();
            let source = columns
                .next()
                .expect("type and expression")
                .replace("<NP>", "(<chunk=B-NP> <chunk=I-NP>*)")
                .replace("&prozent;", "Prozent|Kilo|Kilogramm|Gramm|Euro|Pfund");
            let mut parser = Parser::new(&source);
            let pattern = parser.pattern();
            assert!(parser.chars.next().is_none(), "end expected: {}", source);
            let name = kind.trim_end_matches('!');
            Expression {
                phrase: if name == "NP" { None } else { Some(Phrases::from_name(name)) },
                replace: kind.ends_with('!'),
                pattern,
            }
        })
        .collect()
});

/// The phrases of each word.
pub(super) fn find_phrases(words: &[Word]) -> Vec<Phrases> {
    let mut text = Text {
        words,
        lower: words.iter().map(|word| word.text.to_lowercase()).collect(),
        phrases: vec![Phrases::default(); words.len()],
    };
    for expression in EXPRESSIONS.iter() {
        let mut matches = Vec::new();
        // the start of the sentence is no word
        let mut start = 1;
        while start < words.len() {
            // the longest match counts
            match expression.pattern.ends(&text, &[start]).last() {
                Some(&end) if end > start => {
                    matches.push(start..end);
                    start = end;
                }
                _ => start += 1,
            }
        }
        for range in matches {
            for i in range.clone() {
                let phrases = &mut text.phrases[i];
                if expression.replace {
                    phrases.0 &= Phrases::START.0 | Phrases::INSIDE.0;
                }
                phrases.insert(match expression.phrase {
                    Some(phrase) => phrase,
                    None if i == range.start => Phrases::START,
                    None => Phrases::INSIDE,
                });
            }
        }
    }
    text.phrases
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rule::german::Reading;
    use crate::types::Span;

    fn word(text: &str, tag: &str) -> Word {
        Word {
            text: text.to_string(),
            readings: vec![Reading {
                lemma: text.to_string(),
                tag: tag.to_string(),
            }],
            span: Span::default(),
            immunized: false,
            ignored_by_speller: false,
        }
    }

    #[test]
    fn finds_phrases() {
        let words = [
            word("", "SENT_START"),
            word("Der", "ART:DEF:NOM:SIN:MAS"),
            word("Hund", "SUB:NOM:SIN:MAS"),
            word("und", "KON:NEB"),
            word("die", "ART:DEF:NOM:SIN:FEM"),
            word("Katze", "SUB:NOM:SIN:FEM"),
            word("sind", "VER:3:PLU:PRÄ:NON"),
            word("im", "PRP:LOK:DAT:SIN:NEU"),
            word("Haus", "SUB:DAT:SIN:NEU"),
        ];
        let phrases = find_phrases(&words);
        for i in 1..=5 {
            assert!(phrases[i].contains(Phrases::PLURAL), "{}", words[i].text);
        }
        assert_eq!(phrases[6], Phrases::default());
        assert!(phrases[8].contains(Phrases::PREPOSITIONAL));
        assert!(!phrases[8].contains(Phrases::PLURAL));
    }
}
