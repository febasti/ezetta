//! What the spell checkers of single languages add: the order of the suggestions and additional ones. Ports of
//! `AbstractEnglishSpellerRule`, `MorfologikSpanishSpellerRule`, `MorfologikCatalanSpellerRule`, `MorfologikItalianSpellerRule`,
//! `MorfologikPortugueseSpellerRule`, `MorfologikFrenchSpellerRule`, `MorfologikPolishSpellerRule`,
//! `MorfologikRussianSpellerRule` and `MorfologikUkrainianSpellerRule` of [LanguageTool](https://languagetool.org) (LGPL 2.1 or later).

use super::*;
use crate::tokenizer::{french, spanish};

macro_rules! regex {
    ($pattern:expr) => {{
        static REGEX: Lazy<Regex> = Lazy::new(|| Regex::new(format!(r"\A(?:{})\z", $pattern)));
        &*REGEX
    }};
}

const SPANISH_NOT_SUGGESTED: &str = "abu abue abus anarco anarcos arbi arbis arqui arquis Barna bibe bibes biblio \
    biblios bolche bolches cami camis capi capis celu celus ceni cenis cerve cerves chiqui chiquis chuche chuches chumi \
    chumis cintu cintus comi comis compu compus confe confes confi confis conge conges copi copis cosquis coti cotis \
    cíber deco decos deli delis depa depas díver facu facus festi festis frigo frigos fácul gili gilis gine gineco \
    ginecos gines Graná hospi hospis ilu ilus impeque impeques inge inges joputa joputas jueputa jueputas lesbi lesbis \
    lipo lipos lito litos mani manifa manifas manis mari maris masoca masocas milqui milquis munipa munipas ofi ofis \
    pandi pandis pasti pastis pelu pelus pendeviejo pendeviejos peni penis pisci piscis piti pitis porfaplís porfi \
    porfiplís porfis porsi porsiaca porsiacas porsis prefe prefes prince princes pringui pringuis prosti prostis prota \
    protas prote protes psico psicos psiqui psiquis publi publis puti putis quillo quillos refri refris regu regus repe \
    repes resi resis ridi ridis rotu rotus sado sados soco socos sufi sufis suje sujes tatu tatus torti tortis tranqui \
    tranquis trici tricis ulti ultis urba urbas vice vices vitro vitros ñero ñeros";
/// No spaces are suggested behind these
const UKRAINIAN_PREFIXES: &str = "авіа авто анти аудіо відео водо гідро екстра квазі кіно лже мета моно мото псевдо \
    пост радіо стерео супер ультра фото";
/// Prefixes which are not words on their own
const SPANISH_PREFIXES: &str = "ultra eco tele anti auto ex extra macro mega meta micro multi mono mini post retro semi \
    super hiper trans re g l m";
const SPANISH_PRONOUNS: &str = "me te se nos os lo le la los las";
const SPANISH_WORDS_BEFORE_DIGITS: &str = "en de del al a y o con";

/// Parts of words which are no words on their own
const ENGLISH_PREFIXES: &str = "re en co cl de ex es ab ty mid non bio bi op con pre mis socio proto neo geo inter multi \
    retro extra mega meta poly para uni anti necro photo post sub auto pl ht dis est mono trans neuro hetero ultra mini \
    hyper micro counter over overs overt under cyber hydro ergo fore pro pseudo psycho mi nano ans semi infra hypo syn adv \
    com res resp lo ed ac al ea ge mu ma la bis ger inf tar f k l b e c d p v h r s t u w um oft i sh li ha st ins";
const ENGLISH_LAST_PARTS: &str = "b c d e f g h j k l m n o p q r s t v w y z ll ve i ING able om ox ht wide less sly OO HHH ally ize sh st \
    est em ward ability ware logy ting ion ions cal ted sphere ell co con com sis like full en ne ed al ans \
    mans ti de ea ge ab rs mi tar adv re u um er es ex na ifs gs don dons la ism ma";
/// Endings of irregular forms, the number of characters which are not part of the base form, and the tag
const ENGLISH_ENDINGS: [(&str, usize, &str, &str); 6] = [
    ("ed", 2, "VBD", "past tense form of the verb"),
    ("ed", 1, "VBD", "past tense form of the verb"),
    ("s", 1, "NNS", "plural form of the noun"),
    ("es", 2, "NNS", "plural form of the noun"),
    ("er", 2, "JJR", "comparative form of the adjective"),
    ("est", 3, "JJS", "superlative form of the adjective"),
];

const CATALAN_FIRST_WORDS: &str = "amb sota no en a el els al als pel pels del dels de per un uns una unes la les teu \
    meu seu teus meus seus";
