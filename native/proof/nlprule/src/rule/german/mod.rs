//! The German rules which LanguageTool implements in Java.
//!
//! The logic is a port of LanguageTool's `org.languagetool.rules.de` (LGPL 2.1 or later). The exceptions of these
//! rules (LanguageTool's "antipatterns") are exported by `build/JavaRuleExporter.java` and are part of the rules file.

mod agreement;
mod case;
mod chunker;
mod dash;
mod compounds;
pub(crate) mod phrases;
mod relative_clause;
mod speller;
mod streets;
mod subject_verb_agreement;
mod verb_agreement;
mod words;

pub(crate) use words::du_casing;

use super::engine::composition::MatchSentence;
use super::engine::AntiPattern;
use super::synthesizer::Synthesizer;
use super::{Exceptions, WordLists};
use crate::guard;
use crate::rule::filter_data::SpellerDict;
use crate::types::*;
use crate::utils::codec::Shared;
use once_cell::unsync::OnceCell;

/// The language data which the rules need.
#[derive(Clone, Copy)]
pub(crate) struct Resources<'a> {
    pub exceptions: &'a Exceptions,
    pub word_lists: &'a WordLists,
    pub case_phrases: &'a phrases::Phrases,
    pub synthesizer: &'a Synthesizer,
    pub speller: &'a SpellerDict,
}

/// Applies the German rules to a sentence.
pub(crate) fn apply(sentence: &Sentence, resources: Resources) -> Vec<Suggestion> {
    let words = read_words(sentence);
    // the speller first, so that other rules win for the same words
    let mut suggestions = guard::run("GERMAN_SPELLER_RULE", || speller::apply(sentence, &words, resources));
    let mut add = |id, rule: &dyn Fn() -> Vec<Suggestion>| suggestions.extend(guard::run(id, rule));
    add("DE_AGREEMENT", &|| agreement::noun_phrases(sentence, &words, resources));
    add("DE_AGREEMENT2", &|| agreement::sentence_start(sentence, &words, resources).into_iter().collect());
    add("DE_VERBAGREEMENT", &|| verb_agreement::apply(sentence, &words, resources));
    add("DE_SUBJECT_VERB_AGREEMENT", &|| subject_verb_agreement::apply(sentence, &words, resources));
    add("DE_CASE", &|| case::apply(sentence, &words, resources));
    add("DE_DASH", &|| dash::apply(&words));
    add("COMMA_IN_FRONT_RELATIVE_CLAUSE", &|| relative_clause::apply(sentence, &words, resources));
    add("GERMAN_WORD_REPEAT_RULE", &|| words::word_repeat(sentence, &words, resources));
    add("DE_WIEDER_VS_WIDER", &|| words::wieder_or_wider(&words));
    add("COMPOUND_INFINITIV_RULE", &|| words::compound_infinitive(sentence, &words, resources));
    suggestions
}

#[derive(Debug, Clone, PartialEq)]
struct Reading {
    lemma: String,
    tag: String,
}

/// A token with only the information these rules need. The first one is the start of the sentence, like in
/// LanguageTool.
#[derive(Debug, Clone)]
struct Word {
    text: String,
    readings: Vec<Reading>,
    span: Span,
    /// Whether the disambiguation decided that no rule may match here
    immunized: bool,
    /// Whether the disambiguation decided that this is no spelling mistake
    ignored_by_speller: bool,
}

const SENTENCE_START: &str = "SENT_START";

impl Word {
    fn has_tag(&self, tag: &str) -> bool {
        self.readings.iter().any(|reading| reading.tag == tag)
    }

    fn has_tag_starting_with(&self, start: &str) -> bool {
        self.readings
            .iter()
            .any(|reading| reading.tag.starts_with(start))
    }

    fn has_tag_containing(&self, part: &str) -> bool {
        self.readings
            .iter()
            .any(|reading| reading.tag.contains(part))
    }

    fn has_lemma(&self, lemmas: &[&str]) -> bool {
        self.readings
            .iter()
            .any(|reading| lemmas.contains(&reading.lemma.as_str()))
    }

    fn is_tagged(&self) -> bool {
        !self.readings.is_empty()
    }

    fn starts_uppercase(&self) -> bool {
        starts_uppercase(&self.text)
    }
}

fn starts_uppercase(text: &str) -> bool {
    text.chars().next().map_or(false, |first| first.is_uppercase())
}

fn uppercase_first(text: &str) -> String {
    crate::utils::apply_to_first(text, |first| first.to_uppercase().collect())
}

fn lowercase_first(text: &str) -> String {
    crate::utils::apply_to_first(text, |first| first.to_lowercase().collect())
}

fn read_readings<'a, 't: 'a>(tags: impl Iterator<Item = &'a WordData<'t>>) -> Vec<Reading> {
    tags.map(|data| Reading {
        lemma: data.lemma().as_str().to_string(),
        tag: data.pos().as_str().to_string(),
    })
    .filter(|reading| !matches!(reading.tag.as_str(), "" | "UNKNOWN" | "SENT_END" | "PARA_END"))
    .collect()
}

fn read_words(sentence: &Sentence) -> Vec<Word> {
    let start = sentence.span().start();
    let mut words = vec![Word {
        text: String::new(),
        readings: vec![Reading {
            lemma: String::new(),
            tag: SENTENCE_START.to_string(),
        }],
        span: Span::from_positions(start, start),
        immunized: false,
        ignored_by_speller: false,
    }];
    words.extend(sentence.iter().map(|token| {
        Word {
            text: token.word().as_str().to_string(),
            readings: read_readings(token.word().tags().iter()),
            span: token.span().clone(),
            immunized: token.chunks().iter().any(|chunk| chunk == "_immunized"),
            ignored_by_speller: token.chunks().iter().any(|chunk| chunk == "_ignore_spelling"),
        }
    }));
    words
}

/// Finds out which words a rule must ignore. The many exceptions are only checked if a rule wants to report
/// something, which is rare.
pub(crate) struct Immunization<'a, 's> {
    sentence: &'a Sentence<'s>,
    exceptions: &'a [Shared<AntiPattern>],
    immunized: OnceCell<Vec<bool>>,
}

impl<'a, 's> Immunization<'a, 's> {
    fn new(sentence: &'a Sentence<'s>, resources: Resources<'a>, rule: &str) -> Self {
        Self::with_exceptions(sentence, resources.exceptions, rule)
    }

    pub fn with_exceptions(sentence: &'a Sentence<'s>, exceptions: &'a Exceptions, rule: &str) -> Self {
        Immunization {
            sentence,
            exceptions: exceptions.get(rule).map_or(&[], |list| list),
            immunized: OnceCell::new(),
        }
    }

    pub fn contains(&self, index: usize) -> bool {
        self.immunized.get_or_init(|| self.calculate())[index]
    }

    fn calculate(&self) -> Vec<bool> {
        let sentence = MatchSentence::new(self.sentence);
        let mut immunized: Vec<bool> = sentence
            .iter()
            .map(|token| token.chunks().iter().any(|chunk| chunk == "_immunized"))
            .collect();
        for exception in self.exceptions {
            for start in 0..sentence.len() {
                let graph = match exception.composition.apply(&sentence, start) {
                    Some(graph) => graph,
                    None => continue,
                };
                let end = graph.groups()[graph.groups().len() - 1].span.char().end;
                for index in start..sentence.len() {
                    if index > start && sentence.index(index).span().char().start >= end {
                        break;
                    }
                    immunized[index] = true;
                }
            }
        }
        immunized
    }
}
