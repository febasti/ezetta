//! A dictionary-based tagger.

use crate::{
    tokenizer::{esperanto::EsperantoWords, ukrainian::UkrainianData},
    types::*,
    utils::{
        dictionary::{Dictionary, Inflections},
        swiss,
    },
};
use bimap::BiMap;
use log::error;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::{borrow::Cow, fmt, iter::FusedIterator};

#[derive(Debug, Copy, Clone, Serialize, Deserialize, Hash, Eq, PartialEq, Ord, PartialOrd)]
#[serde(transparent)]
pub(crate) struct WordIdInt(u32);

#[allow(dead_code)] // used in compile module
impl WordIdInt {
    /// The empty string.
    pub(crate) const EMPTY: WordIdInt = WordIdInt(0);
    /// All words of the dictionary which are not in the word set of any matcher.
    pub(crate) const IN_NO_SET: WordIdInt = WordIdInt(u32::MAX);

    pub(crate) fn from_value_unchecked(value: u32) -> Self {
        WordIdInt(value)
    }

    pub fn value(&self) -> u32 {
        self.0
    }

    pub(crate) fn to_bytes(self) -> [u8; 4] {
        self.0.to_be_bytes()
    }

    pub(crate) fn from_bytes(bytes: &[u8]) -> Self {
        WordIdInt(bytes.iter().fold(0, |id, byte| id << 8 | *byte as u32))
    }
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize, Hash, Eq, PartialEq, Ord, PartialOrd)]
#[serde(transparent)]
pub(crate) struct PosIdInt(u16);

impl PosIdInt {
    #[allow(dead_code)] // used in compile module
    pub(crate) fn from_value_unchecked(value: u16) -> Self {
        PosIdInt(value)
    }

    pub fn value(&self) -> u16 {
        self.0
    }
}

/// A potentially identified word. If it is identified as a known word, many optimizations can be applied.
/// The ID never changes the result, it is only a faster way to get it.
#[derive(Clone)]
pub struct WordId<'t>(pub(crate) Cow<'t, str>, pub(crate) Option<WordIdInt>);

impl<'t> PartialEq for WordId<'t> {
    fn eq(&self, other: &Self) -> bool {
        self.0 == other.0
    }
}

impl<'t> fmt::Debug for WordId<'t> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let id_str = if let Some(id) = self.1 {
            id.0.to_string()
        } else {
            "none".into()
        };

        write!(f, "{:?}<id={}>", self.0, id_str)
    }
}

impl<'t> WordId<'t> {
    pub(crate) fn to_owned_id(&self) -> owned::WordId {
        owned::WordId(self.0.to_string())
    }

    pub(crate) fn id(&self) -> &Option<WordIdInt> {
        &self.1
    }

    pub(crate) fn empty() -> Self {
        WordId("".into(), Some(WordIdInt::EMPTY))
    }

    /// Gets the word as string.
    pub fn as_str(&'t self) -> &'t str {
        self.0.as_ref()
    }
}

#[derive(Copy, Clone, PartialEq)]
pub(crate) enum SpecialPos {
    None = 0,
    Unknown = 1,
    SentStart = 2,
    SentEnd = 3,
}

impl SpecialPos {
    pub fn as_str(&self) -> &'static str {
        match &self {
            SpecialPos::None => "",
            SpecialPos::Unknown => "UNKNOWN",
            SpecialPos::SentStart => "SENT_START",
            SpecialPos::SentEnd => "SENT_END",
        }
    }

    #[allow(dead_code)] // used in compile module
    pub fn iter() -> impl Iterator<Item = &'static str> + 'static {
        [
            SpecialPos::None,
            SpecialPos::Unknown,
            SpecialPos::SentStart,
            SpecialPos::SentEnd,
        ]
        .iter()
        .map(|pos| pos.as_str())
    }
}

#[derive(Clone, Copy, PartialEq)]
enum InnerPosId<'t> {
    Normal(&'t str, PosIdInt),
    Special(SpecialPos),
}

