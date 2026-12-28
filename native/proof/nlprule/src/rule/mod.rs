//! Implementations related to single rules.

use crate::types::*;
use crate::{
    filter::{Filter, Filterable},
    tokenizer::Tokenizer,
    utils,
};
use itertools::Itertools;
use log::{error, info, warn};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fmt;

pub(crate) mod catalan;
pub(crate) mod compound;
pub mod filter_data;
pub mod filter_java;
pub(crate) mod disambiguation;
mod english;
pub(crate) mod engine;
pub(crate) mod german;
pub(crate) mod grammar;
pub(crate) mod hunspell;
pub mod id;
pub mod info;
pub(crate) mod index;
pub(crate) mod message;
pub(crate) mod post_filter;
pub(crate) mod priorities;
pub mod regex_rule;
pub(crate) mod replace;
pub(crate) mod russian;
pub(crate) mod spelling;
pub(crate) mod style;
pub mod synthesizer;
pub(crate) mod tables;
pub(crate) mod text;
pub(crate) mod ukrainian;
pub(crate) mod units;

use engine::{Engine, ExceptionMode};

/// Lists of words or phrases of the rules which are implemented in code, by name.
pub(crate) type WordLists = std::collections::BTreeMap<String, std::collections::BTreeSet<String>>;


/// The exceptions of the rules which are implemented in code, by the ID of the rule.
pub(crate) type Exceptions =
    std::collections::BTreeMap<String, Vec<crate::utils::codec::Shared<engine::AntiPattern>>>;


pub(crate) use engine::composition::{MatchGraph, MatchSentence};
pub use grammar::Example;
pub use synthesizer::Synthesizer as MorphSynthesizer;

use self::{
    disambiguation::PosFilter,
    engine::{composition::GraphId, EngineMatches},
    id::Index,
};

/// A *Unification* makes an otherwise matching pattern invalid if no combination of its filters
/// matches all tokens marked with "unify".
/// Can also be negated.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub(crate) struct Unification {
    pub(crate) mask: Vec<Option<bool>>,
    pub(crate) filters: Vec<Vec<PosFilter>>,
    /// Per marked element, its own postag constraint: LT's Unifier derives
    /// feature values only from readings that matched the element, so e.g.
    /// a token matched as N.* contributes only its noun readings.
    #[serde(default)]
    pub(crate) element_filters: Vec<Option<PosFilter>>,
}

impl Unification {
    pub fn keep(&self, graph: &MatchGraph, sentence: &MatchSentence) -> bool {
        let filters: Vec<_> = self.filters.iter().multi_cartesian_product().collect();

        let mut filter_mask: Vec<_> = filters.iter().map(|_| true).collect();
        let negate = self.mask.iter().all(|x| x.map_or(true, |x| !x));

        for ((group, maybe_mask_val), element_filter) in graph.groups()[1..]
            .iter()
            .zip(self.mask.iter())
            .zip(self.element_filters.iter().chain(std::iter::repeat(&None)))
        {
            if maybe_mask_val.is_some() {
                for token in group.tokens(sentence) {
                    for (mask_val, filter) in filter_mask.iter_mut().zip(filters.iter()) {
                        // restrict to readings that satisfy the element's
                        // own postag constraint before checking the feature
                        let restricted = crate::rule::PosFilter::and_restricted(
                            filter,
                            token.word(),
                            element_filter.as_ref(),
                        );
                        *mask_val = *mask_val && restricted;
                    }
                }
            }
        }

        let result = filter_mask.iter().any(|x| *x);
        if negate {
            !result
        } else {
            result
        }
    }
}

/// A disambiguation rule.
/// Changes the information associcated with one or more tokens if it matches.
/// Sourced from LanguageTool. An example of how a simple rule might look in the original XML format:
///
/// ```xml
/// <rule id="NODT_HAVE" name="no determiner + have as verb/noun ->have/verb">
///    <pattern>
///        <token>
///             <exception postag="PRP$"></exception>
///             <exception regexp="yes">the|a</exception>
///        </token>
///        <marker>
///            <token case_sensitive="yes" regexp="yes">[Hh]ave|HAVE</token>
///        </marker>
///    </pattern>
///    <disambig action="replace"><wd lemma="have" pos="VB"></wd></disambig>
/// </rule>
/// ```
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct DisambiguationRule {
    pub(crate) id: Index,
    pub(crate) engine: Engine,
    pub(crate) disambiguations: disambiguation::Disambiguation,
    pub(crate) filter: Option<Filter>,
    pub(crate) start: GraphId,
    pub(crate) end: GraphId,
    pub(crate) examples: Vec<disambiguation::DisambiguationExample>,
    pub(crate) unification: Option<Unification>,
}

