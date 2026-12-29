//! The corrections of a word. A port of `HunspellImpl::suggest` and `SuggestMgr::suggest` of
//! [Hunspell](https://github.com/hunspell/hunspell) (LGPL 2.1 or later).

use super::{
    compounds::CompoundCheck,
    dictionary::{
        capitalize, has, lowercase, uncapitalize, upper, uppercase, Casing, Flag, HunspellDictionary, Info, Place,
        ONLY_UPPERCASE,
    },
};

pub(super) const MAX_SUGGESTIONS: usize = 15;
const MAX_CHAR_DISTANCE: usize = 4;
/// All combinations of related texts would be too slow for long words
const MAX_RELATED: usize = 2_000;

/// Which words the corrections can be
#[derive(Debug, Clone, Copy, PartialEq)]
enum Stage {
    Words,
    /// Compounds of two words
    Pairs,
    Compounds,
}

/// Finds corrections with one change
struct Search<'d> {
    dictionary: &'d HunspellDictionary,
    found: Vec<String>,
    stage: Stage,
    /// Whether one of the words can be a part of a compound
    has_compound: bool,
}

/// What [Search::collect] found
#[derive(Debug, Default, Clone, Copy)]
struct Quality {
    /// Frequent mistakes or two words
    is_good: bool,
    /// Whether other corrections are needed, too
    is_uncertain: bool,
}

impl Quality {
    fn add(&mut self, other: Quality) {
        self.is_good |= other.is_good;
        self.is_uncertain |= other.is_uncertain;
    }
}

impl<'d> Search<'d> {
    fn new(dictionary: &'d HunspellDictionary) -> Self {
        Search {
            dictionary,
            found: Vec::new(),
            stage: Stage::Words,
            has_compound: false,
        }
    }

    fn is_correct(&self, word: &str) -> bool {
        self.dictionary.is_suggestion(word, self.stage)
    }

    fn test(&mut self, candidate: String) {
        if self.found.len() >= MAX_SUGGESTIONS || self.found.contains(&candidate) || !self.is_correct(&candidate) {
            return;
        }
        let compound = self.dictionary.settings.compound;
        if self.stage == Stage::Words && compound != 0 {
            let homonyms = self.dictionary.homonyms(&candidate);
            self.has_compound |= homonyms.iter().any(|flags| has(flags, compound));
        }
        self.found.push(candidate);
    }

    fn test_chars(&mut self, candidate: &[char]) {
        self.test(candidate.iter().collect());
    }

    /// Adds the corrections of a word. With `is_test`, it stops after the first ones.
    fn collect(&mut self, word: &str, is_test: bool) -> Quality {
        let settings = &self.dictionary.settings;
        let chars: Vec<char> = word.chars().collect();
        let original_count = self.found.len();
        let mut quality = Quality::default();
        let mut is_certain = false;
        let steps: [fn(&mut Self, &str, &[char]); 11] = [
            Self::frequent_mistakes,
            Self::related_texts,
            Self::swapped_neighbours,
            Self::swapped_chars,
            Self::neighbouring_keys,
            Self::superfluous_chars,
            Self::missing_chars,
            Self::moved_chars,
            Self::wrong_chars,
            Self::doubled_pairs,
            |_, _, _| {},
        ];
        for stage in [Stage::Words, Stage::Pairs, Stage::Compounds] {
            self.stage = stage;
            let old_count = self.found.len();
            let max_count = match stage {
                Stage::Words => MAX_SUGGESTIONS,
                _ => MAX_SUGGESTIONS.min(old_count + settings.max_compound_suggestions),
            };
            self.test(uppercase(word));
            quality.is_good |= self.found.len() > old_count;
            for (i, step) in steps.iter().enumerate() {
                let count = self.found.len();
                if count < max_count {
                    step(self, word, &chars);
                }
                quality.is_good |= i == 0 && self.found.len() > count;
                if is_test && !self.found.is_empty() {
                    return quality;
                }
                is_certain |= i == 1 && stage == Stage::Words && self.found.len() > original_count;
            }
            if stage == Stage::Words || (!settings.never_splits && self.found.len() < max_count) {
                quality.is_good = self.two_words(&chars, quality.is_good);
            }
            is_certain |= stage == Stage::Pairs && (self.found.len() > old_count || self.has_compound);
            if is_test || is_certain {
                break;
            }
        }
        self.stage = Stage::Words;
        quality.is_uncertain = !is_certain && !self.found.is_empty();
        quality
    }

