//! The chunker of LanguageTool for English: ports of the maximum entropy tokenizer, part-of-speech tagger and chunker
//! of [OpenNLP](https://opennlp.apache.org/) (Apache License 2.0) and of LanguageTool's `EnglishChunker` and
//! `EnglishChunkFilter` (LGPL 2.1 or later).

use serde::{Deserialize, Serialize};
use serde_bytes::ByteBuf;
use std::collections::HashMap;

use crate::types::IncompleteSentence;

/// The hash of a feature. Features are only known by their hash, see [Table].
pub(crate) fn hash(parts: &[&str]) -> u64 {
    // FNV-1a, and a multiplication so that the upper bits, which are used, depend on all bytes
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for byte in parts.iter().flat_map(|part| part.bytes()) {
        hash = (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3);
    }
    (hash ^ (hash >> 32)).wrapping_mul(0x9e37_79b9_7f4a_7c15)
}

/// Texts mapped to sets of outcomes. The texts are stored as hashes of `KEY_BITS` bits, so an unknown text is found
/// with a small probability.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(from = "TableFields", into = "TableFields")]
pub(crate) struct Table {
    /// sorted
    keys: Vec<u32>,
    /// for each key the first index of its outcomes, and at the end the number of outcomes
    starts: Vec<u32>,
    outcomes: Vec<u8>,
}

const KEY_BITS: u32 = 28;

pub(crate) fn key(hash: u64) -> u32 {
    (hash >> (64 - KEY_BITS)) as u32
}

impl Table {
    /// The outcomes of a text.
    pub(crate) fn get(&self, hash: u64) -> Option<&[u8]> {
        Some(&self.outcomes[self.find(hash)?])
    }

    pub(crate) fn find(&self, hash: u64) -> Option<std::ops::Range<usize>> {
        let index = self.keys.binary_search(&key(hash)).ok()?;
        Some(self.starts[index] as usize..self.starts[index + 1] as usize)
    }

    /// Creates a table, also returns the order of the values. Of entries with the same key only the first one is kept.
    #[allow(dead_code)] // used in compile module
    pub(crate) fn new(entries: &[(u64, Vec<u8>)]) -> (Table, Vec<usize>) {
        let mut order: Vec<usize> = (0..entries.len()).collect();
        order.sort_by_key(|index| key(entries[*index].0));
        order.dedup_by_key(|index| key(entries[*index].0));
        let mut table = Table { starts: vec![0], ..Table::default() };
        for index in &order {
            table.keys.push(key(entries[*index].0));
            table.outcomes.extend(&entries[*index].1);
            table.starts.push(table.outcomes.len() as u32);
        }
        (table, order)
    }
}

/// The keys sorted by their hash, as differences whose bytes are stored separately, which compresses better.
#[derive(Serialize, Deserialize)]
struct TableFields {
    key_bytes: [ByteBuf; 4],
    counts: ByteBuf,
    outcomes: ByteBuf,
}

impl From<Table> for TableFields {
    fn from(table: Table) -> Self {
        let mut key_bytes: [Vec<u8>; 4] = Default::default();
        let mut previous = 0;
        for key in &table.keys {
            for (bytes, byte) in key_bytes.iter_mut().zip((key - previous).to_le_bytes().iter()) {
                bytes.push(*byte);
            }
            previous = *key;
        }
        let [first, second, third, fourth] = key_bytes;
        TableFields {
            key_bytes: [first.into(), second.into(), third.into(), fourth.into()],
            counts: table.starts.windows(2).map(|pair| (pair[1] - pair[0]) as u8).collect::<Vec<_>>().into(),
            outcomes: table.outcomes.into(),
        }
    }
}

