//! What LanguageTool says about its rules besides their matches: category, kind, description, and the priority over
//! other rules. `build/RuleInfoExporter.java` asks LanguageTool itself, so this is right for the version of the data.

use crate::types::Suggestion;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// The few words about a match of a rule in code, for the languages of the app. The rules in XML have their own, and those
/// with a list have them in the list.
pub(crate) fn short_message(language: Option<&str>, suggestion: &Suggestion) -> Option<&'static str> {
    let id = suggestion.source();
    let is_speller = id.ends_with("GERMAN_SPELLER_RULE") || id.starts_with("MORFOLOGIK_RULE_") || id == "FR_SPELLING_RULE";
    Some(match language? {
        "de" => match id {
            _ if is_speller => "Rechtschreibfehler",
            "UPPERCASE_SENTENCE_START" => "Groß-/Kleinschreibung",
            "GERMAN_WORD_REPEAT_RULE" => "Wortwiederholung",
            // not for the message about compounds
            "DE_AGREEMENT" if suggestion.message().starts_with("Mög") => "Evtl. passen Wörter grammatisch nicht zusammen.",
            "DE_AGREEMENT2" => "Möglicherweise keine Übereinstimmung bezüglich Kasus, Numerus oder Genus",
            "DE_DOUBLE_PUNCTUATION" if suggestion.message().contains("comma") => "Zwei aufeinanderfolgende Kommas",
            "DE_DOUBLE_PUNCTUATION" => "Zwei aufeinanderfolgende Punkte",
            "DE_DASH" => "Fehlendes ‚und‘ oder Komma oder überflüssiges Leerzeichen?",
            _ => return None,
        },
        "en" => match id {
            // not for the messages about words of another variant
            _ if is_speller && suggestion.message().starts_with("Possible spelling mistake found") => "Spelling mistake",
            "UPPERCASE_SENTENCE_START" => "Capitalization",
            "EN_A_VS_AN" => "Wrong article",
            "ENGLISH_WORD_REPEAT_RULE" => "Word repetition",
            "DOUBLE_PUNCTUATION" if suggestion.message().contains("comma") => "Two consecutive commas",
            "DOUBLE_PUNCTUATION" => "Two consecutive dots",
            _ => return None,
        },
        "fr" => match id {
            _ if is_speller => "Faute de frappe",
            "UPPERCASE_SENTENCE_START" => "Majuscules",
            "FRENCH_WHITESPACE" | "FRENCH_WHITESPACE_STRICT" => "Insérer une espace insécable",
            "DOUBLE_PUNCTUATION" if suggestion.message().contains("comma") => "Deux virgules consécutives",
            "DOUBLE_PUNCTUATION" => "Deux points consécutifs",
            _ => return None,
        },
        "es" => match id {
            _ if is_speller => "Error de ortografía",
            "UPPERCASE_SENTENCE_START" => "Mayúsculas y minúsculas",
            "SPANISH_WORD_REPEAT_RULE" => "Repetición de una palabra",
            "DOUBLE_PUNCTUATION" if suggestion.message().contains("comma") => "Dos comas consecutivas",
            "DOUBLE_PUNCTUATION" => "Dos puntos consecutivos",
            _ if id.starts_with("ES_COMPOUNDS_") => "Error de palabra compuesta",
            _ if id.starts_with("ES_SIMPLE_REPLACE_SIMPLE_") => "Palabra incorrecta",
            _ => return None,
        },
        "it" => match id {
            _ if is_speller => "Errore di battitura",
            "UPPERCASE_SENTENCE_START" => "Uso delle maiuscole",
            "ITALIAN_WORD_REPEAT_RULE" => "Ripetizione",
            "DOUBLE_PUNCTUATION" if suggestion.message().contains("comma") => "Due virgole consecutive",
            "DOUBLE_PUNCTUATION" => "Due punti consecutivi",
            _ => return None,
        },
        "nl" => match id {
            _ if is_speller => "Spelfout",
            "UPPERCASE_SENTENCE_START" => "Hoofdlettergebruik",
            "DUTCH_WORD_REPEAT_RULE" => "Herhaling",
            "DOUBLE_PUNCTUATION" if suggestion.message().contains("comma") => "Te veel komma’s",
            "DOUBLE_PUNCTUATION" => "Te veel punten",
            _ => return None,
        },
        "pl" => match id {
            _ if is_speller => "Błędna pisownia",
            "UPPERCASE_SENTENCE_START" => "Pisownia małą i wielką literą",
            "POLISH_WORD_REPEAT_RULE" | "WORD_REPEAT_RULE" => "Powtórzenie wyrazu",
            "DOUBLE_PUNCTUATION" if suggestion.message().contains("comma") => "Dwa przecinki",
            "DOUBLE_PUNCTUATION" => "Dwie kropki",
            _ => return None,
        },
        _ => return None,
    })
}

