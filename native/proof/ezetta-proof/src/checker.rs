//! Checks units of text with the rules of a language.

use crate::annotated::{Annotated, Part};
use crate::words::{self, AnalyzeRequest, Inflected, InflectRequest, Reading};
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
        // side by side, since the packed files of Dutch take some seconds
        let (rules, tokenizer) = std::thread::scope(|scope| {
            let tokenizer = scope.spawn(|| Tokenizer::new(file("tokenizer")));
            (Rules::new(file("rules")), tokenizer.join())
        });
        let mut rules = rules.map_err(failed)?;
        let mut tokenizer = tokenizer.map_err(|_| format!("the data of {code} are damaged"))?.map_err(failed)?;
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

    /// More suggestions than anyone reads: an English word of a few letters has some thousands of neighbours
    const SUGGESTIONS: usize = 20;

    fn read_match(&self, suggestion: &Suggestion, text: &Annotated) -> Match {
        // the source is `<category>/<rule>/<number>`, or the ID of a rule which is implemented in code
        let id = suggestion.source().split('/').nth(1).unwrap_or(suggestion.source());
        let info = self.rules.info(id).cloned().unwrap_or_default();
        let span = suggestion.span().char();
        let (offset, length) = text.source_range(span.start, span.end);
        let replacements = suggestion.replacements().iter().take(Self::SUGGESTIONS);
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

    /// The readings of a word in its sentence.
    pub fn analyze(&mut self, request: &AnalyzeRequest) -> Result<Vec<Reading>, String> {
        let language = self.language(&request.language)?;
        catch_unwind(AssertUnwindSafe(|| words::analyze(&language.tokenizer, request)))
            .map_err(|_| "a mistake in the program".to_string())
    }

    /// The forms of words for the tags of a reading.
    pub fn inflect(&mut self, request: &InflectRequest) -> Result<Vec<Inflected>, String> {
        let language = self.language(&request.language)?;
        let synthesizer = language.rules.synthesizer().ok_or("no forms for this language")?;
        let tagger = language.tokenizer.tagger();
        catch_unwind(AssertUnwindSafe(|| words::inflect(synthesizer, tagger, request)))
            .map_err(|_| "a mistake in the program".to_string())
    }
}