    /// `replchars`
    fn frequent_mistakes(&mut self, word: &str, _: &[char]) {
        if word.len() < 2 {
            return;
        }
        for (from, to, at_start, at_end) in &self.dictionary.replacements {
            // overlapping ones, too
            for (index, _) in word.char_indices().filter(|(index, _)| word[*index..].starts_with(from.as_str())) {
                let is_end = index + from.len() == word.len();
                if to.is_empty() || (*at_start && index > 0) || (*at_end && !is_end) {
                    continue;
                }
                let candidate = [&word[..index], to, &word[index + from.len()..]].concat();
                self.test(candidate.clone());
                let mut start = 0;
                for (space, _) in candidate.match_indices(' ') {
                    if self.dictionary.is_suggestion(&candidate[start..space], Stage::Words) {
                        let count = self.found.len();
                        self.test(candidate[space + 1..].to_string());
                        if self.found.len() > count {
                            self.found[count] = candidate.clone();
                        }
                    }
                    start = space + 1;
                }
            }
        }
    }

    /// `mapchars`
    fn related_texts(&mut self, word: &str, _: &[char]) {
        if word.len() < 2 || self.dictionary.related.is_empty() {
            return;
        }
        let mut remaining = MAX_RELATED;
        self.related_rest(word, &mut String::new(), &mut remaining);
    }

    fn related_rest(&mut self, rest: &str, start: &mut String, remaining: &mut usize) {
        let char = match rest.chars().next() {
            Some(char) => char,
            None => {
                *remaining -= 1;
                return self.test(start.clone());
            }
        };
        let length = start.len();
        let mut is_related = false;
        let dictionary = self.dictionary;
        for group in &dictionary.related {
            for text in group.iter().filter(|text| rest.starts_with(text.as_str())) {
                is_related = true;
                for other in group {
                    if *remaining == 0 {
                        return;
                    }
                    start.push_str(other);
                    self.related_rest(&rest[text.len()..], start, remaining);
                    start.truncate(length);
                }
            }
        }
        if !is_related {
            start.push(char);
            self.related_rest(&rest[char.len_utf8()..], start, remaining);
            start.truncate(length);
        }
    }

    /// `swapchar`
    fn swapped_neighbours(&mut self, _: &str, chars: &[char]) {
        let length = chars.len();
        let mut chars = chars.to_vec();
        for i in 1..length {
            chars.swap(i - 1, i);
            self.test_chars(&chars);
            chars.swap(i - 1, i);
        }
        // two swaps in short words: ahev -> have, owudl -> would
        if length == 4 || length == 5 {
            let mut swapped = chars.clone();
            swapped.swap(0, 1);
            swapped.swap(length - 2, length - 1);
            self.test_chars(&swapped);
            if length == 5 {
                chars.swap(1, 2);
                chars.swap(3, 4);
                self.test_chars(&chars);
            }
        }
    }

    /// `longswapchar`
    fn swapped_chars(&mut self, _: &str, chars: &[char]) {
        let mut chars = chars.to_vec();
        for first in 0..chars.len() {
            for second in 0..chars.len() {
                let distance = first.max(second) - first.min(second);
                if (2..=MAX_CHAR_DISTANCE).contains(&distance) {
                    chars.swap(first, second);
                    self.test_chars(&chars);
                    chars.swap(first, second);
                }
            }
        }
    }