/// An identified part-of-speech tag. POS tags are treated as a closed set so every POS tag is identified.
#[derive(Clone, Copy, PartialEq)]
pub struct PosId<'t> {
    inner: InnerPosId<'t>,
}

impl<'t> fmt::Debug for PosId<'t> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}<id={}>", self.as_str(), self.id().0)
    }
}

impl<'t> PosId<'t> {
    pub(crate) fn regular(text: &'t str, id: PosIdInt) -> Self {
        PosId {
            inner: InnerPosId::Normal(text, id),
        }
    }

    pub(crate) fn special(special: SpecialPos) -> Self {
        PosId {
            inner: InnerPosId::Special(special),
        }
    }

    /// Converts this ID to an owned ID.
    pub fn to_owned_id(&self) -> owned::PosId {
        owned::PosId(self.as_str().to_string(), self.id())
    }

    pub(crate) fn id(&self) -> PosIdInt {
        match &self.inner {
            InnerPosId::Normal(_, id) => *id,
            InnerPosId::Special(special) => PosIdInt(*special as u16),
        }
    }

    /// Gets the part-of-speech as string.
    pub fn as_str(&self) -> &'t str {
        match &self.inner {
            InnerPosId::Normal(text, _) => *text,
            InnerPosId::Special(special) => special.as_str(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct TaggerLangOptions {
    /// Whether to use a heuristic to split potential compound words.
    pub use_compound_split_heuristic: bool,
    /// Whether to always add tags for a lowercase version of the word when assigning part-of-speech tags.
    pub always_add_lower_tags: bool,
    /// Used part-of-speech tags which are not in the tagger dictionary.
    pub extra_tags: Vec<String>,
    /// Whether to retain the last tag if disambiguation leads to an empty tag.
    /// Language-specific in LT so it has to be an option.
    pub retain_last: bool,
    /// Whether to run the Arabic prefix/suffix stemming after the dictionary
    /// lookup (LT's `ArabicTagger.additionalTags`).
    #[serde(default)]
    pub arabic_stemming: bool,
    /// Whether words like "goin'" have the tags of "going" (`EnglishTagger`)
    #[serde(default)]
    pub adds_final_g: bool,
    /// Whether accents can show emphasis, as in the Dutch "één". They are ignored if the word has no tags with them.
    #[serde(default)]
    pub ignore_emphasis: bool,
    /// Whether the readings depend on the capitals and the words around as in LT's `GermanTagger`.
    #[serde(default)]
    pub german: bool,
    /// Whether the dictionary has so many forms of each lemma that it is stored as paradigms
    #[serde(default)]
    pub has_paradigms: bool,
}

impl Default for TaggerLangOptions {
    fn default() -> Self {
        TaggerLangOptions {
            use_compound_split_heuristic: false,
            always_add_lower_tags: false,
            arabic_stemming: false,
            adds_final_g: false,
            ignore_emphasis: false,
            german: false,
            has_paradigms: false,
            extra_tags: Vec::new(),
            retain_last: false,
        }
    }
}

/// Reads and writes the tags as list ordered by ID.
mod tag_store_serde {
    use super::*;

    pub fn serialize<S: Serializer>(
        tag_store: &BiMap<String, PosIdInt>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        let mut tags: Vec<_> = tag_store.iter().map(|(tag, id)| (id, tag)).collect();
        tags.sort();
        serializer.collect_seq(tags.into_iter().map(|(_, tag)| tag))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<BiMap<String, PosIdInt>, D::Error> {
        Ok(Vec::<String>::deserialize(deserializer)?
            .into_iter()
            .enumerate()
            .map(|(id, tag)| (tag, PosIdInt(id as u16)))
            .collect())
    }
}

#[derive(Clone, Copy)]
pub(crate) enum AddLower {
    Always,
    IfEmpty,
    Never,
}

#[derive(Clone)]
pub(crate) struct RawTagIter<'a> {
    tagger: &'a Tagger,
    readings: std::vec::IntoIter<(String, PosIdInt)>,
}

impl<'a> Iterator for RawTagIter<'a> {
    type Item = WordData<'a>;

    fn next(&mut self) -> Option<Self::Item> {
        self.readings.next().map(|(lemma, pos_id)| {
            WordData::new(
                self.tagger.id_word(lemma.into()),
                PosId::regular(self.tagger.str_for_pos_id(&pos_id), pos_id),
            )
        })
    }
}

impl<'a> FusedIterator for RawTagIter<'a> {}
impl<'a> ExactSizeIterator for RawTagIter<'a> {
    fn len(&self) -> usize {
        self.readings.len()
    }
}

#[derive(Clone)]
struct StrictTagIter<'a> {
    tag_iter: RawTagIter<'a>,
    lower_tag_iter: Option<RawTagIter<'a>>,
}

impl<'a> Iterator for StrictTagIter<'a> {
    type Item = WordData<'a>;

    fn next(&mut self) -> Option<Self::Item> {
        self.tag_iter.next().or_else(|| {
            self.lower_tag_iter
                .as_mut()
                .and_then(|lower_iter| lower_iter.next())
        })
    }
}

impl<'a> FusedIterator for StrictTagIter<'a> {}
impl<'a> ExactSizeIterator for StrictTagIter<'a> {
    fn len(&self) -> usize {
        self.tag_iter.len()
            + self
                .lower_tag_iter
                .as_ref()
                .map_or(0, |lower_iter| lower_iter.len())
    }
}

const MAX_COMPOUND_PARTS: usize = 4;
const MIN_COMPOUND_END: isize = 4;

/// Names and endings which look like the last part of a compound, but are none ("Vögelchen")
const NO_COMPOUND_ENDS: &[&str] = &["Chen", "Lein", "Isch", "Lich"];

/// Prefixes of German verbs. Verbs with other prefixes are in the dictionary.
const VERB_PREFIXES: &[&str] = &[
    "ab", "an", "auf", "aus", "be", "bei", "durch", "ein", "ent", "er", "fort", "her", "heran",
    "heraus", "herein", "herum", "herunter", "hin", "hinaus", "hinein", "hoch", "los", "mit",
    "nach", "nieder", "raus", "rein", "rum", "runter", "um", "unter", "ver", "voll", "vor",
    "voran", "vorbei", "weg", "weiter", "wieder", "zer", "zu", "zurück", "zusammen", "über",
];

/// Those of [VERB_PREFIXES] which never stand before a "zu"
const INSEPARABLE_PREFIXES: &[&str] = &["be", "ent", "er", "ver", "zer"];

/// They make an adjective stronger.
const ELATIVE_STARTS: &[&str] = &[
    "bitter", "dunkel", "erz", "extra", "früh", "gemein", "hyper", "lau", "mega", "minder", "stock", "super", "tod",
    "ultra", "un", "ur",
];

/// An iterator over [WordData].
#[derive(Clone)]
pub struct TagIter<'a> {
    tagger: &'a Tagger,
    tag_iter: StrictTagIter<'a>,
    prefix: Option<String>,
    /// A compound like "Hausbau" is no verb although its last part is one
    skip_verbs: bool,
    /// "umzufassen": the readings are those of "fassen", as an infinitive with "zu"
    is_zu_infinitive: bool,
}

impl<'a> Iterator for TagIter<'a> {
    type Item = WordData<'a>;

