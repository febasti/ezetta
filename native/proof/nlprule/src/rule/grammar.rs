use super::engine::composition::{GraphId, MatchGraph, MatchSentence};
use super::synthesizer::{Synthesizer as MorphSynthesizer, SynthesizerKind};
use crate::types::*;
use crate::utils::{self, regex::Regex};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub enum Conversion {
    Nop,
    AllLower,
    StartLower,
    AllUpper,
    StartUpper,
    /// Copy the case of a sample string.
    Preserve,
    /// Lowercase everything, then uppercase the first char.
    FirstUpper,
    /// Remove Arabic diacritics (tashkeel).
    NotAshkeel,
}

impl Conversion {
    /// Converts the case of `input` using `sample` as the case sample
    /// (only used by `Preserve`). Mirrors `CaseConversionHelper.convertCase`.
    fn convert(&self, input: &str, sample: &str) -> String {
        if input.is_empty() {
            return input.to_string();
        }
        match &self {
            Conversion::Nop => input.to_string(),
            Conversion::AllLower => input.to_lowercase(),
            Conversion::StartLower => utils::apply_to_first(input, |c| c.to_lowercase().collect()),
            Conversion::AllUpper => input.to_uppercase(),
            Conversion::StartUpper => utils::apply_to_first(input, |c| c.to_uppercase().collect()),
            Conversion::Preserve => {
                let starts_upper = sample.chars().next().map_or(false, |c| c.is_uppercase());

                if starts_upper {
                    // StringTools.isAllUppercase: all cased chars are uppercase and length > 1
                    let has_lowercase = sample.chars().any(|c| c.is_lowercase());
                    let len = sample.chars().count();

                    if len > 1 && !has_lowercase {
                        input.to_uppercase()
                    } else {
                        utils::apply_to_first(input, |c| c.to_uppercase().collect())
                    }
                } else {
                    input.to_string()
                }
            }
            Conversion::FirstUpper => {
                utils::apply_to_first(&input.to_lowercase(), |c| c.to_uppercase().collect())
            }
            Conversion::NotAshkeel => strip_tashkeel(input),
        }
    }
}

fn strip_tashkeel(input: &str) -> String {
    // Arabic diacritics (tashkeel) Unicode block
    input
        .chars()
        .filter(|c| !('\u{064B}'..='\u{0652}').contains(c))
        .collect()
}

/// An example associated with a [Rule][crate::rule::Rule].
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Example {
    pub(crate) text: String,
    pub(crate) suggestion: Option<Suggestion>,
    /// The `type` attribute: 'triggers_error' examples expect the rule to match
    /// (without checking the replacement).
    pub(crate) kind: Option<String>,
}

impl Example {
    /// Gets the text of this example.
    pub fn text(&self) -> &str {
        &self.text
    }

    /// Gets the suggestion for this example.
    /// * If this is `None`, the associated rule should not trigger for this example.
    /// * If it is `Some`, the associated rule should return a suggestion with equivalent range and suggestions.
    pub fn suggestion(&self) -> Option<&Suggestion> {
        self.suggestion.as_ref()
    }
}

/// A POS tag (or POS tag regular expression) a [Match] synthesizes forms for.
/// Mirrors the `postag`, `postag_regexp` and `postag_replace` attributes
/// of LanguageTool's `match` element.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub enum PosTagSelector {
    /// An exact POS tag.
    Exact(String),
    /// A regular expression over POS tags (full match), with an optional replacement
    /// applied to matched tags (Java `replaceAll` semantics).
    Regex {
        regex: Regex,
        /// The raw postag string; what the synthesis target is made of when no reading
        /// matches (mirroring `MatchState.getTargetPosTag`'s empty fallback).
        raw: String,
        replace: Option<String>,
        /// Whether the replaced tag is adjusted by the synthesizer
        sets_pos: bool,
    },
}

/// Marks a word of which no form was found. LT suggests it between parentheses, "un (tribu)"; it is used like that
/// until the match is complete and left out then, since it corrects nothing.
pub(crate) const NO_FORM: char = '\u{E010}';