#[derive(Default)]
pub(crate) struct Changes(Vec<disambiguation::Change>);

impl Changes {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl DisambiguationRule {
    /// Get a unique identifier of this rule.
    pub fn id(&self) -> &Index {
        &self.id
    }

    pub(crate) fn apply<'t>(&'t self, sentence: &MatchSentence<'t>) -> Changes {
        if matches!(self.disambiguations, disambiguation::Disambiguation::Nop) {
            return Changes::default();
        }

        let mut changes = Vec::new();

        for graph in self.engine.get_matches(sentence, self.start, self.end, ExceptionMode::Overlap) {
            if let Some(unification) = &self.unification {
                if !unification.keep(&graph, sentence) {
                    continue;
                }
            }

            if let Some(filter) = &self.filter {
                if !filter.keep(sentence, &graph) {
                    continue;
                }
            }

            changes.push(self.changed_words(&graph, sentence));
        }

        Changes(changes)
    }

    /// The words an action changes, a port of the start of `executeAction` in LanguageTool's
    /// `DisambiguationPatternRuleReplacer`.
    fn changed_words(&self, graph: &MatchGraph, sentence: &MatchSentence) -> disambiguation::Change {
        // word 0 is the start of the sentence
        let words = |id: GraphId| -> Vec<usize> {
            let span = graph.by_id(id).span.char().clone();
            sentence
                .iter()
                .enumerate()
                .filter(|(_, token)| {
                    let token = token.span().char();
                    token.end > token.start && token.start >= span.start && token.end <= span.end
                })
                .map(|(i, _)| i)
                .collect()
        };
        let (elements, is_required): (usize, Box<dyn Fn(usize) -> bool>) = match &self.engine {
            Engine::Token(engine) => {
                let composition = &engine.composition;
                (
                    composition.id_to_idx.0.len() - 1,
                    Box::new(move |id| composition.parts[composition.id_to_idx.0[id] - 1].quantifier.min > 0),
                )
            }
            Engine::Text(..) => (self.end.0, Box::new(|_| true)),
        };
        let groups: Vec<_> = (0..=elements).map(|id| words(GraphId(id))).collect();
        // only the start of the sentence matches without a word
        let is_matched = |id: usize| !groups[id].is_empty() || is_required(id);
        let last_word = |ids: std::ops::RangeInclusive<usize>| {
            ids.rev().find(|id| is_matched(*id)).map_or(0, |id| groups[id].last().copied().unwrap_or(0))
        };

        let first_element = self.start.0.max(1);
        let before = first_element - 1;
        let after = elements.saturating_sub(self.end.0);
        let first = if before > 0 {
            last_word(1..=first_element)
        } else {
            (1..=elements).find(|id| is_matched(*id)).map_or(0, |id| groups[id].first().copied().unwrap_or(0))
        };
        let last = last_word(1..=self.end.0.min(elements));

        let matched = (1..=elements).filter(|id| is_matched(*id)).count();
        let before = if before > 0 {
            (1..=first_element).filter(|id| is_matched(*id)).count() as isize - 1
        } else {
            0
        };
        let after = if after > 0 {
            let missing = (before.max(0) as usize + 1..=elements).filter(|id| !is_matched(*id)).count();
            after as isize - missing as isize
        } else {
            0
        };
        let count = matched.max((last + 1).saturating_sub(first)) as isize - before - after;

        disambiguation::Change {
            first: first.checked_sub(1),
            count: count.max(0) as usize,
            groups: groups[first_element..=self.end.0.min(elements)]
                .iter()
                .map(|group| group.iter().map(|i| i - 1).collect())
                .collect(),
        }
    }

