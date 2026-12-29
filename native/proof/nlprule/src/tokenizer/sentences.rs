//! Splits texts into sentences with the rules of LanguageTool's `segment.srx`
//! ([Segmentation Rules eXchange](https://www.unicode.org/uli/pas/srx/srx20.html)).

use crate::utils::regex::Regex;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, ops::Range};

/// Decides about the positions at the end of its matches, unless a rule before it matches there too.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct SplitRule {
    /// Whether the text is split or must not be split
    splits: bool,
    regex: Regex,
}

/// The rules of a language in their order.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct SentenceSplitter(Vec<SplitRule>);

impl SplitRule {
    /// Calls the function with the end of each match, also of overlapping ones, until it returns `false`.
    fn for_each_end(&self, text: &str, mut visit: impl FnMut(usize) -> bool) {
        let mut position = 0;
        while let Some((start, end)) = self.regex.find_at(text, position) {
            if !visit(end) {
                return;
            }
            match text[start..].chars().next() {
                Some(char) => position = start + char.len_utf8(),
                None => return,
            }
        }
    }
}

impl SentenceSplitter {
    /// The ranges of the sentences, each with the whitespace after it.
    pub fn split_ranges(&self, text: &str) -> Vec<Range<usize>> {
        // position -> index of the rule which splits there
        let mut splits = BTreeMap::new();
        for (i, rule) in self.0.iter().enumerate().filter(|(_, rule)| rule.splits) {
            rule.for_each_end(text, |end| {
                if end > 0 && end < text.len() {
                    splits.entry(end).or_insert(i);
                }
                true
            });
        }
        for (i, rule) in self.0.iter().enumerate().filter(|(_, rule)| !rule.splits) {
            let last = match splits.keys().next_back() {
                Some(last) => *last,
                None => break,
            };
            rule.for_each_end(text, |end| {
                if splits.get(&end).map_or(false, |splitting| *splitting > i) {
                    splits.remove(&end);
                }
                end < last
            });
        }

        let mut start = 0;
        splits
            .into_iter()
            .map(|(end, _)| end)
            .chain(Some(text.len()).filter(|end| *end > 0))
            .map(|end| {
                let range = start..end;
                start = end;
                range
            })
            .collect()
    }
}

#[cfg(feature = "compile")]
mod build {
    use super::*;