const CATALAN_PREPOSITIONS: &str = "amb en sota a al als pel pels dels del de per";
const CATALAN_PREFIXES: &str = "pod ultra eco tele anti re des sen sem s avant auto ex extra macro mega meta micro multi \
    mono mini post retro semi super trans pro g l m e pos acost";
const CATALAN_PRONOUNS: &str = "em et es se ens us vos li hi ho el la els les";
const CATALAN_WORDS_BEFORE_DIGITS: &str = "en de del al dels als a i o amb";
const CATALAN_FINAL_PRONOUNS: &str = "losels losles nosels nosles vosels vosens vosles lesen leshi liles losel losen \
    loshi losho losla lsels lsles meles nosel nosen noshi nosho nosla nosli nsels nsles seles sevos teles usels usens \
    usles vosel vosem vosen voshi vosho vosla vosli lahi lihi liho lila lils lsel lsen lshi lsho lsla mela meli mels \
    nsel nsen nshi nsho nsla nsli sela seli sels sens seus tela teli tels tens usel usem usen ushi usho usla usli lan \
    len les lhi lil lin los mel men mhi mho nhi nos sel sem sen set shi sho tel tem ten thi tho vos hi ho la li lo ls me \
    ne ns se te us mi nosi losi si lis";
const MAX_CATALAN_WEIGHT_DIFFERENCE: i32 = 10;

const FRENCH_FIRST_WORDS: &str = "non en a le la les pour de du des un une mon ma mes ton ta tes son sa ses leur leurs \
    ce cet";
const FRENCH_PREFIXES: &str = "agro anti archi auto aéro cardio co cyber demi ex extra géo hospitalo hydro hyper hypo \
    infra inter macro mega meta mi micro mini mono multi musculo méga méta néo omni pan para pluri poly post prim pro \
    proto pré pseudo psycho péri re retro ré semi simili socio super supra sus trans tri télé ultra uni vice éco";
const FRENCH_WORDS_BEFORE_DIGITS: &str = "et ou de en à aux des";
/// How many similar words are tried for a word without its apostrophe or hyphen
const MAX_FRENCH_ATTEMPTS: usize = 7;

/// Prefixes which are never split from a word
const POLISH_PREFIXES: &str = "arcy neo pre anty eks bez beze ekstra hiper infra kontr maksi midi między mini nad nade \
    około ponad post pro przeciw pseudo super śród ultra wice wokół wokoło";
/// Endings which are no words
const POLISH_ENDINGS: &str = "ami ach e ego em emu ie im m om owie owi ze";

fn is_in(words: &str, word: &str) -> bool {
    words.split_whitespace().any(|other| other == word)
}

fn has_tag(tagger: &Tagger, word: &str, is_wanted: impl Fn(&str) -> bool) -> bool {
    tagger.get_tags(word).any(|reading| is_wanted(reading.pos().as_str()))
}

/// Splits "holaMundo", `splitCamelCase`
fn split_camel_case(word: &str) -> Vec<String> {
    if is_all_uppercase(word) {
        return vec![word.to_string()];
    }
    let mut parts = vec![String::new()];
    let mut is_previous_uppercase = false;
    for char in word.chars() {
        if char.is_uppercase() && !is_previous_uppercase {
            parts.push(String::new());
        }
        is_previous_uppercase = char.is_uppercase();
        parts.last_mut().expect("there is always a part").push(char);
    }
    parts.retain(|part| !part.is_empty());
    parts
}

/// The number of words at the start which only differ in casing or diacritics from the word
fn count_same_letters(replacements: &[Replacement], normalized_word: &str) -> usize {
    replacements.iter().take_while(|other| normalized(&other.text) == normalized_word).count()
}