impl PosTagSelector {
    /// The target if no tag of the word matches: LT makes the replacement in the pattern itself, so that
    /// "V .* ppa .*" becomes "V .*ind impa 3 s"
    pub(crate) fn unmatched_target(regex: &Regex, raw: &str, replace: Option<&String>) -> String {
        replace.map_or_else(|| raw.to_string(), |replace| regex.replace_all(raw, replace))
    }

    /// Mirrors `MatchState.getTargetPosTag`: computes the POS tag used as the
    /// synthesis target from the POS tags of the matched token's readings.
    fn target_pos_tag(
        &self,
        pos_tags: &[String],
        synth: &MorphSynthesizer,
        static_lemma: bool,
    ) -> String {
        match self {
            PosTagSelector::Exact(tag) => tag.clone(),
            PosTagSelector::Regex {
                regex,
                raw,
                replace,
                sets_pos,
            } => {
                let matching: Vec<&str> = pos_tags
                    .iter()
                    .filter(|tag| regex.is_match(tag))
                    .map(|tag| tag.as_str())
                    .collect();

                if matching.is_empty() {
                    // mirror Java: the target is made of the raw postag string,
                    // later interpreted as a regular expression for the synthesis
                    let target = Self::unmatched_target(regex, raw, replace.as_ref().filter(|_| !static_lemma));
                    return if *sets_pos { synth.pos_tag_correction(target) } else { target };
                }

                let target = synth.get_target_pos_tag(&matching, "");

                match replace {
                    Some(replace) if static_lemma => {
                        // only the (last) target tag is replaced
                        regex.replace_all(&target, replace)
                    }
                    Some(replace) => {
                        // each matched tag is replaced, joined as an alternation
                        matching
                            .iter()
                            .map(|tag| regex.replace_all(tag, replace))
                            .map(|tag| if *sets_pos { synth.pos_tag_correction(tag) } else { tag })
                            .collect::<Vec<_>>()
                            .join("|")
                    }
                    _ => target,
                }
            }
        }
    }
}

/// Mirrors LanguageTool's `Match` (the XML `match` element inside suggestions and messages):
/// formats a matched token into the string(s) used in a suggestion.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Match {
    pub(crate) id: GraphId,
    pub(crate) conversion: Conversion,
    pub(crate) regex_replacer: Option<(Regex, String)>,
    /// `postag` (+ `postag_regexp`, `postag_replace`): synthesize a form of the matched
    /// token with the target POS tag.
    pub(crate) postag: Option<PosTagSelector>,
    /// Element content used as a static lemma which is synthesized
    /// (e.g. `<match no="1" postag="VBN">word</match>`).
    pub(crate) static_lemma: Option<String>,
    /// The `text` attribute: a literal replacement text.
    pub(crate) text: Option<String>,
    /// Whether skipped tokens (between this element and the next pattern element) are
    /// appended to the output (`include_skipped="all"`), or whether *only* the skipped
    /// tokens are output (`include_skipped="following"`).
    pub(crate) include_skipped: Option<IncludeSkipped>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum IncludeSkipped {
    /// Output only the skipped tokens.
    Following,
    /// Output the token text followed by the skipped tokens.
    All,
}

/// POS tags marking special pseudo-readings. Synthesis is skipped for these
/// (mirroring `toFinalString`'s `oneForm` handling).
/// Tags which are no tags of the word in LanguageTool. The last two mark words without a tag.
pub(crate) const SPECIAL_TAGS: [&str; 5] = ["SENT_START", "SENT_END", "PARAGRAPH_END", "", "UNKNOWN"];


// ---------------------------------------------------------------------------
// English a/an determiner synthesis (LT `EnglishSynthesizer`'s +DT / +INDT tags)
// ---------------------------------------------------------------------------

mod avsan {
    use once_cell::sync::Lazy;
    use std::collections::HashSet;

    struct Sets {
        requiring_a: HashSet<String>,
        requiring_an: HashSet<String>,
    }

