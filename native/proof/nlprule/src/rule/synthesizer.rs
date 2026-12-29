//! A morphological synthesizer: looks up inflected forms of a lemma for a
//! part-of-speech tag. Mirrors the behavior of LanguageTool's
//! `BaseSynthesizer` / `ManualSynthesizer` (Morfologik-based lookup with
//! manual additions and removals).
//!
//! The forms are stored as [Inflections], so multi-million-entry dictionaries
//! (Portuguese has ~17M) stay small.

use crate::rule::filter_java::{ar_correct_stem, ar_correct_tag};
use crate::tokenizer::tag::Tagger;
use crate::utils::{
    apply_to_first,
    dictionary::Inflections,
    regex::Regex,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Language-specific behavior of the synthesizer,
/// mirroring overrides of `BaseSynthesizer` subclasses in LanguageTool.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum SynthesizerKind {
    Default,
    /// GermanSynthesizer: POS tag correction appends case information.
    German,
    /// CatalanSynthesizer: verb synthesis over a valencia-variant dictionary,
    /// falling back to central-variant verb tags when the base lookup is empty.
    Catalan,
    /// EnglishSynthesizer: contractions are no forms.
    English,
    /// PolishSynthesizer: the dictionary has negated forms only without their prefix "nie".
    Polish,
    /// FrenchSynthesizer: some forms of the dictionary are never used.
    French,
    /// SpanishSynthesizer: only the first word of a verb such as "echar de menos" is inflected.
    Spanish,
    /// ArabicSynthesizer: conjunctions, prepositions and the article are not in the dictionary.
    Arabic,
}

impl Default for SynthesizerKind {
    fn default() -> Self {
        SynthesizerKind::Default
    }
}

