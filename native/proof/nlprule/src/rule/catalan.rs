//! Filters of the Catalan rules, which correct the article and the noun or adjective after it together.
//!
//! Ported from LanguageTool (`ApostophationHelper`, `SynthesizeWithDAFilter` and `SynthesizeWithAnyDeterminerFilter`),
//! LGPL 2.1 or later.

use super::filter_java::{is_all_uppercase, is_capitalized, uppercase_first, FilterCtx, JavaOutcome};
use crate::rule::synthesizer::Synthesizer;
use crate::types::{Span, Token};
use crate::utils::regex::Regex;
use lazy_static::lazy_static;

/// Words with an "h" which is pronounced, or which start with the sound of a consonant
const NO_APOSTROPHE: &str =
    "(?i)^(?:Higgs|high|Hildesheim|Hill|hijabs?|Hillary|Himmler|hip-hop|hippies|hippy|hipsters?|Hirado|His|hits?|Hubei|\
     Hudson|Hunter|Husserl|Huygens|husky|Utah|hides?|honey.*|Hartle.*|happy|happi.*|Hulk|Heart.*|Haakon|\
     Halberstadt|Harley|Huck.*|Hanna|haka|hakes|Hama|Hornbostel|Heidi|Hayao|Hansi|Haas|Hindemith|user|users|one|\
     head|history|Human|Hampshire|Hovedstaden|Handmade|Helm|Hahnem.*|hikimor.*|Houdini|Hugging|Heritage|hardcore|\
     hancock|hender.*|h[ei][zs]b[ou]l.*|harira|Hawth.*|Henk.*|Humphry|Hohle|Höhle|Hooke|hajj.*|Hochschule|Hoch.*|\
     Hutt|Hansel|Henley|hook|Handstand|Hull|Hatshepsut|Hatchepsut|Hana|Hamri|Hanley|Halis|Huxley|Hess|Hatteras|\
     Herzberg|Hanlon|Harriet|hawl.*|hard|hip|herderi.*|Hangouts|Hayes|hostings?|Hal|hajj|Hermann|Hannah|\
     Hertzsprung|Hotmail|Homrani|Harris|Harvey|Hunspell|Hassan|Haddock|Haarle[mn].*|Hainan|haendel.*|händel.*|\
     habermas.*|hadits?|Hanuk?kà|hack.*|Harlem|Harper|Hartford|Haifa|haikus?|haima|haimes|Haikou|halal|halar|\
     Halifax|Halmstad|halls?|Halle|Halley|Hallstatt|Hallstein|Halloweens?|Hals|herr|Herut|Hamadan|Hamas|Hamàs|\
     hamilton.*|Hamlet.*|hammams?|Hammond|Hampton|hàmsters?|h[aà]ndicaps?|Hangzhou|Hannover|Hanoi|Hans|Hansa|\
     hanseàti[cq].*|happenings?|Harbin|hardware|Haneke|harolds?|Hatay|Hamleigh |Harrisburg|Harrison|harrods?|\
     harry|Hartley|Hartmann?|Hartree|Haruki|Har[td]?vard|Harz|hash.*|Hastings|Havel|Havilland|hawai.*|hawk.*|\
     Hayek|Haydn.*|Hayworth|Heard|hearst|Heathrow|heav.*|hegel.*|Hebei|Hedmark|Heerenveen|Hedw.*|Heerlen|Hefei|\
     Heidelberg|Heide[gn].*|Heilbronn|Heilongjiang|Heilig.*|hei[nk].*|Heisen.*|Heitz|Helmand|Helmholtz|Helen|\
     Helsingborg|Hèlsinki|Heming.*|Henan|henna|hennes|Henry|Hepburn|herbert.*|Herder|Hereford|Herford|Herning|\
     Hertfordshire|Herzog|Hesse|Hessen.*|Hewlett.*|H[ie]zbol·?l.+|high.*|hilbert.*|Hilda|Hillingdon|hinden.*|\
     Hilton|hinterlands?|Hirsch.*|Hitch.*|hitler.*|Hilversum|Hobart|Hockenheim|Hodeida|Hohhot|Hokkaido|hobbes.*|\
     hobby|Hogw.*|hobbies|Hodgkin|Hohen.*|Hölderlin|h[òo]ldings?|holy.*|hollywood.*|Holmes.*|Holstein|Hong|\
     Hong-Kong|hongk.+|Honolu.+|Honsh[uū]|h[òo]bbits?|hooligan.*|hoover.*|hopkins|Hork.*|Horowitz|horst|H[ou]f.*|\
     Houla|house|Houston|Howard|Hoyerswerda|Hunan|Huddersfield|Hunedoara|huskys?|huskies|hubs?|Hubble|humbold.*|\
     Hume|hunting.*|Hussein|husseinit.+|Unity|university|united.*|European|OneDrive)$";