impl From<TableFields> for Table {
    fn from(fields: TableFields) -> Self {
        let mut keys = Vec::with_capacity(fields.counts.len());
        let mut starts = Vec::with_capacity(fields.counts.len() + 1);
        starts.push(0);
        let (mut key, mut start) = (0u32, 0u32);
        for (i, count) in fields.counts.iter().enumerate() {
            let byte = |plane: usize| fields.key_bytes[plane].get(i).copied().unwrap_or(0);
            key = key.wrapping_add(u32::from_le_bytes([byte(0), byte(1), byte(2), byte(3)]));
            keys.push(key);
            start += u32::from(*count);
            starts.push(start);
        }
        Table { keys, starts, outcomes: fields.outcomes.into_vec() }
    }
}

/// A maximum entropy model.
#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct Model {
    pub(crate) outcome_labels: Vec<String>,
    pub(crate) features: Table,
    /// a weight for each outcome of `features`, see [Model::weight]
    pub(crate) weights: ByteBuf,
    pub(crate) scale: f32,
    /// whether the probabilities are those among the valid outcomes, or among all like in OpenNLP
    pub(crate) only_valid: bool,
}

impl Model {
    /// The weights are stored as signed square roots, since small ones need more precision.
    fn weight(&self, index: usize) -> f32 {
        let root = f32::from(self.weights[index] as i8);
        root * root.abs() * self.scale
    }

    /// Creates a model from features with the weights of their outcomes.
    #[allow(dead_code)] // used in compile module
    pub(crate) fn new(outcome_labels: Vec<String>, features: Vec<(u64, Vec<(u8, f32)>)>, only_valid: bool) -> Model {
        let entries: Vec<_> = features
            .iter()
            .map(|(feature, weights)| (*feature, weights.iter().map(|(outcome, _)| *outcome).collect()))
            .collect();
        let (table, order) = Table::new(&entries);
        let weights: Vec<f32> =
            order.iter().flat_map(|index| features[*index].1.iter().map(|(_, weight)| *weight)).collect();
        let largest = weights.iter().fold(0f32, |largest, weight| largest.max(weight.abs()));
        let scale = largest / (127. * 127.);
        let bytes: Vec<u8> = weights
            .iter()
            .map(|weight| ((weight.abs() / scale).sqrt().round() * weight.signum()) as i8 as u8)
            .collect();
        Model { outcome_labels, features: table, weights: bytes.into(), scale, only_valid }
    }

    fn add(&self, features: &[u64], sums: &mut [f32]) {
        for range in features.iter().filter_map(|feature| self.features.find(*feature)) {
            for index in range {
                sums[self.features.outcomes[index] as usize] += self.weight(index);
            }
        }
    }

    /// The logarithms of the probabilities of the outcomes.
    pub(crate) fn normalize(sums: &mut [f32]) {
        let largest = sums.iter().cloned().fold(f32::MIN, f32::max);
        let total: f32 = sums.iter().map(|sum| (sum - largest).exp()).sum();
        let logarithm = largest + total.ln();
        sums.iter_mut().for_each(|sum| *sum -= logarithm);
    }