/// These need the data of the languages: `EZETTA_PROOF_DATA` names the folder with it. Without it they do nothing.
#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn checker() -> Option<Checker> {
        let folder = std::env::var_os("EZETTA_PROOF_DATA");
        if folder.is_none() {
            eprintln!("skipped: EZETTA_PROOF_DATA names no folder");
        }
        folder.map(|folder| Checker::new(folder.into()))
    }

    fn request(language: &str, texts: &[&str]) -> CheckRequest {
        CheckRequest {
            language: language.to_string(),
            level: Level::Default,
            disabled_rules: Vec::new(),
            disabled_categories: Vec::new(),
            units: texts.iter().map(|text| vec![Part::Text { text: text.to_string() }]).collect(),
        }
    }

    fn check(checker: &mut Checker, request: &CheckRequest) -> Vec<Vec<Match>> {
        checker.check(request).unwrap().into_iter().map(|unit| unit.expect("the unit was checked")).collect()
    }

    /// The rule, the place and the first correction of each hit in one text.
    fn hits(checker: &mut Checker, language: &str, text: &str) -> Vec<(String, usize, usize, String)> {
        let first = |found: &Match| found.replacements.first().map_or(String::new(), |first| first.value.clone());
        let matches = check(checker, &request(language, &[text])).remove(0);
        matches.iter().map(|found| (found.rule.id.clone(), found.offset, found.length, first(found))).collect()
    }

    fn hit(rule: &str, offset: usize, length: usize, correction: &str) -> (String, usize, usize, String) {
        (rule.to_string(), offset, length, correction.to_string())
    }

    /// The readings of the first place where the word stands in the text.
    fn readings(checker: &mut Checker, language: &str, text: &str, word: &str) -> Vec<String> {
        let start = text.find(word).expect("the word is in the text");
        let from = text[..start].encode_utf16().count();
        let to = from + word.encode_utf16().count();
        let request = AnalyzeRequest { language: language.to_string(), text: text.to_string(), from, to };
        let found = checker.analyze(&request).unwrap();
        found.iter().map(|reading| format!("{}/{}", reading.lemma, reading.tag)).collect()
    }

    /// The forms of a word for a tag, with the gender of a German noun.
    fn forms(checker: &mut Checker, language: &str, word: &str, tag: &str) -> Vec<String> {
        let (tags, words) = (vec![tag.to_string()], vec![word.to_string()]);
        let request = InflectRequest { language: language.to_string(), tags, words };
        let found = checker.inflect(&request).unwrap().remove(0);
        let shown = |form: &words::Form| format!("{}{}", form.form, form.gender.map_or(String::new(), |gender| format!(" {gender}")));
        found.by_tag[tag].iter().map(shown).collect()
    }

    #[test]
    fn reads_a_word_in_its_sentence() {
        let Some(mut checker) = checker() else { return };
        // the preposition decides the case, also behind a letter of two units in UTF-16
        let dative = ["Studie/SUB:DAT:PLU:FEM"];
        assert_eq!(readings(&mut checker, "de-DE", "Bei anderen Studien ist das so.", "Studien"), dative);
        assert_eq!(readings(&mut checker, "de-DE", "𝔄 steht in den Studien.", "Studien"), dative);
        // words which the dictionary does not have
        let infinitive = ["umfassen/VER:EIZ:SFT"];
        assert_eq!(readings(&mut checker, "de-DE", "Es ist schwer, das umzufassen.", "umzufassen"), infinitive);
        let hyphen = readings(&mut checker, "de-DE", "Der Windows-Rechner läuft.", "Windows-Rechner");
        assert!(hyphen.contains(&"Windows-Rechner/SUB:NOM:SIN:MAS".to_string()), "{hyphen:?}");
        assert_eq!(readings(&mut checker, "en-GB", "She walked home.", "walked"), ["walk/VBD"]);
        // no word, or not the whole one
        assert!(readings(&mut checker, "de-DE", "Das ist Qwrtzk hier.", "Qwrtzk").is_empty());
        assert!(readings(&mut checker, "de-DE", "Das ist ein Haus.", "Hau").is_empty());
        let beyond = AnalyzeRequest { language: "de-DE".into(), text: "Haus".into(), from: 7, to: 90 };
        assert!(checker.analyze(&beyond).unwrap().is_empty());
    }

    #[test]
    fn gives_the_forms_of_other_words() {
        let Some(mut checker) = checker() else { return };
        let mut of = |word: &str, tag: &str| forms(&mut checker, "de-DE", word, tag);
        // a noun keeps its own gender, and the usual form is the first
        assert_eq!(of("Resultat", "SUB:NOM:PLU:FEM"), ["Resultate NEU"]);
        assert_eq!(of("Standpunkt", "SUB:DAT:SIN:FEM")[0], "Standpunkt MAS");
        assert_eq!(of("erklären", "VER:3:SIN:PRT:SFT"), ["erklärte"]);
        // the end of the tag may be another one
        assert_eq!(of("rufen", "VER:3:SIN:PRT:SFT"), ["rief"]);
        // compounds have the forms of their last part
        assert_eq!(of("praxisnah", "ADJ:DAT:PLU:FEM:GRU:DEF"), ["praxisnahen"]);
        assert_eq!(of("WWW-Seite", "SUB:NOM:PLU:MAS"), ["WWW-Seiten FEM"]);
        // not where that would be wrong or is not known
        assert!(of("nachgerade", "ADJ:DAT:PLU:FEM:GRU:DEF").is_empty());
        assert!(of("durchleiden", "VER:PA2:SFT").iter().all(|form| form != "durchgelitten"));
        assert!(of("Qwrtzk", "SUB:NOM:PLU:NEU").is_empty());
        assert_eq!(forms(&mut checker, "en-US", "child", "NNS"), ["children"]);
        assert_eq!(forms(&mut checker, "en-GB", "begin", "VBD"), ["began"]);
        assert!(checker.inflect(&InflectRequest { language: "xx".into(), tags: vec![], words: vec![] }).is_err());
    }

    #[test]
    fn answers_as_language_tool_does() {
        let Some(mut checker) = checker() else { return };
        let answer = check(&mut checker, &request("de-DE", &["Das ist ein Tset."])).remove(0);
        assert_eq!(answer.len(), 1);
        let found = &answer[0];
        assert_eq!((found.offset, found.length), (12, 4));
        assert_eq!(found.message, "Möglicher Tippfehler gefunden.");
        assert_eq!(found.short_message, "Rechtschreibfehler");
        assert_eq!(found.replacements[0].value, "Test");
        assert_eq!(found.rule.id, "GERMAN_SPELLER_RULE");
        assert_eq!(found.rule.issue_type, "misspelling");
        assert_eq!(found.rule.category.id, "TYPOS");
        assert_eq!(found.rule.category.name, "Mögliche Tippfehler");
    }

    #[test]
    fn gives_no_more_suggestions_than_can_be_read() {
        let Some(mut checker) = checker() else { return };
        let matches = check(&mut checker, &request("en-GB", &["He said aude."]));
        assert_eq!(matches[0][0].replacements.len(), Language::SUGGESTIONS);
    }

    #[test]
    fn the_variant_decides() {
        let Some(mut checker) = checker() else { return };
        assert_eq!(hits(&mut checker, "en-US", "I like this color."), []);
        assert_eq!(
            hits(&mut checker, "en-GB", "I like this color."),
            [hit("MORFOLOGIK_RULE_EN_GB", 12, 5, "colour")]
        );
        assert_eq!(hits(&mut checker, "de-CH", "Die Strasse ist lang."), []);
        assert_eq!(hits(&mut checker, "de-DE", "Die Strasse ist lang.")[0].3, "Straße");
        assert!(checker.check(&request("de-XX", &["Ein Wort."])).is_err());
        assert!(checker.check(&request("../de", &["Ein Wort."])).is_err());
    }

    #[test]
    fn finds_the_place_behind_markup() {
        let Some(mut checker) = checker() else { return };
        let text = |text: &str| Part::Text { text: text.to_string() };
        let markup = |markup: &str, interpret_as: &str| Part::Markup {
            markup: markup.to_string(),
            interpret_as: interpret_as.to_string(),
        };
        let mut request = request("de-DE", &[]);
        // 🎉 Das *ist* nach @smith[S. 3] ein *Tset*.
        request.units.push(vec![
            text("🎉 Das "),
            markup("*", ""),
            text("ist"),
            markup("*", ""),
            text(" nach "),
            markup("@smith[S. 3]", "Smith 2020, S. 3"),
            text(" ein "),
            markup("*", ""),
            text("Tset"),
            markup("*", ""),
            text("."),
        ]);
        let answer = check(&mut checker, &request).remove(0);
        assert_eq!(answer.iter().map(|found| (found.offset, found.length)).collect::<Vec<_>>(), [(36, 4)]);
    }

    #[test]
    fn a_curly_apostrophe_is_the_same_as_a_straight_one() {
        let Some(mut checker) = checker() else { return };
        for text in ["I don't now about it.", "He's you're best bet.", "Tom said he's not going go there."] {
            let straight = hits(&mut checker, "en-GB", text);
            assert_eq!(straight.len(), 1, "{text}");
            assert_eq!(hits(&mut checker, "en-GB", &text.replace('\'', "’")), straight, "{text}");
        }
    }

    #[test]
    fn a_part_of_a_compound_with_a_hyphen_is_a_word() {
        let Some(mut checker) = checker() else { return };
        for text in [
            "Es gibt kurz- und langfristige Ziele.",
            "Die kultur- und sozialwissenschaftliche Forschung.",
            "Haus- und Wohnungstüren.",
        ] {
            assert_eq!(hits(&mut checker, "de-DE", text), [], "{text}");
        }
        assert_eq!(hits(&mut checker, "de-DE", "Es gibt kurtz- und langfristige Ziele.").len(), 1);
    }

    #[test]
    fn a_verb_with_a_capital_letter_is_known_after_the_first_word() {
        let Some(mut checker) = checker() else { return };
        let found = hits(&mut checker, "de-DE", "Aber ich Lebe hier gern.");
        assert_eq!(found, [hit("ICH_VERB_GROSS", 9, 4, "lebe")]);
    }

    #[test]
    fn a_rule_or_a_category_which_is_off_leaves_its_place_to_the_others() {
        let Some(mut checker) = checker() else { return };
        let text = "Das ist ein Tset und der Haus.";
        let rules = |answer: Vec<Vec<Match>>| -> Vec<String> {
            answer[0].iter().map(|found| found.rule.id.clone()).collect()
        };
        let mut request = request("de-DE", &[text]);
        assert_eq!(rules(check(&mut checker, &request)), ["GERMAN_SPELLER_RULE", "DE_AGREEMENT"]);
        request.disabled_rules = vec!["DE_AGREEMENT".to_string()];
        assert_eq!(rules(check(&mut checker, &request)), ["GERMAN_SPELLER_RULE"]);
        request.disabled_categories = vec!["TYPOS".to_string()];
        assert_eq!(rules(check(&mut checker, &request)), Vec::<String>::new());
        // and back again, although the sentence is in the cache
        request.disabled_rules.clear();
        request.disabled_categories.clear();
        assert_eq!(rules(check(&mut checker, &request)), ["GERMAN_SPELLER_RULE", "DE_AGREEMENT"]);
    }

    #[test]
    fn the_picky_level_finds_more() {
        let Some(mut checker) = checker() else { return };
        let long = "Der alte Mann ging am frühen Morgen mit seinem kleinen Hund durch den stillen Wald und über die \
                    nasse Wiese bis zu dem kleinen See und setzte sich dort auf eine Bank und sah lange den Enten auf dem \
                    dunklen Wasser zu und dachte an seine Kinder in der Stadt.";
        for (language, text, rule) in [
            ("de-DE", long, "TOO_LONG_SENTENCE_DE"),
            ("en-US", "The road was 5 miles long.", "METRIC_UNITS_EN_US"),
        ] {
            let mut request = request(language, &[text]);
            assert_eq!(check(&mut checker, &request)[0], []);
            request.level = Level::Picky;
            let answer = check(&mut checker, &request).remove(0);
            assert!(answer.iter().any(|found| found.rule.id == rule), "{answer:?}");
            request.level = Level::Default;
            assert_eq!(check(&mut checker, &request)[0], []);
        }
    }

    #[test]
    fn what_is_in_the_cache_does_not_change_the_answer() {
        let Some(mut checker) = checker() else { return };
        let paragraph = "Ich weis das nicht. Er hat ein Tset gemacht. Das Haus, dass dort steht, ist alt. \
                         Wegen dem Regen bleiben wir zuhause. Die Kinder spielt im Garten.";
        let whole = check(&mut checker, &request("de-DE", &[paragraph]));
        assert!(whole[0].len() >= 4, "{whole:?}");
        assert_eq!(check(&mut checker, &request("de-DE", &[paragraph])), whole);
        // the same sentences at other places, after another one
        let later = check(&mut checker, &request("de-DE", &[&format!("Nun denn. {paragraph}")])).remove(0);
        let moved: Vec<_> = later.iter().map(|found| (&found.rule.id, found.offset - 10, &found.replacements)).collect();
        let first: Vec<_> = whole[0].iter().map(|found| (&found.rule.id, found.offset, &found.replacements)).collect();
        assert_eq!(moved, first);
    }

    #[test]
    fn a_sentence_in_the_cache_is_quick() {
        let Some(mut checker) = checker() else { return };
        // no sentence is there twice, as in a text
        let words = ["Haus", "Buch", "Dorf", "Bild", "Feld", "Kind", "Land", "Tier"];
        let sentence = |i: usize| {
            format!("Im Jahr {} sah er das {} hinter dem alten {} noch einmal.", 1900 + i, words[i % 8], words[i / 8 % 8])
        };
        let mut sentences: Vec<String> = (0..60).map(sentence).collect();
        check(&mut checker, &request("de-DE", &["Ein erster Satz, für den alles geladen wird."]));
        let mut time = |sentences: &[String]| {
            let text = sentences.join(" ");
            let start = Instant::now();
            check(&mut checker, &request("de-DE", &[&text]));
            start.elapsed()
        };
        let cold = time(&sentences);
        sentences[30] = "Hier steht nun etwas ganz anderes.".to_string();
        let warm = (0..3).map(|_| time(&sentences)).min().unwrap_or(Duration::MAX);
        eprintln!("60 sentences: {cold:?}, with one changed {warm:?}");
        assert!(warm < cold / 2, "{warm:?} against {cold:?}");
    }

    #[test]
    fn knows_the_words_of_all_languages() {
        let Some(mut checker) = checker() else { return };
        // in LanguageTool's `spelling_global.txt` only
        assert_eq!(hits(&mut checker, "de-DE", "Wir haben Dribbble und Engadget verglichen."), []);
    }

    #[test]
    fn counts_the_elements_of_a_pattern_which_matched_nothing() {
        let Some(mut checker) = checker() else { return };
        // the pattern has "dem" as an optional element between the day and the date
        assert_eq!(
            hits(&mut checker, "de-DE", "Das Fest ist am Montag, 7. Oktober 2014."),
            [hit("DE_DATE_WEEKDAY", 16, 9, "Dienstag, 7")]
        );
        assert_eq!(
            hits(&mut checker, "de-DE", "Das Fest ist am Montag, dem 7. Oktober 2014."),
            [hit("DE_DATE_WEEKDAY", 16, 13, "Dienstag, dem 7")]
        );
    }

    #[test]
    fn a_date_in_a_later_sentence_has_its_place() {
        let Some(mut checker) = checker() else { return };
        assert_eq!(
            hits(&mut checker, "de-DE", "Wir kommen später. Das Fest ist am Montag, dem 7. Oktober 2014."),
            [hit("DE_DATE_WEEKDAY", 35, 13, "Dienstag, dem 7")]
        );
        assert_eq!(
            hits(&mut checker, "en-US", "We come later. The party is on Monday, October 7th 2014."),
            [hit("EN_DATE_WEEKDAY", 31, 19, "Tuesday, October 7th")]
        );
    }

    #[test]
    fn checks_french() {
        let Some(mut checker) = checker() else { return };
        // the answers are those of LanguageTool
        for (text, expected) in [
            ("Les résultat montrent une nette augmentation.", hit("D_N", 0, 12, "Le résultat")),
            ("La méthode qualitatif permet de saisir le sens.", hit("AGREEMENT_POSTPONED_ADJ", 11, 10, "qualitative")),
            ("Il faut que l’historien fait preuve de prudence.", hit("SUBJ_SUBOR", 24, 4, "fasse")),
            ("J’habite au rez de chaussée.", hit("FR_COMPOUNDS_REZ_DE_CHAUSSÉE", 12, 15, "rez-de-chaussée")),
            // an exception of this rule has a range of letters, whose other case is no other letter
            ("Que prend il ?", hit("TRAIT_UNION_INVERSION", 4, 8, "prend-il")),
            // the form comes from the pattern of the correction if no reading of the word has its tag
            ("Quelquefois, j’ai emmené les enfants à la crèche.", hit("CONFUSION_IMPA_PSIM", 15, 9, "emmenait")),
        ] {
            assert_eq!(hits(&mut checker, "fr", text), [expected], "{text}");
        }
        for text in [
            // Roman numerals are known words without a class
            "Louis XIII et Henri IV régnaient au XVIe siècle.",
            // an exception refers to a word and adds an ending
            "Elle n’avait ni ami ni amie.",
            // no new sentence before a small p
            "Je vous le demande. provoque la colère de son peuple.",
            "La réac\u{AD}tion mas\u{AD}sive des élèves.",
            "Kant écrit dans la préface que « la raison humaine a cette destinée singulière ».",
        ] {
            assert_eq!(hits(&mut checker, "fr", text), [], "{text}");
        }
        // "la" before a word which is not in the dictionary
        let found = hits(&mut checker, "fr", "Il a lu la Hermeneutik.");
        assert_eq!(found.iter().map(|found| found.0.as_str()).collect::<Vec<_>>(), ["FR_SPELLING_RULE"]);
        // what it says is in French too
        let found = check(&mut checker, &request("fr", &["les habitants arrivent. Cependent, Il à raison."])).remove(0);
        let said: Vec<_> = found.iter().map(|found| (found.message.as_str(), found.short_message.as_str())).collect();
        assert_eq!(said[0], ("Cette phrase ne commence pas par une majuscule.", "Majuscules"));
        assert_eq!(said[1], ("Faute de frappe possible trouvée.", "Faute de frappe"));
        // a word without the form which is asked for is no correction: LanguageTool has "un (tribu)"
        let found = check(&mut checker, &request("fr", &["Il est dans un tribu nomade. Il fournit les immigres."])).remove(0);
        let corrections: Vec<_> = found.iter().map(|found| found.replacements.iter().map(|word| word.value.as_str()).collect::<Vec<_>>()).collect();
        assert_eq!(corrections[0], [""; 0]);
        assert_eq!(corrections[1][..2], ["immigrent", "immigre"]);
        // the variants of French have the same rules
        assert_eq!(hits(&mut checker, "fr-CA", "Les résultat montrent cela.").len(), 1);
        let mut request = request("fr", &["Il viendra..."]);
        assert_eq!(check(&mut checker, &request)[0], []);
        request.level = Level::Picky;
        assert_eq!(check(&mut checker, &request)[0][0].rule.id, "POINTS_SUSPENSION");
    }

    #[test]
    fn checks_spanish() {
        let Some(mut checker) = checker() else { return };
        // the answers are those of LanguageTool
        for (text, expected) in [
            ("Las entrevista se realizaron en junio.", hit("AGREEMENT_DET_NOUN", 0, 14, "La entrevista")),
            ("El análisis cualitativa permite comprender el contexto.", hit("AGREEMENT_POSTPONED_ADJ", 12, 11, "cualitativo")),
            ("Habían muchas personas en la sala.", hit("ID_HUBO_HUBIERON", 0, 6, "Había")),
            ("La hipotesis no se confirmó.", hit("MORFOLOGIK_RULE_ES", 3, 9, "hipótesis")),
            // words which are confused, by the words around them
            ("La baca da leche en el establo.", hit("SPANISH_WRONG_WORD_IN_CONTEXT_BACA_VACA", 3, 4, "vaca")),
            // a listed word at the end of a text without a full stop, as in a heading
            ("Yolanda Perez", hit("ES_SIMPLE_REPLACE_SIMPLE_PEREZ", 8, 5, "Pérez")),
            ("Son ácidos grasos omega 3.", hit("ES_COMPOUNDS_OMEGA__", 18, 7, "omega-3")),
            // a word with a prefix that is not in the dictionary
            ("Se autoralentizan.", hit("R_RR", 3, 14, "autorralentizan")),
            // the space before a comma which is missing is a part of the match
            ("Yo cante esto.", hit("SUBJUNTIVO_PASADO", 2, 6, " canté")),
        ] {
            assert_eq!(hits(&mut checker, "es", text), [expected], "{text}");
        }
        for text in [
            "Según García Márquez, «la memoria del corazón elimina los malos recuerdos».",
            "Los rasgos de la cultura y la historia japonesas.",
            "Las relaciones teórico-prácticas se describen rápidamente.",
            "El agua clara y el alma rusa aparecen en varios poemas.",
        ] {
            assert_eq!(hits(&mut checker, "es", text), [], "{text}");
        }
        // of three matches which overlap only the last is left
        let found = hits(&mut checker, "es", "« Ola como estais?");
        assert_eq!(found.iter().map(|found| found.0.as_str()).collect::<Vec<_>>(), ["HOLA_COMO_ESTAS"]);
        // what it says is in Spanish too
        let found = check(&mut checker, &request("es", &["los habitantes llegan. La hipotesis no vale."])).remove(0);
        let said: Vec<_> = found.iter().map(|found| (found.message.as_str(), found.short_message.as_str())).collect();
        assert_eq!(said[0].1, "Mayúsculas y minúsculas");
        assert_eq!(said[1].1, "Error de ortografía");
        // the message of a compound of one letter and a word, and of a word with several corrections
        let found = check(&mut checker, &request("es", &["Su e mail es breve. Es un boicó claro."])).remove(0);
        let said: Vec<_> = found.iter().map(|found| found.message.as_str()).collect();
        assert_eq!(said, ["Se escribe con un guion.", "¿Quería decir «boicot»?"]);
        // the variants of Spanish have the same rules
        assert_eq!(hits(&mut checker, "es-MX", "La hipotesis no vale.").len(), 1);
    }

    #[test]
    fn checks_italian() {
        let Some(mut checker) = checker() else { return };
        // the answers are those of LanguageTool
        for (text, expected) in [
            ("Pultroppo i risultati non sono chiari.", hit("MORFOLOGIK_RULE_IT_IT", 0, 9, "Purtroppo")),
            ("Qual'è la domanda della ricerca?", hit("GR_04_001", 0, 6, "Qual è")),
            ("Un'amico ha letto il libro.", hit("GR_04_001", 0, 8, "Un amico")),
            ("La ricerca ricerca mostra i risultati.", hit("ITALIAN_WORD_REPEAT_RULE", 3, 15, "ricerca")),
            ("Il tasso è del 45 %.", hit("WHITESPACE_PUNCTUATION", 17, 2, "%")),
            // a misspelled word at the start of a sentence is more than a missing capital letter
            ("Va bene. perchè no?", hit("MORFOLOGIK_RULE_IT_IT", 9, 6, "Perché")),
            // the dash before a word is no part of its correction
            ("Il primo -quetso – esempio.", hit("MORFOLOGIK_RULE_IT_IT", 9, 7, "questo")),
        ] {
            assert_eq!(hits(&mut checker, "it", text), [expected], "{text}");
        }
        for text in [
            "L’università di Bologna è la più antica d’Europa, e la tesi si articola in tre capitoli.",
            "Le interviste si sono svolte a marzo, e l'ipotesi non è stata confermata.",
            "Con un po’ di tempo si capisce perché.",
        ] {
            assert_eq!(hits(&mut checker, "it", text), [], "{text}");
        }
        // LanguageTool only finds the straight apostrophe
        assert_eq!(hits(&mut checker, "it", "Qual’è la domanda?"), [hit("GR_04_001", 0, 6, "Qual è")]);
        assert_eq!(hits(&mut checker, "it", "Si scrive ‘perché’ e non ‘da’."), []);
        // what it says is in Italian too
        let found = check(&mut checker, &request("it", &["il testo ( breve) è chiaro."])).remove(0);
        let said: Vec<_> = found.iter().map(|found| (found.message.as_str(), found.short_message.as_str())).collect();
        assert_eq!(said[0], ("Questa frase non inizia con una maiuscola.", "Uso delle maiuscole"));
        assert_eq!(said[1].0, "Non inserire uno spazio dopo l’apertura di parentesi.");
        // the variants of Italian have the same rules
        assert_eq!(hits(&mut checker, "it-CH", "Pultroppo no.").len(), 1);
    }

    #[test]
    fn checks_dutch() {
        let Some(mut checker) = checker() else { return };
        // the answers are those of LanguageTool
        for (text, expected) in [
            ("De overheid heeft gefaalt en de burger is de dupe.", hit("MORFOLOGIK_RULE_NL_NL", 18, 7, "gefaald")),
            ("Het meisje die daar slaapt, is mijn zus.", hit("HET_JE_DIE", 11, 3, "dat")),
            ("De gemeente raad heeft besloten.", hit("NL_SPACE_IN_COMPOUND_GEMEENTE_RAAD", 3, 13, "gemeenteraad")),
            ("De tachtigjarige oorlog duurde lang.", hit("NL_CHECKCASE_TACHTIGJARIGE_OORLOG", 3, 20, "Tachtigjarige Oorlog")),
            ("Hij gaat naar huis,want hij is moe.", hit("COMMA_PARENTHESIS_WHITESPACE", 18, 5, ", want")),
            // "Rusland" is a name and not a kind of "land"
            ("Rusland ontkend alle misdaden.", hit("DT_CORRECTIES", 8, 7, "ontkent")),
        ] {
            assert_eq!(hits(&mut checker, "nl-NL", text), [expected], "{text}");
        }
        for text in [
            "’s Ochtends drink ik koffie, 's avonds thee, en zo’n probleem los je niet in één dag op.",
            "Zijn langetermijnplanning houdt geen rekening met de woningmarktproblematiek.",
            "De foto’s van oma’s verjaardag zijn mislukt.",
        ] {
            assert_eq!(hits(&mut checker, "nl-NL", text), [], "{text}");
        }
        // some rules are only those of one variant
        let text = "Ik stook met mazout.";
        assert_eq!(hits(&mut checker, "nl-NL", text), []);
        assert_eq!(hits(&mut checker, "nl-BE", text), [hit("ALLEEN_BE", 13, 6, "stookolie")]);
        // what it says is in Dutch too
        let found = check(&mut checker, &request("nl-NL", &["Me moeder komt morgen."])).remove(0);
        assert_eq!(found[0].message, "‘Me moeder’ zou fout kunnen zijn. Misschien bedoelt u: “Mijn moeder”, “M’n moeder”");
    }

    #[test]
    fn checks_polish() {
        let Some(mut checker) = checker() else { return };
        // the answers are those of LanguageTool
        for (text, expected) in [
            ("Poszłem wczoraj do kina z kolegą.", hit("PL_SIMPLE_REPLACE", 0, 7, "Poszedłem")),
            ("Swetr leży na krześle.", hit("MORFOLOGIK_RULE_PL_PL", 0, 5, "Sweter")),
            ("Nie wiem czy to prawda.", hit("BRAK_PRZECINKA_CZY", 4, 8, "wiem, czy")),
            ("Tą książkę przeczytałem dwa razy.", hit("TA_KSIAZKA", 0, 2, "Tę")),
            ("Kupiłem mleko mleko i chleb.", hit("WORD_REPEAT_RULE", 8, 11, "mleko")),
            ("Idę do domu,bo jestem zmęczony.", hit("COMMA_PARENTHESIS_WHITESPACE", 11, 3, ", bo")),
        ] {
            assert_eq!(hits(&mut checker, "pl", text), [expected], "{text}");
        }
        for text in [
            "Zdaniem Kowalskiego (2018, s. 45) jest to „nieuzasadnione założenie”.",
            "W pierwszym rozdziale omówiono stan badań, w drugim metodę.",
        ] {
            assert_eq!(hits(&mut checker, "pl", text), [], "{text}");
        }
        // what it says is in Polish too
        let found = check(&mut checker, &request("pl", &["to zdanie zaczyna się małą literą."])).remove(0);
        assert!(!found[0].message.contains("sentence"), "{}", found[0].message);
    }
}