impl Spelling {
    /// `tokenizingPattern`: the parts of a word which are checked on their own, with their position
    pub(super) fn parts<'t>(&self, word: &'t str) -> Vec<(usize, &'t str)> {
        let separators: Vec<(usize, usize)> = match self.language.as_str() {
            "br" | "ga" => word.match_indices('-').map(|(start, _)| (start, start + 1)).collect(),
            "pl" => {
                static PREFIX: Lazy<Regex> = Lazy::new(|| Regex::new("(?:[Qq]uasi|[Nn]iby)-".to_string()));
                PREFIX.find_iter(word).map(|found| (found.start(), found.end())).collect()
            }
            _ => Vec::new(),
        };
        let mut parts = Vec::new();
        let mut start = 0;
        for (end, next) in separators {
            parts.push((start, &word[start..end]));
            start = next;
        }
        parts.push((start, &word[start..]));
        parts
    }

    fn is_known(&self, tagger: &Tagger, word: &str) -> bool {
        match self.language.as_str() {
            "fr" => !french::tags(tagger, word).is_empty(),
            "es" => !spanish::tags(tagger, word).is_empty(),
            _ => has_tag(tagger, word, |tag| !tag.is_empty()),
        }
    }

    /// `getAdditionalTopSuggestions`
    pub(super) fn first_replacements(&self, word: &str, tagger: &Tagger) -> Vec<String> {
        let replacement = match self.language.as_str() {
            "fr" => return self.french_replacements(word, tagger),
            "en" => return self.first_english(word),
            "es" => self.split_word_and_number(word, tagger, SPANISH_WORDS_BEFORE_DIGITS, 1),
            "ca" => self
                .split_word_and_number(word, tagger, CATALAN_WORDS_BEFORE_DIGITS, 2)
                .or_else(|| catalan_with_punctuation(word, tagger)),
            "pt" => {
                let abbreviation = format!("{}.", word);
                let is_abbreviation = self.abbreviations.contains_key(&abbreviation)
                    || self.abbreviations.contains_key(&abbreviation.to_lowercase());
                Some(abbreviation).filter(|_| is_abbreviation)
            }
            _ => None,
        };
        replacement.into_iter().collect()
    }

    /// The corrections of a kind which are written in the code of LanguageTool
    pub(super) fn curated(&self, kind: char, word: &str) -> Vec<String> {
        self.corrections.get(&format!("{}{}", kind, word)).map_or(Vec::new(), |corrections| {
            let corrections = String::from_utf8(corrections).expect("corrections are valid UTF-8");
            corrections.split('\t').map(String::from).collect()
        })
    }

    fn first_english(&self, word: &str) -> Vec<String> {
        let mut corrections = self.curated('+', word);
        corrections.extend(self.curated('~', &word.to_lowercase()));
        if corrections.is_empty() {
            let plural = word.strip_suffix("ys").map(|start| format!("{}ies", start));
            corrections.extend(plural.filter(|plural| !self.is_misspelled(plural)));
        }
        corrections
    }

    /// Words with a hyphen with a correction for one of the parts, `addHyphenSuggestions`
    pub(super) fn with_corrected_part(&self, word: &str) -> Vec<String> {
        if self.language != "en" || !word.contains('-') {
            return Vec::new();
        }
        let parts: Vec<&str> = word.trim_end_matches('-').split('-').collect();
        let correct = |index: usize| {
            let part = parts[index];
            let mut found = if self.is_misspelled(part) { self.weighted(part, 1) } else { return None };
            if found.is_empty() {
                found = self.weighted(part, 2);
            }
            let mut parts = parts.clone();
            parts[index] = &found.first()?.word;
            Some(parts.join("-"))
        };
        (0..parts.len()).filter_map(correct).collect()
    }

    /// Other forms of irregular words, and the word which is used in this variant of English
    pub(super) fn adapt_english(&self, mut found: Match, word: &str, synthesizer: Option<&Synthesizer>) -> Match {
        if let Some((forms, message)) = synthesizer.and_then(|synthesizer| self.irregular_forms(word, synthesizer)) {
            found.message = message;
            found.replacements.splice(0..0, forms);
        } else if let Some(alternative) = self.dialect_alternative(&word.to_lowercase()) {
            let other = if self.variant == 0 { "British" } else { "American" };
            found.message = format!("Possible spelling mistake. '{}' is {} English.", word, other);
            let is_uppercase = word.starts_with(char::is_uppercase);
            found.replacements = vec![if is_uppercase { uppercase_first_char(&alternative) } else { alternative }];
        }
        found.replacements.retain(|text| match (text.split_once(' '), text.rsplit_once(' ')) {
            (Some((first, _)), Some((_, last))) => {
                !is_in(ENGLISH_PREFIXES, &first.to_lowercase()) && !is_in(ENGLISH_LAST_PARTS, last)
            }
            _ => true,
        });
        found
    }

    /// `getIrregularFormsOrNull`
    fn irregular_forms(&self, word: &str, synthesizer: &Synthesizer) -> Option<(Vec<String>, String)> {
        ENGLISH_ENDINGS.iter().find_map(|(ending, length, tag, name)| {
            let base = word.strip_suffix(ending).map(|_| &word[..word.len() - length])?;
            let mut forms = synthesizer.lookup(base, tag);
            forms.retain(|form| {
                !self.is_misspelled(form) && form != word && !matches!(form.as_str(), "badder" | "baddest" | "spake")
            });
            use crate::rule::message::{END, START};
            let message = format!(
                "Possible spelling mistake. Did you mean {}{}{}, the {} '{}'?",
                START,
                forms.first()?,
                END,
                name,
                base
            );
            Some((forms, message))
        })
    }


    /// Splits "holaMundo" and "hola2"
    fn split_word_and_number(
        &self,
        word: &str,
        tagger: &Tagger,
        short_words: &str,
        min_length: usize,
    ) -> Option<String> {
        let parts = split_camel_case(word);
        if parts.len() > 1
            && parts[0].chars().count() >= min_length
            && parts.iter().all(|part| !self.is_misspelled(part))
        {
            return Some(parts.join(" "));
        }
        let start = word.trim_end_matches(char::is_numeric);
        let is_split = !start.is_empty()
            && start.len() < word.len()
            && self.is_known(tagger, start)
            && (start.chars().count() > 2 || is_in(short_words, &start.to_lowercase()));
        Some(format!("{} {}", start, &word[start.len()..])).filter(|_| is_split)
    }

    /// `orderSuggestions`
    pub(super) fn order(&self, replacements: Vec<Replacement>, word: &str, tagger: &Tagger) -> Vec<Replacement> {
        match self.language.as_str() {
            "es" => order_spanish(replacements, word, tagger),
            "ca" => order_catalan(replacements, word, tagger),
            "fr" => order_french(replacements, word),
            "it" => {
                let texts: HashSet<String> =
                    replacements.iter().map(|replacement| replacement.text.clone()).collect();
                let is_superfluous = |text: &str| {
                    !is_capitalized(word) && is_capitalized(text) && texts.contains(&text.to_lowercase())
                };
                replacements.into_iter().filter(|replacement| !is_superfluous(&replacement.text)).collect()
            }
            "uk" => {
                let is_wanted = |text: &str| {
                    !text.contains("- ")
                        && !text.split_once(' ').map_or(false, |(start, _)| is_in(UKRAINIAN_PREFIXES, start))
                };
                let word = if is_capitalized(word) { word.to_lowercase() } else { word.to_string() };
                let with_hyphen = self.prefixes.iter().filter_map(|prefix| {
                    let rest = word.strip_prefix(prefix.as_str())?;
                    let is_split = rest.chars().count() > 2 && !rest.starts_with('-');
                    Some(Replacement::new(format!("{}-{}", prefix, rest))).filter(|_| is_split)
                });
                replacements.into_iter().chain(with_hyphen).filter(|replacement| is_wanted(&replacement.text)).collect()
            }
            _ => replacements,
        }
    }

    /// `ignoreToken` of single languages
    pub(super) fn is_ignored_token(&self, tokens: &[Token], i: usize) -> bool {
        let word = tokens[i].word().as_str();
        match self.language.as_str() {
            "ru" => {
                let is_russian = |char| {
                    matches!(char, 'а'..='я' | 'А'..='Я' | 'ё' | 'Ё' | 'ѐ' | 'ѝ' | 'ʼ' | '-' | '\u{300}' | '\u{301}')
                };
                !word.chars().all(is_russian)
            }
            "uk" => {
                let is_ukrainian = |char| {
                    matches!(char, 'а'..='я' | 'А'..='Я' | 'і' | 'ї' | 'є' | 'ґ' | 'І' | 'Ї' | 'Є' | 'Ґ')
                };
                let is_abbreviation = || {
                    self.is_ignored(&format!("{}.", word))
                        || (word.chars().count() == 1 && word.chars().all(char::is_uppercase))
                };
                !word.contains(is_ukrainian)
                    || is_tagged(&tokens[i])
                    || (tokens.get(i + 1).map_or(false, |next| next.word().as_str() == ".") && is_abbreviation())
            }
            _ => false,
        }
    }

    /// Whether a word which is in the dictionary is wrong nevertheless
    pub(super) fn needs_tag(&self) -> bool {
        self.language == "uk"
    }

    /// The additions of `MorfologikPortugueseSpellerRule`
    pub(super) fn adapt_portuguese(
        &self,
        mut found: Match,
        token: &Token,
        tagger: &Tagger,
        synthesizer: Option<&Synthesizer>,
    ) -> Option<Match> {
        let word = token.word().as_str();
        let is_english = token.word().tags().iter().any(|reading| reading.pos().as_str() == "_english_ignore_");
        if is_english || self.is_clitic_verb(word, tagger) {
            return None;
        }
        if word.find('-').map_or(false, |index| index > 0) {
            let parts: Vec<&str> = word.trim_end_matches('-').split('-').collect();
            if !parts.iter().any(|part| is_mixed_case(part)) && !self.is_misspelled(&word.to_lowercase()) {
                return None;
            }
            if found.replacements.is_empty() {
                let corrected = parts.iter().map(|part| {
                    let candidates = if self.is_misspelled(part) { self.weighted(part, 1) } else { Vec::new() };
                    candidates.into_iter().next().map_or_else(|| part.to_string(), |candidate| candidate.word)
                });
                let corrected = corrected.collect::<Vec<_>>().join("-");
                if corrected == parts.join("-") {
                    return None;
                }
                found.replacements = vec![corrected];
            }
        }

        let is_brazilian = self.id().ends_with("BR");
        if is_brazilian && word.ends_with("ámos") {
            found.message =
                "No Brasil, o pretérito perfeito da primeira pessoa do plural escreve-se sem acento.".to_string();
            found.replacements = vec![word.replace('á', "a")];
            found.is_dialect = true;
        }
        if word.contains('ü') {
            found.message =
                "No mais recente acordo ortográfico, não se usa mais o trema no português.".to_string();
            found.replacements = vec![word.replace('ü', "u")];
            found.is_dialect = false;
        }
        if let Some(alternative) = self.word_of_dialect(word, tagger, synthesizer) {
            let is_uppercase = word.starts_with(char::is_uppercase);
            found.message = format!(
                "Possível erro de ortografia: esta é a grafia utilizada no português {}.",
                if is_brazilian { "europeu" } else { "brasileiro" }
            );
            found.replacements = vec![if is_uppercase { uppercase_first_char(&alternative) } else { alternative }];
            found.is_dialect = true;
        }
        Some(found)
    }

    fn dialect_alternative(&self, word: &str) -> Option<String> {
        let alternative = self.dialects.get(self.variant)?.get(word)?;
        Some(String::from_utf8(alternative).expect("words are valid UTF-8"))
    }

    /// Whether this is a verb with a pronoun like "diz-se", `isValidCliticVerb`
    fn is_clitic_verb(&self, word: &str, tagger: &Tagger) -> bool {
        let is_clitic = |tag: &str| tag.starts_with('V') && tag[1..].find(":P").map_or(false, |index| index > 0);
        let reading = tagger.get_tags(word).find(|reading| is_clitic(reading.pos().as_str()));
        reading.map_or(false, |reading| self.dialect_alternative(reading.lemma().as_str()).is_none())
    }

    /// The word which is used in this variant instead, `dialectAlternative`
    fn word_of_dialect(&self, word: &str, tagger: &Tagger, synthesizer: Option<&Synthesizer>) -> Option<String> {
        self.dialect_alternative(&word.to_lowercase()).or_else(|| {
            tagger.get_tags(word).find_map(|reading| {
                let lemma = self.dialect_alternative(reading.lemma().as_str())?;
                synthesizer?.lookup(&lemma, reading.pos().as_str()).into_iter().next()
            })
        })
    }
}

