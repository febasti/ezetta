use std::iter;

use crate::{
    tokenizer::tag::Tagger,
    types::*,
    utils::{
        codec::{BitMask, IntSet, Shared},
        regex::Regex,
    },
};
use enum_dispatch::enum_dispatch;
use lazy_static::lazy_static;
use serde::{Deserialize, Serialize};
use unicase::UniCase;

type Context<'a, 't> = (&'a MatchSentence<'t>, &'a MatchGraph<'t>);

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Matcher {
    pub matcher: either::Either<either::Either<String, GraphId>, Shared<Regex>>,
    pub negate: bool,
    pub case_sensitive: bool,
    pub empty_always_false: bool,
    /// Transform applied to the referenced token's text for
    /// `<match no="N" regexp_match="..." regexp_replace="..."
    /// case_conversion="..."/>` used as pattern token content.
    /// Only meaningful for the `Right(GraphId)` variant.
    /// NOTE: always serialized (even `None`) — bincode is not
    /// self-describing, an omitted trailing field cannot be defaulted on
    /// read (UnexpectedEof), see matcher_subtransform_roundtrip test.
    #[serde(default)]
    pub sub_transform: Option<SubTransform>,
}

/// `<match no>` reference text transform (LT `Match` attributes).
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SubTransform {
    /// Java-style regex the reference text must match
    pub regex: Option<Regex>,
    /// Replacement template (`$1` group refs) applied on match
    pub replace: Option<String>,
    /// `startlower` / `startupper` case conversion
    pub case: Option<String>,
    /// Whether the base forms of the verb are meant instead of its text (`postag="VB"` in English)
    pub is_verb_base: bool,
    /// The letters which follow the reference: `<match no="0"/>es`
    pub suffix: String,
}

impl SubTransform {
    fn verb_bases<'t>(&self, token: &'t Token) -> impl Iterator<Item = &'t str> {
        let tags = token.word().tags().iter();
        tags.filter(|data| data.pos().as_str().starts_with("VB")).map(|data| data.lemma().as_str())
    }

    pub fn apply(&self, text: &str) -> String {
        let mut out = text.to_string();
        if let (Some(regex), Some(replace)) = (&self.regex, &self.replace) {
            if regex.is_match(&out) {
                // the port's Regex exposes java-like replace semantics via
                // replace_all with $N group refs
                out = regex.replace_all(&out, replace);
            }
        }
        out.push_str(&self.suffix);
        match self.case.as_deref() {
            Some("startlower") => {
                let mut chars = out.chars();
                match chars.next() {
                    Some(first) => first.to_lowercase().collect::<String>() + chars.as_str(),
                    None => out,
                }
            }
            Some("startupper") => {
                let mut chars = out.chars();
                match chars.next() {
                    Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                    None => out,
                }
            }
            _ => out,
        }
    }
}

impl Matcher {
    pub fn is_slice_match<S: AsRef<str>>(
        &self,
        input: &[S],
        context: Option<Context>,
        case_sensitive: Option<bool>,
    ) -> bool {
        input
            .iter()
            .any(|x| self.is_match(x.as_ref(), context, case_sensitive))
    }

