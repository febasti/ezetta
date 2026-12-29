//! A tokenizer to split raw text into tokens.
//! Tokens are assigned lemmas and part-of-speech tags by lookup from a [Tagger][tag::Tagger] and chunks containing
//! information about noun / verb and grammatical case by a statistical [Chunker][chunk::Chunker].
//! Tokens are *disambiguated* (i. e. information from the initial assignment is changed) in a rule-based way by
//! [DisambiguationRule][crate::rule::DisambiguationRule]s.

use crate::{
    rule::id::{Index, Selector},
    rule::MatchSentence,
    types::*,
    utils::{codec, regex::Regex},
    Error,
};
use fs_err::File;
use serde::{Deserialize, Serialize};
use std::{
    borrow::Cow,
    io::{BufReader, Read, Write},
    ops::Range,
    path::Path,
    sync::Arc,
};

pub mod ar_stem;
pub mod chunk;
pub(crate) mod dutch;
pub(crate) mod english;
pub(crate) mod esperanto;
pub(crate) mod spanish;
pub(crate) mod splitter;
pub(crate) mod german;
pub mod cjk;
pub(crate) mod french;
pub mod multiword;
pub mod tag;
pub(crate) mod sentences;
pub(crate) mod ukrainian;
pub(crate) mod words;

use chunk::Chunker;
use multiword::MultiwordTagger;
use tag::Tagger;

use crate::rule::DisambiguationRule;

/// Split a text at the points where the given function is true.
/// Keeps the separators. See https://stackoverflow.com/a/40296745.
fn split<F>(text: &str, split_func: F) -> Vec<&str>
where
    F: Fn(char) -> bool,
{
    let mut result = Vec::new();
    let mut last = 0;
    for (index, matched) in text.match_indices(split_func) {
        if last != index {
            result.push(&text[last..index]);
        }
        result.push(matched);
        last = index + matched.len();
    }
    if last < text.len() {
        result.push(&text[last..]);
    }

    result
}

/// Options for a tokenizer.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct TokenizerLangOptions {
    /// Whether to allow errors while constructing the tokenizer.
    pub allow_errors: bool,
    /// Disambiguation Rule selectors to use in this tokenizer.
    #[serde(default)]
    pub ids: Vec<Selector>,
    /// Disambiguation Rule selectors to ignore in this tokenizer.
    #[serde(default)]
    pub ignore_ids: Vec<Selector>,
    /// Specific examples in the notation `{id}:{example_index}` which are known to fail.
    #[serde(default)]
    pub known_failures: Vec<String>,
    /// CJK dictionary-based word segmentation to use ("jieba" for Chinese).
    #[serde(default)]
    pub cjk_segmentation: Option<String>,
    /// The code of the language, set when the tokenizer is built.
    #[serde(default)]
    pub language: String,
}

impl Default for TokenizerLangOptions {
    fn default() -> Self {
        TokenizerLangOptions {
            allow_errors: false,
            ids: Vec::new(),
            ignore_ids: Vec::new(),
            known_failures: Vec::new(),
            cjk_segmentation: None,
            language: String::new(),
        }
    }
}

/// An iterator over [IncompleteSentence]s. Has the same properties as [SentenceIter].
pub struct IncompleteSentenceIter<'t> {
    text: &'t str,
    splits: Vec<Range<usize>>,
    tokenizer: &'t Tokenizer,
    index: usize,
    position: Position,
}

impl<'t> Iterator for IncompleteSentenceIter<'t> {
    type Item = IncompleteSentence<'t>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.index == self.splits.len() {
            return None;
        }

        let mut range = self.splits[self.index].clone();
        self.index += 1;

        // as long as the current sentence contains only whitespace, add the next sentence
        // in practice, this might never happen, but we can not make any assumption about
        // SRX rule behavior here.
        while self.text[range.clone()].trim().is_empty() && self.index < self.splits.len() {
            range.end = self.splits[self.index].end;
            self.index += 1;
        }

        let sentence = self
            .tokenizer
            .tokenize(&self.text[range.clone()])
            .map(|x| x.rshift(self.position));

        self.position += Position {
            char: self.text[range.clone()].chars().count(),
            byte: range.len(),
        };

        sentence
    }
}