    pub(crate) fn change<'t>(&'t self, sentence: &mut IncompleteSentence<'t>, changes: Changes) {
        log::info!("applying {}", self.id);

        let mut tokens = sentence.iter_mut().collect::<Vec<_>>();
        for change in &changes.0 {
            self.disambiguations.apply(&mut tokens, change);
        }
    }

    /// Often there are examples associated with a rule.
    /// This method checks whether the correct action is taken in the examples.
    pub fn test(&self, tokenizer: &Tokenizer) -> bool {
        self.test_with_synth(tokenizer, None)
    }

    /// Like [Rule::test], but with access to the morphological synthesizer
    /// used by `match` elements with a `postag`.
    pub fn test_with_synth(
        &self,
        tokenizer: &Tokenizer,
        synth: Option<&MorphSynthesizer>,
    ) -> bool {
        self.test_with_synth_and_data(tokenizer, synth, None)
    }

    /// Like [Rule::test_with_synth], with the shared filter data (speller etc.).
    pub fn test_with_synth_and_data(
        &self,
        tokenizer: &Tokenizer,
        synth: Option<&MorphSynthesizer>,
        filter_data: Option<&crate::rule::filter_data::FilterData>,
    ) -> bool {
        let mut passes = Vec::new();

        for (i, test) in self.examples.iter().enumerate() {
            let text = match test {
                disambiguation::DisambiguationExample::Unchanged(x) => x.as_str(),
                disambiguation::DisambiguationExample::Changed(x) => x.text.as_str(),
            };

            // by convention examples are always considered as one sentence even if the sentencizer would split
            let sentence_before = tokenizer.disambiguate_up_to_id(
                tokenizer
                    .tokenize(text)
                    .expect("test text must not be empty"),
                Some(&self.id),
            );

            // shift the sentence to the right before matching to make sure
            // nothing assumes the sentene starts from absolute index zero
            let shift_delta = Position { byte: 1, char: 1 };
            let sentence_before_complete =
                sentence_before.clone().rshift(shift_delta).into_sentence();
            let changes = self.apply(&MatchSentence::new(&sentence_before_complete));

            let mut sentence_after = sentence_before.clone();

            if !changes.is_empty() {
                self.change(&mut sentence_after, changes);
            }

            info!("Tokens: {:#?}", sentence_before);

            let pass = match test {
                disambiguation::DisambiguationExample::Unchanged(_) => {
                    sentence_before == sentence_after
                }
                disambiguation::DisambiguationExample::Changed(change) => {
                    let _before = sentence_before
                        .iter()
                        .find(|x| *x.span().char() == change.char_span)
                        .unwrap();

                    let after = sentence_after
                        .iter()
                        .find(|x| *x.span().char() == change.char_span)
                        .unwrap();

                    let unordered_tags = after
                        .word()
                        .tags()
                        .iter()
                        .map(|x| x.to_owned_word_data())
                        .collect::<HashSet<owned::WordData>>();
                    // need references to compare
                    let unordered_tags: HashSet<_> = unordered_tags.iter().collect();
                    let unordered_tags_change = change
                        .after
                        .tags
                        .iter()
                        .collect::<HashSet<&owned::WordData>>();

                    after.word().as_str() == change.after.text.as_ref_id().as_str()
                        && unordered_tags == unordered_tags_change
                }
            };

            if !pass {
                let error_str = format!(
                    "Rule {}: Test \"{:#?}\" failed. Before: {:#?}. After: {:#?}.",
                    self.id, test, sentence_before, sentence_after,
                );

                if tokenizer
                    .lang_options()
                    .known_failures
                    .contains(&format!("{}:{}", self.id, i))
                {
                    warn!("{}", error_str)
                } else {
                    error!("{}", error_str)
                }
            }

            passes.push(pass);
        }

        passes.iter().all(|x| *x)
    }
}

/// An iterator over [Suggestion][crate::types::Suggestion]s.
pub struct Suggestions<'a, 't> {
    rule: &'a Rule,
    synth: Option<&'a MorphSynthesizer>,
    filter_data: Option<&'a crate::rule::filter_data::FilterData>,
    matches: EngineMatches<'a, 't>,
    sentence: &'t MatchSentence<'t>,
}