fn order_spanish(replacements: Vec<Replacement>, word: &str, tagger: &Tagger) -> Vec<Replacement> {
    let normalized_word = normalized(word);
    let mut ordered: Vec<Replacement> = Vec::new();
    for replacement in replacements {
        let text = replacement.text.to_lowercase();
        if is_in(SPANISH_NOT_SUGGESTED, &text) {
            continue;
        }
        let same_letters = count_same_letters(&ordered, &normalized_word);
        let mut index = ordered.len();
        if let [first, second] = text.split(' ').collect::<Vec<_>>()[..] {
            if second == "s" || is_in(SPANISH_PREFIXES, first) {
                continue;
            }
            let is_verb = |tag: &str| regex!("V.[SI].*").is_match(tag);
            if second.chars().count() > 1 && is_in(SPANISH_PRONOUNS, first) && has_tag(tagger, second, is_verb) {
                index = same_letters;
            } else if matches!(second, "que" | "cual") {
                index = 0;
            }
        }
        ordered.insert(index, replacement);
    }
    ordered
}

fn order_catalan(replacements: Vec<Replacement>, word: &str, tagger: &Tagger) -> Vec<Replacement> {
    let normalized_word = normalized(word);
    let is_word_lowercase = is_all_lowercase(word);
    let texts: Vec<String> = replacements.iter().map(|replacement| replacement.text.clone()).collect();
    let mut ordered: Vec<Replacement> = Vec::new();

    for (i, mut replacement) in replacements.into_iter().enumerate() {
        let text = texts[i].clone();
        let lower = text.to_lowercase();
        let has_same_letters = normalized(&text) == normalized_word;
        if word == word.to_lowercase() && is_capitalized(&text) && texts.contains(&lower) {
            continue;
        }
        let is_first_lowercase = ordered.first().map_or(false, |first| is_all_lowercase(&first.text));
        if i > 0 && is_word_lowercase && is_capitalized(&text) && is_first_lowercase && !has_same_letters {
            continue;
        }
        if regex!("inalàmbri(c|ca|cs|ques|cament|camente)").is_match(&lower) {
            return ["sense fils", "sense fil", "sense cables", "autònom"].iter().map(|text| Replacement::new(*text)).collect();
        }
        if lower == "como" || text.split([' ', '\'', '-']).any(|part| has_wrong_catalan_lemma(tagger, part)) {
            continue;
        }
        replacement.text = text.replace("' ", "'");

        let same_letters = count_same_letters(&ordered, &normalized_word);
        let mut index = None;
        if let [first, second] = text.split(' ').collect::<Vec<_>>()[..] {
            let first_lower = first.to_lowercase();
            let second_lower = second.to_lowercase();
            let is_letter = second.chars().count() == 1;
            let is_wrong = is_in(CATALAN_PREFIXES, &first_lower)
                || matches!(second_lower.as_str(), "s" | "mi" | "lis" | "isme")
                || (is_letter && !matches!(second_lower.as_str(), "a" | "o" | "i"));
            let is_verb = || has_tag(tagger, second, |tag| regex!("V.[SI].*").is_match(tag));
            let is_noun = || has_tag(tagger, second, |tag| regex!("V.[NG].*|V.P.*|N.*|A.*|PX.*|DD.*").is_match(tag));
            if is_wrong
                || (!is_letter && is_in(CATALAN_PREPOSITIONS, &first_lower) && is_verb() && !is_noun())
                || is_balearic_verb(tagger, first)
                || is_balearic_verb(tagger, second)
            {
                continue;
            }
            if !is_letter
                && (is_in(CATALAN_FIRST_WORDS, &first_lower) || (is_in(CATALAN_PRONOUNS, &first_lower) && is_verb()))
            {
                index = Some(same_letters);
            }
        }
        if index.is_none() {
            let without_marks = text.replace(['\'', '-'], "");
            if has_same_letters {
                index = Some(same_letters);
            } else if i > 1 && texts.len() > 2 && without_marks.to_lowercase() == word.to_lowercase() {
                index = Some(same_letters.max(1));
            } else if i == 1 && !texts[0].contains('-') && (texts[0].ends_with("'n") || texts[0].ends_with("'t")) {
                index = Some(0);
            }
        }
        ordered.insert(index.unwrap_or(ordered.len()).min(ordered.len()), replacement);
    }

    // much worse suggestions are left out
    let mut previous_weight: Option<i32> = None;
    let mut previous = String::new();
    let end = ordered.iter().position(|replacement| {
        let text = normalized(&replacement.text);
        if text != previous {
            if let (Some(weight), Some(previous_weight)) = (replacement.weight, previous_weight) {
                if weight - previous_weight > MAX_CATALAN_WEIGHT_DIFFERENCE {
                    return true;
                }
            }
            previous_weight = replacement.weight.or(previous_weight);
        }
        previous = text;
        false
    });
    ordered.truncate(end.unwrap_or(ordered.len()));
    ordered
}