/// An iterator over [Sentence]s. Has some key properties:
/// - Preceding whitespace is always included so the first sentence always starts at byte and char index zero.
/// - There are no gaps between sentences i.e. `sentence[i - 1].span().end() == sentence[i].span().start()`.
/// - Behavior for trailing whitespace is not defined. Can be included in the last sentence or not be part of any sentence.
pub struct SentenceIter<'t> {
    inner: IncompleteSentenceIter<'t>,
    tokenizer: &'t Tokenizer,
}

impl<'t> Iterator for SentenceIter<'t> {
    type Item = Sentence<'t>;

    fn next(&mut self) -> Option<Self::Item> {
        self.inner
            .next()
            .map(|sentence| self.tokenizer.disambiguate(sentence).into_sentence())
    }
}

/// The complete Tokenizer doing tagging, chunking and disambiguation.
#[derive(Serialize, Deserialize, Default, Clone)]
pub struct Tokenizer {
    pub(crate) rules: Vec<DisambiguationRule>,
    pub(crate) chunker: Option<Chunker>,
    pub(crate) sentencizer: sentences::SentenceSplitter,
    pub(crate) multiword_tagger: Option<MultiwordTagger>,
    pub(crate) tagger: Arc<Tagger>,
    pub(crate) lang_options: TokenizerLangOptions,
    /// CJK segmenter used to split whitespace-less text into words.
    pub(crate) cjk: Option<cjk::CjkSegmenter>,
    /// Built when it is needed first
    #[serde(skip)]
    pub(crate) index: once_cell::sync::OnceCell<crate::rule::index::RuleIndex>,
}

impl Tokenizer {
    /// Creates a new tokenizer from a path to a binary.
    ///
    /// # Errors
    /// - If the file can not be opened.
    /// - If the file content can not be deserialized to a rules set.
    pub fn new<P: AsRef<Path>>(p: P) -> Result<Self, Error> {
        let reader = BufReader::new(File::open(p.as_ref())?);
        codec::read(reader)
    }

    /// Sets the code of the language, which can contain a variant (e.g. `de-CH`). Only needed for languages with variants.
    pub fn set_language(&mut self, code: &str) {
        if code == crate::utils::swiss::CODE {
            Arc::make_mut(&mut self.tagger).is_swiss = true;
        }
    }

    /// Creates a new tokenizer from a reader.
    pub fn from_reader<R: Read>(reader: R) -> Result<Self, Error> {
        codec::read(reader)
    }

    /// Serializes this rules set to a writer.
    pub fn to_writer<W: Write>(&self, writer: W) -> Result<(), Error> {
        codec::write(writer, self)
    }

    /// Serializes this tokenizer without packing the dictionaries. The file is about twice as large, but loads many times
    /// faster, so it is a good way to store a downloaded file for the next start.
    pub fn to_writer_unpacked<W: Write>(&self, writer: W) -> Result<(), Error> {
        crate::utils::automaton::without_packing(|| codec::write(writer, self))
    }

    /// Gets all disambigation rules in the order they are applied.
    pub fn rules(&self) -> &[DisambiguationRule] {
        &self.rules
    }

    /// Gets the lexical tagger.
    pub fn tagger(&self) -> &Arc<Tagger> {
        &self.tagger
    }

    #[allow(dead_code)] // used in compile module
    pub(crate) fn remove_examples(&mut self) {
        for rule in &mut self.rules {
            rule.examples = Vec::new();
        }
    }

    #[allow(dead_code)] // used in compile module
    pub(crate) fn set_tagger(&mut self, tagger: Arc<Tagger>) {
        self.tagger = tagger;
    }

    /// Gets the chunker if one exists.
    pub fn chunker(&self) -> &Option<Chunker> {
        &self.chunker
    }

    pub(crate) fn lang_options(&self) -> &TokenizerLangOptions {
        &self.lang_options
    }

    /// The CJK segmenter configured for this language, if any.
    pub fn cjk_segmenter(&self) -> Option<cjk::CjkSegmenter> {
        self.cjk
    }