    /// `badcharkey`
    fn neighbouring_keys(&mut self, _: &str, chars: &[char]) {
        let keyboard = &self.dictionary.keyboard;
        let mut chars = chars.to_vec();
        for i in 0..chars.len() {
            let original = chars[i];
            chars[i] = upper(original);
            if chars[i] != original {
                self.test_chars(&chars);
            }
            for (key, _) in keyboard.iter().enumerate().filter(|(_, char)| **char == original) {
                let neighbours = [key.checked_sub(1), Some(key + 1)];
                for neighbour in neighbours.iter().flatten().filter_map(|key| keyboard.get(*key)) {
                    if *neighbour != '|' {
                        chars[i] = *neighbour;
                        self.test_chars(&chars);
                    }
                }
            }
            chars[i] = original;
        }
    }

    /// `extrachar`
    fn superfluous_chars(&mut self, _: &str, chars: &[char]) {
        let mut chars = chars.to_vec();
        for i in (0..chars.len()).rev().filter(|_| chars.len() > 1).collect::<Vec<_>>() {
            let removed = chars.remove(i);
            self.test_chars(&chars);
            chars.insert(i, removed);
        }
    }

    /// `forgotchar`
    fn missing_chars(&mut self, _: &str, chars: &[char]) {
        let mut chars = chars.to_vec();
        for inserted in &self.dictionary.try_chars {
            for i in (0..=chars.len()).rev() {
                chars.insert(i, *inserted);
                self.test_chars(&chars);
                chars.remove(i);
            }
        }
    }

    /// `movechar`
    fn moved_chars(&mut self, _: &str, chars: &[char]) {
        let length = chars.len();
        for from in 0..length {
            for to in from + 2..length.min(from + MAX_CHAR_DISTANCE + 1) {
                let mut moved = chars.to_vec();
                moved[from..=to].rotate_left(1);
                self.test_chars(&moved);
            }
        }
        for from in (0..length).rev() {
            for distance in (2..=MAX_CHAR_DISTANCE).filter(|distance| *distance <= from) {
                let mut moved = chars.to_vec();
                moved[from - distance..=from].rotate_right(1);
                self.test_chars(&moved);
            }
        }
    }

    /// `badchar`
    fn wrong_chars(&mut self, _: &str, chars: &[char]) {
        let mut chars = chars.to_vec();
        for replacement in &self.dictionary.try_chars {
            for i in (0..chars.len()).rev() {
                let original = std::mem::replace(&mut chars[i], *replacement);
                if original != *replacement {
                    self.test_chars(&chars);
                }
                chars[i] = original;
            }
        }
    }

    /// `doubletwochars`: vacacation -> vacation
    fn doubled_pairs(&mut self, _: &str, chars: &[char]) {
        let mut repeated = 0;
        for i in 2..chars.len() {
            if chars[i] != chars[i - 2] {
                repeated = 0;
                continue;
            }
            repeated += 1;
            if repeated == 3 || (repeated == 2 && i >= 4) {
                let mut shorter = chars.to_vec();
                shorter.drain(i - 1..=i);
                self.test_chars(&shorter);
                repeated = 0;
            }
        }
    }

