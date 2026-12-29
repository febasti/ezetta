use crate::{
    types::*,
    utils::{
        codec::Shared,
        regex::{CaptureMatches, Regex},
    },
};
use serde::{Deserialize, Serialize};
pub mod composition;

use composition::{Composition, GraphId, GraphIndices, Group, MatchGraph, MatchSentence};

/// An antipattern with an optional unification constraint (LT allows
/// `<unify>` inside `<antipattern>`).
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct AntiPattern {
    pub(crate) composition: Composition,
    pub(crate) unification: Option<crate::rule::Unification>,
    /// The first and last element of the marked part, or of everything if there is no mark
    pub(crate) start: GraphId,
    pub(crate) end: GraphId,
}

impl AntiPattern {
    /// The positions of the marked words, if this matches at the position.
    fn marked_span(&self, sentence: &MatchSentence, position: usize) -> Option<std::ops::Range<usize>> {
        let graph = self.composition.apply(sentence, position)?;
        // one with a unification only counts if it is satisfied. The composition returns only one alignment, checking
        // that one mirrors LanguageTool closely enough.
        if !self.unification.as_ref().map_or(true, |unification| unification.keep(&graph, sentence)) {
            return None;
        }
        Some(graph.by_id(self.start).span.char().start..graph.by_id(self.end).span.char().end)
    }
}

/// How the exceptions of a rule work, which is different for the two kinds of rules in LanguageTool
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum ExceptionMode {
    /// No element of a grammar rule matches a word which is marked in an antipattern or was immunized before
    Immunize,
    /// A disambiguation rule does not match if a marked part of an antipattern overlaps with the match
    Overlap,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct TokenEngine {
    pub(crate) composition: Composition,
    pub(crate) antipatterns: Vec<Shared<AntiPattern>>,
}

impl TokenEngine {
    /// The marked parts of all antipatterns in the sentence
    fn marked_spans<'s>(&'s self, sentence: &'s MatchSentence) -> impl Iterator<Item = std::ops::Range<usize>> + 's {
        self.antipatterns.iter().flat_map(move |antipattern| {
            (0..sentence.len()).filter_map(move |position| antipattern.marked_span(sentence, position))
        })
    }

    /// Which words can not be matched, or nothing if all can
    fn immunized(&self, sentence: &MatchSentence, mut immunized: Vec<bool>) -> Vec<bool> {
        for span in self.marked_spans(sentence) {
            immunized.resize(sentence.len(), false);
            for (token, is_immunized) in sentence.iter().zip(&mut immunized) {
                let token = token.span().char();
                *is_immunized |= token.start >= span.start && token.end <= span.end;
            }
        }
        immunized
    }
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub enum Engine {
    Token(TokenEngine),
    // regex with the `fancy_regex` backend is large on the stack
    Text(Shared<Regex>, GraphIndices),
}

struct TokenMatches<'a> {
    engine: &'a TokenEngine,
    index: usize,
    mask: Vec<bool>,
    mode: ExceptionMode,
    /// The words which can not be matched
    immunized: Vec<bool>,
    /// The marked parts of the antipatterns, if they are known already
    marked_spans: Option<Vec<std::ops::Range<usize>>>,
}

impl TokenMatches<'_> {
    fn is_excluded(&mut self, graph: &MatchGraph, sentence: &MatchSentence) -> bool {
        if self.mode == ExceptionMode::Immunize || self.engine.antipatterns.is_empty() {
            return false;
        }
        let engine = self.engine;
        let spans = self.marked_spans.get_or_insert_with(|| engine.marked_spans(sentence).collect());
        let start = graph.by_index(0).span.char().start;
        let end = graph.by_index(graph.groups().len() - 1).span.char().end;
        spans.iter().any(|span| span.start <= end && start <= span.end)
    }
}

struct TextMatches<'a, 't> {
    byte_idx_to_char_idx: DefaultHashMap<usize, usize>,
    id_to_idx: &'a GraphIndices,
    captures: CaptureMatches<'a, 't>,
}