lazy_static! {
    static ref MASCULINE: Regex = Regex::new("(?i)^h?[aeiouàèéíòóú].*$".into());
    static ref NOT_MASCULINE: Regex = Regex::new("(?i)^h?[ui][aeioàèéóò].+$".into());
    static ref FEMININE: Regex =
        Regex::new("(?i)^(?:h?[aeoàèéíòóú].*|h?[ui][^aeiouàèéíòóúüï]+[aeiou][ns]?|urbs)$".into());
    static ref NOT_FEMININE: Regex = Regex::new("(?i)^(?:host|ira|inxa)$".into());
    static ref NEVER: Regex = Regex::new(NO_APOSTROPHE.into());
    /// Tags of nouns, adjectives and participles with the forms of the article
    static ref FORMS: Vec<(Regex, Article)> = [
        ("(N|A.).[MC][SN].*|V.P.*SM.", Article::MasculineSingular),
        ("(N|A.).[FC][SN].*|V.P.*SF.", Article::FeminineSingular),
        ("(N|A.).[MC][PN].*|V.P.*PM.", Article::MasculinePlural),
        ("(N|A.).[FC][PN].*|V.P.*PF.", Article::FemininePlural),
    ]
    .iter()
    .map(|(tags, article)| (Regex::new(format!("^(?:{})$", tags)), *article))
    .collect();
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Article {
    MasculineSingular,
    FeminineSingular,
    MasculinePlural,
    FemininePlural,
}

impl Article {
    /// Gender and number, as a pattern for the tags of determiners
    fn tag_pattern(self) -> &'static str {
        match self {
            Article::MasculineSingular => "[CM]S",
            Article::FeminineSingular => "[CF]S",
            Article::MasculinePlural => "[CM]P",
            Article::FemininePlural => "[CF]P",
        }
    }

    /// The article for a word, with the preposition which starts with the letter ("a", "de" or "per"), and the space
    /// after it.
    fn with_preposition(self, word: &str, preposition: Option<char>) -> &'static str {
        let has_apostrophe = match self {
            Article::MasculineSingular => MASCULINE.is_match(word) && !NOT_MASCULINE.is_match(word),
            Article::FeminineSingular => FEMININE.is_match(word) && !NOT_FEMININE.is_match(word),
            _ => false,
        } && !NEVER.is_match(word);
        match (preposition, self) {
            (None, _) if has_apostrophe => "l'",
            (Some('a'), _) if has_apostrophe => "a l'",
            (Some('d'), _) if has_apostrophe => "de l'",
            (Some(_), _) if has_apostrophe => "per l'",
            (None, Article::MasculineSingular) => "el ",
            (None, Article::FeminineSingular) => "la ",
            (None, Article::MasculinePlural) => "els ",
            (None, Article::FemininePlural) => "les ",
            (Some('a'), Article::MasculineSingular) => "al ",
            (Some('a'), Article::FeminineSingular) => "a la ",
            (Some('a'), Article::MasculinePlural) => "als ",
            (Some('a'), Article::FemininePlural) => "a les ",
            (Some('d'), Article::MasculineSingular) => "del ",
            (Some('d'), Article::FeminineSingular) => "de la ",
            (Some('d'), Article::MasculinePlural) => "dels ",
            (Some('d'), Article::FemininePlural) => "de les ",
            (Some(_), Article::MasculineSingular) => "pel ",
            (Some(_), Article::FeminineSingular) => "per la ",
            (Some(_), Article::MasculinePlural) => "pels ",
            (Some(_), Article::FemininePlural) => "per les ",
        }
    }
}

