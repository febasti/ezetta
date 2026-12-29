use std::ops::Range;

use crate::types::*;
use itertools::Itertools;
use serde::{Deserialize, Serialize};

use super::engine::composition::PosMatcher;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PosFilter {
    pub matcher: PosMatcher,
}

impl PosFilter {
    pub(crate) fn is_word_data_match(&self, data: &WordData) -> bool {
        self.matcher.is_match(data.pos())
    }

    fn keep(&self, data: &mut Word) {
        data.retain(|x| self.is_word_data_match(x))
    }

    fn remove(&self, data: &mut Word) {
        data.retain(|x| !self.is_word_data_match(x))
    }

    /// Like [PosFilter::and], but only readings that also satisfy the
    /// optional element constraint are considered.
    pub fn and_restricted(
        filters: &[&Self],
        data: &Word,
        element: Option<&Self>,
    ) -> bool {
        data.tags().iter().any(|x| {
            element.map_or(true, |e| e.is_word_data_match(x))
                && filters.iter().all(|filter| filter.is_word_data_match(x))
        })
    }

    pub fn and(filters: &[&Self], data: &Word) -> bool {
        data.tags()
            .iter()
            .any(|x| filters.iter().all(|filter| filter.is_word_data_match(x)))
    }

    pub fn apply(filters: &[Vec<&Self>], data: &mut Word) {
        data.retain(|x| {
            filters
                .iter()
                .any(|filter| filter.iter().all(|f| f.is_word_data_match(x)))
        })
    }
}

/// What a disambiguation rule does to the words it matches.
/// The actions of LanguageTool's `DisambiguationPatternRuleReplacer`, `match` is resolved while compiling.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub enum Disambiguation {
    /// Remove the given readings, one per word. An empty tag or lemma stands for any. If there is a text, the word has
    /// to be exactly this one, so "он" does not include "Он".
    Remove(Vec<(owned::WordData, Option<String>)>),
    /// Remove the readings with such a tag from the first word
    RemoveTag(PosFilter),
    Add(Vec<owned::WordData>),
    /// `action="addchunk"`: add a chunk tag to each matched token
    /// (mirrors `DisambiguationPatternRuleReplacer` ADDCHUNK).
    AddChunk(Vec<String>),
    /// The given reading becomes the only one, one per word. The lemma is the word if it is empty.
    Replace(Vec<owned::WordData>),
    /// The first word gets this tag, with the lemma it has with the tag or its first lemma
    ReplaceTag(owned::PosId),
    /// Keep only the readings of the first word which have such a tag, if there are any
    Filter(PosFilter),
    /// Keep only the readings of each word which match its element of the pattern
    FilterAll(Vec<Option<PosFilter>>),
    /// Replace the tags of the first word by others, readings with other tags are removed
    MapTags(Vec<(owned::PosId, owned::PosId)>),
    /// Keep only the readings of the first word with this lemma and tag (any if it is empty)
    KeepLemma(owned::WordData),
    Unify(Vec<Vec<PosFilter>>, Vec<Option<PosFilter>>, Vec<bool>),
    Nop,
    /// `action="immunize"`: mark matched tokens as immunized (skipped by the
    /// text-level built-ins like LT's UPPERCASE_SENTENCE_START and speller).
    /// Stored as the sentinel chunk `_immunized`.
    Immunize,
    /// `action="ignore_spelling"`: the speller must skip matched tokens.
    /// Stored as the sentinel chunk `_ignore_spelling`.
    IgnoreSpelling,
}

/// The words which are changed by one match of a rule
#[derive(Debug, Default)]
pub(crate) struct Change {
    /// Index of the first word, `None` if it is the start of the sentence
    pub(crate) first: Option<usize>,
    /// How many words are changed, like LanguageTool counts them
    pub(crate) count: usize,
    /// The words of each element in the marker
    pub(crate) groups: Vec<Vec<usize>>,
}

/// The given reading, or the reading with the word itself as lemma
fn reading<'t>(data: &'t owned::WordData, token: &IncompleteToken<'t>) -> WordData<'t> {
    let lemma = if data.lemma.as_ref().is_empty() {
        token.word().text().clone()
    } else {
        data.lemma.as_ref_id()
    };
    WordData::new(lemma, data.pos.as_ref_id())
}

fn is_reading(data: &owned::WordData, reading: &WordData) -> bool {
    (data.pos.as_ref().is_empty() || *reading.pos() == data.pos.as_ref_id())
        && (data.lemma.as_ref().is_empty() || *reading.lemma() == data.lemma.as_ref_id())
}