    /// `twowords`: a missing space or hyphen. Returns whether there is a good correction now.
    fn two_words(&mut self, chars: &[char], was_good: bool) -> bool {
        let settings = &self.dictionary.settings;
        if chars.iter().map(|char| char.len_utf8()).sum::<usize>() < 3 {
            return false;
        }
        let uses_hyphens = self.dictionary.try_chars.iter().any(|char| matches!(char, '-' | 'a'));
        let mut is_good = was_good;
        for i in 1..chars.len() {
            let start: String = chars[..i].iter().collect();
            let end: String = chars[i..].iter().collect();
            let separators = [" ", "-"];
            let separators = &separators[..1 + uses_hyphens as usize];
            // "alot" -> "a lot" if this is in the dictionary
            for separator in separators {
                let candidate = [&start, *separator, &end].concat();
                if self.stage == Stage::Words && self.is_correct(&candidate) {
                    if !is_good {
                        is_good = true;
                        self.found.clear();
                    }
                    self.found.insert(0, candidate);
                }
            }
            let is_wanted = self.found.len() < MAX_SUGGESTIONS && !settings.never_splits && !is_good;
            if is_wanted && self.is_correct(&start) && self.is_correct(&end) {
                for separator in separators {
                    let candidate = [&start, *separator, &end].concat();
                    let is_long_enough = *separator == " " || (i > 1 && chars.len() - i > 1);
                    if is_long_enough && self.found.len() < MAX_SUGGESTIONS && !self.found.contains(&candidate) {
                        self.found.push(candidate);
                    }
                }
            }
        }
        is_good
    }
}

impl HunspellDictionary {
    /// Whether there is a correction with a single change
    pub(super) fn has_simple_suggestion(&self, word: &str) -> bool {
        let mut search = Search::new(self);
        search.collect(word, true);
        !search.found.is_empty()
    }

    /// Whether a word can be suggested, exactly like this, without compounds
    pub(super) fn is_suggested_word(&self, word: &str) -> bool {
        self.is_suggestion(word, Stage::Words)
    }

    /// `SuggestMgr::checkword`
    fn is_suggestion(&self, word: &str, stage: Stage) -> bool {
        let settings = &self.settings;
        let homonyms = self.homonyms(word);
        let is_bad = |flags: &[Flag]| has(flags, settings.forbidden) || has(flags, settings.not_suggested);
        if homonyms.first().map_or(false, |flags| is_bad(flags)) {
            return false;
        }
        if stage != Stage::Words {
            return self.has_compounds() && CompoundCheck::new(self, stage == Stage::Pairs, true, false).check(word).is_some();
        }
        let is_no_word = |flags: &[Flag]| has(flags, ONLY_UPPERCASE) || has(flags, settings.only_in_compound);
        if let Some(flags) = homonyms.iter().find(|flags| !has(flags, settings.needs_affix) && !is_no_word(flags)) {
            return !is_bad(flags);
        }
        let with_prefix = if homonyms.is_empty() { self.with_prefix(word, Place::Alone, 0) } else { None };
        let found = with_prefix
            .or_else(|| self.with_suffix(word, None, false, 0, 0, Place::Alone))
            .or_else(|| self.with_two_suffixes(word, None, 0))
            .or_else(|| self.with_prefix_and_two_suffixes(word, 0));
        found.map_or(false, |found| !is_bad(found.stem.flags) && !is_no_word(found.stem.flags))
    }

    /// The corrections of a wrong word, the best first
    pub(super) fn suggest(&self, word: &str) -> Vec<String> {
        self.suggest_part(word, &mut Vec::new())
    }

    fn suggest_part(&self, original: &str, seen: &mut Vec<String>) -> Vec<String> {
        let (word, has_dot) = self.clean(original);
        if word.is_empty() || seen.iter().any(|other| other == original) {
            return Vec::new();
        }
        seen.push(original.to_string());
        let casing = Casing::of(&word);
        let mut found = self.suggest_internal(original, &word, has_dot, casing, seen);
        seen.pop();

        if matches!(casing, Casing::Initial | Casing::MixedInitial) {
            found.iter_mut().for_each(|text| *text = capitalize(text));
        }
        if matches!(casing, Casing::Initial | Casing::Upper) {
            let with_correct_casing = |text: String| {
                if text.contains(' ') || self.spell(&text) {
                    return Some(text);
                }
                let lower = lowercase(&text);
                let capitalized = capitalize(&lower);
                Some(lower).filter(|text| self.spell(text)).or_else(|| Some(capitalized).filter(|text| self.spell(text)))
            };
            found = found.into_iter().filter_map(with_correct_casing).collect();
        }
        let mut result: Vec<String> = Vec::new();
        for text in found {
            if !result.contains(&text) {
                result.push(text);
            }
        }
        result.into_iter().map(|text| self.converted_output(text)).collect()
    }