/// `StringTools.preserveCase`
fn preserve_case(text: &str, model: &str) -> String {
    if model.is_empty() {
        text.to_string()
    } else if is_capitalized(model) {
        uppercase_first(&text.to_lowercase())
    } else if is_all_uppercase(model) {
        text.to_uppercase()
    } else {
        text.to_string()
    }
}

/// The first reading with a tag which matches: lemma and tag.
fn reading_with_tag(token: &Token, tags: &Regex) -> Option<(String, String)> {
    let readings = token.word().tags().iter();
    readings
        .map(|reading| (reading.lemma().as_str(), reading.pos().as_str()))
        .find(|(_, tag)| tags.is_match(tag))
        .map(|(lemma, tag)| (lemma.to_string(), tag.to_string()))
}

/// The forms of the word with their tags: the word itself, then those with the gender and number of the determiner.
fn forms(
    synthesizer: &Synthesizer,
    word: &str,
    (lemma, tag): (String, String),
    tags: &Regex,
    determiner_tag: Option<&str>,
    has_all_forms: bool,
) -> Vec<(String, String)> {
    let gender_number: String = determiner_tag.map_or(String::new(), |tag| tag.chars().skip(3).take(2).collect());
    let number_gender: String = gender_number.chars().rev().collect();
    let mut forms = vec![(word.to_string(), tag)];
    for tag in synthesizer.tags().iter().filter(|tag| tags.is_match(tag)) {
        for form in synthesizer.lookup(&lemma, tag) {
            let form = (form, tag.clone());
            if !has_all_forms && form.0.to_lowercase() != word.to_lowercase() || forms.contains(&form) {
                continue;
            }
            if tag.contains(&gender_number) || tag.contains(&number_gender) {
                forms.insert(1, form);
            } else {
                forms.push(form);
            }
        }
    }
    forms
}

fn articles_of(tag: &str) -> impl Iterator<Item = Article> + '_ {
    FORMS.iter().filter(move |(tags, _)| tags.is_match(tag)).map(|(_, article)| *article)
}

fn has_all_forms(context: &FilterCtx) -> bool {
    context.arg("synthAllForms").map_or(false, |value| value.eq_ignore_ascii_case("true"))
}

fn full_match(pattern: &str) -> Regex {
    Regex::new(format!("^(?:{})$", pattern))
}

/// `RuleFilter.getPosition`: the index in the matched tokens.
fn position(context: &FilterCtx, argument: &str) -> Option<usize> {
    match argument.strip_prefix("marker") {
        Some(offset) => {
            let start = context.span.char().start;
            let tokens = context.matched_token_refs();
            let marker = tokens.iter().take_while(|token| {
                let span = token.span().char();
                span.start < start || span.is_empty()
            });
            Some(marker.count() + if offset.is_empty() { 0 } else { offset.parse::<usize>().ok()? })
        }
        None => argument.parse::<usize>().ok()?.checked_sub(1),
    }
}

