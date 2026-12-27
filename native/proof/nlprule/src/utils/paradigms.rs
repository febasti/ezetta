//! Inflected forms of many words with the same endings, stored as stems and affixes.

use serde::{Deserialize, Serialize};
use std::cmp::Ordering;

/// The longest prefix and suffix of a stem, in characters
const MAX_PREFIX: usize = 2;
const MAX_SUFFIX: usize = 6;

const STEM_START: char = '\t';
const LEMMA_END: char = '\n';

/// The part which is stored. The search needs an index, which is created when it is loaded.
#[derive(Clone, Default, Debug, Serialize, Deserialize)]
struct Data {
    /// A line for each lemma, in ascending order, with the lemma and its stems
    words: String,
    /// The class of each stem, in the order of `words`
    stem_classes: Vec<u16>,
    /// Pairs of prefix and suffix, in ascending order
    affixes: Vec<(String, String)>,
    /// The affixes of a stem in ascending order, each with the number of its tags
    classes: Vec<Vec<(u16, u16)>>,
    tag_sets: Vec<Vec<u16>>,
}

#[derive(Clone, Copy, Debug)]
struct Stem {
    /// Start of the stem and of its line in the text
    start: u32,
    lemma: u32,
    class: u16,
}

/// Words with their lemmas and tags, which can be used in both directions. The forms of a lemma consist of a few stems and
/// affixes, and many stems have the same affixes with the same tags (they are in the same class). This takes much less
/// space than a list of all forms if there are many of them, as in Arabic.
#[derive(Clone, Default, Debug, Serialize, Deserialize)]
#[serde(from = "Data", into = "Data")]
pub(crate) struct Paradigms {
    data: Data,
    /// In the order of `data.words`
    stems: Vec<Stem>,
    /// The indices of the stems, in ascending order of their text
    sorted_stems: Vec<u32>,
}

impl From<Paradigms> for Data {
    fn from(paradigms: Paradigms) -> Data {
        paradigms.data
    }
}

impl From<Data> for Paradigms {
    fn from(data: Data) -> Self {
        let mut stems = Vec::with_capacity(data.stem_classes.len());
        let mut lemma = 0;
        for (index, separator) in data.words.match_indices(|char| char == STEM_START || char == LEMMA_END) {
            let start = (index + separator.len()) as u32;
            if separator.starts_with(LEMMA_END) {
                lemma = start;
            } else {
                stems.push(Stem {
                    start,
                    lemma,
                    class: data.stem_classes[stems.len()],
                });
            }
        }
        let mut sorted_stems: Vec<(&str, u32)> = (0..).zip(&stems).map(|(i, stem)| (data.word_at(stem.start), i)).collect();
        sorted_stems.sort_unstable();
        let sorted_stems = sorted_stems.into_iter().map(|(_, index)| index).collect();
        Paradigms { data, stems, sorted_stems }
    }
}

impl Data {
    /// The lemma or stem which starts at this position
    fn word_at(&self, start: u32) -> &str {
        let rest = &self.words[start as usize..];
        let end = rest.bytes().position(|byte| byte == STEM_START as u8 || byte == LEMMA_END as u8);
        &rest[..end.unwrap_or(rest.len())]
    }

    /// The tags which the stems of a class have with these affixes
    fn tags(&self, class: u16, affixes: u16) -> &[u16] {
        let class = &self.classes[class as usize];
        match class.binary_search_by_key(&affixes, |(affixes, _)| *affixes) {
            Ok(index) => &self.tag_sets[class[index].1 as usize],
            Err(_) => &[],
        }
    }
}

/// The items which are equal, in a sorted list
fn equal_range<T>(items: &[T], compare: impl Fn(&T) -> Ordering) -> &[T] {
    let start = items.partition_point(|item| compare(item) == Ordering::Less);
    let count = items[start..].partition_point(|item| compare(item) == Ordering::Equal);
    &items[start..start + count]
}

/// Calls the function with each prefix, stem and suffix a word can consist of.
fn for_each_split<'t>(word: &'t str, mut visit: impl FnMut(&'t str, &'t str, &'t str)) {
    for (start, _) in word.char_indices().take(MAX_PREFIX + 1) {
        let (prefix, rest) = word.split_at(start);
        visit(prefix, rest, "");
        for (end, _) in rest.char_indices().rev().take(MAX_SUFFIX).take_while(|(end, _)| *end > 0) {
            visit(prefix, &rest[..end], &rest[end..]);
        }
    }
}