    /// The most probable sequence of outcomes for `length` items.
    ///
    /// - `features`: the features of an item
    /// - `history_features`: its features which depend on the previous outcome and the one before it
    /// - `is_valid`: whether an outcome is possible for an item after the previous outcome
    fn best_sequence(
        &self,
        length: usize,
        beam_size: usize,
        features: impl Fn(usize) -> Vec<u64>,
        history_features: impl Fn(usize, Option<&str>, Option<&str>) -> Vec<u64>,
        is_valid: impl Fn(usize, Option<&str>, u8) -> bool,
    ) -> Vec<u8> {
        let label = |outcome: Option<u8>| outcome.map(|outcome| self.outcome_labels[outcome as usize].as_str());
        let mut beam: Vec<(Vec<u8>, f32)> = vec![(Vec::new(), 0.)];
        for i in 0..length {
            let mut base = vec![0.; self.outcome_labels.len()];
            self.add(&features(i), &mut base);

            let mut known: Vec<((Option<u8>, Option<u8>), Vec<f32>)> = Vec::new();
            // index of the sequence, next outcome, score
            let mut candidates: Vec<(usize, u8, f32)> = Vec::new();
            for (index, (outcomes, score)) in beam.iter().enumerate() {
                let mut previous = outcomes.iter().rev().copied();
                let history = (previous.next(), previous.next());
                if !known.iter().any(|(other, _)| *other == history) {
                    let mut sums = base.clone();
                    self.add(&history_features(i, label(history.0), label(history.1)), &mut sums);
                    if !self.only_valid {
                        Self::normalize(&mut sums);
                    }
                    for (outcome, sum) in sums.iter_mut().enumerate() {
                        if !is_valid(i, label(history.0), outcome as u8) {
                            *sum = f32::NEG_INFINITY;
                        }
                    }
                    if self.only_valid {
                        Self::normalize(&mut sums);
                    }
                    known.push((history, sums));
                }
                let probabilities = &known.iter().find(|(other, _)| *other == history).unwrap().1;
                candidates.extend(
                    probabilities
                        .iter()
                        .enumerate()
                        .filter(|(_, probability)| probability.is_finite())
                        .map(|(outcome, probability)| (index, outcome as u8, score + probability)),
                );
            }
            candidates.sort_by(|first, second| second.2.partial_cmp(&first.2).unwrap());
            candidates.truncate(beam_size);
            beam = candidates
                .into_iter()
                .map(|(index, outcome, score)| {
                    let mut outcomes = Vec::with_capacity(length);
                    outcomes.extend(&beam[index].0);
                    outcomes.push(outcome);
                    (outcomes, score)
                })
                .collect();
        }
        beam.into_iter().next().map(|(outcomes, _)| outcomes).unwrap_or_default()
    }
}

/// Splits a sentence into the words the other models expect.
#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct MaxentTokenizer {
    pub(crate) model: Model,
}

impl MaxentTokenizer {
    fn add_char_features(key: &str, char: char, features: &mut Vec<u64>) {
        let mut buffer = [0; 4];
        features.push(hash(&[key, "=", char.encode_utf8(&mut buffer)]));

        let kinds: &[&str] = if char.is_alphabetic() {
            if char.is_uppercase() {
                &["_alpha", "_caps"]
            } else {
                &["_alpha"]
            }
        } else {
            match char {
                '0'..='9' => &["_num"],
                '.' | '?' | '!' => &["_eos"],
                '`' | '"' | '\'' => &["_quote"],
                '[' | '{' | '(' => &["_lp"],
                ']' | '}' | ')' => &["_rp"],
                _ if char.is_whitespace() => &["_ws"],
                _ => &[],
            }
        };
        features.extend(kinds.iter().map(|kind| hash(&[key, kind])));
    }

    /// The features which tell whether to split `word` at the byte `position`.
    pub(crate) fn features(word: &str, position: usize) -> Vec<u64> {
        let (prefix, suffix) = word.split_at(position);
        let mut before = prefix.char_indices().rev();
        let mut after = suffix.char_indices();
        let mut features = vec![hash(&["p=", prefix]), hash(&["s=", suffix])];

        let (previous_start, previous) = before.next().unwrap();
        Self::add_char_features("p1", previous, &mut features);
        if let Some((start, char)) = before.next() {
            Self::add_char_features("p2", char, &mut features);
            features.push(hash(&["p21=", &prefix[start..]]));
        } else {
            features.push(hash(&["p2=bok"]));
        }
        let (_, next) = after.next().unwrap();
        features.push(hash(&["p1f1=", &word[previous_start..position + next.len_utf8()]]));

        Self::add_char_features("f1", next, &mut features);
        if let Some((start, char)) = after.next() {
            Self::add_char_features("f2", char, &mut features);
            features.push(hash(&["f12=", &suffix[..start + char.len_utf8()]]));
        } else {
            features.push(hash(&["f2=bok"]));
        }

        if word.starts_with('&') && word.ends_with(';') {
            features.push(hash(&["cc"])); // character code
        }
        features
    }