/// `SynthesizeWithDAFilter`: adds the word with the article.
pub(super) fn synthesize_with_article(context: &FilterCtx) -> Option<JavaOutcome> {
    let synthesizer = context.synth?;
    let tags = full_match(&context.args_get("lemmaSelect")?);
    let tokens = context.matched_token_refs();
    let word_position = position(context, &context.arg("lemmaFrom")?)?;
    let word = tokens.get(word_position)?.word().as_str();
    let preposition = match context.arg("prepositionFrom") {
        Some(argument) if argument.chars().all(|char| char.is_ascii_digit()) => {
            tokens.get(position(context, &argument)?)?.word().as_str().to_lowercase()
        }
        Some(argument) => argument,
        None => String::new(),
    };
    let reading = reading_with_tag(tokens[word_position], &tags)?;
    let determiner = match word_position {
        0 | 1 => None,
        _ => reading_with_tag(tokens[word_position - 1], &full_match("D.*")),
    };
    let determiner_tag = determiner.as_ref().map(|(_, tag)| tag.as_str());
    let is_at_start = context.span.char().start == context.sentence.span().char().start;

    let mut replacements = context.replacements.clone();
    for (form, tag) in forms(synthesizer, word, reading, &tags, determiner_tag, has_all_forms(context)) {
        for article in articles_of(&tag) {
            let replacement =
                article.with_preposition(&form, preposition.chars().next()).to_string() + &preserve_case(&form, word);
            let replacement = if is_at_start { uppercase_first(&replacement) } else { replacement };
            if !replacements.contains(&replacement) {
                replacements.push(replacement);
            }
        }
    }
    Some(JavaOutcome { span: context.span.clone(), replacements, message: None })
}

/// `SynthesizeWithAnyDeterminerFilter`: replaces the word and the determiner before it, also with a preposition and an
/// opening quotation mark.
pub(super) fn synthesize_with_determiner(context: &FilterCtx) -> Option<JavaOutcome> {
    let synthesizer = context.synth?;
    let tags = full_match(&context.args_get("lemmaSelect")?);
    let start = context.span.char().start;
    let tokens: Vec<&Token> = (0..context.sentence.len()).map(|i| context.sentence.index(i)).collect();
    let word_position = tokens
        .iter()
        .position(|token| token.span().char().start >= start && !token.span().char().is_empty())?;
    let word = tokens[word_position].word().as_str();
    let reading = reading_with_tag(tokens[word_position], &tags)?;

    let mut determiner: Option<(String, String)> = None;
    let mut quotation_mark = "";
    let mut preposition = None;
    let mut first = word_position;
    for i in (1..word_position).rev() {
        let mut is_done = true;
        if determiner.is_none() {
            determiner = reading_with_tag(tokens[i], &full_match("D.*"));
            if let Some((_, tag)) = &determiner {
                is_done = !tag.starts_with("DA");
                first = i;
            }
        }
        let text = tokens[i].word().as_str();
        if tokens[i].word().tags().iter().any(|reading| reading.pos().as_str() == "_QM_OPEN") {
            quotation_mark = text;
            is_done = false;
        }
        if ["a", "de", "per", "pe"].contains(&text) {
            preposition = text.chars().next();
            first = i;
        }
        if is_done {
            break;
        }
    }
    let first_word = tokens[first].word().as_str();
    let determiner_tag = determiner.as_ref().map(|(_, tag)| tag.as_str());

    let mut replacements: Vec<String> = Vec::new();
    for (form, tag) in forms(synthesizer, word, reading, &tags, determiner_tag, has_all_forms(context)) {
        for article in articles_of(&tag) {
            let determiners = match &determiner {
                Some((lemma, tag)) if !tag.starts_with("DA") => {
                    let kind: String = tag.chars().take(2).collect();
                    let tags = full_match(&format!("{}.{}.", kind, article.tag_pattern()));
                    let forms = synthesizer.synthesize_regex(lemma, &tags);
                    forms.into_iter().map(|form| preserve_case(&form, first_word) + " ").collect()
                }
                _ => vec![preserve_case(article.with_preposition(&form, preposition), first_word)],
            };
            for determiner in determiners {
                let replacement = determiner + quotation_mark + &preserve_case(&form, word);
                let replacement = if first == 1 { uppercase_first(&replacement) } else { replacement };
                if !replacements.contains(&replacement) {
                    replacements.push(replacement);
                }
            }
        }
    }
    Some(JavaOutcome {
        span: Span::from_positions(tokens[first].span().start(), context.span.end()),
        replacements,
        message: None,
    })
}