impl<'a, 't> Iterator for Suggestions<'a, 't> {
    type Item = Suggestion;

    fn next(&mut self) -> Option<Self::Item> {
        let rule = self.rule;
        let sentence = self.sentence;
        let synth = self.synth;
        let filter_data = self.filter_data;
        let (start, end) = (self.rule.start, self.rule.end);

        self.matches.find_map(|graph| {
            if let Some(unification) = &rule.unification {
                if !unification.keep(&graph, sentence) {
                    return None;
                }
            }

            let start_group = graph.by_id(start);
            let end_group = graph.by_id(end);

            let replacements: Vec<String> = rule
                .suggesters
                .iter()
                .flat_map(|x| x.apply(sentence, &graph, start, end, synth))
                .collect();
            if rule.needs_correction && replacements.is_empty() {
                return None;
            }

            let mut start = if replacements
                .iter()
                .all(|x| utils::no_space_chars().chars().any(|c| x.starts_with(c)))
                && replacements.iter().any(|x| !x.is_empty())
            {
                let first_token = graph.groups()[graph.get_index(start)..]
                    .iter()
                    .find_map(|x| x.tokens(sentence).next())
                    .unwrap();

                let idx = sentence
                    .iter()
                    .position(|x| std::ptr::eq(x, first_token))
                    .unwrap_or(0);

                if idx > 0 {
                    sentence.index(idx - 1).span().end()
                } else {
                    start_group.span.start()
                }
            } else {
                start_group.span.start()
            };
            let mut end = end_group.span.end();

            // this should never happen, but just return None instead of raising an Error
            // `end` COULD be equal to `start` if the suggestion is to insert text at this position
            if end < start {
                return None;
            }

            // apply the rule's post-filter (LT `<filter>`) if any
            let (replacements, filter_message) = if let Some(filter) = &rule.post_filter {
                let matched_text = sentence.slice(Span::from_positions(start, end)).to_string();
                let message = rule.message.apply_message(sentence, &graph, rule.start, synth);

                // indices of the sentence tokens covered by the WHOLE pattern
                // (LT filter `\N` backreferences refer to all matched elements,
                // not just the marker range)
                // LT passes `Arrays.copyOfRange(sentenceTokens, first, last + 1)`
                // to its filters: the CONTIGUOUS sentence-token range of the
                // match, which includes the SENT_START token (zero char span)
                // when a leading wildcard consumed it, and any skipped tokens
                // between matched elements
                let gstart = graph
                    .groups()
                    .first()
                    .map(|g| g.span.char().start)
                    .unwrap_or(0);
                let gend = graph
                    .groups()
                    .last()
                    .map(|g| g.span.char().end)
                    .unwrap_or(0);
                // groups[0] is always an empty artifact group; the first
                // pattern element consumed the SENT_START token exactly when
                // the group AFTER the artifact is zero-length at position 0
                // (SENT_START is the only zero-char-span token)
                let starts_at_sent_start = graph
                    .groups()
                    .get(1)
                    .map(|g| g.span.char().start == 0 && g.span.char().end == 0)
                    .unwrap_or(false);
                let matched_tokens: Vec<usize> = (0..sentence.len())
                    .filter(|&i| {
                        let span = sentence.index(i).span().char();
                        let real_token = span.end > span.start;
                        span.start >= gstart
                            && span.end <= gend
                            && (real_token || (starts_at_sent_start && span.start == 0))
                    })
                    .collect::<Vec<usize>>();

                let mut seen = std::collections::HashSet::new();
                let matched_tokens: Vec<usize> = matched_tokens
                    .into_iter()
                    .filter(|idx| seen.insert(*idx))
                    .collect();

                // LT counts the elements of the pattern, also optional ones which matched nothing
                // (`RuleFilter.getSkipCorrectedReference`)
                let positions: Vec<Option<usize>> = (0..)
                    .map_while(|id| graph.find_index(GraphId(id)))
                    .map(|index| {
                        let token = graph.groups().get(index)?.tokens(sentence).next()?;
                        matched_tokens.iter().position(|i| std::ptr::eq(sentence.index(*i), token))
                    })
                    .collect();

                let empty_data = crate::rule::filter_data::FilterData::default();
                let data = filter_data.unwrap_or(&empty_data);

                match filter.apply(
                    sentence,
                    Span::from_positions(start, end),
                    replacements,
                    &matched_text,
                    &message,
                    &matched_tokens,
                    &positions,
                    synth,
                    data,
                ) {
                    Some(filtered) => {
                        start = filtered.span.start();
                        end = filtered.span.end();
                        (filtered.replacements, filtered.message)
                    }
                    None => return None,
                }
            } else {
                (replacements, None)
            };

            let text_before = sentence.slice(Span::from_positions(start, end));

            // fix e. g. "Super , dass"
            let replacements: Vec<String> = replacements
                .into_iter()
                .filter(|suggestion| *suggestion != text_before)
                .map(|x| utils::fix_nospace_chars(&x))
                .collect();

            // like in LanguageTool, there can be an error without replacements
            let message =
                filter_message.unwrap_or_else(|| rule.message.apply_message(sentence, &graph, rule.start, synth));
            let span = Span::from_positions(start, end);
            let mut suggestion = Suggestion::new(rule.id.to_string(), message, span, replacements);
            // a few of them name the word with this number
            suggestion.set_short(rule.short.clone().map(|short| match short.contains("\\1") {
                true => {
                    let word = graph.find_index(GraphId(1)).and_then(|index| graph.groups()[index].tokens(sentence).next());
                    short.replace("\\1", word.map_or("", |token| token.word().as_str()))
                }
                false => short,
            }));
            Some(suggestion)
        })
    }
}

