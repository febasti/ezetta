//! The readings of a word in its sentence, and the forms of other words like it, for the synonyms.

use nlprule::rule::synthesizer::Synthesizer;
use nlprule::tokenizer::tag::Tagger;
use nlprule::Tokenizer;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Asks for the readings of a word, with its place in UTF-16.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AnalyzeRequest {
    pub language: String,
    pub text: String,
    pub from: usize,
    pub to: usize,
}

/// Asks for the forms of words which have the tags of a reading.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InflectRequest {
    pub language: String,
    pub tags: Vec<String>,
    pub words: Vec<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Reading {
    pub lemma: String,
    pub tag: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inflected {
    pub word: String,
    pub by_tag: BTreeMap<String, Vec<Form>>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Form {
    pub form: String,
    /// Only for German nouns: the gender is their own, not that of the tag
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gender: Option<&'static str>,
}

/// The readings which are left for the word in this sentence. None if there is no word at just this place.
pub fn analyze(tokenizer: &Tokenizer, request: &AnalyzeRequest) -> Vec<Reading> {
    let mut readings: Vec<Reading> = Vec::new();
    let place = |utf16: usize| {
        let mut length = 0;
        let mut starts = request.text.char_indices().map(|(place, char)| {
            let start = length;
            length += char.len_utf16();
            (start, place)
        });
        let found = starts.find(|(start, _)| *start >= utf16);
        found.map_or(request.text.len(), |(_, place)| place)
    };
    let range = place(request.from)..place(request.to);
    for sentence in tokenizer.pipe(&request.text) {
        for token in sentence.iter().filter(|token| *token.span().byte() == range) {
            for data in token.word().tags() {
                let (lemma, tag) = (data.lemma().as_str().to_string(), data.pos().as_str().to_string());
                // an unknown word has a reading without a tag, and the end of a sentence is one
                let is_word = !tag.is_empty() && tag != "UNKNOWN" && !tag.starts_with("SENT_") && tag != "PARA_END";
                let reading = Reading { lemma, tag };
                if is_word && !readings.contains(&reading) {
                    readings.push(reading);
                }
            }
        }
    }
    readings
}

const GENDERS: [&str; 3] = ["MAS", "FEM", "NEU"];

/// The forms of each word for each tag.
pub fn inflect(synthesizer: &Synthesizer, tagger: &Tagger, request: &InflectRequest) -> Vec<Inflected> {
    let of_word = |word: &String| Inflected {
        word: word.clone(),
        by_tag: request.tags.iter().map(|tag| (tag.clone(), forms(synthesizer, tagger, word, tag))).collect(),
    };
    request.words.iter().map(of_word).collect()
}

fn forms(synthesizer: &Synthesizer, tagger: &Tagger, word: &str, tag: &str) -> Vec<Form> {
    let parts: Vec<&str> = tag.split(':').collect();
    // a German noun keeps the case and the number, and has its own gender
    if let ["SUB", case, number, _, ..] = parts[..] {
        let of_gender = |gender: &'static str| {
            let pattern = format!("SUB:{case}:{number}:{gender}(:.*)?");
            let forms = synthesizer.synthesize(tagger, word, &pattern, true).into_iter();
            forms.map(move |form| Form { form, gender: Some(gender) })
        };
        return GENDERS.into_iter().flat_map(of_gender).collect();
    }
    let mut forms = synthesizer.synthesize(tagger, word, tag, false);
    // without the last part of the tag: strong or weak, and the like
    if let (true, [start @ .., _]) = (forms.is_empty() && parts.len() > 2, &parts[..]) {
        forms = synthesizer.synthesize(tagger, word, &format!("{}:.*", start.join(":")), true);
    }
    let mut unique: Vec<Form> = Vec::new();
    for form in forms {
        if unique.iter().all(|other| other.form != form) {
            unique.push(Form { form, gender: None });
        }
    }
    unique
}
