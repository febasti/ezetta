//! Serialized size of each component of the binaries. A development aid for
//! keeping the binaries small (see the `sizes` binary).

use crate::filter::Filter;
use crate::rule::engine::composition::{Atom, Composition, Matcher, PosMatcher, TextMatcher};
use crate::rule::engine::Engine;
use crate::rule::Unification;
use crate::types::Sentence;
use crate::utils::codec;
use crate::{Rules, Tokenizer};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};

/// Component name -> (bytes, number of items).
pub type Report = BTreeMap<String, (u64, usize)>;

fn size<T: Serialize + ?Sized>(value: &T) -> u64 {
    codec::to_bytes(value).len() as u64
}

#[derive(Default)]
struct Walker {
    report: Report,
    seen: HashSet<Vec<u8>>,
}

impl Walker {
    fn add<T: Serialize + ?Sized>(&mut self, name: &str, value: &T) {
        let bytes = codec::to_bytes(value);
        let entry = self.report.entry(name.to_string()).or_default();
        entry.0 += bytes.len() as u64;
        entry.1 += 1;
        let mut key = name.as_bytes().to_vec();
        key.push(0);
        key.extend(&bytes);
        if self.seen.insert(key) {
            let entry = self.report.entry(format!("{} (unique)", name)).or_default();
            entry.0 += bytes.len() as u64;
            entry.1 += 1;
        }
    }

    fn pos_matcher(&mut self, matcher: &PosMatcher) {
        self.add("  pos masks", matcher);
    }

    fn matcher(&mut self, matcher: &Matcher) {
        if let either::Right(regex) = &matcher.matcher {
            self.add("  regex strings", regex);
        }
    }

    fn text_matcher(&mut self, matcher: &TextMatcher) {
        self.matcher(&matcher.matcher);
        if let Some(set) = &matcher.set {
            self.add("  word id sets", set);
        }
    }

    fn atom(&mut self, atom: &Atom) {
        match atom {
            Atom::ChunkAtom(chunk) => self.matcher(&chunk.matcher),
            Atom::TextAtom(text) => self.text_matcher(&text.matcher),
            Atom::WordDataAtom(data) => {
                if let Some(matcher) = &data.matcher.pos_matcher {
                    self.pos_matcher(matcher);
                }
                if let Some(matcher) = &data.matcher.inflect_matcher {
                    self.text_matcher(matcher);
                }
            }
            Atom::AndAtom(and) => and.atoms.iter().for_each(|atom| self.atom(atom)),
            Atom::OrAtom(or) => or.atoms.iter().for_each(|atom| self.atom(atom)),
            Atom::NotAtom(not) => self.atom(&not.atom),
            Atom::OffsetAtom(offset) => self.atom(&offset.atom),
            _ => {}
        }
    }

    fn composition(&mut self, composition: &Composition) {
        let atoms = composition.parts.iter().flat_map(|part| part.previous.iter().chain(&part.next).chain(Some(&part.atom)));
        atoms.for_each(|atom| self.atom(atom));
    }

    fn unification(&mut self, unification: &Option<Unification>) {
        if let Some(unification) = unification {
            for filter in unification.filters.iter().flatten() {
                self.pos_matcher(&filter.matcher);
            }
            for filter in unification.element_filters.iter().flatten() {
                self.pos_matcher(&filter.matcher);
            }
        }
    }

    fn engine(&mut self, engine: &Engine) {
        if let Engine::Token(engine) = engine {
            self.add(" patterns", &engine.composition);
            self.composition(&engine.composition);
            for antipattern in &engine.antipatterns {
                self.add(" antipatterns", antipattern);
                self.composition(&antipattern.composition);
                self.unification(&antipattern.unification);
            }
        }
    }

    fn filter(&mut self, filter: &Option<Filter>) {
        self.add(" filters", filter);
    }
}

impl Rules {
    /// The serialized large components of this rule set, to see how well they can be compressed.
    pub fn component_bytes(&self) -> Vec<(&'static str, Vec<u8>)> {
        let data = &self.filter_data;
        let mut rules = Vec::new();
        codec::write(&mut rules, &self.rules).expect("writing to a vector does not fail");
        vec![
            ("speller", codec::to_bytes(&data.speller)),
            ("spelling", codec::to_bytes(&data.spelling)),
            ("multitoken", codec::to_bytes(&data.multitoken)),
            ("added compounds", codec::to_bytes(&data.added_compound)),
            ("synthesizer", codec::to_bytes(&self.synth)),
            ("rules", rules),
        ]
    }

    /// The time each enabled rule takes to check the sentences.
    pub fn time_per_rule(&self, sentences: &[Sentence]) -> Vec<(std::time::Duration, String)> {
        let enabled = self.rules.iter().filter(|rule| rule.enabled());
        enabled
            .map(|rule| {
                let start = std::time::Instant::now();
                for sentence in sentences {
                    let sentence = crate::rule::MatchSentence::new(sentence);
                    let data = Some(&self.filter_data);
                    rule.apply_with_synth(&sentence, self.synth.as_deref(), data).count();
                }
                (start.elapsed(), rule.id().to_string())
            })
            .collect()
    }

    /// Serialized size of the components of this rule set.
    pub fn size_report(&self) -> Report {
        let mut walker = Walker::default();
        walker.add("speller", &self.filter_data.speller);
        walker.add("spelling", &self.filter_data.spelling);
        walker.add("multitoken", &self.filter_data.multitoken);
        walker.add("simple replace", &self.filter_data.simple_replace);
        walker.add("synthesizer", &self.synth);
        walker.add("regex rules", &self.regex_rules);
        for rule in &self.rules {
            walker.add("rules", rule);
            walker.add(" examples", &rule.examples);
            walker.add(" suggesters", &rule.suggesters);
            walker.add(" messages", &rule.message);
            walker.engine(&rule.engine);
            walker.unification(&rule.unification);
        }
        walker.report.insert("total".into(), (size(self), 1));
        walker.report
    }
}

impl Tokenizer {
    /// Serialized size of the components of this tokenizer.
    pub fn size_report(&self) -> Report {
        let mut walker = Walker::default();
        walker.add("tagger", &self.tagger);
        walker.add("tagger: readings", &self.tagger.readings);
        walker.add("tagger: word ids", &self.tagger.word_ids);
        walker.add("chunker", &self.chunker);
        walker.add("multiword tagger", &self.multiword_tagger);
        for rule in &self.rules {
            walker.add("rules", rule);
            walker.add(" examples", &rule.examples);
            walker.engine(&rule.engine);
            walker.filter(&rule.filter);
            walker.unification(&rule.unification);
        }
        walker.report.insert("total".into(), (size(self), 1));
        walker.report
    }
}