/// Forms of the dictionary which are not used: another way to write "unser", and the spelling before 1996
const NO_GERMAN_FORMS: [&str; 29] = [
    "unsren", "unsrem", "unsres", "unsre", "unsern", "unserm", "unsrer", "angepaßt", "beschloß", "biß", "entschloß",
    "ergoß", "faßt", "genoß", "paßt", "paßte", "preßt", "preßte", "riß", "schloß", "streßtest", "vergißt", "verlaß",
    "verläßt", "vermiß", "vermißt", "wißt", "wußtest", "wüßtest",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Synthesizer {
    /// Lemma -> forms with the index of their POS tag
    forms: Inflections,
    tags: Vec<String>,
    /// The number of tags which a pattern can find; those behind them have to be named
    listed_tags: usize,
    kind: SynthesizerKind,
}

impl Synthesizer {
    pub(crate) fn new(kind: SynthesizerKind) -> Self {
        Synthesizer {
            forms: Inflections::default(),
            tags: Vec::new(),
            listed_tags: 0,
            kind,
        }
    }

    pub(crate) fn kind(&self) -> SynthesizerKind {
        self.kind
    }

    /// Whether the dictionary has forms of `lemma`.
    pub fn contains(&self, lemma: &str) -> bool {
        self.forms.contains(lemma)
    }

    /// All tags of the forms.
    pub(crate) fn tags(&self) -> &[String] {
        &self.tags
    }

    /// Lookup all inflected forms of `lemma` with POS tag `pos`.
    /// Mirrors `BaseSynthesizer.lookup`.
    pub fn lookup(&self, lemma: &str, pos: &str) -> Vec<String> {
        let mut results = Vec::new();

        if let Some(tag) = self.tags.iter().position(|tag| tag == pos) {
            let forms = self.forms.get(lemma);
            results.extend(
                forms
                    .into_iter()
                    .filter(|(_, form_tag)| *form_tag as usize == tag)
                    .map(|(form, _)| form),
            );
        }

        results.retain(|form| !self.is_exception(lemma, form));
        results
    }

    /// Get all inflected forms of `lemma` where the POS tag matches `pos_regex`
    /// (compiled for a full match, mirroring Java's `Pattern.matches()`).
    /// Mirrors `BaseSynthesizer.synthesize(token, posTag, true)`.
    /// The forms are in the order of their tags.
    pub fn synthesize_regex(&self, lemma: &str, pos_regex: &Regex) -> Vec<String> {
        if self.kind == SynthesizerKind::Catalan {
            return self.synthesize_regex_catalan(lemma, pos_regex);
        }
        if let (SynthesizerKind::Spanish, true, Some((verb, rest))) =
            (self.kind, pos_regex.as_str().trim_start_matches("^(?:").starts_with('V'), lemma.split_once(' '))
        {
            return self.forms_by_tag(verb, pos_regex).iter().map(|form| format!("{} {}", form, rest)).collect();
        }
        self.forms_by_tag(lemma, pos_regex)
    }

    /// Like [Synthesizer::synthesize_regex], for a reading of a word with this tag. The target can have syntax which
    /// is not valid (e.g. leftover references to groups), there are no forms then.
    pub fn synthesize_reading(&self, lemma: &str, tag: &str, target: &str) -> Vec<String> {
        let synthesize = |target: &str| {
            let regex = Regex::new(format!("^(?:{})$", target));
            if regex.try_compile().is_ok() {
                self.synthesize_regex(lemma, &regex)
            } else {
                Vec::new()
            }
        };
        if self.kind == SynthesizerKind::Arabic {
            let forms = synthesize(&ar_correct_tag(target)).into_iter();
            return forms.map(|form| ar_correct_stem(&form, target)).collect();
        }
        if self.kind != SynthesizerKind::Polish {
            return synthesize(target);
        }

        const NEGATION: &str = ":neg";
        let target = target.replace('+', "|");
        let has = |tag: &str, part: &str| tag.find(part).map_or(false, |index| index > 0);
        let is_compared = has(&target, "com") || has(&target, "sup");
        if !has(&target, NEGATION) && (!has(tag, NEGATION) || is_compared) {
            return synthesize(&target);
        }
        let forms = synthesize(&target.replace(NEGATION, ":aff?"));
        forms.into_iter().map(|form| format!("nie{}", form)).collect()
    }

    /// The forms of a word with one tag, or with each tag a pattern finds, in the order of the tags.
    pub fn synthesize(&self, tagger: &Tagger, lemma: &str, tag: &str, is_pattern: bool) -> Vec<String> {
        let forms = |lemma: &str| {
            if is_pattern {
                self.synthesize_reading(lemma, tag, tag)
            } else {
                self.lookup(lemma, tag)
            }
        };
        if self.is_like_last_part(tagger, lemma, tag) {
            self.with_compounds(tagger, lemma, forms)
        } else {
            forms(lemma)
        }
    }

    /// Whether a German word has the forms of its last part for a tag.
    fn is_like_last_part(&self, tagger: &Tagger, lemma: &str, tag: &str) -> bool {
        // with these a verb can have other forms than without: "durchlitten", not "durchgelitten"
        const UNCLEAR_STARTS: [&str; 9] = ["durch", "hinter", "miss", "um", "unter", "voll", "wider", "wieder", "über"];
        if self.kind != SynthesizerKind::German || self.contains(lemma) {
            return false;
        }
        let kinds: &[&str] = match tag.split(':').next() {
            Some("SUB") => &["SUB"],
            Some("VER") => &["VER"],
            Some("ADJ") => &["ADJ", "PA1", "PA2"],
            Some("ADV") => &["ADV", "ADJ", "PA1", "PA2"],
            _ => return false,
        };
        let is_unclear = match kinds[0] {
            "VER" => UNCLEAR_STARTS.iter().any(|start| lemma.starts_with(start)),
            // an adverb, not made of "gerade"
            "ADJ" | "ADV" if lemma == "nachgerade" => true,
            // "massenweise" has no degrees
            "ADJ" => lemma.ends_with("weise") && (tag.contains(":KOM") || tag.contains(":SUP")),
            _ => false,
        };
        let has_kind = |tag: &str| kinds.iter().any(|kind| tag.starts_with(kind));
        !is_unclear && tagger.get_tags(lemma).any(|data| has_kind(data.pos().as_str()))
    }

    /// The forms of a word; those of a German compound which the dictionary does not have come from its last part.
    pub(crate) fn with_compounds(
        &self,
        tagger: &Tagger,
        lemma: &str,
        forms: impl Fn(&str) -> Vec<String>,
    ) -> Vec<String> {
        let known = forms(lemma);
        if !known.is_empty() || self.kind != SynthesizerKind::German {
            return known;
        }
        let (start, end) = match tagger.compound_end(lemma) {
            Some(parts) => parts,
            None => return known,
        };
        let is_joined = !start.ends_with('-');
        let join = |form: String| format!("{}{}", start, if is_joined { apply_to_first(&form, |char| char.to_lowercase().collect()) } else { form });
        forms(&end).into_iter().map(join).collect()
    }

    /// A number in words, `None` for languages without them, `getSpelledNumber`
    pub fn spell_number(&self, number: &str) -> Option<String> {
        match self.kind {
            SynthesizerKind::French => spell_french(number.parse().ok()?),
            SynthesizerKind::Catalan => Some(super::filter_java::spell_catalan(number, false)),
            _ => None,
        }
    }

    /// Whether a form of the dictionary must not be used, `isException` and `lookup` of the synthesizers
    fn is_exception(&self, lemma: &str, form: &str) -> bool {
        let is_correct = ["burkinabè", "koinè", "épistémè"].contains(&form.to_lowercase().as_str());
        const NO_ENGLISH_FORMS: [&str; 7] = ["ne'er", "e'er", "o'er", "ol'", "ma'am", "n't", "informations"];
        match self.kind {
            SynthesizerKind::French => form.starts_with("qq") || form.ends_with('è') && !is_correct,
            SynthesizerKind::German => {
                let is_lowercase = |word: &str| word.starts_with(char::is_lowercase);
                let has_case = is_lowercase(lemma) == is_lowercase(form) || lemma == "mein" || lemma == "ich";
                !has_case || NO_GERMAN_FORMS.contains(&form)
            }
            SynthesizerKind::English => form.starts_with('\'') || NO_ENGLISH_FORMS.contains(&form),
            _ => false,
        }
    }

    /// Mirrors `CatalanSynthesizer.synthesize(token, posTag, true)`: regional
    /// verb variants are encoded in the last tag character (the base dictionary
    /// is the valencia one), so an empty first pass retries with the
    /// central-variant (`ca-ES`) tag set. Lemmas with a space synthesize the
    /// verb part and re-append the rest.
    fn synthesize_regex_catalan(&self, lemma: &str, pos_regex: &Regex) -> Vec<String> {
        const LEMMAS_TO_IGNORE: [&str; 4] = ["enterar", "sentar", "conseguir", "alcançar"];
        if LEMMAS_TO_IGNORE.contains(&lemma) {
            return Vec::new();
        }
        let pattern = pos_regex.as_str();
        let (verb_lemma, add_after) = if pattern.starts_with('V') {
            match lemma.find(' ') {
                Some(i) => (&lemma[..i], Some(&lemma[i + 1..])),
                None => (lemma, None),
            }
        } else {
            (lemma, None)
        };
        let append = |mut results: Vec<String>| -> Vec<String> {
            if let Some(rest) = add_after {
                results = results
                    .into_iter()
                    .map(|form| format!("{} {}", form, rest))
                    .collect();
            }
            results
        };
        let results = self.forms_by_tag(verb_lemma, pos_regex);
        if !results.is_empty() {
            return append(results);
        }
        // verbs whose last tag char encodes the regional variant
        if pattern.starts_with('V')
            && pattern
                .chars()
                .last()
                .map(|c| "CVBXYZ0123456".contains(c))
                .unwrap_or(false)
        {
            let variant = format!("{}[0CXY12]", &pattern[..pattern.len() - 1]);
            let results = self.forms_by_tag(verb_lemma, &Regex::new(variant));
            return append(results);
        }
        append(results)
    }

    /// The forms in the order of their tags.
    pub(crate) fn forms_by_tag(&self, lemma: &str, pos_regex: &Regex) -> Vec<String> {
        let mut results = Vec::new();

        // the forms of a tag are next to each other
        let mut last_match = None;
        for (form, tag) in self.forms.get(lemma) {
            let is_match = match last_match {
                Some((last_tag, is_match)) if last_tag == tag => is_match,
                _ => (tag as usize) < self.listed_tags && pos_regex.is_match(&self.tags[tag as usize]),
            };
            last_match = Some((tag, is_match));
            if is_match {
                results.push(form);
            }
        }

        let mut seen = HashSet::new();
        results.retain(|form| !self.is_exception(lemma, form) && seen.insert(form.clone()));
        results
    }

    /// Mirrors `BaseSynthesizer.getTargetPosTag`: by default, the last of the
    /// matched POS tags is returned. The Catalan synthesizer sorts the tags
    /// with `PostagComparator` first (3rd person > 1st, indicative > other
    /// moods), the Spanish one prefers "(él) canta" to the imperative "canta".
    pub fn get_target_pos_tag(&self, pos_tags: &[&str], target_pos_tag: &str) -> String {
        if pos_tags.is_empty() {
            return target_pos_tag.to_string();
        }
        if self.kind == SynthesizerKind::Catalan {
            let mut sorted: Vec<&str> = pos_tags.to_vec();
            sorted.sort_by(|a, b| postag_comparator(a, b));
            return sorted[sorted.len() - 1].to_string();
        }
        if self.kind == SynthesizerKind::Spanish {
            let mut sorted: Vec<&str> = pos_tags.to_vec();
            sorted.sort_by(|a, b| match (*a, *b) {
                ("VMIP3S0", "VMM02S0") => std::cmp::Ordering::Greater,
                ("VMM02S0", "VMIP3S0") => std::cmp::Ordering::Less,
                _ => std::cmp::Ordering::Equal,
            });
            return sorted[sorted.len() - 1].to_string();
        }
        // return the last one to keep the previous results
        pos_tags[pos_tags.len() - 1].to_string()
    }

    /// Mirrors `BaseSynthesizer.getPosTagCorrection` and its override for Polish, where a part of the tag can have
    /// several values ("nom.acc"), of which one is enough.
    pub fn pos_tag_correction(&self, pos_tag: String) -> String {
        if self.kind == SynthesizerKind::Arabic {
            return ar_correct_tag(&pos_tag);
        }
        if self.kind != SynthesizerKind::Polish {
            return pos_tag;
        }
        let is_lowercase = |char: Option<char>| char.map_or(false, |char| char.is_ascii_lowercase());
        let has_values = |part: &str| {
            part.match_indices('.').any(|(dot, _)| {
                is_lowercase(part[..dot].chars().next_back()) && is_lowercase(part[dot + 1..].chars().next())
            })
        };
        let parts = pos_tag.split(':').map(|part| {
            if has_values(part) {
                format!("(.*{}.*)", part.replace('.', ".*|.*"))
            } else {
                part.to_string()
            }
        });
        parts.collect::<Vec<_>>().join(":")
    }

    pub fn is_empty(&self) -> bool {
        self.forms.is_empty()
    }
}

#[cfg(feature = "compile")]
mod build {
    use super::*;
    use crate::utils::dictionary::Direction;

    /// Builds a synthesizer from the build directory dumps:
    /// * `synth.dump`: lines of `lemma|POS<TAB>form`, **sorted by key**
    /// * manual lists: lines of `form<TAB>lemma<TAB>POS`
    ///
    /// Only the forms with the tags for which `is_needed` is true are added.
    ///
    /// If `has_paradigms` is true, the forms of a lemma are in the order of their tags.
    ///
    /// Missing files are simply skipped.
    pub(crate) fn from_dumps(
        synth_dump: &std::path::Path,
        manual: &[std::path::PathBuf],
        kind: SynthesizerKind,
        is_needed: impl Fn(&str) -> bool,
        compound_starts: &std::collections::HashSet<String>,
        has_paradigms: bool,
    ) -> Synthesizer {
        use rayon::prelude::*;
        use std::{
            collections::{HashMap, HashSet},
            convert::TryFrom,
        };

        let mut synthesizer = Synthesizer::new(kind);

        let mut added: Vec<[String; 3]> = Vec::new();
        let mut removed: HashSet<[String; 3]> = HashSet::new();
        for path in manual {
            let is_removed = path
                .file_name()
                .map_or(false, |name| name == "removed.txt" || name == "do-not-synthesize.txt");
            for line in std::fs::read_to_string(path).unwrap_or_default().lines() {
                // "Autore	Autor	SUB:DAT:SIN:MAS #alterDativ"
                let line = line.split('#').next().unwrap_or_default().trim();
                let mut parts = line.split('\t');
                if let (Some(form), Some(lemma), Some(tag)) = (parts.next(), parts.next(), parts.next()) {
                    let entry = [lemma.to_string(), form.to_string(), tag.to_string()];
                    if entry.iter().any(|part| part.is_empty()) {
                        continue;
                    } else if is_removed {
                        removed.insert(entry);
                    } else {
                        added.push(entry);
                    }
                }
            }
        }

        let text = std::fs::read_to_string(synth_dump).unwrap_or_default();
        let mut lines: Vec<(&str, &str, &str)> = text
            .par_lines()
            .filter_map(|line| {
                let (key, form) = line.trim_end_matches('\r').split_once('\t')?;
                // the lemma can contain `|`, the tag can not
                let (lemma, tag) = key.rsplit_once('|')?;
                Some((lemma, form, tag))
            })
            .collect();
        lines.extend(added.iter().map(|[lemma, form, tag]| (lemma.as_str(), form.as_str(), tag.as_str())));
        let mut needed: HashMap<&str, bool> = HashMap::new();
        lines.retain(|(_, _, tag)| *needed.entry(*tag).or_insert_with(|| is_needed(tag)));
        if !removed.is_empty() {
            let is_removed = |(lemma, form, tag): &(&str, &str, &str)| {
                removed.contains(&[lemma.to_string(), form.to_string(), tag.to_string()])
            };
            lines = lines.into_par_iter().filter(|line| !is_removed(line)).collect();
        }
        // the tags of `synth_tags.txt` come first, in its order: it is the order of the forms
        let listed = std::fs::read_to_string(synth_dump.with_file_name("synth_tags.txt")).unwrap_or_default();
        let mut tags: Vec<&str> = listed.lines().filter(|tag| !tag.is_empty()).collect();
        if has_paradigms {
            let others: HashSet<&str> = lines.iter().map(|(_, _, tag)| *tag).collect();
            let mut others: Vec<&str> = others.into_iter().filter(|tag| !tags.contains(tag)).collect();
            others.sort_unstable();
            tags.extend(others);
        }
        let mut tag_ids: HashMap<&str, u16> = HashMap::new();
        for tag in tags {
            let next_id = u16::try_from(tag_ids.len()).expect("there are less than 65536 tags");
            tag_ids.entry(tag).or_insert(next_id);
        }
        let listed_tags = if listed.is_empty() { usize::MAX } else { tag_ids.len() };
        // without the list, the forms of a lemma have to keep their order
        if !listed.is_empty() {
            for (_, _, tag) in &lines {
                let next_id = u16::try_from(tag_ids.len()).expect("there are less than 65536 tags");
                tag_ids.entry(*tag).or_insert(next_id);
            }
            lines.par_sort_by_key(|(lemma, _, tag)| (*lemma, tag_ids[tag]));
        } else {
            lines.par_sort_by(|(lemma, _, _), (other_lemma, _, _)| lemma.cmp(other_lemma));
        }

        let mut entries = Vec::with_capacity(lines.len());
        for (lemma, form, tag) in lines {
            let next_id = u16::try_from(tag_ids.len()).expect("there are less than 65536 tags");
            entries.push((lemma, form, *tag_ids.entry(tag).or_insert(next_id)));
        }
        let mut tags: Vec<_> = tag_ids.iter().collect();
        tags.sort_unstable_by_key(|(_, id)| **id);
        synthesizer.tags = tags.into_iter().map(|(tag, _)| tag.to_string()).collect();
        synthesizer.listed_tags = listed_tags;
        synthesizer.forms = if has_paradigms {
            Inflections::with_paradigms(&entries, Direction::LemmasToForms)
        } else {
            let compound_tags = crate::compile::compound_tags(&tag_ids);
            Inflections::with_compounds(&entries, compound_starts, compound_tags, true)
        };

        synthesizer
    }
}

#[cfg(feature = "compile")]
pub(crate) use build::from_dumps;

/// `CatalanSynthesizer.PostagComparator`: gives priority to 3rd person over
/// 1st and to the indicative over other moods.
fn postag_comparator(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let ca: Vec<char> = a.chars().collect();
    let cb: Vec<char> = b.chars().collect();
    if ca.len() > 4 && cb.len() > 4 {
        if a.contains("3S") && b == "1S" {
            return Ordering::Greater;
        }
        if a.contains("1S") && b.contains("3S") {
            return Ordering::Less;
        }
        if a == "VMIP2P00" && b == "VMIS3S00" {
            return Ordering::Greater;
        }
        if b == "VMIP2P00" && a == "VMIS3S00" {
            return Ordering::Less;
        }
        if ca[2] == 'I' && cb[2] != 'I' {
            return Ordering::Greater;
        }
        if cb[2] == 'I' && ca[2] != 'I' {
            return Ordering::Less;
        }
        if ca[4] == '3' && cb[4] == '1' {
            return Ordering::Greater;
        }
        if cb[4] == '1' && ca[4] == '3' {
            return Ordering::Less;
        }
    }
    Ordering::Equal
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_tag() {
        let synth = Synthesizer::new(SynthesizerKind::Default);
        assert_eq!(synth.get_target_pos_tag(&["NN", "VBZ"], "XX"), "VBZ");
        let tags = ["VMIP3S0", "VMM02S0"];
        assert_eq!(synth.get_target_pos_tag(&tags, ""), "VMM02S0");
        assert_eq!(Synthesizer::new(SynthesizerKind::Spanish).get_target_pos_tag(&tags, ""), "VMIP3S0");
    }

    #[test]
    fn spells_french_numbers() {
        for (number, words) in [
            (0, "zéro"),
            (21, "vingt et un"),
            (71, "soixante et onze"),
            (77, "soixante-dix-sept"),
            (80, "quatre-vingts"),
            (91, "quatre-vingt-onze"),
            (100, "cent"),
            (200, "deux cents"),
            (850, "huit cent cinquante"),
            (1100, "onze cents"),
            (1980, "mille neuf cent quatre-vingts"),
            (80_000, "quatre-vingt mille"),
            (3_000_001, "trois millions un"),
        ] {
            assert_eq!(spell_french(number).as_deref(), Some(words));
        }
    }}

/// The words of a French number, by the rules in `fr.sor`
fn spell_french(number: u64) -> Option<String> {
    const SMALL: [&str; 17] = [
        "zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize",
        "quatorze", "quinze", "seize",
    ];
    const TENS: [&str; 7] = ["", "dix", "vingt", "trente", "quarante", "cinquante", "soixante"];
    const GROUPS: [(u64, &str); 4] = [
        (1_000_000_000_000, "billion"),
        (1_000_000_000, "milliard"),
        (1_000_000, "million"),
        (1_000, "mille"),
    ];

    // `is_end`: nothing follows, "vingt" and "cent" only have a plural there
    fn below_thousand(number: usize, is_end: bool) -> String {
        match number {
            0..=16 => SMALL[number].to_string(),
            71 => "soixante et onze".to_string(),
            80 => if is_end { "quatre-vingts" } else { "quatre-vingt" }.to_string(),
            70..=79 => format!("soixante-{}", below_thousand(number - 60, is_end)),
            81..=99 => format!("quatre-vingt-{}", below_thousand(number - 80, is_end)),
            17..=69 => match number % 10 {
                0 => TENS[number / 10].to_string(),
                1 => format!("{} et un", TENS[number / 10]),
                unit => format!("{}-{}", TENS[number / 10], SMALL[unit]),
            },
            _ => {
                let (hundreds, rest) = (number / 100, number % 100);
                let start = if hundreds == 1 { String::new() } else { format!("{} ", SMALL[hundreds]) };
                match rest {
                    0 => format!("{}cent{}", start, if hundreds > 1 && is_end { "s" } else { "" }),
                    _ => format!("{}cent {}", start, below_thousand(rest, is_end)),
                }
            }
        }
    }

    match number {
        0..=999 => return Some(below_thousand(number as usize, true)),
        1100 => return Some("onze cents".to_string()),
        1101..=1199 => return Some(format!("onze cent {}", below_thousand(number as usize % 100, true))),
        _ => {}
    }
    let (size, name) = GROUPS.iter().find(|(size, _)| *size <= number)?;
    let (count, rest) = ((number / size) as usize, number % size);
    let mut words = match (*name, count) {
        (_, 1000..=usize::MAX) => return None,
        ("mille", 1) => name.to_string(),
        ("mille", _) => format!("{} {}", below_thousand(count, false), name),
        (_, 1) => format!("un {}", name),
        _ => format!("{} {}s", below_thousand(count, true), name),
    };
    if rest > 0 {
        words = format!("{} {}", words, spell_french(rest)?);
    }
    Some(words)
}