fn has_wrong_catalan_lemma(tagger: &Tagger, word: &str) -> bool {
    let has_lemma =
        |lemmas: &[&str]| tagger.get_tags(word).any(|reading| lemmas.contains(&reading.lemma().as_str()));
    has_lemma(&["enterar", "sentar", "conseguir", "alcançar", "entimar", "pisar"]) && !has_lemma(&["enter", "sentir"])
}

fn is_balearic_verb(tagger: &Tagger, word: &str) -> bool {
    has_tag(tagger, word, |tag| tag.starts_with('V') && tag.len() == 8 && tag.ends_with('B'))
        && !has_tag(tagger, word, |tag| tag.starts_with(['N', 'S']))
}

/// Adds a missing apostrophe or hyphen: "lhome", "anarsen"
fn catalan_with_punctuation(word: &str, tagger: &Tagger) -> Option<String> {
    const VERB: &str = "V.[NGM].*";
    // the pattern of the word, that of the tag, the group with this tag, the text between the groups, and what is added to
    // the first group
    static PATTERNS: Lazy<Vec<(Regex, Regex, usize, &str, &str)>> = Lazy::new(|| {
        let patterns = [
            ("([lnts])[90]?(h?[aeiouàéèíòóú].*)", "V.[SI].*", 2, "'", ""),
            ("(m)[90]?(h?[aeiouàéèíòóú].*)", "V.[SI].[123]S.*|V.[SI].[23]P.*", 2, "'", ""),
            (
                "([ld])[90]?(h?[aeiouàéèíòóú]...+)",
                "V.[NG].*|V.P..S..|N..[SN].*|A...[SN].|PX..S...|DD..S.",
                2,
                "'",
                "",
            ),
            ("(d)[90]?(h?[aeiouàéèíòóú].+)", "V.P..P..|N..[PN].*|A...[PN].|PX..P...|DD..P.", 2, "'", ""),
            ("(...+[aei])[90]?(l|ls|m|ns|n|t)", VERB, 1, "'", ""),
            ("(.+e)[90]?(s)", "V.N.*", 1, "'", ""),
            (r"([\p{L}·]+n)(hi|ho|la|les|li|lo|los|me|ne|nos|se|te|vos)", "V.G.*", 1, "-", "t"),
            (r"([\p{L}·]+)[’']?(hi|ho|la|les|li|lo|los|me|ne|nos|se|te|vos)", VERB, 1, "-", ""),
        ];
        let anchored = |pattern: &str| Regex::new(format!(r"\A(?:{})\z", pattern));
        patterns
            .iter()
            .map(|(word, tag, group, separator, added)| {
                (anchored(&format!("(?i){}", word)), anchored(tag), *group, *separator, *added)
            })
            .collect()
    });

    for (word_regex, tag_regex, tagged_group, separator, added) in PATTERNS.iter() {
        let groups = match word_regex.captures(word) {
            Some(groups) => groups,
            None => continue,
        };
        let group = |index: usize| groups.get(index).map_or("", |group| group.as_str());
        let tagged = format!("{}{}", group(*tagged_group), added);
        let is_allowed = !has_tag(tagger, &tagged, |tag| tag == "VMIP1S0B")
            || matches!(tagged.to_lowercase().as_str(), "fer" | "ajust" | "gran");
        if is_allowed && has_tag(tagger, &tagged, |tag| tag_regex.is_match(tag)) {
            return Some(format!("{}{}{}{}", group(1), added, separator, group(2)));
        }
    }

    // several pronouns: "anarsen"
    let lower = word.to_lowercase();
    let pronouns = CATALAN_FINAL_PRONOUNS.split_whitespace().find(|pronoun| lower.ends_with(pronoun)).unwrap_or("");
    let verb = &lower[..lower.len() - pronouns.len()];
    let with_pronouns =
        |verb: &str| format!("{}{}", verb, crate::rule::filter_java::transform_darrere(pronouns, verb));
    if has_tag(tagger, verb, |tag| regex!("V.[NGM].*").is_match(tag)) {
        return Some(with_pronouns(verb));
    }
    let infinitive = verb.strip_prefix(['d', 'l']).filter(|_| verb.chars().count() >= 5)?;
    if has_tag(tagger, infinitive, |tag| regex!("V.N.*").is_match(tag)) {
        return Some(format!("{}'{}", &lower[..1], with_pronouns(infinitive)));
    }
    None
}