    fn next(&mut self) -> Option<Self::Item> {
        let skip_verbs = self.skip_verbs;
        let is_zu_infinitive = self.is_zu_infinitive;
        let mut readings = self
            .tag_iter
            .by_ref()
            .filter(|data| !(skip_verbs && data.pos().as_str().starts_with("VER")))
            .filter(|data| !is_zu_infinitive || data.pos().as_str().starts_with("VER:INF"));
        readings.next().map(|data| {
            let lemma = if let Some(prefix) = self.prefix.as_ref().filter(|prefix| prefix.ends_with('-')) {
                self.tagger.id_word(format!("{}{}", prefix, data.lemma().as_str()).into())
            } else if let Some(prefix) = &self.prefix {
                self.tagger
                    .id_word(format!("{}{}", prefix, data.lemma().as_str().to_lowercase()).into())
            } else {
                data.lemma().clone()
            };

            let pos = if is_zu_infinitive {
                self.tagger.id_tag_stored(&data.pos().as_str().replacen("INF", "EIZ", 1))
            } else {
                *data.pos()
            };
            WordData::new(lemma, pos)
        })
    }
}

impl<'a> FusedIterator for TagIter<'a> {}

/// The lexical tagger.
/// Created from a dictionary that looks like this:
///
/// ```raw
/// actualize   actualize   VB
/// actualize   actualize   VBP
/// actualized  actualize   VBD
/// actualized  actualize   VBN
/// actualizes  actualize   VBZ
/// actualizing actualize   VBG
/// actually    actually    RB
/// ```
///
/// i.e. one word (left) associated with one or more pairs of lemma (middle) and POS (part-of-speech) tag (right).
/// From this structure, the tagger must be able to look up:
/// 1. lemma and pos by word: all lemmas and POS tags associated with a given word.
///
/// (1) is called extensively (at least once for every word) so it has to be as fast as possible.
///
/// ## Implementation
///
/// The readings are stored as [Inflections] from the word to its lemmas, tagged with the ID of the POS tag.
///
/// Each POS tag has a 16-bit ID. POS tags are a closed set, so this allows e.g. storing a set of IDs of matching tags
/// for a regex instead of actually evaluating it in the matcher logic.
///
/// Words which are in the word set of any matcher have a 32-bit ID, for the same reason. Words are not a closed set, so
/// for other words the matcher has to be evaluated.
#[derive(Default, Serialize, Deserialize, Clone)]
pub struct Tagger {
    pub(crate) readings: Inflections,
    /// IDs of the words which are in the word set of any matcher. Also contains known words without readings.
    pub(crate) word_ids: Dictionary,
    #[serde(with = "tag_store_serde")]
    pub(crate) tag_store: BiMap<String, PosIdInt>,
    pub(crate) lang_options: TaggerLangOptions,
    /// Only for Ukrainian
    pub(crate) ukrainian: Option<Box<UkrainianData>>,
    /// Only for Esperanto, whose words are not in the dictionary
    pub(crate) esperanto: Option<Box<EsperantoWords>>,
    /// For the languages which skip English words
    pub(crate) english: Option<Box<super::english::EnglishWords>>,
    /// Only for German: finds the last part of a compound, which decides its readings
    pub(crate) splitter: Option<Box<super::splitter::CompoundSplitter>>,
    /// Whether unknown words with "ss" have the readings of the word with "ß": `SwissGermanTagger`
    #[serde(skip)]
    pub(crate) is_swiss: bool,
}

impl Tagger {
    /// Looks up the given word in the dictionary and returns
    /// corresponding [WordData].
    pub(crate) fn get_raw(&self, word: &str) -> RawTagIter {
        let readings: Vec<_> = self
            .readings
            .get(word)
            .into_iter()
            .map(|(lemma, pos)| (lemma, PosIdInt(pos)))
            .collect();

        RawTagIter {
            tagger: &self,
            readings: readings.into_iter(),
        }
    }