    pub(crate) fn disambiguate_up_to_id<'t>(
        &'t self,
        mut sentence: IncompleteSentence<'t>,
        id: Option<&Index>,
    ) -> IncompleteSentence<'t> {
        let n = id.map_or(self.rules.len(), |id| {
            self.rules.iter().position(|x| x.id == *id).unwrap()
        });
        let index = self.index.get_or_init(|| {
            crate::rule::index::RuleIndex::new(self.rules.iter().map(|rule| &rule.engine), true)
        });
        // the rules never change the text of the words
        let mut candidates = index.candidates(&MatchSentence::new(&sentence.clone().into_sentence()));
        candidates.retain(|rule| (*rule as usize) < n);
        let mut i = 0;

        while i < candidates.len() {
            let complete_sentence = sentence.clone().into_sentence();
            let match_sentence = MatchSentence::new(&complete_sentence);

            let result = candidates[i..]
                .iter()
                .enumerate()
                .find_map(|(j, rule)| {
                    let changes = self.rules[*rule as usize].apply(&match_sentence);
                    if changes.is_empty() {
                        None
                    } else {
                        Some((j + i, changes))
                    }
                });

            if let Some((index, changes)) = result {
                self.rules[candidates[index] as usize].change(&mut sentence, changes);
                i = index + 1;
            } else {
                i = candidates.len();
            }
        }

        sentence
    }

    /// Apply rule-based disambiguation to the tokens.
    /// This does not change the number of tokens, but can change the content arbitrarily.
    pub fn disambiguate<'t>(&'t self, sentence: IncompleteSentence<'t>) -> IncompleteSentence<'t> {
        let mut sentence = self.disambiguate_up_to_id(sentence, None);
        if let Some(multiword_tagger) = self.multiword_tagger.as_ref().filter(|tagger| tagger.is_after_rules) {
            multiword_tagger.apply(&mut sentence);
        }
        sentence
    }

    fn get_token_ranges<'t>(
        &self,
        text: &'t str,
    ) -> impl ExactSizeIterator<Item = Range<usize>> + 't {
        let ranges = words::split(text, &self.lang_options.language, &self.tagger);
        // CJK text has no whitespace word boundaries: segment it with a
        // dictionary-based segmenter (mirrors LT's HanLP / Sen tokenizers)
        let ranges: Vec<_> = match self.cjk {
            Some(segmenter) => ranges
                .into_iter()
                .flat_map(|range| {
                    if cjk::needs_segmentation(&text[range.clone()]) {
                        cjk::segment(&text[range.clone()], segmenter)
                            .into_iter()
                            .map(|(start, end)| range.start + start..range.start + end)
                            .collect()
                    } else {
                        vec![range]
                    }
                })
                .collect(),
            None => ranges,
        };
        ranges
            .into_iter()
            // zero-width spaces are boundaries of words, not words
            .filter(|range| !text[range.clone()].chars().all(|char| char == '\u{200b}'))
            .collect::<Vec<_>>()
            .into_iter()
    }

    /// Tokenize the given sentence. This applies chunking and tagging, but does not do disambiguation.
    // NB: this is not public because it could be easily misused by passing a text instead of one sentence.
    pub(crate) fn tokenize<'t>(&'t self, sentence: &'t str) -> Option<IncompleteSentence<'t>> {
        if sentence.trim().is_empty() {
            return None;
        }

        let is_word = |range: &std::ops::Range<usize>| !sentence[range.clone()].trim().is_empty();
        let token_strs: Vec<_> = self.get_token_ranges(sentence).collect();
        // a space after the sentence is not its end
        let last_word = token_strs.iter().rposition(is_word);

        let mut tokens: Vec<_> = token_strs
            .iter()
            .cloned()
            .enumerate()
            .filter(|(_, range)| is_word(range))
            .map(|(i, range)| {
                let byte_start = range.start;
                let char_start = sentence[..byte_start].chars().count();

                let end = range.end;
                let token_text = sentence[range].trim();
                let word_text = words::clean(token_text, &self.lang_options.language);

                let is_sentence_start = i == 0;
                // LT JLanguageTool.analyzeText: `tokenArray[lastToken].setSentEnd()`
                // — UNCONDITIONAL on the last non-whitespace token, punctuated
                // or not (only trailing whitespace is skipped)
                let is_sentence_end = Some(i) == last_word;

                let is_french = self.lang_options.language == "fr";
                let apostrophe_chunk = if is_french { french::apostrophe_chunk(token_text) } else { None };
                let word_text = match apostrophe_chunk {
                    Some(_) => Cow::Owned(token_text.replace('’', "'")),
                    // the Italian rules about elision ("qual'è") only know the straight one
                    None if self.lang_options.language == "it"
                        && token_text == "’"
                        && words::is_apostrophe(&sentence[..byte_start], &sentence[end..]) =>
                    {
                        Cow::Borrowed("'")
                    }
                    None => word_text,
                };
                // the words of the Arabic dictionary have no vowel signs
                let dictionary_word = if self.tagger.lang_options().arabic_stemming {
                    Cow::Owned(ar_stem::remove_tashkeel(&word_text))
                } else {
                    Cow::Borrowed(word_text.as_ref())
                };
                let mut tags: Vec<_> = if is_french {
                    french::tags(&self.tagger, &word_text)
                } else if self.lang_options.language == "es" {
                    spanish::tags(&self.tagger, &word_text.replace('’', "'"))
                } else if self.tagger.lang_options().german && !is_sentence_start {
                    let before = token_strs[..i].iter().map(|range| &sentence[range.clone()]);
                    let after = token_strs[i + 1..].iter().map(|range| &sentence[range.clone()]);
                    german::readings(&self.tagger, before, token_text, after)
                } else {
                    self.tagger
                        .get_tags_with_options(
                            &dictionary_word,
                            if is_sentence_start { Some(true) } else { None },
                            None,
                        )
                        .collect()
                };

                if self.cjk.is_some() && cjk::needs_segmentation(token_text) {
                    tags.extend(cjk::word_data(token_text, self.cjk.unwrap(), &self.tagger));
                }

                // Arabic prefix/suffix stemming (LT ArabicTagger.additionalTags):
                // derive readings of e.g. "السلامة" from the dictionary entry
                // "سلامة" with merged procletic flags
                if self.tagger.lang_options().arabic_stemming {
                    let base: Vec<_> = tags
                        .iter()
                        .map(|t| {
                            (
                                t.lemma().as_str().to_string(),
                                t.pos().as_str().to_string(),
                            )
                        })
                        .collect();
                    if !ar_stem::is_stopword_reading(&base) {
                        let tagger = &self.tagger;
                        let additional = ar_stem::additional_tags(token_text, |stem| {
                            tagger
                                .get_tags(stem)
                                .map(|d| {
                                    (
                                        d.lemma().as_str().to_string(),
                                        d.pos().as_str().to_string(),
                                    )
                                })
                                .collect()
                        });
                        for (lemma, pos) in additional {
                            tags.push(WordData::new(
                                tagger.id_word(lemma.into()),
                                tagger.id_tag_stored(&pos),
                            ));
                        }
                    }
                }

                if let Some(data) = &self.tagger.ukrainian {
                    let is_known = !tags.is_empty();
                    tags.extend(ukrainian::additional_readings(&word_text, is_known, data, &self.tagger));
                }

                IncompleteToken::new(
                    Word::new(self.tagger.id_word(word_text), tags),
                    Span::new(
                        byte_start..byte_start + token_text.len(),
                        char_start..char_start + token_text.chars().count(),
                    ),
                    is_sentence_end,
                    sentence[..byte_start].ends_with(char::is_whitespace),
                    apostrophe_chunk.into_iter().map(String::from).collect(),
                )
            })
            .collect();

        let mut sentence = IncompleteSentence::new(tokens, sentence, &self.tagger);

        if let Some(data) = &self.tagger.ukrainian {
            ukrainian::disambiguate(&mut sentence, data);
        }

        if let Some(chunker) = &self.chunker {
            chunker.apply(&mut sentence);
        }

        if let Some(multiword_tagger) = self.multiword_tagger.as_ref().filter(|tagger| !tagger.is_after_rules) {
            multiword_tagger.apply(&mut sentence);
        }

        Some(sentence)
    }

    /// Splits the text into sentences and tokenizes each sentence.
    pub fn sentencize<'t>(&'t self, text: &'t str) -> IncompleteSentenceIter<'t> {
        IncompleteSentenceIter {
            text,
            splits: self.sentencizer.split_ranges(text),
            tokenizer: &self,
            index: 0,
            position: Position::default(),
        }
    }

    /// Applies the entire tokenization pipeline including sentencization, tagging, chunking and disambiguation.
    pub fn pipe<'t>(&'t self, text: &'t str) -> SentenceIter<'t> {
        SentenceIter {
            inner: self.sentencize(text),
            tokenizer: &self,
        }
    }
}