    static SETS: Lazy<Sets> = Lazy::new(|| {
        fn load(text: &'static str) -> HashSet<String> {
            let mut set = HashSet::new();
            for line in text.lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                if let Some(word) = line.strip_prefix('*') {
                    // case-sensitive entry
                    set.insert(word.trim().to_string());
                } else {
                    set.insert(line.to_lowercase());
                }
            }
            set
        }
        Sets {
            requiring_a: load(include_str!("../../configs/en/det_a.txt")),
            requiring_an: load(include_str!("../../configs/en/det_an.txt")),
        }
    });

    fn lowercase_first_if_capitalized(word: &str) -> String {
        let mut chars = word.chars();
        match chars.next() {
            Some(c) if c.is_uppercase() => {
                let rest: String = chars.collect();
                // only lowercase when the word is not all-uppercase
                if !rest.chars().all(|x| !x.is_lowercase()) {
                    c.to_lowercase().collect::<String>() + &rest
                } else {
                    word.to_string()
                }
            }
            _ => word.to_string(),
        }
    }

    /// Mirrors `AvsAnRule.suggestAorAn`: returns "a word" / "an word", or the
    /// plain word when the determiner is unknown.
    pub(crate) fn lowercase_first_pub(word: &str) -> String {
        lowercase_first_if_capitalized(word)
    }

    pub(crate) fn suggest_a_or_an(orig_word: &str) -> String {
        let mut word = orig_word.to_string();
        let parts: Vec<&str> = word
            .split(|c: char| matches!(c, '-' | '"' | '\u{201C}' | '\'' | '\u{2018}' | '(' | ')' | '[' | ']'))
            .collect();
        if let Some(first) = parts.first() {
            if !first.eq_ignore_ascii_case("a") {
                word = first.to_string();
            }
        }
        let cleaned: String = word
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || "α.;,:'".contains(*c))
            .collect();
        if !cleaned.is_empty() {
            word = cleaned;
        } else {
            return orig_word.to_string();
        }

        let in_a = SETS.requiring_a.contains(&word.to_lowercase())
            || SETS.requiring_a.contains(&word);
        let in_an = SETS.requiring_an.contains(&word.to_lowercase())
            || SETS.requiring_an.contains(&word);

        let use_a = if in_a && in_an {
            true // A_OR_AN -> "a"
        } else if in_a {
            true
        } else if in_an {
            false
        } else {
            let first = word.chars().next().unwrap_or('a');
            let is_vowel = matches!(
                first.to_lowercase().next(),
                Some('a') | Some('e') | Some('i') | Some('o') | Some('u')
            );
            let all_upper =
                word.chars().any(char::is_alphabetic) && word.chars().all(|c| !c.is_lowercase());
            let mixed = word.chars().any(char::is_uppercase)
                && word.chars().any(char::is_lowercase);
            if all_upper || mixed {
                return orig_word.to_string();
            }
            !is_vowel
        };

        if use_a {
            format!("a {}", lowercase_first_if_capitalized(orig_word))
        } else {
            format!("an {}", lowercase_first_if_capitalized(orig_word))
        }
    }
}