impl Disambiguation {
    pub(crate) fn apply<'t>(&'t self, tokens: &mut [&mut IncompleteToken<'t>], change: &Change) {
        // the start of the sentence is the first word in LanguageTool
        let (first, count) = match change.first {
            Some(first) => (first, change.count),
            None => (0, change.count.saturating_sub(1)),
        };
        let all = first..(first + count).min(tokens.len());
        let starts_sentence = change.first.is_none();
        if first >= tokens.len() {
            return;
        }

        match self {
            Disambiguation::Remove(datas) if datas.len() == change.count => {
                let datas = datas.iter().skip(starts_sentence as usize);
                for (token, (data, text)) in tokens[all].iter_mut().zip(datas) {
                    let is_text = text.as_ref().map_or(true, |text| text == token.word().as_str());
                    if is_text && !(data.pos.as_ref().is_empty() && data.lemma.as_ref().is_empty()) {
                        token.word_mut().retain(|reading| !is_reading(data, reading));
                    }
                }
            }
            Disambiguation::Add(datas) if datas.len() == change.count => {
                let datas = datas.iter().skip(starts_sentence as usize);
                for (token, data) in tokens[all].iter_mut().zip(datas) {
                    let data = reading(data, token);
                    let word = token.word_mut();
                    word.retain(|reading| !reading.pos().as_str().is_empty());
                    if !word.tags().contains(&data) {
                        word.push(data);
                    }
                }
            }
            Disambiguation::Replace(datas) if datas.len() == change.count => {
                let datas = datas.iter().skip(starts_sentence as usize);
                for (token, data) in tokens[all].iter_mut().zip(datas) {
                    let data = reading(data, token);
                    token.word_mut().clear();
                    token.word_mut().push(data);
                }
            }
            Disambiguation::AddChunk(chunks) if chunks.len() == change.count => {
                let chunks = chunks.iter().skip(starts_sentence as usize);
                for (token, chunk) in tokens[all].iter_mut().zip(chunks) {
                    if !token.chunks().contains(chunk) {
                        token.chunks_mut().push(chunk.clone());
                    }
                }
            }
            // the number of the words is wrong, LanguageTool does nothing then
            Disambiguation::Remove(_)
            | Disambiguation::Add(_)
            | Disambiguation::Replace(_)
            | Disambiguation::AddChunk(_) => {}
            // these only change the first word
            Disambiguation::RemoveTag(_)
            | Disambiguation::ReplaceTag(_)
            | Disambiguation::Filter(_)
            | Disambiguation::MapTags(_)
            | Disambiguation::KeepLemma(_)
                if starts_sentence => {}
            Disambiguation::RemoveTag(filter) => filter.remove(tokens[first].word_mut()),
            Disambiguation::ReplaceTag(pos) => {
                let word = tokens[first].word_mut();
                let lemma = word
                    .tags()
                    .iter()
                    .rev()
                    .find(|reading| *reading.pos() == pos.as_ref_id())
                    .or_else(|| word.tags().first())
                    .map_or_else(|| word.text().clone(), |reading| reading.lemma().clone());
                word.clear();
                word.push(WordData::new(lemma, pos.as_ref_id()));
            }
            Disambiguation::Filter(filter) => {
                let word = tokens[first].word_mut();
                if word.tags().iter().any(|reading| filter.is_word_data_match(reading)) {
                    filter.keep(word);
                }
            }
            Disambiguation::MapTags(tags) => {
                let word = tokens[first].word_mut();
                let readings: Vec<_> = word
                    .tags()
                    .iter()
                    .filter_map(|reading| {
                        let (_, to) = tags.iter().find(|(from, _)| *reading.pos() == from.as_ref_id())?;
                        Some(WordData::new(reading.lemma().clone(), to.as_ref_id()))
                    })
                    .collect();
                word.clear();
                for reading in readings {
                    word.push(reading);
                }
            }
            Disambiguation::KeepLemma(data) => {
                tokens[first].word_mut().retain(|reading| is_reading(data, reading));
            }
            Disambiguation::FilterAll(filters) => {
                for (group, filter) in change.groups.iter().zip(filters) {
                    if let Some(filter) = filter {
                        for index in group {
                            filter.keep(tokens[*index].word_mut());
                        }
                    }
                }
            }
            Disambiguation::Unify(filters, disambigs, mask) => {
                let filters: Vec<_> = filters.iter().multi_cartesian_product().collect();

                let mut filter_mask: Vec<_> = filters.iter().map(|_| true).collect();

                for ((group, element), use_mask_val) in change.groups.iter().zip(disambigs).zip(mask) {
                    for index in group {
                        if *use_mask_val {
                            let finalized: Token = (*tokens[*index]).clone().into_token();

                            for (mask_val, filter) in filter_mask.iter_mut().zip(filters.iter()) {
                                // only the readings the element asks for: "anderen" as a pronoun is a dative, as an
                                // adjective it can be any case
                                *mask_val =
                                    *mask_val && PosFilter::and_restricted(filter, finalized.word(), element.as_ref());
                            }
                        }
                    }
                }

                if !filter_mask.iter().any(|x| *x) {
                    return;
                }

                let to_apply: Vec<_> = filter_mask
                    .iter()
                    .zip(filters)
                    .filter_map(
                        |(mask_val, filter)| {
                            if *mask_val {
                                Some(filter)
                            } else {
                                None
                            }
                        },
                    )
                    .collect();

                for ((group, disambig), use_mask_val) in change.groups.iter().zip(disambigs).zip(mask)
                {
                    if *use_mask_val {
                        for index in group {
                            let token = &mut tokens[*index];
                            let before = token.word().clone();

                            PosFilter::apply(&to_apply, token.word_mut());

                            if let Some(disambig) = disambig {
                                disambig.keep(token.word_mut());
                            }

                            if token.word().tags().is_empty() {
                                *token.word_mut() = before;
                            }
                        }
                    }
                }
            }
            Disambiguation::Nop => {}
            Disambiguation::Immunize => mark(&mut tokens[all], "_immunized"),
            Disambiguation::IgnoreSpelling => mark(&mut tokens[all], "_ignore_spelling"),
        }
    }
}

fn mark(tokens: &mut [&mut IncompleteToken], mark: &str) {
    for token in tokens {
        if !token.chunks().iter().any(|chunk| chunk == mark) {
            token.chunks_mut().push(mark.to_string());
        }
    }
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct DisambiguationChange {
    pub text: String,
    pub char_span: Range<usize>,
    pub before: owned::Word,
    pub after: owned::Word,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub enum DisambiguationExample {
    Unchanged(String),
    Changed(DisambiguationChange),
}
