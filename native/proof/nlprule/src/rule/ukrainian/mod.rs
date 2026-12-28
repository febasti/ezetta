//! Rules of Ukrainian which LanguageTool implements in Java, a port of `org.languagetool.rules.uk` (LGPL 2.1 or later).

mod numeral;
mod preposition;
mod replace;
mod words;

use super::{replace::ReplaceRule, spelling::Spelling, synthesizer::Synthesizer};
use crate::tokenizer::ukrainian::Reading;
use crate::types::*;

/// The matches of the rules which are only for Ukrainian
pub(crate) fn apply(
    sentence: &Sentence,
    replace_rules: &[ReplaceRule],
    speller: Option<&Spelling>,
    synthesizer: Option<&Synthesizer>,
) -> Vec<Suggestion> {
    let mut matches: Vec<_> =
        replace_rules.iter().flat_map(|rule| replace::apply(sentence, rule, speller)).collect();
    if let Some(context) = synthesizer.and_then(|synthesizer| words::Context::new(sentence, synthesizer)) {
        matches.extend(preposition::apply(&context));
        matches.extend(numeral::apply(&context));
    }
    matches
}

/// The readings without those which only say that there is none
fn readings_of(token: &Token) -> Vec<Reading> {
    let readings = token.word().tags().iter();
    readings
        .filter(|reading| !matches!(reading.pos().as_str(), "" | "UNKNOWN" | "SENT_END"))
        .map(|reading| Reading::new(reading.lemma().as_str(), reading.pos().as_str()))
        .collect()
}