    pub(crate) fn tokenize<'t>(&self, text: &'t str) -> Vec<&'t str> {
        let mut tokens = Vec::new();
        for word in text.split_whitespace() {
            if word.chars().all(|char| char.is_ascii_alphanumeric()) {
                tokens.push(word);
                continue;
            }
            let mut start = 0;
            for (position, _) in word.char_indices().skip(1) {
                let mut sums = vec![0.; self.model.outcome_labels.len()];
                self.model.add(&Self::features(word, position), &mut sums);
                let is_split = |(index, sum): (usize, &f32)| {
                    self.model.outcome_labels[index] == "T" && sums.iter().all(|other| other <= sum)
                };
                if sums.iter().enumerate().any(is_split) {
                    tokens.push(&word[start..position]);
                    start = position;
                }
            }
            tokens.push(&word[start..]);
        }
        tokens
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct MaxentPosTagger {
    pub(crate) model: Model,
    /// the possible tags of known words
    pub(crate) dictionary: Table,
}

impl MaxentPosTagger {
    pub(crate) fn features(tokens: &[&str], i: usize) -> Vec<u64> {
        let token = tokens[i];
        let mut features = vec![hash(&["default"]), hash(&["w=", token])];

        let starts: Vec<usize> = token.char_indices().map(|(start, _)| start).collect();
        for length in 1..=4 {
            let suffix_start = starts[starts.len().saturating_sub(length)];
            features.push(hash(&["suf=", &token[suffix_start..]]));
            let prefix_end = starts.get(length).copied().unwrap_or_else(|| token.len());
            features.push(hash(&["pre=", &token[..prefix_end]]));
        }

        if token.contains('-') {
            features.push(hash(&["h"]));
        }
        if token.chars().any(|char| char.is_ascii_uppercase()) {
            features.push(hash(&["c"]));
        }
        if token.chars().any(|char| char.is_ascii_digit()) {
            features.push(hash(&["d"]));
        }

        if i >= 1 {
            features.push(hash(&["p=", tokens[i - 1]]));
            features.push(hash(&["pp=", if i >= 2 { tokens[i - 2] } else { "*SB*" }]));
        } else {
            features.push(hash(&["p=*SB*"]));
        }
        if i + 1 < tokens.len() {
            features.push(hash(&["n=", tokens[i + 1]]));
            features.push(hash(&["nn=", tokens.get(i + 2).copied().unwrap_or("*SE*")]));
        } else {
            features.push(hash(&["n=*SE*"]));
        }
        features
    }

    pub(crate) fn history_features(previous: Option<&str>, before_previous: Option<&str>) -> Vec<u64> {
        match (previous, before_previous) {
            (Some(previous), Some(before)) => vec![hash(&["t=", previous]), hash(&["t2=", before, ",", previous])],
            (Some(previous), None) => vec![hash(&["t=", previous])],
            _ => Vec::new(),
        }
    }