enum InnerMatches<'a: 't, 't> {
    Token(TokenMatches<'a>),
    Text(TextMatches<'a, 't>),
}

pub struct EngineMatches<'a, 't> {
    sentence: &'t MatchSentence<'t>,
    start: GraphId,
    end: GraphId,
    inner: InnerMatches<'a, 't>,
}

impl<'a, 't> Iterator for EngineMatches<'a, 't> {
    type Item = MatchGraph<'t>;

    fn next(&mut self) -> Option<Self::Item> {
        let sentence = self.sentence;
        let start_id = self.start;
        let end_id = self.end;

        match &mut self.inner {
            InnerMatches::Token(inner) => {
                while inner.index < sentence.len() {
                    let position = inner.index;
                    inner.index += 1;
                    let composition = &inner.engine.composition;
                    let graph = match composition.apply_except(sentence, position, &inner.immunized) {
                        Some(graph) if !inner.is_excluded(&graph, sentence) => graph,
                        _ => continue,
                    };
                    let start = graph.by_id(start_id).span.char().start - sentence.span().char().start;
                    let end = graph.by_id(end_id).span.char().end - sentence.span().char().start;
                    if inner.mask[start..end].iter().all(|is_used| !is_used) {
                        inner.mask[start..end].iter_mut().for_each(|is_used| *is_used = true);
                        return Some(graph);
                    }
                }
                None
            }
            InnerMatches::Text(inner) => inner.captures.next().map(|captures| {
                let bi_to_ci = &inner.byte_idx_to_char_idx;
                let mut groups = Vec::new();

                for group in captures.iter() {
                    if let Some(group) = group {
                        let byte_span = group.start()..group.end();

                        let char_start = *bi_to_ci
                            .get(&byte_span.start)
                            .expect("byte index is at char boundary");
                        let char_end = *bi_to_ci
                            .get(&byte_span.end)
                            .expect("byte index is at char boundary");

                        groups.push(Group::new(
                            Span::new(byte_span, char_start..char_end)
                                .rshift(sentence.span().start()),
                        ));
                    } else {
                        groups.push(Group::new(Span::default()));
                    }
                }

                MatchGraph::new(groups, inner.id_to_idx)
            }),
        }
    }
}

impl Engine {
    pub fn get_matches<'a, 't>(
        &'a self,
        sentence: &'t MatchSentence,
        start: GraphId,
        end: GraphId,
        mode: ExceptionMode,
    ) -> EngineMatches<'a, 't> {
        let inner = match &self {
            Engine::Token(engine) => {
                let mut immunized = Vec::new();
                let mut index = 0;
                if mode == ExceptionMode::Immunize {
                    immunized = sentence.immunized().to_vec();
                    // the antipatterns are only needed if anything matches
                    index = (0..sentence.len())
                        .find(|i| engine.composition.apply_except(sentence, *i, &immunized).is_some())
                        .unwrap_or_else(|| sentence.len());
                    if index < sentence.len() {
                        immunized = engine.immunized(sentence, immunized);
                    }
                }
                InnerMatches::Token(TokenMatches {
                    engine,
                    index,
                    mask: vec![false; sentence.text().chars().count()],
                    mode,
                    immunized,
                    marked_spans: None,
                })
            }
            Engine::Text(regex, id_to_idx) => {
                let mut bi_to_ci: DefaultHashMap<usize, usize> = sentence
                    .text()
                    .char_indices()
                    .enumerate()
                    .map(|(ci, (bi, _))| (bi, ci))
                    .collect();
                bi_to_ci.insert(sentence.text().len(), bi_to_ci.len());

                InnerMatches::Text(TextMatches {
                    byte_idx_to_char_idx: bi_to_ci,
                    id_to_idx,
                    captures: regex.captures_iter(sentence.text()),
                })
            }
        };

        EngineMatches {
            sentence,
            start,
            end,
            inner,
        }
    }
}
