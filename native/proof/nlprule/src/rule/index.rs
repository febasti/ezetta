//! An index to find the rules which can match a sentence. There are thousands of rules, but most of them need a
//! certain word.

use super::engine::composition::{Atom, Composition, Matcher};
use super::engine::Engine;
use super::MatchSentence;
use crate::types::DefaultHasher;
use crate::utils::codec::{BitMask, Shared};
use crate::utils::finite_regex::matching_texts;
use std::hash::Hasher;

/// What must be in a sentence so that a part of a pattern can match
enum Requirement {
    /// One of these words, in lowercase
    Words(Vec<String>),
    /// A word with one of these lemmas, in lowercase
    Lemmas(Vec<String>),
    /// A word with one of these tags
    Tags(Vec<Shared<BitMask>>),
}

impl Requirement {
    /// How many alternatives there are. Fewer are better.
    fn cost(&self) -> usize {
        match self {
            Requirement::Words(words) => words.len(),
            // there are many readings
            Requirement::Lemmas(lemmas) => lemmas.len() * 4,
            Requirement::Tags(_) => usize::MAX,
        }
    }
}

/// Finds the rules which can match a sentence.
#[derive(Default, Debug, Clone)]
pub(crate) struct RuleIndex {
    /// Hash of a word and a rule which needs it, sorted
    words: Vec<(u64, u32)>,
    lemmas: Vec<(u64, u32)>,
    /// Rules which need a tag of each mask
    tags: Vec<(Vec<Shared<BitMask>>, u32)>,
    always: Vec<u32>,
}

impl RuleIndex {
    /// Creates the index. If the rules change the readings of the words, only the text of the words can be used.
    pub fn new<'a>(engines: impl Iterator<Item = &'a Engine>, only_words: bool) -> Self {
        let mut index = RuleIndex::default();
        for (rule, engine) in engines.enumerate() {
            let rule = rule as u32;
            let requirement = match engine {
                Engine::Token(engine) => requirement(&engine.composition, only_words),
                Engine::Text(..) => None,
            };
            match requirement {
                Some(Requirement::Words(words)) => {
                    index.words.extend(words.iter().map(|word| (hash(word), rule)))
                }
                Some(Requirement::Lemmas(lemmas)) => {
                    index.lemmas.extend(lemmas.iter().map(|lemma| (hash(lemma), rule)))
                }
                Some(Requirement::Tags(masks)) => index.tags.push((masks, rule)),
                None => index.always.push(rule),
            }
        }
        index.words.sort_unstable();
        index.lemmas.sort_unstable();
        index
    }

    /// The positions of all rules which can match, in ascending order.
    pub fn candidates(&self, sentence: &MatchSentence) -> Vec<u32> {
        let mut rules = self.always.clone();
        let mut tags: Vec<usize> = Vec::new();
        for token in sentence.iter() {
            find(&self.words, &normalize(token.word().as_str()), &mut rules);
            for reading in token.word().tags() {
                if !self.lemmas.is_empty() {
                    find(&self.lemmas, &normalize(reading.lemma().as_str()), &mut rules);
                }
                tags.push(reading.pos().id().value() as usize);
            }
        }
        tags.sort_unstable();
        tags.dedup();
        for (masks, rule) in &self.tags {
            if masks.iter().all(|mask| tags.iter().any(|tag| mask.get(*tag))) {
                rules.push(*rule);
            }
        }
        rules.sort_unstable();
        rules.dedup();
        rules
    }
}

/// Matchers treat both apostrophes the same.
fn normalize(text: &str) -> String {
    text.to_lowercase().replace('\u{2019}', "'")
}

fn hash(normalized: &str) -> u64 {
    let mut hasher = DefaultHasher::default();
    hasher.write(normalized.as_bytes());
    hasher.finish()
}

fn find(entries: &[(u64, u32)], text: &str, rules: &mut Vec<u32>) {
    let hash = hash(text);
    let start = entries.partition_point(|(other, _)| *other < hash);
    let matching = entries[start..].iter().take_while(|(other, _)| *other == hash);
    rules.extend(matching.map(|(_, rule)| *rule));
}

fn requirement(composition: &Composition, only_words: bool) -> Option<Requirement> {
    let mut best: Option<Requirement> = None;
    let mut all_masks = Vec::new();
    for part in composition.parts.iter().filter(|part| part.quantifier.min > 0) {
        match atom_requirement(&part.atom, only_words) {
            Some(Requirement::Tags(masks)) => all_masks.extend(masks),
            Some(requirement) => {
                if best.as_ref().map_or(true, |best| requirement.cost() < best.cost()) {
                    best = Some(requirement);
                }
            }
            None => {}
        }
    }
    best.or_else(|| Some(Requirement::Tags(all_masks)).filter(|masks| !matches!(masks, Requirement::Tags(masks) if masks.is_empty())))
}

fn atom_requirement(atom: &Atom, only_words: bool) -> Option<Requirement> {
    match atom {
        Atom::TextAtom(atom) => texts(&atom.matcher.matcher).map(Requirement::Words),
        Atom::WordDataAtom(atom) if !only_words => {
            let matcher = &atom.matcher;
            let lemmas = matcher.inflect_matcher.as_ref().and_then(|lemma| texts(&lemma.matcher));
            lemmas.map(Requirement::Lemmas).or_else(|| {
                let mask = matcher.pos_matcher.as_ref()?.mask.clone();
                Some(Requirement::Tags(vec![mask]))
            })
        }
        Atom::AndAtom(and) => and
            .atoms
            .iter()
            .filter_map(|atom| atom_requirement(atom, only_words))
            .min_by_key(|requirement| requirement.cost()),
        Atom::OrAtom(or) => {
            let mut all = Vec::new();
            for atom in &or.atoms {
                match atom_requirement(atom, only_words)? {
                    Requirement::Words(words) => all.extend(words),
                    _ => return None,
                }
            }
            Some(Requirement::Words(all)).filter(|_| !or.atoms.is_empty())
        }
        _ => None,
    }
}

/// The texts which can match, if there are only few.
fn texts(matcher: &Matcher) -> Option<Vec<String>> {
    if matcher.negate {
        return None;
    }
    let texts = match &matcher.matcher {
        either::Left(either::Left(text)) => vec![text.clone()],
        either::Left(either::Right(_)) => return None,
        either::Right(regex) => matching_texts(regex.as_str())?,
    };
    if texts.iter().any(|text| text.is_empty()) {
        return None;
    }
    Some(texts.iter().map(|text| normalize(text)).collect())
}