    pub fn is_match(
        &self,
        input: &str,
        context: Option<Context>,
        case_sensitive: Option<bool>,
    ) -> bool {
        if input.is_empty() {
            // the start of a sentence is a word without a text, which a pattern as `[^.,]*` matches
            let is_match = matches!(&self.matcher, either::Right(regex) if regex.is_match(input));
            return !self.empty_always_false && is_match != self.negate;
        }
        let case_sensitive = case_sensitive.unwrap_or(self.case_sensitive);

        let matches = match &self.matcher {
            either::Left(string_or_idx) => match string_or_idx {
                either::Left(string) => {
                    if case_sensitive {
                        string == input
                    } else {
                        string.chars().flat_map(char::to_lowercase).eq(input.chars().flat_map(char::to_lowercase))
                    }
                }
                either::Right(id) => {
                    let (sentence, graph) =
                        context.expect("context must be set for context-dependent matcher");

                    graph
                        .by_id(*id)
                        .tokens(sentence)
                        .next()
                        .map_or(false, |token| {
                            if let Some(transform) = self.sub_transform.as_ref().filter(|transform| transform.is_verb_base) {
                                return transform.verb_bases(token).any(|base| UniCase::new(base) == UniCase::new(input));
                            }
                            let reference: std::borrow::Cow<str> = match &self.sub_transform {
                                Some(transform) => transform.apply(token.word().as_str()).into(),
                                None => std::borrow::Cow::Borrowed(token.word().as_str()),
                            };
                            if case_sensitive {
                                reference.as_ref() == input
                            } else {
                                UniCase::new(reference.as_ref()) == UniCase::new(input)
                            }
                        })
                }
            },
            either::Right(regex) => regex.is_match(input),
        };

        if self.negate {
            !matches
        } else {
            matches
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub(crate) struct TextMatcher {
    pub(crate) matcher: Matcher,
    /// IDs of all known words which match.
    pub(crate) set: Option<Shared<IntSet>>,
}

impl TextMatcher {
    pub fn is_match(
        &self,
        word_id: &WordId,
        context: Option<Context>,
        case_sensitive: Option<bool>,
    ) -> bool {
        match (&self.set, word_id.id()) {
            (Some(set), Some(id)) => set.contains(id.value()),
            _ => self
                .matcher
                .is_match(word_id.as_str(), context, case_sensitive),
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PosMatcher {
    /// Whether it is negated and excludes the end of a sentence
    pub is_not_sentence_end: bool,
    pub mask: Shared<BitMask>,
}

impl PosMatcher {
    pub fn is_match(&self, pos: &PosId) -> bool {
        self.mask.get(pos.id().value() as usize)
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WordDataMatcher {
    pub(crate) pos_matcher: Option<PosMatcher>,
    pub(crate) inflect_matcher: Option<TextMatcher>,
}

impl WordDataMatcher {
    pub fn is_match(
        &self,
        input: &[WordData],
        context: Option<Context>,
        case_sensitive: Option<bool>,
    ) -> bool {
        input.iter().any(|x| {
            let pos_matches = self
                .pos_matcher
                .as_ref()
                .map_or(true, |m| m.is_match(x.pos()));

            // matching part-of-speech tag is faster than inflection, so check POS first and early exit if it doesn't match
            if !pos_matches {
                return false;
            }
            // the end of the sentence replaces the reading of an unknown word
            let is_not_sentence_end = self.pos_matcher.as_ref().map_or(false, |matcher| matcher.is_not_sentence_end);
            if is_not_sentence_end
                && x.pos().as_str() == "UNKNOWN"
                && input.iter().any(|reading| reading.pos().as_str() == "SENT_END")
            {
                return false;
            }

            let inflect_matches = self
                .inflect_matcher
                .as_ref()
                .map_or(true, |m| m.is_match(x.lemma(), context, case_sensitive));

            inflect_matches
        })
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Quantifier {
    pub min: usize,
    pub max: usize,
}

#[enum_dispatch]
pub trait Atomable: Send + Sync {
    fn is_match(&self, context: Context, position: usize) -> bool;

    /// Whether the word matches by its first reading, the only one LanguageTool looks at in some places
    fn is_first_reading_match(&self, context: Context, position: usize) -> bool {
        self.is_match(context, position)
    }
}

#[enum_dispatch(Atomable)]
#[derive(Debug, Serialize, Deserialize, Clone)]
pub enum Atom {
    ChunkAtom(concrete::ChunkAtom),
    SpaceBeforeAtom(concrete::SpaceBeforeAtom),
    TextAtom(concrete::TextAtom),
    WordDataAtom(concrete::WordDataAtom),
    TrueAtom,
    FalseAtom,
    AndAtom,
    OrAtom,
    NotAtom,
    OffsetAtom,
    SentEndAtom,
}

pub mod concrete {
    use super::{Atomable, Context, Matcher, TextMatcher, WordDataMatcher};
    use serde::{Deserialize, Serialize};

    #[derive(Debug, Serialize, Deserialize, Clone)]
    pub struct TextAtom {
        pub(crate) matcher: TextMatcher,
    }

    impl Atomable for TextAtom {
        fn is_match(&self, context: Context, position: usize) -> bool {
            let (sentence, _) = context;

            self.matcher
                .is_match(&sentence.index(position).word().text(), Some(context), None)
        }
    }

    #[derive(Debug, Serialize, Deserialize, Clone)]
    pub struct ChunkAtom {
        pub(crate) matcher: Matcher,
    }

    impl Atomable for ChunkAtom {
        fn is_match(&self, context: Context, position: usize) -> bool {
            let (sentence, _) = context;

            self.matcher
                .is_slice_match(&sentence.index(position).chunks(), Some(context), None)
        }
    }

    #[derive(Debug, Serialize, Deserialize, Clone)]
    pub struct SpaceBeforeAtom {
        pub(crate) value: bool,
    }

    impl Atomable for SpaceBeforeAtom {
        fn is_match(&self, context: Context, position: usize) -> bool {
            let (sentence, _) = context;

            sentence.index(position).has_space_before() == self.value
        }
    }

    #[derive(Debug, Serialize, Deserialize, Clone)]
    pub struct WordDataAtom {
        pub(crate) matcher: WordDataMatcher,
        pub(crate) case_sensitive: bool,
    }

    impl Atomable for WordDataAtom {
        fn is_match(&self, context: Context, position: usize) -> bool {
            let (sentence, _) = context;
            let tags = &sentence.index(position).word().tags();

            self.matcher
                .is_match(&tags, Some(context), Some(self.case_sensitive))
        }

        fn is_first_reading_match(&self, context: Context, position: usize) -> bool {
            let (sentence, _) = context;
            let tags = sentence.index(position).word().tags();
            // a word without readings has two entries which say so
            let is_unknown = tags.get(1).map_or(false, |reading| reading.pos().as_str() == "UNKNOWN");
            let n_first = if is_unknown { 2 } else { tags.len().min(1) };

            self.matcher.is_match(&tags[..n_first], Some(context), Some(self.case_sensitive))
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Default, Clone)]
pub struct TrueAtom {}

impl Atomable for TrueAtom {
    fn is_match(&self, _context: Context, _position: usize) -> bool {
        true
    }
}

#[derive(Debug, Serialize, Deserialize, Default, Clone)]
pub struct FalseAtom {}

impl Atomable for FalseAtom {
    fn is_match(&self, _context: Context, _position: usize) -> bool {
        false
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AndAtom {
    pub(crate) atoms: Vec<Atom>,
}

impl Atomable for AndAtom {
    fn is_match(&self, context: Context, position: usize) -> bool {
        self.atoms.iter().all(|x| x.is_match(context, position))
    }

    fn is_first_reading_match(&self, context: Context, position: usize) -> bool {
        self.atoms.iter().all(|x| x.is_first_reading_match(context, position))
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OrAtom {
    pub(crate) atoms: Vec<Atom>,
}

impl Atomable for OrAtom {
    fn is_match(&self, context: Context, position: usize) -> bool {
        self.atoms.iter().any(|x| x.is_match(context, position))
    }

    fn is_first_reading_match(&self, context: Context, position: usize) -> bool {
        self.atoms.iter().any(|x| x.is_first_reading_match(context, position))
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct NotAtom {
    pub(crate) atom: Box<Atom>,
}

impl Atomable for NotAtom {
    fn is_match(&self, context: Context, position: usize) -> bool {
        !self.atom.is_match(context, position)
    }
}

#[derive(Debug, Serialize, Deserialize, Default, Clone)]
pub struct SentEndAtom {}

impl Atomable for SentEndAtom {
    fn is_match(&self, context: Context, position: usize) -> bool {
        // the merged synthetic end tag: the last real token of a sentence
        // that does not end with terminal punctuation carries a SENT_END
        // reading (LT adds it via AnalyzedTokenReadings.setSentEnd)
        let (sentence, _) = context;
        sentence
            .index(position)
            .word()
            .tags()
            .iter()
            .any(|t| t.pos().as_str() == "SENT_END")
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OffsetAtom {
    pub(crate) atom: Box<Atom>,
    pub(crate) offset: isize,
}

impl Atomable for OffsetAtom {
    fn is_match(&self, context: Context, position: usize) -> bool {
        let (sentence, _) = context;
        let new_position = position as isize + self.offset;

        if new_position < 0 || (new_position as usize) >= sentence.len() {
            false
        } else {
            self.atom.is_match(context, new_position as usize)
        }
    }
}

#[derive(Debug, Default, Clone)]
pub struct Group {
    pub span: Span,
}

impl Group {
    pub fn new(span: Span) -> Self {
        Group { span }
    }

    pub fn tokens<'a, 't>(
        &'a self,
        sentence: &'t MatchSentence,
    ) -> impl DoubleEndedIterator<Item = &'t Token<'t>> {
        let start = self.span.char().start;
        let end = self.span.char().end;

        sentence.iter().filter(move |x| {
            x.span().char().end > x.span().char().start // special tokens with zero range (e. g. SENT_START) can not be part of groups
                && x.span().char().start >= start
                && x.span().char().end <= end
        })
    }

    pub fn text<'a>(&self, sentence: &'a MatchSentence<'a>) -> &'a str {
        if self.span.char().start >= self.span.char().end {
            return "";
        }

        sentence.slice(self.span.clone())
    }
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(transparent)]
pub struct GraphId(pub usize);

impl GraphId {
    /// Returns an iterator from the lower bound (inclusive) to the upper bound (inclusive).
    /// Important: this assumes both ids index into the same graph, otherwise the generated ids
    /// might not be valid!
    pub fn range(lower: &GraphId, upper: &GraphId) -> impl DoubleEndedIterator<Item = GraphId> {
        (lower.0..upper.0 + 1).map(GraphId)
    }
}

/// The index in the graph for each graph ID.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct GraphIndices(pub(crate) Vec<usize>);

impl GraphIndices {
    /// Gets the index in the graph of this ID.
    pub fn get(&self, id: GraphId) -> Option<usize> {
        self.0.get(id.0).copied()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct MatchSentence<'t> {
    sentence: &'t Sentence<'t>,
    sent_start: &'t Token<'t>,
    immunized: Vec<bool>,
}

impl<'t> MatchSentence<'t> {
    pub fn new(sentence: &'t Sentence<'t>) -> Self {
        let is_immunized = |token: &Token| token.chunks().iter().any(|chunk| chunk == "_immunized");
        let immunized = if sentence.iter().any(is_immunized) {
            iter::once(false).chain(sentence.iter().map(is_immunized)).collect()
        } else {
            Vec::new()
        };
        MatchSentence {
            sentence,
            sent_start: Token::sent_start(),
            immunized,
        }
    }

    /// Which words the disambiguation protected from the grammar rules, or nothing if there are none
    pub fn immunized(&self) -> &[bool] {
        &self.immunized
    }

    pub fn index(&self, index: usize) -> &Token {
        match index {
            0 => &self.sent_start,
            i => &self.sentence.tokens()[i - 1],
        }
    }

    pub fn iter(&'t self) -> impl DoubleEndedIterator<Item = &'t Token> {
        iter::once(self.sent_start).chain(self.sentence.iter())
    }

    pub fn len(&self) -> usize {
        self.sentence.len() + 1
    }

    pub fn text(&self) -> &str {
        self.sentence.text()
    }

    pub fn slice(&self, span: Span) -> &str {
        let span = span.lshift(self.span().start());
        &self.text()[span.byte().clone()]
    }

    pub fn tagger(&self) -> &'t Tagger {
        self.sentence.tagger()
    }

    pub fn span(&self) -> &Span {
        self.sentence.span()
    }
}

#[derive(Debug, Clone)]
pub struct MatchGraph<'t> {
    groups: Vec<Group>,
    id_to_idx: &'t GraphIndices,
}

lazy_static! {
    static ref EMPTY_MAP: GraphIndices = GraphIndices::default();
}

impl<'t> Default for MatchGraph<'t> {
    fn default() -> Self {
        MatchGraph {
            groups: Vec::new(),
            id_to_idx: &(*EMPTY_MAP),
        }
    }
}

impl<'t> MatchGraph<'t> {
    pub fn new(groups: Vec<Group>, id_to_idx: &'t GraphIndices) -> Self {
        MatchGraph { groups, id_to_idx }
    }

    pub fn by_index(&self, index: usize) -> &Group {
        &self.groups[index]
    }

    pub fn by_id(&self, id: GraphId) -> &Group {
        &self.groups[self.get_index(id)]
    }

    pub fn get_index(&self, id: GraphId) -> usize {
        self.id_to_idx
            .get(id)
            .expect("only valid graph indices exist")
    }

    /// The index of this ID, if there is such an element.
    pub fn find_index(&self, id: GraphId) -> Option<usize> {
        self.id_to_idx.get(id)
    }

    pub fn groups(&self) -> &[Group] {
        &self.groups[..]
    }

    pub fn fill_empty(&mut self, sentence: &MatchSentence) {
        let mut start = self
            .groups
            .iter()
            .find_map(|x| x.tokens(&sentence).next().map(|token| token.span().start()))
            .expect("graph must contain at least one token");

        let mut end = self
            .groups
            .iter()
            .rev()
            .find_map(|x| {
                x.tokens(&sentence)
                    .next_back()
                    .map(|token| token.span().end())
            })
            .expect("graph must contain at least one token");

        let group_tokens: Vec<_> = self
            .groups
            .iter()
            .map(|x| x.tokens(&sentence).collect::<Vec<_>>())
            .collect::<Vec<_>>();

        for (group, tokens) in self.groups.iter_mut().zip(group_tokens.iter()) {
            if !tokens.is_empty() {
                group.span.set_start(tokens[0].span().start());
                group.span.set_end(tokens[tokens.len() - 1].span().end());
                start = tokens[tokens.len() - 1].span().end();
            } else {
                group.span.set_end(start);
            }
        }

        for (group, tokens) in self.groups.iter_mut().zip(group_tokens.iter()).rev() {
            if !tokens.is_empty() {
                end = tokens[0].span().start();
            } else {
                group.span.set_start(end);
            }
        }
    }
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Part {
    pub atom: Atom,
    /// The exceptions for the word before
    pub previous: Option<Atom>,
    /// The exceptions for the word after or, if words can be skipped there, for each of them and the word which matches
    pub next: Option<Atom>,
    pub quantifier: Quantifier,
    pub visible: bool,
    pub unify: Option<bool>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Composition {
    pub(crate) parts: Vec<Shared<Part>>,
    pub(crate) id_to_idx: GraphIndices,
}

impl Composition {
    /// Whether the part matches the word. Immunized words can only be skipped.
    fn part_matches(&self, part: usize, context: Context, position: usize, immunized: &[bool]) -> bool {
        let part = &self.parts[part];
        !immunized.get(position).map_or(false, |is_immunized| *is_immunized)
            && part.atom.is_match(context, position)
            && !matches!(&part.previous, Some(exception) if position > 0 && exception.is_match(context, position - 1))
    }

    /// The part of an element, by its number from 0
    fn part_of(&self, element: usize) -> usize {
        self.id_to_idx.0[element + 1] - 1
    }

    /// The gap after a part, if words can be skipped there
    fn gap_after(&self, part: usize) -> Option<usize> {
        self.parts.get(part + 1).filter(|next| !next.visible).map(|_| part + 1)
    }

    /// Port of `matchFrom` of `AbstractPatternRulePerformer`: an element which can be there several times takes as many
    /// words as it can and never gives one back, an optional one is only left out if one of the next elements matches,
    /// and a gap ends at the first word which matches.
    fn match_from<'t>(
        &'t self,
        sentence: &MatchSentence,
        start: usize,
        mut graph: MatchGraph<'t>,
        immunized: &[bool],
    ) -> Option<MatchGraph<'t>> {
        let n_elements = self.id_to_idx.0.len() - 1;
        let n_optional = self.parts.iter().filter(|part| part.visible && part.quantifier.min == 0).count();
        let mut position = start;
        // the gap before the current element, and how many words it can have
        let mut gap: Option<usize> = None;

        for element in 0..n_elements {
            let index = self.part_of(element);
            let previous = element.checked_sub(1).map(|previous| self.part_of(previous));
            let skip = gap.map_or(0, |gap| self.parts[gap].quantifier.max).min(sentence.len().checked_sub(position + 1)?);
            // some words have to be left for the elements which follow
            let bound = (sentence.len() + n_optional).checked_sub(n_elements - element)?;
            let last = (position + skip).min(bound);

            // once an exception for the next words matches, nothing does from there on
            let is_forbidden = std::cell::Cell::new(false);
            let matches = |part: usize, previous: Option<usize>, position: usize| {
                let context = (sentence, &graph);
                let is_exception = if skip > 0 {
                    let next = previous.and_then(|previous| self.parts[previous].next.as_ref());
                    next.map_or(false, |next| next.is_match(context, position))
                } else {
                    let next = self.parts[part].next.as_ref().filter(|_| position + 1 < sentence.len());
                    next.map_or(false, |next| next.is_first_reading_match(context, position + 1))
                };
                is_forbidden.set(is_forbidden.get() || is_exception);
                !is_forbidden.get() && self.part_matches(part, context, position, immunized)
            };

            let mut found = None;
            for candidate in position..=last {
                let is_match = matches(index, previous, candidate);
                let is_left_out = self.parts[index].quantifier.min == 0
                    && (element + 1..n_elements)
                        .scan(true, |is_reachable, next| {
                            let part = self.part_of(next);
                            let was_reachable = *is_reachable;
                            *is_reachable = self.parts[part].quantifier.min == 0;
                            Some(was_reachable).filter(|is_reachable| *is_reachable).map(|_| part)
                        })
                        .any(|part| matches(part, Some(index), candidate));
                if is_left_out {
                    found = Some(None);
                    break;
                }
                if is_match {
                    let remaining = n_elements - element - 1;
                    let more = (1..self.parts[index].quantifier.max)
                        .take_while(|more| candidate + more + remaining < sentence.len())
                        .take_while(|more| matches(index, previous, candidate + more))
                        .count();
                    if more + 1 < self.parts[index].quantifier.min {
                        return None;
                    }
                    found = Some(Some((candidate, candidate + more)));
                    break;
                }
            }

            if let Some((first, last)) = found? {
                let mut set_group = |part: usize, first: usize, last: usize| {
                    let group = &mut graph.groups[part + 1];
                    group.span.set_start(sentence.index(first).span().start());
                    group.span.set_end(sentence.index(last).span().end());
                };
                if let Some(gap) = gap.filter(|_| first > position) {
                    set_group(gap, position, first - 1);
                }
                set_group(index, first, last);
                position = last + 1;
                gap = self.gap_after(index);
            }
        }

        // an expression for the empty text can match nothing but the start of the sentence
        if graph.groups.iter().all(|group| group.tokens(sentence).next().is_none()) {
            return None;
        }
        graph.fill_empty(sentence);
        Some(graph)
    }

    pub fn apply<'t>(
        &'t self,
        sentence: &MatchSentence,
        start: usize,
    ) -> Option<MatchGraph<'t>> {
        self.apply_except(sentence, start, &[])
    }

    /// Like [Composition::apply], but no element matches the immunized words. They are given by position, words which
    /// are not in the list are not immunized.
    pub fn apply_except<'t>(
        &'t self,
        sentence: &MatchSentence,
        start: usize,
        immunized: &[bool],
    ) -> Option<MatchGraph<'t>> {
        // this path is extremely hot so more optimizations are done

        // the first matcher can never rely on the match graph, so we use an empty default graph for the first match
        // then allocate a new graph if the first matcher matched
        lazy_static! {
            static ref DEFAULT_GRAPH: MatchGraph<'static> = MatchGraph::default();
        };

        if self.parts[0].quantifier.min > 0
            && !self.part_matches(0, (sentence, &DEFAULT_GRAPH), start, immunized)
        {
            return None;
        }

        let graph = MatchGraph::new(
            vec![Group::default(); self.parts.len() + 1],
            &self.id_to_idx,
        );

        self.match_from(sentence, start, graph, immunized)
    }
}

#[cfg(test)]
mod rt_tests {
    use super::*;

    #[test]
    fn matcher_subtransform_roundtrip() {
        let m_none = Matcher {
            matcher: either::Left(either::Left("x".into())),
            negate: false,
            case_sensitive: true,
            empty_always_false: true,
            sub_transform: None,
        };
        let m_some = Matcher {
            sub_transform: Some(SubTransform {
                regex: None,
                replace: Some("y".into()),
                case: Some("startlower".into()),
                is_verb_base: false,
                suffix: String::new(),
            }),
            ..m_none.clone()
        };
        let b1 = bincode::serialize(&m_none).unwrap();
        let r1: Matcher = bincode::deserialize(&b1).unwrap();
        assert!(r1.sub_transform.is_none());
        let b2 = bincode::serialize(&m_some).unwrap();
        let r2: Matcher = bincode::deserialize(&b2).unwrap();
        assert!(r2.sub_transform.is_some());
    }
}