impl Match {
    /// Formats the referenced token into the string(s) to use in a suggestion.
    /// Mirrors `MatchState.toFinalString`. Returns possibly multiple forms
    /// (synthesis can produce more than one word form).
    pub(crate) fn apply(
        &self,
        sentence: &MatchSentence,
        graph: &MatchGraph,
        synth: Option<&MorphSynthesizer>,
    ) -> Vec<String> {
        let group = graph.by_id(self.id);
        let mut token_text = group.text(sentence).to_string();
        // the word itself has a straight apostrophe
        let is_normalized = |token: &Token| token.word().as_str().contains('\'') || token.chunks().iter().any(|chunk| chunk == "containsTypographicApostrophe");
        if token_text.contains('’') && group.tokens(sentence).any(is_normalized) {
            token_text = token_text.replace('’', "'");
        }

        // the base text: a literal text, the static lemma or the token text
        let original = match (&self.text, &self.static_lemma) {
            (Some(text), _) => text.clone(),
            (None, Some(lemma)) => lemma.clone(),
            (None, None) => token_text.clone(),
        };

        let mut forms = vec![original.clone()];

        if let Some((regex, replacement)) = &self.regex_replacer {
            if synth.map_or(false, |synth| synth.kind() == SynthesizerKind::Arabic) {
                forms = vec![crate::tokenizer::ar_stem::remove_tashkeel(&original)];
            }
            forms = forms
                .into_iter()
                .map(|form| regex.replace_all(&form, replacement))
                .collect();
        }

        if let Some(postag) = &self.postag {
            // EnglishSynthesizer's special determiner tags
            match postag {
                PosTagSelector::Exact(tag) if tag == "_spell_number_" => {
                    if let Some(words) = synth.and_then(|synth| synth.spell_number(&token_text)) {
                        return vec![self.conversion.convert(&words, &original)];
                    }
                }
                PosTagSelector::Exact(tag) if tag == "+DT" => {
                    let word = forms.first().cloned().unwrap_or_default();
                    return vec![
                        avsan::suggest_a_or_an(&word),
                        format!("the {}", avsan::lowercase_first_pub(&word)),
                    ];
                }
                PosTagSelector::Exact(tag) if tag == "+INDT" => {
                    let word = forms.first().cloned().unwrap_or_default();
                    return vec![avsan::suggest_a_or_an(&word)];
                }
                PosTagSelector::Regex { raw, .. } if raw.ends_with("\\+DT") => {
                    if let Some(synth) = synth {
                        let target = raw.trim_end_matches("\\+DT").to_string();
                        let re = crate::utils::regex::Regex::new(target);
                        let mut out = Vec::new();
                        let readings: Vec<String> = graph
                            .by_id(self.id)
                            .tokens(sentence)
                            .flat_map(|token| {
                                token
                                    .word()
                                    .tags()
                                    .iter()
                                    .map(|tag| tag.lemma().as_str().to_string())
                            })
                            .collect();
                        for lemma in readings {
                            for form in sorted(synth.synthesize_regex(&lemma, &re)) {
                                let prefixed = format!("the {}", form);
                                if !out.contains(&prefixed) {
                                    out.push(prefixed);
                                }
                            }
                        }
                        if !out.is_empty() {
                            return out;
                        }
                    }
                }
                PosTagSelector::Regex { raw, .. } if raw.ends_with("\\+INDT") => {
                    if let Some(synth) = synth {
                        let target = raw.trim_end_matches("\\+INDT").to_string();
                        let re = crate::utils::regex::Regex::new(target);
                        let mut out = Vec::new();
                        let readings: Vec<String> = graph
                            .by_id(self.id)
                            .tokens(sentence)
                            .flat_map(|token| {
                                token
                                    .word()
                                    .tags()
                                    .iter()
                                    .map(|tag| tag.lemma().as_str().to_string())
                            })
                            .collect();
                        for lemma in readings {
                            for form in sorted(synth.synthesize_regex(&lemma, &re)) {
                                let prefixed = avsan::suggest_a_or_an(&form);
                                if !out.contains(&prefixed) {
                                    out.push(prefixed);
                                }
                            }
                        }
                        if !out.is_empty() {
                            return out;
                        }
                    }
                }
                _ => {}
            }

            if let Some(synth) = synth {
                // the POS tags of the matched token's (real) readings
                let pos_tags: Vec<String> = graph
                    .by_id(self.id)
                    .tokens(sentence)
                    .flat_map(|token| {
                        token
                            .word()
                            .tags()
                            .iter()
                            .map(|tag| tag.pos().as_str().to_string())
                    })
                    .filter(|pos| !SPECIAL_TAGS.contains(&pos.as_str()))
                    .collect();

                // the lemmas and tags of the readings used for synthesis: the static lemma (single pseudo-reading),
                // or the token's readings
                let synth_readings: Vec<(String, String)> = match (&self.static_lemma, postag) {
                    (Some(lemma), PosTagSelector::Exact(tag)) => vec![(lemma.clone(), tag.clone())],
                    (Some(lemma), PosTagSelector::Regex { raw, .. }) => vec![(lemma.clone(), raw.clone())],
                    (None, _) => graph
                        .by_id(self.id)
                        .tokens(sentence)
                        .flat_map(|token| token.word().tags())
                        .map(|reading| (reading.lemma().as_str().to_string(), reading.pos().as_str().to_string()))
                        .collect(),
                };

                let mut word_forms: Vec<String> = Vec::new();

                match postag {
                    PosTagSelector::Exact(tag) => {
                        let mut set: Vec<String> = synth_readings
                            .iter()
                            .flat_map(|(lemma, _)| synth.with_compounds(sentence.tagger(), lemma, |lemma| synth.lookup(lemma, tag)))
                            .collect();
                        set.sort();
                        set.dedup();
                        word_forms = set;
                    }
                    PosTagSelector::Regex { .. } => {
                        {
                            let target = postag.target_pos_tag(
                                &pos_tags,
                                synth,
                                self.static_lemma.is_some(),
                            );
                            if !target.is_empty() {
                                // the target tag is used as a regular expression itself,
                                // mirroring synthesize(token, target, true)
                                word_forms = synth_readings
                                    .iter()
                                    .flat_map(|(lemma, tag)| {
                                        synth.with_compounds(sentence.tagger(), lemma, |lemma| synth.synthesize_reading(lemma, tag, &target))
                                    })
                                    .collect();
                                word_forms.sort();
                                word_forms.dedup();
                            }
                        }

                        if word_forms.is_empty() && !token_text.is_empty() {
                            // no form could be synthesized: LT marks this by parenthesizing the token
                            word_forms = vec![format!("{}({})", NO_FORM, token_text)];
                        }
                    }
                }

                if word_forms.is_empty() {
                    // exact synthesis found nothing: fall back to the plain token text
                    word_forms = vec![token_text.clone()];
                }

                forms = word_forms;
            }
        }

        // apply the case conversion using the original text as the sample
        forms = forms
            .into_iter()
            .map(|form| self.conversion.convert(&form, self.text.as_ref().unwrap_or(&token_text)))
            .collect();

        // append skipped tokens if requested
        if self.include_skipped.is_some() {
            let is_only_skipped = matches!(self.include_skipped, Some(IncludeSkipped::Following));
            let skipped = skipped_tokens_text(self.id, sentence, graph, is_only_skipped);
            if is_only_skipped {
                return vec![skipped];
            }
            for form in &mut forms {
                form.push_str(&skipped);
            }
        }

        forms
    }