impl Spelling {
    /// Units, two words written together, and words without their apostrophe or hyphen: "lhomme", "estil"
    fn french_replacements(&self, word: &str, tagger: &Tagger) -> Vec<String> {
        if word == "voulai" {
            return vec!["voulais".to_string(), "voulait".to_string()];
        }
        let lower = word.to_lowercase();
        if matches!(lower.as_str(), "mm2" | "cm2" | "dm2" | "m2" | "km2" | "mm3" | "cm3" | "dm3" | "m3" | "km3") {
            return vec![lower.replace('2', "²").replace('3', "³")];
        }
        if let Some(split) = self.split_word_and_number(word, tagger, FRENCH_WORDS_BEFORE_DIGITS, 2) {
            return vec![split];
        }

        // the pattern of the word, that of the tag, the group with this tag and the text between the groups
        static PATTERNS: Lazy<Vec<(Regex, Regex, usize, &str)>> = Lazy::new(|| {
            let patterns = [
                ("([lnts])(h?[aeiouàéèíòóú].*[^è])", "V .*(ind|sub).*", 2, "'"),
                ("(m)(h?[aeiouàéèíòóú].*[^è])", "V .* [123] s|V .* [23] p", 2, "'"),
                ("(c)([eiéèê].*)", "V .* 3 s", 2, "'"),
                ("([lntsmd]|nous|vous)(h?[aeiouàéèíòóú].*[^è])", "V.* inf", 2, "'"),
                ("([ld])(h?[aeiouàéèíòóú]...+)", "[NJZ] .* (s|sp)|V .inf|V .*ppa.* s", 2, "'"),
                ("(d)(h?[aeiouàéèíòóú].+)", "[NJZ] .* (p|sp)|V .*ppa.* p", 2, "'"),
                (r"([\p{L}]+)[’']?(moi|toi|le|la|lui|nous|vous|les|leur|y|en)", "V.* imp .*", 1, "-"),
                (r"([\p{L}]+[^e])[’']?(je)", "V .*(ind).* 1 s", 1, "-"),
                (r"([\p{L}]+)[’']?(tu)", "V .*(ind).* 2 s", 1, "-"),
                (r"([\p{L}]+[^aeiou])[’']?(il|elle|ce|on)", "V .*(ind).* 3 s", 1, "-"),
                (r"([\p{L}]+)[’']?(nous)", "V .*(ind).* 1 p", 1, "-"),
                (r"([\p{L}]+)[’']?(vous)", "V .*(ind).* 2 p", 1, "-"),
                (r"([\p{L}]+)[’']?(ils|elles)", "V .*(ind).* 3 p", 1, "-"),
            ];
            let anchored = |pattern: &str| Regex::new(format!(r"\A(?:{})\z", pattern));
            patterns
                .iter()
                .map(|(word, tag, group, separator)| {
                    (anchored(&format!("(?i){}", word)), anchored(tag), *group, *separator)
                })
                .collect()
        });

        let mut replacements = Vec::new();
        for (word_regex, tag_regex, tagged_group, separator) in PATTERNS.iter() {
            let split = |word: &str| -> Option<(String, String)> {
                let groups = word_regex.captures(word)?;
                Some((groups.get(1)?.as_str().to_string(), groups.get(2)?.as_str().to_string()))
            };
            let separated = |(first, second): &(String, String)| {
                let tagged = if *tagged_group == 1 { first } else { second };
                let has_tag = french::tags(tagger, tagged).iter().any(|reading| tag_regex.is_match(reading.pos().as_str()));
                Some(format!("{}{}{}", first, separator, second)).filter(|_| has_tag)
            };
            let parts = match split(word) {
                Some(parts) => parts,
                None => continue,
            };
            if let Some(replacement) = separated(&parts) {
                replacements.push(replacement);
                continue;
            }
            // the other part can also be misspelled
            let (first, second) = parts;
            let similar = match tagged_group {
                1 => self.weighted(&first, 1),
                _ => self.weighted(&second, 1),
            };
            replacements.extend(similar.into_iter().take(MAX_FRENCH_ATTEMPTS).filter_map(|candidate| {
                let word = match tagged_group {
                    1 => format!("{}{}", candidate.word, second),
                    _ => format!("{}{}", first, candidate.word),
                };
                separated(&split(&word)?)
            }));
        }
        replacements
    }