    fn suggest_internal(
        &self,
        original: &str,
        word: &str,
        has_dot: bool,
        casing: Casing,
        seen: &mut Vec<String>,
    ) -> Vec<String> {
        let lower = lowercase(word);
        if casing == Casing::Lower && self.settings.forces_uppercase != 0 {
            let mut info = Info { has_capitals: true, ..Info::default() };
            if self.check(word, &mut info).is_some() {
                return vec![capitalize(word)];
            }
        }
        let mut search = Search::new(self);
        let mut quality = Quality::default();
        match casing {
            Casing::Lower => {
                quality.add(search.collect(word, false));
                if has_dot {
                    quality.add(search.collect(&format!("{}.", word), false));
                }
            }
            Casing::Initial => {
                quality.add(search.collect(word, false));
                quality.add(search.collect(&lower, false));
            }
            Casing::Mixed | Casing::MixedInitial => {
                quality.add(search.collect(word, false));
                // "something.The" -> "something. The"
                if let Some((start, end)) = word.split_once('.').filter(|(_, end)| Casing::of(end) == Casing::Initial) {
                    insert_first(&mut search.found, format!("{}. {}", start, end));
                }
                if casing == Casing::MixedInitial {
                    quality.add(search.collect(&uncapitalize(word), false));
                }
                if self.spell(&lower) {
                    insert_first(&mut search.found, lower.clone());
                }
                let first_split = search.found.len();
                quality.add(search.collect(&lower, false));
                if casing == Casing::MixedInitial {
                    let capitalized = capitalize(&lower);
                    if self.spell(&capitalized) {
                        insert_first(&mut search.found, capitalized.clone());
                    }
                    quality.add(search.collect(&capitalized, false));
                }
                // "aNew" -> "a New"
                for i in first_split..search.found.len() {
                    let text = &search.found[i];
                    if let Some((start, end)) = text.split_once(' ').filter(|(_, end)| end.len() < word.len()) {
                        if !word.ends_with(end) {
                            let text = format!("{} {}", start, capitalize(end));
                            search.found.remove(i);
                            search.found.insert(0, text);
                        }
                    }
                }
            }
            Casing::Upper => {
                quality.add(search.collect(&lower, false));
                if self.settings.keeps_case != 0 && self.spell(&lower) {
                    insert_first(&mut search.found, lower.clone());
                }
                quality.add(search.collect(&capitalize(&lower), false));
                search.found.iter_mut().for_each(|text| *text = uppercase(text));
            }
        }
        let mut found = search.found;

        if !quality.is_good && (found.is_empty() || quality.is_uncertain) {
            let count = found.len();
            self.add_similar_words(if casing == Casing::Lower { word } else { &lower }, casing, &mut found);
            if casing == Casing::Upper {
                found[count..].iter_mut().for_each(|text| *text = uppercase(text));
            }
        }

        // corrects one part of a word with hyphens
        if word.contains('-') && !quality.is_good && !found.iter().any(|text| text.contains('-')) {
            let mut start = 0;
            for part in word.split('-') {
                let end = start + part.len();
                if part != original && !self.spell(part) {
                    for text in self.suggest_part(part, seen).iter().rev() {
                        let candidate = [&word[..start], text, &word[end..]].concat();
                        let mut info = Info::default();
                        self.check(&candidate, &mut info);
                        if !info.is_forbidden {
                            insert_first(&mut found, candidate);
                        }
                    }
                    break;
                }
                start = end + 1;
            }
        }
        found
    }
}

/// `insert_sug`
fn insert_first(found: &mut Vec<String>, text: String) {
    if !found.contains(&text) {
        found.insert(0, text);
    }
}
