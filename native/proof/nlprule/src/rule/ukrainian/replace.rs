//! Words which should be replaced: `SimpleReplaceRule`, `SimpleReplaceSoftRule` and `SimpleReplaceRenamedRule`

use super::readings_of;
use crate::rule::spelling::Spelling;
use crate::rule::replace::{has_mark, ReplaceRule};
use crate::tokenizer::ukrainian::{pattern, Readings};
use crate::types::*;

pub(crate) fn apply(sentence: &Sentence, rule: &ReplaceRule, speller: Option<&Spelling>) -> Vec<Suggestion> {
    let mut matches = Vec::new();
    for token in sentence.tokens() {
        let id = rule.settings.id.as_str();
        if id == "UK_SIMPLE_REPLACE_RENAMED" {
            matches.extend(renamed(rule, token));
        } else if !has_mark(token, "_immunized") && !has_mark(token, "_ignore_spelling") {
            matches.extend(if id == "UK_SIMPLE_REPLACE_SOFT" {
                not_recommended(rule, token)
            } else {
                wrong(rule, speller, token)
            });
        }
    }
    matches
}

fn found(rule: &ReplaceRule, message: String, token: &Token, replacements: Vec<String>) -> Option<Suggestion> {
    Some(Suggestion::new(rule.settings.id.clone(), message, token.span().clone(), replacements))
}

fn wrong(rule: &ReplaceRule, speller: Option<&Spelling>, token: &Token) -> Option<Suggestion> {
    let readings = readings_of(token);
    let is_good = |tag: &str| !tag.contains("bad") && !tag.contains("subst") && !tag.starts_with('<');
    if readings.iter().any(|reading| is_good(&reading.tag)) {
        return None;
    }
    let text = token.word().as_str();
    let replacements = rule.word_replacements(token);
    if !replacements.is_empty() {
        let message = format!("«{}» - помилкове слово, виправлення: {}.", text, replacements.join(", "));
        return found(rule, message, token, replacements);
    }
    if readings.has_tag(pattern!(".*?adjp:actv.*?:bad.*")) {
        return found(rule, "Активні дієприкметники не властиві українській мові.".to_string(), token, Vec::new());
    }
    if readings.has_tag_part(":bad") && !readings.has_tag_start("number") {
        let mut replacements = speller.map_or(Vec::new(), |speller| speller.close_words(text));
        replacements.retain(|replacement| !replacement.contains(' '));
        return found(rule, "Неправильно написане слово.".to_string(), token, replacements);
    }
    None
}

fn not_recommended(rule: &ReplaceRule, token: &Token) -> Option<Suggestion> {
    const CONTEXT: &str = "ctx:";
    let text = token.word().as_str();
    // can also be an adverb
    if text == "завидна" {
        return None;
    }
    let is_context = |text: &String| text.to_lowercase().starts_with(CONTEXT);
    let (contexts, replacements): (Vec<String>, Vec<String>) =
        rule.word_replacements(token).into_iter().partition(is_context);
    if replacements.is_empty() {
        return None;
    }
    let better = replacements.join(", ");
    let message = if contexts.is_empty() {
        format!("«{}» — нерекомендоване слово, кращий варіант: {}.", text, better)
    } else {
        let contexts: Vec<&str> = contexts.iter().map(|context| context[CONTEXT.len()..].trim()).collect();
        let contexts = contexts.join(", ");
        format!("«{}» вживається лише в таких контекстах: {}, можливо, ви мали на увазі: {}?", text, contexts, better)
    };
    found(rule, message, token, replacements)
}

/// Places with a new name
fn renamed(rule: &ReplaceRule, token: &Token) -> Option<Suggestion> {
    let mut old_names: Vec<String> = Vec::new();
    for reading in readings_of(token) {
        if rule.get(&reading.lemma).is_none() || !reading.has_tag(pattern!("noun:inanim.*?:prop.*|adj.*")) {
            // also a normal word
            return None;
        }
        if !old_names.contains(&reading.lemma) {
            old_names.push(reading.lemma);
        }
    }

    let mut replacements = Vec::new();
    let mut explanation = String::new();
    for name in &old_names {
        let names = rule.get(name)?;
        let names: Vec<&str> = names.split('|').collect();
        let (last, new_names) = names.split_last()?;
        if new_names.is_empty() {
            replacements.push(last.to_string());
        } else {
            replacements.extend(new_names.iter().map(|name| name.to_string()));
            explanation = if explanation.is_empty() { last.to_string() } else { explanation };
        }
    }
    let mut message = format!("«{}» було перейменовано", old_names.first()?);
    if !explanation.is_empty() {
        message += &format!(" ({})", explanation);
    }
    found(rule, message, token, replacements)
}