/// How a dictionary with common ends stores a lemma: the number of bytes to remove from the word, and what to append.
/// The readings of a word are in the order of these.
fn lemma_order<'t>(word: &str, lemma: &'t str) -> (usize, &'t [u8]) {
    let common = word.bytes().zip(lemma.bytes()).take_while(|(byte, other)| byte == other).count();
    (word.len() - common, &lemma.as_bytes()[common..])
}

impl Paradigms {
    /// The lemmas of a word and its tags
    pub fn lemmas(&self, word: &str) -> Vec<(String, u16)> {
        let mut found: Vec<(&str, u16)> = Vec::new();
        for_each_split(word, |prefix, stem, suffix| {
            let affixes = self.data.affixes.binary_search_by(|(other_prefix, other_suffix)| {
                (other_prefix.as_str(), other_suffix.as_str()).cmp(&(prefix, suffix))
            });
            if let Ok(affixes) = affixes {
                let stem_at = |index: &u32| self.stems[*index as usize];
                for index in equal_range(&self.sorted_stems, |index| {
                    self.data.word_at(stem_at(index).start).cmp(stem)
                }) {
                    let stem = stem_at(index);
                    let tags = self.data.tags(stem.class, affixes as u16);
                    found.extend(tags.iter().map(|tag| (self.data.word_at(stem.lemma), *tag)));
                }
            }
        });
        found.sort_by_key(|(lemma, tag)| (lemma_order(word, lemma), *tag));
        found.into_iter().map(|(lemma, tag)| (lemma.to_string(), tag)).collect()
    }

    /// The forms of a lemma and their tags, in the order of the tags
    pub fn forms(&self, lemma: &str) -> Vec<(String, u16)> {
        let mut forms = Vec::new();
        for stem in equal_range(&self.stems, |stem| self.data.word_at(stem.lemma).cmp(lemma)) {
            let text = self.data.word_at(stem.start);
            for (affixes, tags) in &self.data.classes[stem.class as usize] {
                let (prefix, suffix) = &self.data.affixes[*affixes as usize];
                let form = [prefix, text, suffix].concat();
                forms.extend(self.data.tag_sets[*tags as usize].iter().map(|tag| (form.clone(), *tag)));
            }
        }
        forms.sort_unstable_by(|(form, tag), (other_form, other_tag)| (tag, form).cmp(&(other_tag, other_form)));
        forms
    }
}

#[cfg(any(feature = "compile", test))]
mod build {
    use super::*;
    use crate::utils::automaton::build::FastHashMap;
    use rayon::prelude::*;
    use std::{cmp::Reverse, collections::BTreeMap, convert::TryFrom, hash::Hash};

    /// The shortest stem, in characters, if a form is not shorter
    const MIN_STEM: usize = 2;

    type AffixTags<'t> = Vec<((&'t str, &'t str), Vec<u16>)>;