    pub(crate) fn has_conversion(&self) -> bool {
        !matches!(self.conversion, Conversion::Nop)
    }
}

fn sorted(mut forms: Vec<String>) -> Vec<String> {
    forms.sort();
    forms
}

/// Gets the text of the tokens skipped between the graph element `id` and the next element.
fn skipped_tokens_text(id: GraphId, sentence: &MatchSentence, graph: &MatchGraph, is_only_skipped: bool) -> String {
    let next_index = match graph.find_index(GraphId(id.0 + 1)) {
        Some(index) => index,
        None => return String::new(),
    };
    let end = graph.by_id(id).tokens(sentence).last().map(|token| token.span().char().end);
    let next_start = graph.by_index(next_index).tokens(sentence).next().map(|token| token.span().char().start);
    let (end, next_start) = match (end, next_start) {
        (Some(end), Some(next_start)) => (end, next_start),
        _ => return String::new(),
    };

    let mut text = String::new();
    let skipped = sentence.iter().filter(|token| token.span().char().start >= end && token.span().char().end <= next_start);
    for (i, token) in skipped.enumerate() {
        if token.has_space_before() && !(i == 0 && is_only_skipped) {
            text.push(' ');
        }
        text.push_str(token.word().as_str());
    }
    text
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub enum SynthesizerPart {
    Text(String),
    // Regex with the `fancy_regex` backend is large on the stack
    Match(Box<Match>),
}

/// Where the case of the replacements comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CaseSource {
    /// Only the case conversions of the matches in the suggestion.
    Matches,
    /// The replaced words.
    Words,
    /// Uppercase at the start of a sentence which starts with an uppercase letter (for regex rules).
    SentenceStart,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Synthesizer {
    pub(crate) case: CaseSource,
    /// The language if corrections with words which its tagger does not know are left out (`suppress_misspelled`)
    pub(crate) suppresses_misspelled: Option<String>,
    pub(crate) parts: Vec<SynthesizerPart>,
}

/// Maximum number of replacements generated from one suggestion element.
/// Guards against combinatorial explosion when multiple matches synthesize
/// several word forms each.
const MAX_REPLACEMENTS: usize = 40;

impl Synthesizer {
    /// Applies this synthesizer: builds the replacement strings by concatenating its parts.
    /// Each `match` part may expand to multiple word forms, in which case all
    /// combinations are generated (mirroring how LanguageTool expands suggestions).
    pub fn apply(
        &self,
        sentence: &MatchSentence,
        graph: &MatchGraph,
        start: GraphId,
        _end: GraphId,
        synth: Option<&MorphSynthesizer>,
    ) -> Vec<String> {
        self.finish(self.combine(&self.parts, sentence, graph, synth), sentence, graph, start)
    }

    /// The text of a message. All forms of a correction in it are named, each between the marks for one.
    pub fn apply_message(
        &self,
        sentence: &MatchSentence,
        graph: &MatchGraph,
        start: GraphId,
        synth: Option<&MorphSynthesizer>,
    ) -> String {
        use super::message::{END, START};
        let is_mark = |part: &SynthesizerPart, mark: char| match part {
            SynthesizerPart::Text(text) => text.len() == mark.len_utf8() && text.starts_with(mark),
            SynthesizerPart::Match(_) => false,
        };
        let mut message = String::new();
        let mut rest = &self.parts[..];
        while !rest.is_empty() {
            let opening = rest.iter().position(|part| is_mark(part, START)).unwrap_or(rest.len());
            message.push_str(self.combine(&rest[..opening], sentence, graph, synth).first().map_or("", String::as_str));
            rest = rest.get(opening + 1..).unwrap_or(&[]);
            if let Some(closing) = rest.iter().position(|part| is_mark(part, END)) {
                let forms = self.combine(&rest[..closing], sentence, graph, synth);
                let forms: Vec<String> = forms.iter().map(|form| format!("{}{}{}", START, form.trim(), END)).collect();
                message.push_str(&forms.join(", "));
                rest = &rest[closing + 1..];
            }
        }
        self.finish(vec![message], sentence, graph, start).pop().unwrap_or_default().replace(NO_FORM, "")
    }

    /// All combinations of the forms of the parts.
    fn combine(
        &self,
        parts: &[SynthesizerPart],
        sentence: &MatchSentence,
        graph: &MatchGraph,
        synth: Option<&MorphSynthesizer>,
    ) -> Vec<String> {
        let mut outputs: Vec<String> = vec![String::new()];
        // the space after a missing optional token at the start is dropped
        let mut drops_space = false;

        for (index, part) in parts.iter().enumerate() {
            match part {
                SynthesizerPart::Text(t) => {
                    let text = match t.strip_prefix(' ') {
                        Some(rest) if std::mem::take(&mut drops_space) => rest,
                        _ => t.as_str(),
                    };
                    for output in outputs.iter_mut() {
                        output.push_str(text);
                    }
                }
                SynthesizerPart::Match(m) => {
                    let mut forms = m.apply(sentence, graph, synth);
                    if let Some(language) = &self.suppresses_misspelled {
                        let tagger = sentence.tagger();
                        let has_tags = |word: &str| match language.as_str() {
                            "es" => !crate::tokenizer::spanish::tags(tagger, word).is_empty(),
                            "fr" => !crate::tokenizer::french::tags(tagger, word).is_empty(),
                            _ => tagger.get_tags(word).next().is_some(),
                        };
                        forms.retain(|form| form.is_empty() || has_tags(form));
                    }

                    if forms.is_empty() {
                        return Vec::new();
                    }

                    // like `PatternRuleMatcher.concatWithoutExtraSpace`
                    if forms.len() == 1 && forms[0].is_empty() {
                        let drops_space_before = match parts.get(index + 1) {
                            None => true,
                            Some(SynthesizerPart::Text(text)) => {
                                text.starts_with(|c: char| c.is_whitespace() || ",:;.!?".contains(c))
                            }
                            Some(SynthesizerPart::Match(_)) => false,
                        };
                        for output in outputs.iter_mut() {
                            if drops_space_before && output.ends_with(' ') {
                                output.pop();
                            }
                        }
                        drops_space = outputs.iter().all(|output| output.is_empty());
                        continue;
                    }
                    drops_space = false;

                    let mut next: Vec<String> = Vec::with_capacity(outputs.len() * forms.len());

                    'outer: for output in &outputs {
                        for form in &forms {
                            let mut combined = output.clone();
                            combined.push_str(form);
                            next.push(combined);

                            if next.len() >= MAX_REPLACEMENTS {
                                break 'outer;
                            }
                        }
                    }

                    outputs = next;
                }
            }
        }

        if self.suppresses_misspelled.is_some() {
            // forms which could not be synthesized are in parentheses
            outputs.retain(|output| output.find('(').map_or(true, |start| !output[start..].contains(')')));
        }
        outputs
    }

    /// Adapts the case to the replaced words.
    fn finish(
        &self,
        outputs: Vec<String>,
        sentence: &MatchSentence,
        graph: &MatchGraph,
        start: GraphId,
    ) -> Vec<String> {
        let outputs = outputs.into_iter().map(|x| utils::normalize_whitespace(&x));

        let start_span = graph.by_id(start).span.char().clone();
        let is_at_start = || {
            start_span.start == sentence.span().char().start && sentence.text().starts_with(char::is_uppercase)
        };
        // the replaced part starts with the SENT_START token, then LT always takes the case of the first word
        let includes_sentence_start = start_span == (0..0);
        match self.case {
            CaseSource::Matches if !includes_sentence_start => return outputs.collect(),
            CaseSource::SentenceStart if is_at_start() => {
                return outputs.map(|output| utils::apply_to_first(&output, |c| c.to_uppercase().collect())).collect()
            }
            CaseSource::SentenceStart => return outputs.collect(),
            CaseSource::Matches | CaseSource::Words => {}
        }

        // the texts from the start of the replaced part to the end of the match
        let words: Vec<&str> = graph.groups()[graph.get_index(start)..]
            .iter()
            .flat_map(|group| group.tokens(sentence))
            .map(|token| token.word().as_str())
            .filter(|word| !word.is_empty())
            .collect();
        let first_word = words.first().copied().unwrap_or("");

        // Mirrors `PatternRuleMatcher.createRuleMatch` and the constructor of `RuleMatch`
        if self.case == CaseSource::Words
            && is_uppercase_text(&words)
            && (first_word.replace('\'', "").chars().count() > 1 || words.len() > 1) {
            let original = words.concat();
            outputs
                .map(|output| {
                    let uppercase = output.to_uppercase();
                    let is_mixed_word = is_mixed_case(&output) && !output.contains(' ');
                    if is_mixed_word || uppercase.split_whitespace().collect::<String>() == original {
                        output
                    } else {
                        uppercase
                    }
                })
                .collect()
        } else if first_word.starts_with(char::is_uppercase) {
            outputs.map(|output| utils::apply_to_first(&output, |c| c.to_uppercase().collect())).collect()
        } else {
            outputs.collect()
        }
    }
}

/// Whether there are no lowercase letters in the words, and at least one of them has letters.
fn is_uppercase_text(words: &[&str]) -> bool {
    !words.iter().any(|word| word.chars().any(char::is_lowercase))
        && words.iter().any(|word| word.chars().any(char::is_alphabetic))
}

pub(crate) fn is_mixed_case(word: &str) -> bool {
    let mut chars = word.chars();
    let starts_uppercase = chars.next().map_or(false, char::is_uppercase);
    let has_uppercase = |mut chars: std::str::Chars| chars.any(|c| c.is_alphabetic() && !c.is_lowercase());
    let is_capitalized = starts_uppercase && !has_uppercase(chars);
    word.chars().any(char::is_lowercase) && !is_capitalized && has_uppercase(word.chars())
}