    /// `getRuleMatches` of `MorfologikPolishSpellerRule`
    pub(super) fn check_polish_word(&self, word: &str, mut found: Match, tagger: &Tagger) -> Option<Match> {
        if !self.is_prohibited(word) && (!self.is_misspelled(word) || self.is_polish_compound(word, tagger)) {
            return None;
        }
        let lower = word.to_lowercase();
        found.replacements = if self.is_misspelled(&lower) {
            let is_ending = |text: &str| text.split(' ').nth(1).map_or(false, |second| is_in(POLISH_ENDINGS, second));
            let similar = self.weighted(word, 1).into_iter().map(|candidate| candidate.word);
            similar.filter(|text| !is_ending(text)).collect()
        } else {
            vec![lower]
        };
        Some(found)
    }

    /// Whether this is a word with a prefix, or an adjective like "białozielony", `isNotCompound`
    fn is_polish_compound(&self, word: &str, tagger: &Tagger) -> bool {
        word.char_indices().skip(2).any(|(index, _)| {
            let (first, second) = word.split_at(index);
            if is_in(POLISH_PREFIXES, &first.to_lowercase())
                && !self.is_misspelled(second)
                && second.chars().count() > first.chars().count()
            {
                return true;
            }
            let has_first = |tag: &str| has_tag(tagger, first, |other| other == tag);
            (has_first("adja") || (has_first("num:comp") && !has_first("adv")))
                && has_tag(tagger, second, |tag| tag.contains("adj:"))
        })
    }
}

