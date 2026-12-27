//! Checks units of text with the rules of a language.

use crate::annotated::{Annotated, Part};
use nlprule::rules::{CheckOptions, SentenceCache};
use nlprule::types::Suggestion;
use nlprule::{Rules, Tokenizer};
use serde::{Deserialize, Serialize};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    #[default]
    Default,
    /// Also hints about style, wording and punctuation
    Picky,
}

/// What the app asks for, with the names of the app.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckRequest {
    /// Code with the variant, e.g. `de-CH`
    pub language: String,
    #[serde(default)]
    pub level: Level,
    #[serde(default)]
    pub disabled_rules: Vec<String>,
    #[serde(default)]
    pub disabled_categories: Vec<String>,
    /// Paragraphs, footnotes, captions: nothing of one is about another
    pub units: Vec<Vec<Part>>,
}

/// A hit, with the names of LanguageTool's answers.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    /// Place in the source of the unit, in UTF-16
    pub offset: usize,
    pub length: usize,
    pub message: String,
    pub short_message: String,
    pub replacements: Vec<Replacement>,
    pub rule: RuleOfMatch,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Replacement {
    pub value: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleOfMatch {
    pub id: String,
    pub description: String,
    pub issue_type: String,
    pub category: Category,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Category {
    pub id: String,
    pub name: String,
}

/// The data of one variant of a language. The words and rules of the other variants are taken out as it is loaded.
struct Language {
    code: String,
    tokenizer: Tokenizer,
    rules: Rules,
    cache: SentenceCache,
}

impl Language {
    fn load(folder: &Path, code: &str) -> Result<Self, String> {
        // the code is the name of a file: only what is a code
        let language = code.split('-').next().unwrap_or_default();
        let is_code = |part: &str| (2..=3).contains(&part.len()) && part.bytes().all(|byte| byte.is_ascii_alphabetic());
        if !code.split('-').all(is_code) {
            return Err(format!("no language: {code:?}"));
        }
        let file = |kind: &str| folder.join(format!("{language}.{kind}.bin"));
        let failed = |error: nlprule::Error| format!("the data of {code} cannot be read: {error}");
        let mut tokenizer = Tokenizer::new(file("tokenizer")).map_err(failed)?;
        let mut rules = Rules::new(file("rules")).map_err(failed)?;
        if !rules.variants().is_empty() && !rules.variants().iter().any(|variant| variant == code) {
            return Err(format!("no such variant: {code}"));
        }
        tokenizer.set_language(code);
        rules.set_language(code);
        Ok(Language { code: code.to_string(), tokenizer, rules, cache: SentenceCache::default() })
    }

    fn check(&mut self, unit: &[Part], options: &CheckOptions) -> Vec<Match> {
        let text = Annotated::new(unit);
        let suggestions = self.rules.check(&text.plain, &self.tokenizer, options, &mut self.cache);
        suggestions.iter().map(|suggestion| self.read_match(suggestion, &text)).collect()
    }

    fn read_match(&self, suggestion: &Suggestion, text: &Annotated) -> Match {
        // the source is `<category>/<rule>/<number>`, or the ID of a rule which is implemented in code
        let id = suggestion.source().split('/').nth(1).unwrap_or(suggestion.source());
        let info = self.rules.info(id).cloned().unwrap_or_default();
        let span = suggestion.span().char();
        let (offset, length) = text.source_range(span.start, span.end);
        let replacements = suggestion.replacements().iter();
        Match {
            offset,
            length,
            message: suggestion.message().to_string(),
            short_message: suggestion.short().unwrap_or_default().to_string(),
            replacements: replacements.map(|value| Replacement { value: value.clone() }).collect(),
            rule: RuleOfMatch {
                id: id.to_string(),
                description: info.description,
                issue_type: info.issue_type,
                category: Category { id: info.category, name: info.category_name },
            },
        }
    }
}

/// The languages which are in use, the one used last at the end.
pub struct Checker {
    folder: PathBuf,
    languages: Vec<Language>,
}

impl Checker {
    /// A project has one language, and a sheet can have another
    const LANGUAGES: usize = 2;

    /// Uses the data in a folder: `<language>.tokenizer.bin` and `<language>.rules.bin`.
    pub fn new(folder: PathBuf) -> Self {
        Checker { folder, languages: Vec::new() }
    }

    fn language(&mut self, code: &str) -> Result<&mut Language, String> {
        let language = match self.languages.iter().position(|language| language.code == code) {
            Some(index) => self.languages.remove(index),
            None => {
                self.languages.truncate(Self::LANGUAGES - 1);
                Language::load(&self.folder, code)?
            }
        };
        self.languages.insert(0, language);
        Ok(&mut self.languages[0])
    }

    /// Checks each unit. None for one which could not be checked because of a mistake in this program.
    pub fn check(&mut self, request: &CheckRequest) -> Result<Vec<Option<Vec<Match>>>, String> {
        let language = self.language(&request.language)?;
        let options = CheckOptions {
            is_picky: request.level == Level::Picky,
            disabled_rules: request.disabled_rules.iter().cloned().collect(),
            disabled_categories: request.disabled_categories.iter().cloned().collect(),
        };
        let check = |unit: &Vec<Part>| {
            // a mistake in a rule is caught in the rules; this is for the rest
            let matches = catch_unwind(AssertUnwindSafe(|| language.check(unit, &options))).ok();
            if matches.is_none() {
                language.cache = SentenceCache::default();
            }
            matches
        };
        Ok(request.units.iter().map(check).collect())
    }
}
