//! Trains a small chunker which gives the same results as the large models of OpenNLP on ordinary text.
//!
//! The large models have hundreds of thousands of small weights, none of which can be left out on its own. The small ones
//! have the same kinds of features, but are trained on the output of the large ones, with a penalty for each weight
//! (L1 regularization), so that most features are not needed at all.

use rayon::prelude::*;
use std::collections::HashMap;

use crate::tokenizer::chunk::{hash, key, Chunker, MaxentChunker, MaxentPosTagger, MaxentTokenizer, Model, Table};

/// How small the models get.
#[derive(Debug, Clone)]
pub struct Options {
    /// The penalties for the weights of the models for words, parts of speech and chunks.
    pub penalties: [f32; 3],
    /// Features which are less frequent are ignored.
    pub minimum_count: u32,
    /// Words which are less frequent are not added to the dictionary of the part-of-speech tagger.
    pub minimum_word_count: u32,
    /// How often the training goes through the text.
    pub rounds: usize,
}

/// Decisions of the large models.
#[derive(Default)]
struct Examples {
    /// the numbers of the features of all decisions
    features: Vec<u32>,
    /// for each decision the end of its features
    ends: Vec<usize>,
    outcomes: Vec<u8>,
    /// the outcomes which were possible, as bits
    valid: Vec<u64>,
}

/// The features of a decision, its outcome and the possible outcomes.
type Decision = (Vec<u64>, u8, u64);

/// Numbers the features which occur often enough. Returns their hashes.
fn collect(decisions: &[Vec<Decision>], minimum_count: u32) -> (Examples, Vec<u64>) {
    let mut counts: HashMap<u32, (u32, u64)> = HashMap::new();
    for feature in decisions.iter().flatten().flat_map(|(features, _, _)| features) {
        counts.entry(key(*feature)).or_insert((0, *feature)).0 += 1;
    }
    let mut hashes: Vec<u64> =
        counts.values().filter(|(count, _)| *count >= minimum_count).map(|(_, feature)| *feature).collect();
    hashes.sort_unstable();
    let numbers: HashMap<u32, u32> =
        hashes.iter().enumerate().map(|(number, feature)| (key(*feature), number as u32)).collect();

    let mut examples = Examples::default();
    for (features, outcome, valid) in decisions.iter().flatten() {
        examples.features.extend(features.iter().filter_map(|feature| numbers.get(&key(*feature))));
        examples.ends.push(examples.features.len());
        examples.outcomes.push(*outcome);
        examples.valid.push(*valid);
    }
    (examples, hashes)
}

/// Follow-the-regularized-leader (McMahan et al. 2013), which gives sparse weights.
struct Trainer {
    outcome_count: usize,
    penalty: f32,
    /// for each feature and outcome the sum of the gradients and of their squares
    state: Vec<(f32, f32)>,
    /// the weights which may be used
    allowed: Option<Vec<bool>>,
}

impl Trainer {
    const RATE: f32 = 0.15;

    fn weight(&self, index: usize) -> f32 {
        let (gradients, squares) = self.state[index];
        if gradients.abs() <= self.penalty || self.allowed.as_ref().map_or(false, |allowed| !allowed[index]) {
            return 0.;
        }
        (self.penalty * gradients.signum() - gradients) / ((1. + squares.sqrt()) / Self::RATE + 0.5)
    }

    fn train(&mut self, examples: &Examples, rounds: usize) {
        let mut sums = vec![0f32; self.outcome_count];
        for _ in 0..rounds {
            let mut start = 0;
            for (example, end) in examples.ends.iter().enumerate() {
                let features = &examples.features[start..*end];
                start = *end;
                let valid = examples.valid[example];
                if valid.count_ones() < 2 {
                    continue;
                }
                for (outcome, sum) in sums.iter_mut().enumerate() {
                    *sum = match valid >> outcome & 1 {
                        0 => f32::NEG_INFINITY,
                        _ => features
                            .iter()
                            .map(|feature| self.weight(*feature as usize * self.outcome_count + outcome))
                            .sum(),
                    };
                }
                Model::normalize(&mut sums);
                for (outcome, sum) in sums.iter().enumerate().filter(|(_, sum)| sum.is_finite()) {
                    let expected = if outcome == examples.outcomes[example] as usize { 1. } else { 0. };
                    let gradient = sum.exp() - expected;
                    if gradient.abs() < 1e-4 {
                        continue;
                    }
                    for feature in features {
                        let index = *feature as usize * self.outcome_count + outcome;
                        let weight = self.weight(index);
                        let (gradients, squares) = &mut self.state[index];
                        let new_squares = *squares + gradient * gradient;
                        *gradients += gradient - (new_squares.sqrt() - squares.sqrt()) / Self::RATE * weight;
                        *squares = new_squares;
                    }
                }
            }
        }
    }
}