    #[allow(dead_code)] // used in compile module
    pub(crate) fn lang_options(&self) -> &TaggerLangOptions {
        &self.lang_options
    }

    /// Same as [get_tags] but optionally:
    /// - Adds tags for the lower variant of the word (if `add_lower` is `AddLower::Always`).
    /// - Adds tags for the lower variant of the word if no [WordData] is found otherwise.
    /// (if `add_lower` is `AddLower::IfEmpty`).
    /// Whether a text consists of known words, so that it can be the start of a German compound.
    fn is_compound_start(&self, text: &str, max_parts: usize) -> bool {
        const MIN_PART_LENGTH: usize = 3;
        // letters between the parts
        const LINKS: &[&str] = &["", "-", "s", "es", "n", "en", "er", "e"];
        let is_word = |part: &str| {
            part.chars().count() >= MIN_PART_LENGTH
                && (self.is_known(&part.to_lowercase())
                    || self.is_known(&crate::utils::apply_to_first(part, |c| {
                        c.to_uppercase().collect()
                    })))
        };
        if LINKS
            .iter()
            .filter_map(|link| text.strip_suffix(link).map(|part| (link, part)))
            // letters like in "U-Bahn" need the hyphen, "Gestern" is not "G", "e" and "Stern"
            .any(|(link, part)| {
                is_word(part) || (self.is_known(part) && (*link == "-" || part.chars().nth(1).is_some()))
            })
        {
            return true;
        }
        max_parts > 2
            && text
                .char_indices()
                .skip(MIN_PART_LENGTH)
                .any(|(i, _)| is_word(&text[i..]) && self.is_compound_start(&text[..i], max_parts - 1))
    }