fn order_french(replacements: Vec<Replacement>, word: &str) -> Vec<Replacement> {
    let normalized_word = normalized(word);
    let count = replacements.len();
    let mut ordered: Vec<Replacement> = Vec::new();
    for (i, replacement) in replacements.into_iter().enumerate() {
        let text = replacement.text.to_lowercase();
        let parts: Vec<&str> = text.split(' ').collect();
        let is_split_prefix = parts.len() == 2 && is_in(FRENCH_PREFIXES, parts[0]);
        let is_letter = parts[0].chars().count() == 1 && !matches!(parts[0], "a" | "à" | "y");
        let is_rare = text.ends_with('è') && !matches!(text.as_str(), "burkinabè" | "koinè" | "épistémè");
        if is_split_prefix || is_letter || is_rare {
            continue;
        }
        let same_letters = count_same_letters(&ordered, &normalized_word);
        let is_frequent_split =
            parts.len() == 2 && is_in(FRENCH_FIRST_WORDS, parts[0]) && parts[1].chars().count() > 1;
        let index = if is_frequent_split || normalized(&text) == normalized_word {
            same_letters
        } else if i > 1 && count > 2 && text.replace(['\'', '-'], "") == word.to_lowercase() {
            same_letters.max(1)
        } else {
            ordered.len()
        };
        ordered.insert(index.min(ordered.len()), replacement);
    }
    ordered
}
