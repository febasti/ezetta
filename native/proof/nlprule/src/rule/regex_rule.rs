//! Rule-level `<regexp>` rules (LT's regex-on-sentence-text rules, e.g. de
//! `GENANT_SPELLING_RULE`, gl `UNITS_OF_MEASURE_SPACING`). The regex runs
//! against the raw sentence text (not tokens); each match becomes a
//! suggestion whose span is the whole match. `\N` backrefs and
//! `<match no="N"/>` elements refer to capture groups.

use crate::types::{Position, Span, Suggestion};
use crate::utils::regex::Regex;
use serde::{Deserialize, Serialize};

/// A rule-level regexp rule as compiled into the rules binary.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegexRuleDef {
    /// Suggestion source id, `"CATEGORY/RULE_ID[/n]"` like pattern rules.
    pub source: String,
    /// The pattern, already converted from the Java dialect (and `(?i)`
    /// prefixed unless the rule is `case_sensitive="yes"`).
    pub regex: Regex,
    /// No match is reported where one of them matches, too (`RegexAntiPatternFilter`).
    pub(crate) antipatterns: Vec<Regex>,
    /// Replacement alternatives: the parts of each `<suggestion>`.
    pub suggestions: Vec<Vec<RegexSugPart>>,
    /// The parts of the message, like those of a suggestion
    pub message: Vec<RegexSugPart>,
    /// A few words about the mistake
    pub short: Option<String>,
    pub enabled: bool,
    /// Whether the rule is only for the picky mode.
    pub is_picky: bool,
    /// The group which is reported, 0 for the whole match.
    pub mark: usize,
    /// See [Rules::variants](crate::Rules::variants), `None` for all variants.
    pub(crate) variant: Option<u8>,
}

/// One part of a `<suggestion>` element.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum RegexSugPart {
    /// Literal text.
    Lit(String),
    /// `\N` backref or plain `<match no="N"/>`: the text of capture group N.
    Group(usize),
    /// `<match no="N" regexp_match=".." regexp_replace=".."/>`: group N's
    /// text with the first inner-regex match replaced.
    GroupMatch {
        group: usize,
        regex: Regex,
        replace: Vec<ReplacePart>,
    },
}

/// `$k` backref or literal in a `regexp_replace`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ReplacePart {
    Lit(String),
    Ref(usize),
}

impl RegexRuleDef {
    /// Run the rule over a sentence text: one suggestion per regex match.
    /// `offset` is the position of the sentence in the checked text.
    pub(crate) fn apply(&self, text: &str, offset: Position) -> Vec<Suggestion> {
        let mut out = Vec::new();
        let is_excluded = |position: usize| {
            let mut matches = self.antipatterns.iter().flat_map(|antipattern| antipattern.captures_iter(text));
            matches.any(|found| found.get(0).map_or(false, |found| (found.start()..=found.end()).contains(&position)))
        };
        for caps in self.regex.captures_iter(text) {
            let whole = match caps.get(0) {
                Some(m) => m,
                None => continue,
            };
            // never emit empty-span suggestions (a pattern that can match
            // empty would otherwise fire at every position)
            if whole.as_str().is_empty() {
                continue;
            }
            let group_text =
                |n: usize| caps.get(n).map(|m| m.as_str()).unwrap_or_default().to_string();

            let mut replacements = Vec::with_capacity(self.suggestions.len());
            let render = |parts: &[RegexSugPart]| {
                let mut rendered = String::new();
                for part in parts {
                    match part {
                        RegexSugPart::Lit(s) => rendered.push_str(s),
                        RegexSugPart::Group(n) => rendered.push_str(&group_text(*n)),
                        RegexSugPart::GroupMatch {
                            group,
                            regex,
                            replace,
                        } => {
                            let source_text = group_text(*group);
                            if let Some(c) = regex.captures(&source_text) {
                                let found = c.get(0).expect("0th capture group exists");
                                rendered.push_str(&source_text[..found.start()]);
                                for part in replace {
                                    match part {
                                        ReplacePart::Lit(s) => rendered.push_str(s),
                                        ReplacePart::Ref(n) => rendered.push_str(
                                            &c.get(*n)
                                                .map(|m| m.as_str())
                                                .unwrap_or_default(),
                                        ),
                                    }
                                }
                                rendered.push_str(&source_text[found.end()..]);
                            } else {
                                rendered.push_str(&source_text);
                            }
                        }
                    }
                }
                rendered
            };
            for parts in &self.suggestions {
                let mut rendered = render(parts);
                // LanguageTool keeps the uppercase letter at the start of a sentence
                if whole.start() == 0 && text.starts_with(char::is_uppercase) {
                    rendered = crate::utils::apply_to_first(&rendered, |first| first.to_uppercase().collect());
                }
                replacements.push(rendered);
            }

            let marked = match caps.get(self.mark) {
                Some(marked) => marked,
                None => continue,
            };
            if is_excluded(marked.start()) || is_excluded(marked.end()) {
                continue;
            }
            let char_start = text[..marked.start()].chars().count();
            let span = Span::from_positions(
                Position {
                    byte: marked.start(),
                    char: char_start,
                },
                Position {
                    byte: marked.end(),
                    char: char_start + marked.as_str().chars().count(),
                },
            )
            .rshift(offset);
            let mut suggestion = Suggestion::new(self.source.clone(), render(&self.message), span, replacements);
            suggestion.set_short(self.short.clone());
            out.push(suggestion);
        }
        out
    }
}