    impl SentenceSplitter {
        /// Reads the rules for the language from the content of an SRX file.
        pub fn from_srx(xml: &str, language: &str) -> Result<Self, roxmltree::Error> {
            let document = roxmltree::Document::parse(xml)?;
            // like in LanguageTool, two line breaks end a sentence, a single one does not
            let code = format!("{}_two", language);
            let nodes = |name: &'static str| {
                document
                    .descendants()
                    .filter(move |node| node.tag_name().name() == name)
            };
            let mut rules = Vec::new();
            for map in nodes("languagemap") {
                let pattern = map.attribute("languagepattern").unwrap_or_default();
                if !Regex::new(format!("^(?:{})$", pattern)).is_match(&code) {
                    continue;
                }
                let name = map.attribute("languagerulename");
                let language_rules = nodes("languagerule")
                    .filter(|node| node.attribute("languagerulename") == name)
                    .flat_map(|node| node.children())
                    .filter(|node| node.tag_name().name() == "rule");
                for rule in language_rules {
                    let pattern = |name: &str| {
                        rule.children()
                            .find(|node| node.tag_name().name() == name)
                            .and_then(|node| node.text())
                            .map(from_java)
                            .unwrap_or_default()
                    };
                    // every position counts which the text before it matches, not only the last one
                    let before = pattern("beforebreak").replace(".*", ".*?");
                    let regex = match (before, pattern("afterbreak")) {
                        (before, after) if after.is_empty() => before,
                        (before, after) => format!("(?:{})(?={})", before, after),
                    };
                    let regex = Regex::new(regex);
                    if let Err(error) = regex.try_compile() {
                        log::error!("Ignoring sentence rule {:?}: {}", regex.as_str(), error);
                        continue;
                    }
                    rules.push(SplitRule {
                        splits: rule.attribute("break") != Some("no"),
                        regex,
                    });
                }
            }
            Ok(SentenceSplitter(rules))
        }
    }

    /// Converts the syntax which is different in Java.
    fn from_java(pattern: &str) -> String {
        // `u` makes `i` work for all letters, which it always does here
        let pattern = crate::compile::utils::normalize_classes(pattern).replace("(?iu)", "(?i)");
        let mut converted = String::new();
        let mut depth = 0;
        let mut chars = pattern.chars();
        while let Some(char) = chars.next() {
            let in_class = depth > 0;
            match char {
                '[' => {
                    depth += 1;
                    converted.push(char);
                }
                ']' if in_class => {
                    depth -= 1;
                    converted.push(char);
                }
                '^' if !in_class => converted.push_str("\\A"),
                '$' if !in_class => converted.push_str("(?=\\n?\\z)"),
                '\\' => {
                    let escaped = chars.next().unwrap_or('\\');
                    let set = match escaped {
                        's' | 'S' => " \\t\\n\\x0B\\f\\r",
                        'h' => " \\t\u{A0}\u{1680}\u{180e}\u{2000}-\u{200a}\u{202f}\u{205f}\u{3000}",
                        'v' => "\\n\\x0B\\f\\r\u{85}\u{2028}\u{2029}",
                        'd' => "0-9",
                        'w' => "a-zA-Z_0-9",
                        'u' => {
                            let code: String = chars.by_ref().take(4).collect();
                            let char = u32::from_str_radix(&code, 16).ok().and_then(std::char::from_u32);
                            converted.extend(char);
                            continue;
                        }
                        _ => {
                            converted.push('\\');
                            converted.push(escaped);
                            continue;
                        }
                    };
                    if in_class && escaped != 'S' {
                        converted.push_str(set);
                    } else {
                        let negation = if escaped == 'S' { "^" } else { "" };
                        converted.push_str(&format!("[{}{}]", negation, set));
                    }
                }
                _ => converted.push(char),
            }
        }
        converted
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn splits_sentences() {
            let rule = |splits, before: &str, after: &str| {
                format!(
                    "<rule break=\"{}\"><beforebreak>{}</beforebreak><afterbreak>{}</afterbreak></rule>",
                    splits, before, after
                )
            };
            let xml = format!(
                "<srx><languagerule languagerulename=\"Test\">{}{}</languagerule>\
                 <languagemap languagepattern=\"(DE|de).*\" languagerulename=\"Test\"/></srx>",
                rule("no", r"\b(?&lt;!x)Dr\.\h", ""),
                rule("yes", r"[.?]+\s+", r"\p{Lu}"),
            );
            let splitter = SentenceSplitter::from_srx(&xml, "de").unwrap();
            let split = |text| -> Vec<&str> {
                splitter.split_ranges(text).into_iter().map(|range| &text[range]).collect()
            };
            assert_eq!(split("Dr. Eva kam... gern. Und? Ja."), ["Dr. Eva kam... gern. ", "Und? ", "Ja."]);
            assert_eq!(split("Eva"), ["Eva"]);
            assert!(split("").is_empty());
        }

        #[test]
        fn a_rule_holds_at_every_place_it_matches() {
            let xml = "<srx><languagerule languagerulename=\"Test\">\
                <rule break=\"no\"><beforebreak>\\p{Ll}.*</beforebreak><afterbreak>p</afterbreak></rule>\
                <rule break=\"yes\"><beforebreak>\\.\\s</beforebreak><afterbreak></afterbreak></rule>\
                </languagerule><languagemap languagepattern=\".*\" languagerulename=\"Test\"/></srx>";
            let splitter = SentenceSplitter::from_srx(xml, "fr").unwrap();
            let text = "Il dort. puis il part. Il mange. pain";
            let sentences: Vec<&str> = splitter.split_ranges(text).into_iter().map(|range| &text[range]).collect();
            assert_eq!(sentences, ["Il dort. puis il part. ", "Il mange. pain"]);
        }
    }
}