fn train(decisions: &[Vec<Decision>], labels: &[String], penalty: f32, options: &Options) -> Model {
    let (examples, hashes) = collect(decisions, options.minimum_count);
    let outcome_count = labels.len();
    let new_state = || vec![(0., 0.); hashes.len() * outcome_count];
    let mut trainer = Trainer { outcome_count, penalty, state: new_state(), allowed: None };
    trainer.train(&examples, options.rounds);

    // the penalty also makes the useful weights smaller, so they are trained again without it
    let allowed: Vec<bool> = (0..trainer.state.len()).map(|index| trainer.weight(index) != 0.).collect();
    let mut trainer = Trainer { outcome_count, penalty: 0., state: new_state(), allowed: Some(allowed) };
    trainer.train(&examples, options.rounds);

    let features: Vec<_> = hashes
        .iter()
        .enumerate()
        .map(|(number, feature)| {
            let weights: Vec<_> = (0..outcome_count)
                .map(|outcome| (outcome as u8, trainer.weight(number * outcome_count + outcome)))
                .filter(|(_, weight)| weight.abs() > 0.02)
                .collect();
            (*feature, weights)
        })
        .filter(|(_, weights)| !weights.is_empty())
        .collect();
    println!(
        "{} decisions, {} of {} features, {} weights",
        examples.ends.len(),
        features.len(),
        hashes.len(),
        features.iter().map(|(_, weights)| weights.len()).sum::<usize>()
    );
    Model::new(labels.to_vec(), features, true)
}

/// The words, parts of speech and chunks of a sentence.
fn analyze<'t>(chunker: &Chunker, text: &'t str) -> (Vec<&'t str>, Vec<u8>, Vec<String>) {
    let words = chunker.token_model.tokenize(text);
    let tags = chunker.pos_model.tag(&words);
    let chunks = chunker.chunk_model.chunk(&with_labels(chunker, &words, &tags));
    let chunks = chunks.into_iter().map(str::to_string).collect();
    (words, tags, chunks)
}

fn with_labels<'t>(chunker: &'t Chunker, words: &[&'t str], tags: &[u8]) -> Vec<(&'t str, &'t str)> {
    let labels = &chunker.pos_model.model.outcome_labels;
    words.iter().zip(tags).map(|(word, tag)| (*word, labels[*tag as usize].as_str())).collect()
}