    fn get_strict_tags(&self, word: &str, add_lower: AddLower) -> StrictTagIter {
        let mut tag_iter = self.get_raw(&word);
        let mut lower_tag_iter = if (matches!(add_lower, AddLower::Always)
            || (matches!(add_lower, AddLower::IfEmpty) && tag_iter.len() == 0))
        {
            let lower = word.to_lowercase();

            if (word != lower)
                && (crate::utils::is_title_case(word) || crate::utils::is_uppercase(word))
            {
                Some(self.get_raw(&lower))
            } else {
                None
            }
        } else {
            None
        };

        // the readings of Dutch compounds are taken from their last part: "Rusland" is no "rus-land", and "Wereldoorlog"
        // at the start of a sentence is only the lowercase word
        if self.lang_options.ignore_emphasis && lower_tag_iter.as_ref().map_or(false, |iter| iter.len() != 0) {
            if !self.readings.is_stored(word) {
                tag_iter = self.no_readings();
            } else if !self.readings.is_stored(&word.to_lowercase()) {
                lower_tag_iter = None;
            }
        }

        StrictTagIter {
            tag_iter,
            lower_tag_iter,
        }
    }

    fn no_readings(&self) -> RawTagIter {
        RawTagIter { tagger: self, readings: Vec::new().into_iter() }
    }

    #[allow(dead_code)] // used by compile module
    pub(crate) fn tag_store(&self) -> &BiMap<String, PosIdInt> {
        &self.tag_store
    }

    /// Gets the string associated with a POS ID.
    fn str_for_pos_id(&self, id: &PosIdInt) -> &str {
        self.tag_store
            .get_by_right(id)
            .expect("only valid pos ids are created")
    }

    /// Tags the given string representation of a part-of-speech tag.
    /// Part-of-speech tags are treated as a closed set so each valid part-of-speech tag will get a numerical id.
    /// Like [Tagger::id_tag], but the returned [PosId] borrows the tag
    /// string from the tag store so it can be stored in a [Word] created at
    /// runtime. Unknown tags fall back to UNKNOWN like `id_tag`.
    pub(crate) fn id_tag_stored(&self, tag: &str) -> PosId<'_> {
        if let Some(id) = self.tag_store.get_by_left(tag) {
            let stored = self
                .tag_store
                .get_by_right(id)
                .expect("tag store ids are dense");
            PosId::regular(stored, *id)
        } else {
            error!(
                "'{}' not found in tag store, please add it to the `extra_tags`. Using UNKNOWN instead.",
                tag
            );
            let id = self
                .tag_store
                .get_by_left("UNKNOWN")
                .expect("UNKNOWN tag must exist in tag store");
            let stored = self
                .tag_store
                .get_by_right(id)
                .expect("tag store ids are dense");
            PosId::regular(stored, *id)
        }
    }