    /// Finds stems for the forms of a lemma: always the one which is in the most of the remaining forms, and the longest
    /// of these.
    fn split_forms<'t>(forms: &BTreeMap<&'t str, Vec<u16>>) -> Vec<(&'t str, AffixTags<'t>)> {
        let mut rest: Vec<&str> = forms.keys().copied().collect();
        let mut stems = Vec::new();
        while !rest.is_empty() {
            let mut counts: FastHashMap<&str, usize> = Default::default();
            for form in &rest {
                let mut candidates = vec![*form];
                for_each_split(form, |_, stem, _| {
                    if stem.chars().count() >= MIN_STEM && !candidates.contains(&stem) {
                        candidates.push(stem);
                    }
                });
                for candidate in candidates {
                    *counts.entry(candidate).or_default() += 1;
                }
            }
            let best = counts.into_iter().max_by_key(|(stem, count)| (*count, stem.chars().count(), *stem));
            let best = best.map_or(rest[0], |(stem, _)| stem);
            let mut affixes = AffixTags::new();
            rest.retain(|form| {
                let mut split = Some(("", "")).filter(|_| *form == best);
                for_each_split(form, |prefix, stem, suffix| {
                    if stem == best && split.is_none() {
                        split = Some((prefix, suffix));
                    }
                });
                affixes.extend(split.map(|split| (split, forms[form].clone())));
                split.is_none()
            });
            affixes.sort_unstable();
            stems.push((best, affixes));
        }
        stems
    }

    /// Gives small numbers to frequent items.
    fn number<T: Hash + Eq + Ord + Clone>(items: impl Iterator<Item = T>) -> (Vec<T>, FastHashMap<T, u16>) {
        let mut counts: FastHashMap<T, usize> = Default::default();
        for item in items {
            *counts.entry(item).or_default() += 1;
        }
        let mut order: Vec<(T, usize)> = counts.into_iter().collect();
        order.sort_unstable_by(|(item, count), (other, other_count)| (Reverse(count), item).cmp(&(Reverse(other_count), other)));
        let items: Vec<T> = order.into_iter().map(|(item, _)| item).collect();
        let ids = items.iter().enumerate().map(|(i, item)| (item.clone(), to_id(i))).collect();
        (items, ids)
    }

    fn to_id(index: usize) -> u16 {
        u16::try_from(index).expect("there are less than 65536 classes, affixes and sets of tags")
    }

    impl Paradigms {
        /// Builds the paradigms from lemmas with one of their forms and its tag, in any order.
        pub fn new<'t>(entries: impl Iterator<Item = (&'t str, &'t str, u16)>) -> Self {
            let mut lemmas: BTreeMap<&str, BTreeMap<&str, Vec<u16>>> = BTreeMap::new();
            for (lemma, form, tag) in entries {
                lemmas.entry(lemma).or_default().entry(form).or_default().push(tag);
            }
            for tags in lemmas.values_mut().flat_map(|forms| forms.values_mut()) {
                tags.sort_unstable();
                tags.dedup();
            }
            let lemmas: Vec<_> = lemmas.into_iter().collect();
            let lemmas: Vec<_> = lemmas.par_iter().map(|(lemma, forms)| (*lemma, split_forms(forms))).collect();

            let stems = || lemmas.iter().flat_map(|(_, stems)| stems);
            let mut affixes: Vec<(&str, &str)> = stems().flat_map(|(_, affixes)| affixes).map(|(split, _)| *split).collect();
            affixes.sort_unstable();
            affixes.dedup();
            let (tag_sets, tag_set_ids) = number(stems().flat_map(|(_, affixes)| affixes).map(|(_, tags)| tags));
            let (classes, class_ids) = number(stems().map(|(_, affixes)| affixes));

            let mut words = String::new();
            for (lemma, stems) in &lemmas {
                words += lemma;
                for (stem, _) in stems {
                    words.push(STEM_START);
                    words += stem;
                }
                words.push(LEMMA_END);
            }
            let to_class = |class: &&AffixTags| {
                let split = |split: &(&str, &str)| to_id(affixes.binary_search(split).expect("all affixes are listed"));
                class.iter().map(|(affixes, tags)| (split(affixes), tag_set_ids[tags])).collect()
            };
            let data = Data {
                stem_classes: stems().map(|(_, affixes)| class_ids[affixes]).collect(),
                classes: classes.iter().map(to_class).collect(),
                affixes: affixes.iter().map(|(prefix, suffix)| (prefix.to_string(), suffix.to_string())).collect(),
                tag_sets: tag_sets.into_iter().cloned().collect(),
                words,
            };
            log::info!(
                "{} lemmas with {} stems in {} classes with {} pairs of affixes and {} sets of tags",
                lemmas.len(),
                data.stem_classes.len(),
                data.classes.len(),
                data.affixes.len(),
                data.tag_sets.len()
            );
            data.into()
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn both_directions() {
            let entries = [
                ("كَتَبَ", "كتب", 1),
                ("كَتَبَ", "كتبت", 2),
                ("كَتَبَ", "يكتبون", 3),
                ("قَتَلَ", "قتل", 1),
                ("قَتَلَ", "قتلت", 2),
                ("قَتَلَ", "يقتلون", 3),
                ("قَالَ", "قلت", 2),
                ("قَالَ", "قال", 1),
                ("كتب", "كتب", 4),
                ("كتب", "كتب", 5),
            ];
            let paradigms = Paradigms::new(entries.iter().copied());
            assert_eq!(paradigms.data.classes.len(), 4);
            let bytes = bincode::serialize(&paradigms).unwrap();
            let paradigms: Paradigms = bincode::deserialize(&bytes).unwrap();
            for (lemma, form, tag) in &entries {
                assert!(paradigms.lemmas(form).contains(&(lemma.to_string(), *tag)));
                assert!(paradigms.forms(lemma).contains(&(form.to_string(), *tag)));
            }
            let lemmas = paradigms.lemmas("كتب");
            let lemmas: Vec<_> = lemmas.iter().map(|(lemma, tag)| (lemma.as_str(), *tag)).collect();
            assert_eq!(lemmas, [("كتب", 4), ("كتب", 5), ("كَتَبَ", 1)]);
            assert!(paradigms.lemmas("كتبون").is_empty() && paradigms.lemmas("").is_empty());
            assert_eq!(paradigms.forms("قَالَ"), [("قال".to_string(), 1), ("قلت".to_string(), 2)]);
        }
    }
}