/// Trains a small version of `large` on sentences.
pub fn distill(large: &Chunker, sentences: &[String], options: &Options) -> Chunker {
    let analyzed: Vec<_> = sentences.par_iter().map(|sentence| analyze(large, sentence)).collect();

    let decisions: Vec<Vec<Decision>> = sentences
        .par_iter()
        .zip(&analyzed)
        .map(|(sentence, (words, _, _))| {
            let word_starts: Vec<usize> =
                words.iter().map(|word| word.as_ptr() as usize - sentence.as_ptr() as usize).collect();
            let mut decisions = Vec::new();
            for word in sentence.split_whitespace().filter(|word| !word.chars().all(|char| char.is_ascii_alphanumeric())) {
                let offset = word.as_ptr() as usize - sentence.as_ptr() as usize;
                for (position, _) in word.char_indices().skip(1) {
                    let is_split = word_starts.binary_search(&(offset + position)).is_ok();
                    let label = if is_split { "T" } else { "F" };
                    let outcome = large.token_model.model.outcome_labels.iter().position(|other| other == label);
                    decisions.push((MaxentTokenizer::features(word, position), outcome.unwrap() as u8, 0b11));
                }
            }
            decisions
        })
        .collect();
    let token_model = train(&decisions, &large.token_model.model.outcome_labels, options.penalties[0], options);
    drop(decisions);

    let mut word_counts: HashMap<&str, u32> = HashMap::new();
    for word in analyzed.iter().flat_map(|(words, _, _)| words) {
        *word_counts.entry(word).or_default() += 1;
    }
    let mut known_words: Vec<(u64, Vec<u8>)> = word_counts
        .iter()
        .filter(|(_, count)| **count >= options.minimum_word_count)
        .filter_map(|(word, _)| Some((hash(&[word]), large.pos_model.dictionary.get(hash(&[word]))?.to_vec())))
        .collect();
    known_words.sort();
    let (dictionary, _) = Table::new(&known_words);
    println!("{} words in the dictionary", known_words.len());

    let labels = &large.pos_model.model.outcome_labels;
    let label = |outcomes: &[u8], i: Option<usize>| i.map(|i| labels[outcomes[i] as usize].as_str());
    let decisions: Vec<Vec<Decision>> = analyzed
        .par_iter()
        .map(|(words, tags, _)| {
            (0..words.len())
                .map(|i| {
                    let mut features = MaxentPosTagger::features(words, i);
                    let history = (label(tags, i.checked_sub(1)), label(tags, i.checked_sub(2)));
                    features.extend(MaxentPosTagger::history_features(history.0, history.1));
                    let valid = match dictionary.get(hash(&[words[i]])) {
                        Some(tags) => tags.iter().fold(0, |valid, tag| valid | 1 << tag),
                        None => u64::MAX,
                    };
                    (features, tags[i], valid)
                })
                .collect()
        })
        .collect();
    let model = train(&decisions, labels, options.penalties[1], options);
    drop(decisions);

    let mut small = Chunker {
        token_model: MaxentTokenizer { model: token_model },
        pos_model: MaxentPosTagger { model, dictionary },
        chunk_model: large.chunk_model.clone(),
    };

    // the small chunker has to work with the results of the small tagger
    let labels = &large.chunk_model.model.outcome_labels;
    let decisions: Vec<Vec<Decision>> = analyzed
        .par_iter()
        .map(|(words, _, chunks)| {
            let tags = small.pos_model.tag(words);
            let input = with_labels(&small, words, &tags);
            (0..words.len())
                .map(|i| {
                    let chunk = |distance: usize| Some(chunks[i.checked_sub(distance)?].as_str());
                    let mut features = MaxentChunker::features(&input, i);
                    features.extend(MaxentChunker::history_features(&input, i, chunk(1), chunk(2)));
                    let valid = (0..labels.len())
                        .filter(|outcome| MaxentChunker::is_valid(chunk(1), &labels[*outcome]))
                        .fold(0, |valid, outcome| valid | 1 << outcome);
                    let outcome = labels.iter().position(|label| *label == chunks[i]).unwrap();
                    (features, outcome as u8, valid)
                })
                .collect()
        })
        .collect();
    let model = train(&decisions, labels, options.penalties[2], options);
    small.chunk_model = MaxentChunker { model };
    small
}

/// Which part of the words has the same tags and the same chunks, and which part of the sentences the same chunks.
pub fn agreement(first: &Chunker, second: &Chunker, sentences: &[String]) -> [f32; 3] {
    let counts: Vec<[usize; 5]> = sentences
        .par_iter()
        .map(|sentence| {
            let (words, tags, chunks) = analyze(first, sentence);
            let (other_words, other_tags, other_chunks) = analyze(second, sentence);
            let equal = |(first, second): &(&String, &String)| first == second;
            let is_same = words == other_words && chunks == other_chunks;
            if words != other_words {
                return [words.len(), 0, 0, 1, 0];
            }
            let same_tags = tags.iter().zip(&other_tags).filter(|(first, second)| first == second).count();
            [words.len(), same_tags, chunks.iter().zip(&other_chunks).filter(equal).count(), 1, is_same as usize]
        })
        .collect();
    let total = |index: usize| counts.iter().map(|counts| counts[index]).sum::<usize>() as f32;
    [total(1) / total(0), total(2) / total(0), total(4) / total(3)]
}