    pub fn id_tag<'a>(&self, tag: &'a str) -> PosId<'a> {
        PosId::regular(
            tag,
            *self.tag_store.get_by_left(tag).unwrap_or_else(|| {
                error!(
                    "'{}' not found in tag store, please add it to the `extra_tags`. Using UNKNOWN instead.",
                    tag
                );
                self.tag_store.get_by_left("UNKNOWN").expect("UNKNOWN tag must exist in tag store")
            }),
        )
    }

    /// Tags the given text.
    /// Unknown words will not get a numerical id.
    pub fn id_word<'a>(&self, text: Cow<'a, str>) -> WordId<'a> {
        let id = if text.is_empty() {
            Some(WordIdInt::EMPTY)
        } else if let Some(id) = self.word_ids.get(&text) {
            Some(WordIdInt::from_bytes(&id))
        // compounds which are not stored can be in a set
        } else if self.readings.is_stored(&text) {
            Some(WordIdInt::IN_NO_SET)
        } else {
            None
        };
        WordId(text, id)
    }

    /// Whether the word is in the dictionary.
    pub fn is_known(&self, word: &str) -> bool {
        self.id_word(word.into()).1.is_some() || self.readings.contains(word)
    }

    /// Get the tags and lemmas (as [WordData]) for the given word.
    ///
    /// # Arguments
    /// * `word`: The word to lookup data for.
    /// * `add_lower`: Whether to add data for the lowercase variant of the word.
    ///     If `None`, will be set according to the language options.
    /// * `use_compound_split_heuristic`: Whether to use a heuristic to split compound words.
    ///     If `None`, will be set according to the language options.
    /// If true, will attempt to find tags for words which are longer than some cutoff and unknown by looking up tags
    /// for substrings from left to right until tags are found or a minimum length reached.
    pub fn get_tags_with_options<'a>(
        &'a self,
        word: &str,
        add_lower: Option<bool>,
        use_compound_split_heuristic: Option<bool>,
    ) -> TagIter<'a> {
        let add_lower = if add_lower.unwrap_or(self.lang_options.always_add_lower_tags) {
            AddLower::Always
        } else {
            AddLower::IfEmpty
        };
        self.find_tags(
            word,
            add_lower,
            use_compound_split_heuristic.unwrap_or(self.lang_options.use_compound_split_heuristic),
        )
    }

    /// Whether the dictionary has the word with its case
    pub(crate) fn has_cased_tags(&self, word: &str) -> bool {
        self.get_strict_tags(word, AddLower::Never).len() != 0
    }

    /// The tags of a word or a compound without those of the lowercase word
    pub(crate) fn get_cased_tags<'a>(&'a self, word: &'a str) -> TagIter<'a> {
        self.find_tags(word, AddLower::Never, self.lang_options.use_compound_split_heuristic)
    }

    fn find_tags<'a>(
        &'a self,
        word: &str,
        add_lower: AddLower,
        use_compound_split_heuristic: bool,
    ) -> TagIter<'a> {
        if self.lang_options.ignore_emphasis {
            if let Some(plain) = super::dutch::with_plain_apostrophe(word) {
                return self.find_tags(&plain, add_lower, use_compound_split_heuristic);
            }
        }
        let mut tags = TagIter {
            tagger: &self,
            tag_iter: self.get_strict_tags(word, add_lower),
            prefix: None,
            skip_verbs: false,
            is_zu_infinitive: false,
        };

        if let Some(words) = &self.esperanto {
            let readings = words.readings(word).into_iter();
            let readings: Vec<_> = readings.map(|(lemma, tag)| (lemma, self.id_tag(&tag).id())).collect();
            tags.tag_iter.tag_iter.readings = readings.into_iter();
            tags.tag_iter.lower_tag_iter = None;
        }
        if self.lang_options.adds_final_g && tags.tag_iter.len() == 0 && word.to_lowercase().ends_with("in'") {
            let without_apostrophe = &word[..word.len() - 1];
            let is_uppercase = !word.chars().any(char::is_lowercase);
            let full_word = format!("{}{}", without_apostrophe, if is_uppercase { "G" } else { "g" });
            tags.tag_iter = self.get_strict_tags(&full_word, if matches!(add_lower, AddLower::Always) { AddLower::Always } else { AddLower::IfEmpty });
        }
        if self.lang_options.ignore_emphasis && tags.tag_iter.len() == 0 {
            let is_word = |part: &str| self.get_strict_tags(part, AddLower::Never).len() != 0;
            if let Some(plain) = super::dutch::without_emphasis(word, is_word) {
                tags.tag_iter = self.get_strict_tags(&plain, AddLower::IfEmpty);
            }
        }

        if self.is_swiss && tags.tag_iter.len() == 0 {
            let spellings = swiss::with_eszett(word).into_iter();
            let mut found = spellings.map(|spelling| self.get_strict_tags(&spelling, add_lower));
            if let Some(tag_iter) = found.find(|tag_iter| tag_iter.len() != 0) {
                tags.tag_iter = tag_iter;
            }
        }

        if let Some(splitter) = self.splitter.as_ref().filter(|_| use_compound_split_heuristic && tags.tag_iter.len() == 0) {
            return self.find_compound_tags(word, add_lower, splitter).unwrap_or(tags);
        }

        // compound splitting heuristic, seems to work reasonably well
        if use_compound_split_heuristic && tags.tag_iter.len() == 0 {
            let n_chars = word.chars().count() as isize;

            if n_chars >= 7 {
                let indices = word
                    .char_indices()
                    .take(std::cmp::max(n_chars - MIN_COMPOUND_END + 1, 0) as usize)
                    .skip(1)
                    .map(|x| x.0);
                // the word always has at least one char if the above condition is satisfied
                // but semantically this is false if no char exists
                let starts_with_uppercase = word.chars().next().map_or(false, |x| x.is_uppercase());

                for i in indices {
                    let is_verb_prefix = VERB_PREFIXES.contains(&word[..i].to_lowercase().as_str());
                    if !is_verb_prefix && !self.is_compound_start(&word[..i], MAX_COMPOUND_PARTS) {
                        continue;
                    }
                    let next = if starts_with_uppercase {
                        crate::utils::apply_to_first(&word[i..], |c| c.to_uppercase().collect())
                    } else {
                        word[i..].to_string()
                    };

                    let next_tags = self.get_strict_tags(
                        &next,
                        if matches!(add_lower, AddLower::Always) {
                            AddLower::Always
                        } else {
                            AddLower::Never
                        },
                    );

                    if next_tags.len() != 0 && !NO_COMPOUND_ENDS.contains(&next.as_str()) {
                        tags = TagIter {
                            tagger: &self,
                            tag_iter: next_tags,
                            prefix: Some(word[..i].to_string()),
                            skip_verbs: !is_verb_prefix,
                            is_zu_infinitive: false,
                        };
                        break;
                    }
                }
            }
        }

        tags
    }

    /// The start of a German compound and its last part, written as a word
    pub(crate) fn compound_end<'w>(&self, word: &'w str) -> Option<(&'w str, String)> {
        let parts = self.splitter.as_ref()?.split(word, true);
        let end = match word.rfind('-') {
            _ if parts.len() > 1 => parts.last()?.as_str(),
            Some(position) => &word[position + 1..],
            None => return None,
        };
        let start = word.get(..word.len().checked_sub(end.len())?)?;
        let is_upper = word.starts_with(char::is_uppercase);
        let end = if is_upper { crate::utils::apply_to_first(end, |c| c.to_uppercase().collect()) } else { end.to_string() };
        Some((start, end))
    }

    /// The readings of an unknown German word from its last part, like in LanguageTool's `GermanTagger`
    fn find_compound_tags<'a>(
        &'a self,
        word: &str,
        add_lower: AddLower,
        splitter: &super::splitter::CompoundSplitter,
    ) -> Option<TagIter<'a>> {
        let add_lower = if matches!(add_lower, AddLower::Always) { AddLower::Always } else { AddLower::Never };
        let has_upper = word.chars().next().map_or(false, char::is_uppercase);
        let as_word = |part: &str| {
            if has_upper {
                crate::utils::apply_to_first(part, |c| c.to_uppercase().collect())
            } else {
                part.to_string()
            }
        };
        let is_prefix = |part: &str| VERB_PREFIXES.contains(&part.to_lowercase().as_str());
        let find = |part: &str, prefix: &str, skip_verbs: bool| {
            let tag_iter = self.get_strict_tags(part, add_lower);
            let prefix = Some(prefix.to_string());
            let tags = TagIter { tagger: self, tag_iter, prefix, skip_verbs, is_zu_infinitive: false };
            Some(tags).filter(|tags| tags.tag_iter.len() != 0)
        };

        // "umzufassen", from "umfassen"
        let prefixes = word.char_indices().skip(2).map(|(position, _)| word.split_at(position));
        let zu_infinitive = prefixes
            .filter(|(prefix, _)| is_prefix(prefix) && !INSEPARABLE_PREFIXES.contains(&prefix.to_lowercase().as_str()))
            .filter_map(|(prefix, rest)| rest.strip_prefix("zu").map(|verb| (prefix.to_lowercase(), verb)))
            .filter_map(|(prefix, verb)| find(verb, &prefix, false))
            .map(|tags| TagIter { is_zu_infinitive: true, ..tags })
            .filter(|tags| tags.clone().next().is_some())
            .last();
        if zu_infinitive.is_some() {
            return zu_infinitive;
        }

        let parts = splitter.split(word, true);
        if let [first, middle @ .., last] = parts.as_slice() {
            let middle: String = middle.iter().map(|part| part.to_lowercase()).collect();
            return find(&as_word(last), &format!("{}{}", first, middle), !is_prefix(first));
        }
        // "ultraschnell"
        for start in ELATIVE_STARTS.iter() {
            let rest = word.strip_prefix(start).filter(|rest| rest.chars().count() > 3);
            if let Some(tags) = rest.and_then(|rest| find(rest, start, start.len() == 2)) {
                return Some(tags);
            }
        }
        // "CDU-Politiker"
        if let Some(position) = word.rfind('-').filter(|position| position + 1 < word.len()) {
            let end = &word[position + 1..];
            let parts = splitter.split(end, true);
            let last = parts.last()?;
            let last = if parts.len() > 1 { as_word(last) } else { last.to_string() };
            let is_right = |tags: &TagIter| {
                let first = tags.clone().next();
                first.map_or(false, |data| ["SUB", "ADJ"].iter().any(|kind| data.pos().as_str().starts_with(kind)))
            };
            let start = &word[..word.len().saturating_sub(last.len())];
            let lower = last.to_lowercase();
            return find(&last, start, false).filter(is_right).or_else(|| find(&lower, start, false).filter(is_right));
        }
        // "heranzoomen"
        let prefixes = word.char_indices().skip(2).map(|(position, _)| word.split_at(position));
        prefixes
            .filter(|(prefix, rest)| is_prefix(prefix) && rest.chars().count() > 2)
            .filter_map(|(prefix, rest)| find(&as_word(rest), prefix, false))
            .last()
    }

    /// Get the tags and lemmas (as [WordData][crate::types::WordData]) for the given word
    /// using the default options of the tagger.
    ///
    /// # Arguments
    /// * `word`: The word to lookup data for.
    pub fn get_tags<'a>(&'a self, word: &str) -> TagIter<'a> {
        self.get_tags_with_options(word, None, None)
    }
}