/// A grammar rule.
/// Returns a [Suggestion][crate::types::Suggestion] for change if it matches.
/// Sourced from LanguageTool. An example of how a simple rule might look in the original XML format:
///
/// ```xml
/// <rule id="DOSNT" name="he dosn't (doesn't)">
///     <pattern>
///         <token regexp="yes">do[se]n|does|dosan|doasn|dosen</token>
///         <token regexp="yes">['’`´‘]</token>
///         <token>t</token>
///     </pattern>
///     <message>Did you mean <suggestion>doesn\2t</suggestion>?</message>
///     <example correction="doesn't">He <marker>dosn't</marker> know about it.</example>
/// </rule>
/// ```
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Rule {
    pub(crate) id: Index,
    /// Index in [Rules::variants](crate::Rules::variants) if the rule is only for one variant of the language.
    pub(crate) variant: Option<u8>,
    pub(crate) engine: Engine,
    /// Whether the rule looks at the readings which the words had before the disambiguation
    pub(crate) uses_raw_tags: bool,
    pub(crate) examples: Vec<Example>,
    pub(crate) suggesters: Vec<grammar::Synthesizer>,
    pub(crate) message: grammar::Synthesizer,
    /// Whether there is only a match if there is a correction with known words
    pub(crate) needs_correction: bool,
    pub(crate) start: GraphId,
    pub(crate) end: GraphId,
    pub(crate) url: Option<String>,
    pub(crate) short: Option<String>,
    pub(crate) name: String,
    pub(crate) category_name: String,
    pub(crate) category_type: Option<String>,
    pub(crate) unification: Option<Unification>,
    /// Runtime post-filter applied to fired matches (LT `<filter>` element).
    pub(crate) post_filter: Option<post_filter::PostFilter>,
    pub(crate) enabled: bool,
    /// Whether the rule is only for the picky mode.
    pub(crate) is_picky: bool,
    /// Only for rules which report a phrase when it is repeated
    pub(crate) repetition: Option<style::Repetition>,
}

impl fmt::Display for Rule {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.id)
    }
}

impl Rule {
    /// Hints that this rule should be enabled.
    pub fn enable(&mut self) {
        self.enabled = true;
    }

    /// Hints that this rule should be disabled.
    pub fn disable(&mut self) {
        self.enabled = false;
    }

    /// Hints whether the rule should be enabled in a rule set.
    pub fn enabled(&self) -> bool {
        self.enabled
    }

    /// Get a unique identifier of this rule.
    pub fn id(&self) -> &Index {
        &self.id
    }

    /// Gets a short text describing this rule e.g. "Possible typo" if there is one.
    pub fn short(&self) -> Option<&str> {
        self.short.as_deref()
    }