/// What is known about a rule. All rules of a group have the same.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RuleInfo {
    /// ID of the category, e.g. `TYPOGRAPHY`
    pub category: String,
    /// Name of the category in the language of the rules
    pub category_name: String,
    /// The kind of mistake, e.g. `misspelling`, from the Internationalization Tag Set (`ITSIssueType`)
    pub issue_type: String,
    /// One line about the rule in the language of the rules
    pub description: String,
    /// Whether a rule which is implemented in code is only for the picky mode. In XML, each rule of a group has its own.
    pub(crate) is_picky: bool,
    /// Which one of two overlapping matches is kept
    pub(crate) priority: i32,
}

/// All rules of a language by their ID.
#[derive(Debug, Default, Serialize, Deserialize)]
pub(crate) struct RuleInfos {
    rules: BTreeMap<String, RuleInfo>,
    /// Priorities of the IDs which are made of the ID of a rule and a word
    priorities: BTreeMap<String, i32>,
    /// The same for all IDs with this start
    prefix_priorities: BTreeMap<String, i32>,
}

impl RuleInfos {
    /// Reads `rule_info.txt` and `rule_priorities.txt`.
    #[cfg(feature = "compile")]
    pub fn from_lines(lines: &str, priorities: &str) -> Self {
        let mut infos = BTreeMap::new();
        for line in lines.lines() {
            let columns: Vec<&str> = line.split('\t').collect();
            if let [id, _, category, category_name, issue_type, picky, _, priority, description, _] = columns[..] {
                infos.entry(id.to_string()).or_insert_with(|| RuleInfo {
                    category: category.to_string(),
                    category_name: category_name.to_string(),
                    issue_type: issue_type.to_string(),
                    description: description.to_string(),
                    is_picky: picky == "picky",
                    priority: priority.parse().expect("priority is a number"),
                });
            } else {
                panic!("a line of rule_info.txt has {} columns: {}", columns.len(), line);
            }
        }
        let mut infos = RuleInfos { rules: infos, ..RuleInfos::default() };
        for (id, priority) in priorities.lines().filter_map(|line| line.split_once('\t')) {
            let priority = priority.parse().expect("priority is a number");
            match id.strip_suffix('*') {
                Some(start) => infos.prefix_priorities.insert(start.to_string(), priority),
                None => infos.priorities.insert(id.to_string(), priority),
            };
        }
        infos
    }

    /// Port of `Language.getRulePriority`. None if the rule is not known.
    pub fn priority(&self, id: &str) -> Option<i32> {
        if let Some(info) = self.rules.get(id) {
            return Some(info.priority);
        }
        if let Some(priority) = self.priorities.get(id) {
            return Some(*priority);
        }
        let of_start = self.prefix_priorities.iter().find(|(start, _)| id.starts_with(start.as_str()));
        of_start.map(|(_, priority)| *priority).or_else(|| Some(self.find(id)?.1.priority))
    }

    /// The rule of an ID. Rules with a list of words add the word to their ID (`EN_COMPOUNDS_OFF_KEY`), so what is not
    /// known is looked up without its last parts. Also returns the ID under which the rule is known.
    pub fn find(&self, id: &str) -> Option<(&str, &RuleInfo)> {
        let mut known = id;
        loop {
            if let Some((id, info)) = self.rules.get_key_value(known) {
                return Some((id.as_str(), info));
            }
            known = &known[..known.rfind('_')?];
        }
    }
}

/// The ID of the rule in the source of a suggestion, which is `<category>/<rule>/<number>`, or only the ID if the rule
/// is implemented in code.
pub(crate) fn rule_id(source: &str) -> &str {
    source.split('/').nth(1).unwrap_or(source)
}

#[cfg(all(test, feature = "compile"))]
mod tests {
    use super::*;

    #[test]
    fn finds_rules_with_a_word_in_their_id() {
        let infos = RuleInfos::from_lines(
            "EN_COMPOUNDS\t\tCOMPOUNDING\tCompounding\tmisspelling\t\t\t2\tHyphenated words\t\n\
             A_B\t1\tSTYLE\tStyle\tstyle\tpicky\t\t-50\tA and b\t\n\
             A_B\t2\tSTYLE\tStyle\tstyle\t\t\t-50\tA and b\tShort",
            "EN_COMPOUNDS_*\t0\nEN_COMPOUNDS_A_WORD\t7",
        );
        assert_eq!(infos.find("EN_COMPOUNDS_OFF_KEY").unwrap().0, "EN_COMPOUNDS");
        assert_eq!(infos.find("A_B").unwrap().1.priority, -50);
        assert_eq!(infos.find("OTHER_RULE"), None);
        assert_eq!(infos.priority("EN_COMPOUNDS"), Some(2));
        assert_eq!(infos.priority("EN_COMPOUNDS_OFF_KEY"), Some(0));
        assert_eq!(infos.priority("EN_COMPOUNDS_A_WORD"), Some(7));
        assert_eq!(infos.priority("OTHER_RULE"), None);
        assert_eq!(rule_id("STYLE/A_B/1"), "A_B");
        assert_eq!(rule_id("WHITESPACE_RULE"), "WHITESPACE_RULE");
    }
}
