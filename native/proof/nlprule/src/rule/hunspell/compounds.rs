//! Whether a word consists of several words of the dictionary. A port of `AffixMgr::compound_check` of
//! [Hunspell](https://github.com/hunspell/hunspell) (LGPL 2.1 or later), without the options for Hungarian.

use super::dictionary::{has, upper, Flag, Found, HunspellDictionary, Place, Stem, ONLY_UPPERCASE};
use std::cell::Cell;

/// Hunspell stops after some time, this is about the same
const MAX_STEPS: u32 = 20_000;
const MAX_PARTS: usize = 100;

pub(super) struct CompoundCheck<'d> {
    dictionary: &'d HunspellDictionary,
    /// Only two words of the dictionary
    only_two: bool,
    is_suggestion: bool,
    /// Whether the original word has uppercase letters
    has_capitals: bool,
    steps: Cell<u32>,
}

impl<'d> CompoundCheck<'d> {
    pub(super) fn new(
        dictionary: &'d HunspellDictionary,
        only_two: bool,
        is_suggestion: bool,
        has_capitals: bool,
    ) -> Self {
        CompoundCheck {
            dictionary,
            only_two,
            is_suggestion,
            has_capitals,
            steps: Cell::new(0),
        }
    }

    /// The first part if the word is a compound
    pub(super) fn check(&self, word: &str) -> Option<Stem<'d>> {
        self.check_rest(word, 0, None)
    }

    /// `number` is the number of parts before `word`, and `ruled` their flags if they have to match a `COMPOUNDRULE`.
    fn check_rest(&self, word: &str, number: usize, ruled: Option<&[&'d [Flag]]>) -> Option<Stem<'d>> {
        let settings = &self.dictionary.settings;
        let min_length = settings.min_part_length.max(1);
        let indices: Vec<usize> = word.char_indices().map(|(index, _)| index).collect();
        let last = (indices.len() + 1).checked_sub(min_length)?;
        for index in indices.iter().take(last).skip(min_length) {
            let with_rules = [ruled.is_some(), true];
            let has_both = ruled.is_none() && number == 0 && !self.dictionary.compound_rules.is_empty();
            for uses_rules in with_rules.iter().take(1 + has_both as usize) {
                self.steps.set(self.steps.get() + 1);
                if self.steps.get() > MAX_STEPS {
                    return None;
                }
                match self.check_split(word, *index, number, ruled, *uses_rules) {
                    Split::Accepted(stem) => return Some(stem),
                    Split::Impossible => return None,
                    Split::Rejected => {}
                }
            }
        }
        None
    }

    /// Whether the flags mean that there can't be any compound with this part
    fn is_blocked(&self, flags: &[Flag]) -> bool {
        let settings = &self.dictionary.settings;
        has(flags, settings.forbidden)
            || has(flags, ONLY_UPPERCASE)
            || (self.is_suggestion && has(flags, settings.not_suggested))
    }

    /// The part with an affix at the start or in the middle of a compound
    fn affixed_start(&self, part: &str, number: usize) -> Option<Found<'d>> {
        let (dictionary, settings) = (self.dictionary, &self.dictionary.settings);
        let with_suffix = |needed: Flag| {
            let found = dictionary.with_suffix(part, None, false, 0, needed, Place::Start);
            let is_wanted = found.is_none() && settings.has_more_suffixes;
            found.or_else(|| if is_wanted { dictionary.with_two_suffixes(part, None, needed) } else { None })
        };
        if settings.compound != 0 {
            let cannot_continue = |found: &Found| {
                found.has_affix_with(settings.compound_forbidden) || found.has_affix_with(settings.compound_end)
            };
            let found = dictionary
                .with_prefix(part, Place::Start, settings.compound)
                .or_else(|| with_suffix(settings.compound).filter(|found| !cannot_continue(found)));
            if found.is_some() {
                return found;
            }
        }
        let needed = if number == 0 { settings.compound_start } else { settings.compound_middle };
        if needed == 0 {
            return None;
        }
        with_suffix(needed).or_else(|| dictionary.with_prefix(part, Place::Start, needed))
    }

    fn check_split(
        &self,
        word: &str,
        index: usize,
        number: usize,
        ruled: Option<&[&'d [Flag]]>,
        uses_rules: bool,
    ) -> Split<'d> {
        let (dictionary, settings) = (self.dictionary, &self.dictionary.settings);
        let part = &word[..index];
        let homonyms = dictionary.homonyms(part);
        if homonyms.first().map_or(false, |flags| has(flags, settings.compound_forbidden)) {
            return Split::Rejected;
        }
        let before = ruled.unwrap_or(&[]);
        let is_possible = |flags: &&'d Vec<Flag>| {
            let is_start = if uses_rules {
                self.matches_rule(before, flags, false)
            } else {
                has(flags, settings.compound)
                    || (number == 0 && has(flags, settings.compound_start))
                    || (number > 0 && has(flags, settings.compound_middle))
            };
            !has(flags, settings.needs_affix) && is_start
        };
        let first = match homonyms.iter().find(is_possible) {
            Some(flags) => {
                if self.is_blocked(flags) {
                    return Split::Rejected;
                }
                Stem { word: part.to_string(), flags }
            }
            None if uses_rules => return Split::Rejected,
            None => match self.affixed_start(part, number) {
                Some(found) if !found.has_affix_with(settings.compound_forbidden) => found.stem,
                _ => return Split::Rejected,
            },
        };
        if self.is_blocked(first.flags) {
            return Split::Impossible;
        }
        if !uses_rules && self.is_bad_border(word, index) {
            return Split::Rejected;
        }
        let parts: Option<Vec<&[Flag]>> = uses_rules.then(|| before.iter().copied().chain(Some(first.flags)).collect());

        // "Schiffahrt" is "Schiff" and "fahrt"
        let bytes = word.as_bytes();
        let is_simplified = settings.simplifies_triples && index > 2 && bytes[index - 1] == bytes[index - 2] && bytes[index - 1].is_ascii();
        for start in [index, index - 1].iter().take(1 + is_simplified as usize) {
            match self.check_end(word, *start, number, &first, parts.as_deref()) {
                Split::Rejected => {}
                result => return result,
            }
        }
        Split::Rejected
    }

    /// Three equal letters, or an uppercase letter at the border
    fn is_bad_border(&self, word: &str, index: usize) -> bool {
        let settings = &self.dictionary.settings;
        let bytes = word.as_bytes();
        let (last, first) = (bytes[index - 1], bytes[index]);
        let is_triple = last == first && ((index > 1 && bytes[index - 2] == last) || bytes.get(index + 1) == Some(&last));
        let borders = (word[..index].chars().next_back(), word[index..].chars().next());
        let is_capital = match borders {
            (Some(last), Some(first)) => (upper(last) == last || upper(first) == first) && last != '-' && first != '-',
            _ => false,
        };
        (settings.checks_triples && is_triple) || (settings.checks_case && is_capital)
    }

    /// Whether the word is correct from `start` on. `parts` are the flags of the parts before if they have to match a
    /// rule.
    fn check_end(
        &self,
        word: &str,
        start: usize,
        number: usize,
        first: &Stem<'d>,
        parts: Option<&[&'d [Flag]]>,
    ) -> Split<'d> {
        let (dictionary, settings) = (self.dictionary, &self.dictionary.settings);
        let rest = &word[start..];
        let is_end = |flags: &[Flag]| has(flags, settings.compound) || has(flags, settings.compound_end);
        let fits = |flags: &&Vec<Flag>| {
            let is_possible = match parts {
                Some(parts) => self.matches_rule(parts, flags, true),
                None => is_end(flags),
            };
            is_possible && !has(flags, settings.needs_affix)
        };
        let needs_capitals = |flags: &[Flag]| has(flags, settings.forces_uppercase) && !self.has_capitals;
        let is_short_enough = settings.max_parts.map_or(true, |max| number + 1 < max);
        let is_duplicate = |stem: &Stem| settings.checks_duplicates && stem.is_same(first);
        let accept = || {
            let is_mistake = (settings.checks_replacements && self.has_replacement(word)) || self.is_word_pair(word);
            if is_mistake { Split::Impossible } else { Split::Accepted(first.clone()) }
        };

        let flags = dictionary.homonyms(rest).iter().find(fits).filter(|flags| !needs_capitals(flags));
        if let Some(flags) = flags {
            if parts.is_some() {
                return Split::Accepted(first.clone());
            }
            if self.is_blocked(flags) {
                return Split::Impossible;
            }
            let last = Stem { word: rest.to_string(), flags };
            if is_end(flags) && is_short_enough && !is_duplicate(&last) {
                return accept();
            }
        }

        if parts.is_none() {
            let found = [settings.compound, settings.compound_end]
                .iter()
                .filter(|needed| **needed != 0)
                .find_map(|needed| dictionary.with_affixes(rest, Place::End, *needed));
            let found = found
                .filter(|found| !found.has_affix_with(settings.compound_forbidden) && !needs_capitals(found.stem.flags));
            if let Some(found) = found {
                if self.is_blocked(found.stem.flags) {
                    return Split::Impossible;
                }
                if is_short_enough && !is_duplicate(&found.stem) {
                    return accept();
                }
            }
        } else if let Some(found) = dictionary.with_affixes(rest, Place::End, 0) {
            if self.matches_rule(parts.unwrap_or(&[]), found.stem.flags, true) {
                return Split::Accepted(first.clone());
            }
        }

        if self.only_two || number + 2 >= MAX_PARTS {
            return Split::Rejected;
        }
        let next = match self.check_rest(rest, number + 1, parts) {
            Some(next) => next,
            None => return Split::Rejected,
        };
        if self.is_word_pair(word) || (settings.checks_replacements && self.has_replacement(word)) {
            return Split::Impossible;
        }
        if rest.starts_with(&next.word) {
            let both = &word[..start + next.word.len()];
            if (settings.checks_replacements && self.has_replacement(both)) || self.is_word_pair(both) {
                return Split::Rejected;
            }
            let whole = dictionary.homonyms(word).first().map(|flags| Stem { word: word.to_string(), flags });
            let whole = whole.or_else(|| Some(dictionary.with_affixes(word, Place::Alone, 0)?.stem));
            if whole.map_or(false, |stem| has(stem.flags, settings.forbidden) && stem.word.starts_with(both)) {
                return Split::Impossible;
            }
        }
        Split::Accepted(first.clone())
    }

    /// `candidate_check`
    fn is_word(&self, word: &str) -> bool {
        !self.dictionary.homonyms(word).is_empty() || self.dictionary.with_affixes(word, Place::Alone, 0).is_some()
    }

    /// `cpdrep_check`: whether this is a word with a frequent mistake
    fn has_replacement(&self, word: &str) -> bool {
        self.dictionary.replacements.iter().any(|(from, to, at_start, at_end)| {
            !at_start
                && !at_end
                && word.match_indices(from.as_str()).any(|(index, _)| {
                    self.is_word(&[&word[..index], to, &word[index + from.len()..]].concat())
                })
        })
    }

    /// `cpdwordpair_check`: whether the dictionary has the word with a space inside
    fn is_word_pair(&self, word: &str) -> bool {
        word.char_indices().skip(1).any(|(index, _)| self.is_word(&[&word[..index], " ", &word[index..]].concat()))
    }

    /// `defcpd_check`: whether the flags of the parts match one of the rules, or only its start if they are not complete
    fn matches_rule(&self, parts: &[&'d [Flag]], last: &[Flag], is_complete: bool) -> bool {
        self.dictionary.compound_rules.iter().any(|rule| {
            // the positions in the rule after the parts so far
            let skip_optional = |mut positions: Vec<bool>| {
                for i in 0..rule.len() {
                    positions[i + 1] |= positions[i] && !rule[i].1.is_empty();
                }
                positions
            };
            let mut start = vec![false; rule.len() + 1];
            start[0] = true;
            let mut positions = skip_optional(start);
            for flags in parts.iter().copied().chain(Some(last)) {
                let mut next = vec![false; rule.len() + 1];
                for (i, (flag, repeat)) in rule.iter().enumerate().filter(|(i, _)| positions[*i]) {
                    if has(flags, *flag) {
                        next[i + 1] = true;
                        next[i] |= repeat == "*";
                    }
                }
                positions = skip_optional(next);
            }
            if is_complete { positions[rule.len()] } else { positions.contains(&true) }
        })
    }
}

enum Split<'d> {
    Accepted(Stem<'d>),
    /// There is a compound, but it is wrong, also if it can be split in another way
    Impossible,
    Rejected,
}