    /// Gets an url with more information about this rule if there is one.
    pub fn url(&self) -> Option<&str> {
        self.url.as_deref()
    }

    /// Gets the examples associated with this rule.
    pub fn examples(&self) -> &[Example] {
        &self.examples
    }

    /// Gets a human-readable name of this rule.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// Gets a human-readable name of the category this rule is in.
    pub fn category_name(&self) -> &str {
        &self.category_name
    }

    /// Gets the type of the category this rule is in e. g. "style" or "grammar".
    pub fn category_type(&self) -> Option<&str> {
        self.category_type.as_deref()
    }

    pub(crate) fn apply<'a, 't>(&'a self, sentence: &'t MatchSentence<'t>) -> Suggestions<'a, 't> {
        self.apply_with_synth(sentence, None, None)
    }

    pub(crate) fn apply_with_synth<'a, 't>(
        &'a self,
        sentence: &'t MatchSentence<'t>,
        synth: Option<&'a MorphSynthesizer>,
        filter_data: Option<&'a crate::rule::filter_data::FilterData>,
    ) -> Suggestions<'a, 't> {
        Suggestions {
            synth,
            filter_data,
            matches: self.engine.get_matches(sentence, self.start, self.end, ExceptionMode::Immunize),
            rule: &self,
            sentence,
        }
    }

    /// Grammar rules always have at least one example associated with them.
    /// This method checks whether the correct action is taken in the examples.
    pub fn test(&self, tokenizer: &Tokenizer) -> bool {
        self.test_with_synth(tokenizer, None)
    }

    /// Like [Rule::test], but with access to the morphological synthesizer
    /// used by `match` elements with a `postag`.
    pub fn test_with_synth(
        &self,
        tokenizer: &Tokenizer,
        synth: Option<&MorphSynthesizer>,
    ) -> bool {
        self.test_with_synth_and_data(tokenizer, synth, None)
    }

    /// Like [Rule::test_with_synth], with the shared filter data (speller etc.).
    pub fn test_with_synth_and_data(
        &self,
        tokenizer: &Tokenizer,
        synth: Option<&MorphSynthesizer>,
        filter_data: Option<&crate::rule::filter_data::FilterData>,
    ) -> bool {
        let mut passes = Vec::new();

        // make sure relative position is handled correctly
        // shifting the entire sentence must be a no-op as far as the matcher is concerned
        // if the suggestions are shifted back
        let shift_delta = Position { byte: 1, char: 1 };

        for test in self.examples.iter() {
            // by convention examples are always considered as one sentence even if the sentencizer would split
            let sentence = tokenizer
                .disambiguate(
                    tokenizer
                        .tokenize(&test.text())
                        .expect("test text must not be empty."),
                )
                .rshift(shift_delta)
                .into_sentence();
            let sentence = if self.uses_raw_tags { sentence.before_disambiguation() } else { sentence };

            info!("Sentence: {:#?}", sentence);
            let suggestions: Vec<_> = self
                .apply_with_synth(&MatchSentence::new(&sentence), synth, filter_data)
                .map(|mut s| {
                    // rules without a suggestion report an error without replacements;
                    // the expected replacement is the empty string in that case
                    if s.replacements().iter().all(|x| x.is_empty()) {
                        s.set_replacements(vec![String::new()]);
                    }
                    s.lshift(shift_delta)
                })
                .collect();

            let expected: Option<Suggestion> = test.suggestion().cloned();

            let pass = if test.kind.as_deref() == Some("triggers_error") {
                // the rule must trigger; the replacement is not checked
                !suggestions.is_empty()
            } else if suggestions.len() > 1 {
                false
            } else {
                match &expected {
                    Some(correct_suggestion) => {
                        suggestions.len() == 1 && correct_suggestion == &suggestions[0]
                    }
                    None => suggestions.is_empty(),
                }
            };

            if !pass {
                warn!(
                    "Rule {}: test \"{}\" failed. Expected: {:#?}. Found: {:#?}.",
                    self.id,
                    test.text(),
                    test.suggestion(),
                    suggestions
                );
            }

            passes.push(pass);
        }

        passes.iter().all(|x| *x)
    }
}