    /// The indices of the tags in the labels of the model.
    pub(crate) fn tag(&self, tokens: &[&str]) -> Vec<u8> {
        let allowed: Vec<Option<&[u8]>> = tokens
            .iter()
            .map(|token| self.dictionary.get(hash(&[token])))
            .collect();
        self.model.best_sequence(
            tokens.len(),
            3,
            |i| Self::features(tokens, i),
            |_, previous, before_previous| Self::history_features(previous, before_previous),
            |i, _, tag| allowed[i].map_or(true, |tags| tags.contains(&tag)),
        )
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct MaxentChunker {
    pub(crate) model: Model,
}

impl MaxentChunker {
    /// The words (w) and tags (t) around a word: `[w_2, w_1, w0, w1, w2]` and `[t_2, t_1, t0, t1, t2]`, with their names.
    fn surroundings(input: &[(&str, &str)], i: usize) -> ([String; 5], [String; 5]) {
        let text = |offset: usize, name: &str, get: fn(&(&str, &str)) -> String| match (i + offset).checked_sub(2) {
            None => format!("{}=bos", name),
            Some(position) => format!("{}={}", name, input.get(position).map_or_else(|| "eos".to_string(), get)),
        };
        let word = |offset, name| text(offset, name, |(word, _)| word.to_string());
        let tag = |offset, name| text(offset, name, |(_, tag)| tag.to_string());
        (
            [word(0, "w_2"), word(1, "w_1"), word(2, "w0"), word(3, "w1"), word(4, "w2")],
            [tag(0, "t_2"), tag(1, "t_1"), tag(2, "t0"), tag(3, "t1"), tag(4, "t2")],
        )
    }

    pub(crate) fn features(input: &[(&str, &str)], i: usize) -> Vec<u64> {
        let (words, tags) = Self::surroundings(input, i);
        let [w_2, w_1, w0, w1, w2] = &words;
        let [t_2, t_1, t0, t1, t2] = &tags;
        vec![
            hash(&[w_2]),
            hash(&[w_1]),
            hash(&[w0]),
            hash(&[w1]),
            hash(&[w2]),
            hash(&[w_1, w0]),
            hash(&[w0, w1]),
            hash(&[t_2]),
            hash(&[t_1]),
            hash(&[t0]),
            hash(&[t1]),
            hash(&[t2]),
            hash(&[t_2, t_1]),
            hash(&[t_1, t0]),
            hash(&[t0, t1]),
            hash(&[t1, t2]),
            hash(&[t_2, t_1, t0]),
            hash(&[t_1, t0, t1]),
            hash(&[t0, t1, t2]),
        ]
    }

    pub(crate) fn history_features(
        input: &[(&str, &str)],
        i: usize,
        previous: Option<&str>,
        before_previous: Option<&str>,
    ) -> Vec<u64> {
        let (words, tags) = Self::surroundings(input, i);
        let [w_2, w_1, w0, w1, w2] = &words;
        let [t_2, t_1, t0, t1, t2] = &tags;
        // OpenNLP has no "=" here
        let p_2 = &before_previous.map_or("p_2=bos".to_string(), |chunk| format!("p_2{}", chunk));
        let p_1 = &format!("p_1={}", previous.unwrap_or("bos"));
        vec![
            hash(&[p_2]),
            hash(&[p_1]),
            hash(&[p_2, p_1]),
            hash(&[p_1, t_2]),
            hash(&[p_1, t_1]),
            hash(&[p_1, t0]),
            hash(&[p_1, t1]),
            hash(&[p_1, t2]),
            hash(&[p_1, t_2, t_1]),
            hash(&[p_1, t_1, t0]),
            hash(&[p_1, t0, t1]),
            hash(&[p_1, t1, t2]),
            hash(&[p_1, t_2, t_1, t0]),
            hash(&[p_1, t_1, t0, t1]),
            hash(&[p_1, t0, t1, t2]),
            hash(&[p_1, w_2]),
            hash(&[p_1, w_1]),
            hash(&[p_1, w0]),
            hash(&[p_1, w1]),
            hash(&[p_1, w2]),
            hash(&[p_1, w_1, w0]),
            hash(&[p_1, w0, w1]),
        ]
    }

    /// A phrase can only be continued after one of its words.
    pub(crate) fn is_valid(previous: Option<&str>, chunk: &str) -> bool {
        match chunk.strip_prefix("I-") {
            Some(phrase) => previous.map_or(false, |previous| previous.get(2..) == Some(phrase)),
            None => true,
        }
    }

    pub(crate) fn chunk(&self, input: &[(&str, &str)]) -> Vec<&str> {
        let labels = &self.model.outcome_labels;
        let chunks = self.model.best_sequence(
            input.len(),
            10,
            |i| Self::features(input, i),
            |i, previous, before_previous| Self::history_features(input, i, previous, before_previous),
            |_, previous, chunk| Self::is_valid(previous, &labels[chunk as usize]),
        );
        chunks.into_iter().map(|chunk| labels[chunk as usize].as_str()).collect()
    }
}

/// Finds noun phrases, verb phrases etc. through maximum entropy models. Noun phrases also get their grammatical number
/// (singular or plural) from the part-of-speech tags of the words.
#[derive(Serialize, Deserialize, Clone)]
pub struct Chunker {
    pub(crate) token_model: MaxentTokenizer,
    pub(crate) pos_model: MaxentPosTagger,
    pub(crate) chunk_model: MaxentChunker,
}

impl Chunker {
    /// Populates the `.chunks` field of the passed tokens by predicting with the maximum entropy model.
    pub fn apply(&self, sentence: &mut IncompleteSentence) {
        let text = sentence.text().to_string();
        // the models only know the straight apostrophe, the replacement keeps the number of characters
        let clean_text = text.replace('’', "'");
        let words = self.token_model.tokenize(&clean_text);
        let tag_labels = &self.pos_model.model.outcome_labels;
        let tags = self.pos_model.tag(&words);
        let input: Vec<(&str, &str)> =
            words.iter().zip(&tags).map(|(word, tag)| (*word, tag_labels[*tag as usize].as_str())).collect();
        let chunks = self.chunk_model.chunk(&input);

        // only tokens with exactly the same position as a word of the models get chunks
        let mut token_indices: HashMap<(usize, usize), usize> = HashMap::new();
        for (index, token) in sentence.iter().enumerate() {
            let span = token.span().char();
            token_indices.insert((span.start, span.end), index);
        }
        let (mut byte, mut char) = (0, 0);
        let token_of_word: Vec<Option<usize>> = words
            .iter()
            .map(|word| {
                let start = word.as_ptr() as usize - clean_text.as_ptr() as usize;
                char += clean_text[byte..start].chars().count();
                byte = start;
                token_indices.get(&(char, char + word.chars().count())).copied()
            })
            .collect();
        let is_plural: Vec<bool> = token_of_word
            .iter()
            .map(|index| {
                index.and_then(|index| sentence.iter().nth(index)).map_or(false, |token| {
                    token.word().tags().iter().any(|tag| tag.pos().as_str() == "NNS")
                })
            })
            .collect();

        let assigned = with_number(&chunks, &is_plural);
        let mut tokens: Vec<_> = sentence.iter_mut().collect();
        for (chunks, index) in assigned.into_iter().zip(token_of_word) {
            if let Some(index) = index {
                *tokens[index].chunks_mut() = chunks;
            }
        }
    }
}

/// Port of `EnglishChunkFilter`: adds the number to noun phrases and marks their ends.
fn with_number(chunks: &[&str], is_plural: &[bool]) -> Vec<Vec<String>> {
    let is_end = |i: usize| chunks.get(i + 1) != Some(&"I-NP");
    // also looks at directly following noun phrases
    let has_plural = |start: usize| {
        (start..chunks.len()).take_while(|i| chunks[*i] == "B-NP" || chunks[*i] == "I-NP").any(|i| is_plural[i])
    };
    let mut number = None;
    (0..chunks.len())
        .map(|i| {
            let mut result = Vec::new();
            if chunks[i] == "B-NP" {
                let end = (i..chunks.len()).find(|end| is_end(*end)).unwrap_or(i);
                let current = if has_plural(i) && has_plural(end) { "plural" } else { "singular" };
                result.push(format!("B-NP-{}", current));
                number = Some(current);
            }
            if let Some(current) = number {
                if is_end(i) {
                    result.push(format!("E-NP-{}", current));
                    number = None;
                } else if chunks[i] == "I-NP" {
                    result.push(format!("I-NP-{}", current));
                }
            }
            if result.is_empty() {
                result.push(chunks[i].to_string());
            }
            result
        })
        .collect()
}
