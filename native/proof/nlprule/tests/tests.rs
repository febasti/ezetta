use std::{convert::TryInto, path::PathBuf};

use lazy_static::lazy_static;
use nlprule::{rule::id::Category, types::Position, Rules, Tokenizer};
use quickcheck_macros::quickcheck;

// These need the data of English: `EZETTA_PROOF_DATA` names the folder with it. Without it they do nothing.
fn path(name: &str) -> Option<PathBuf> {
    std::env::var_os("EZETTA_PROOF_DATA").map(|folder| PathBuf::from(folder).join(name))
}

fn rules() -> Option<Rules> {
    path("en.rules.bin").map(|path| Rules::new(path).unwrap())
}

lazy_static! {
    static ref TOKENIZER: Option<Tokenizer> = path("en.tokenizer.bin").map(|path| Tokenizer::new(path).unwrap());
}

#[test]
fn can_tokenize_empty_text() {
    let Some(tokenizer) = TOKENIZER.as_ref() else { return };
    let sentences: Vec<_> = tokenizer.pipe("").collect();
    assert!(sentences.is_empty());
}

#[test]
fn handles_whitespace_correctly() {
    let Some(tokenizer) = TOKENIZER.as_ref() else { return };
    // preceding whitespace has to be included, trailing whitespace behavior is unspecified
    let text = "  hello.\ttest.\t\t";

    let mut sentences = tokenizer.pipe(text);
    assert_eq!(
        &text[sentences.next().unwrap().span().byte().clone()],
        "  hello.\t"
    );
    assert_eq!(
        &text[sentences.next().unwrap().span().byte().clone()],
        "test.\t"
    );
    assert_eq!(sentences.next(), None);
}

#[quickcheck]
fn can_tokenize_anything(text: String) -> bool {
    let Some(tokenizer) = TOKENIZER.as_ref() else { return true };
    let _: Vec<_> = tokenizer.pipe(&text).collect();
    true
}

#[test]
fn suggest_indices_are_relative_to_input_text() {
    let Some(tokenizer) = TOKENIZER.as_ref() else { return };
    let suggestions = rules().unwrap().suggest(
        "I can due his homework for 10€. I can due his homework.",
        tokenizer,
    );

    assert_eq!(*suggestions[0].span().char(), 6..9);
    assert_eq!(*suggestions[0].span().byte(), 6..9);

    // LT parity: the CURRENCY rule fires on "10€" (char span 27..30, the €
    // being 3 bytes long in UTF-8).
    assert_eq!(*suggestions[1].span().char(), 27..30);
    assert_eq!(*suggestions[1].span().byte(), 27..32);

    assert_eq!(*suggestions[2].span().char(), 38..41);
    assert_eq!(
        *suggestions[2].span().byte(),
        38 + '€'.len_utf8() - 1..41 + '€'.len_utf8() - 1
    );
}

#[test]
fn sentence_spans_correct() {
    let Some(tokenizer) = TOKENIZER.as_ref() else { return };
    let text = "A short test. A test with emoji 😊.";

    let sentences: Vec<_> = tokenizer.pipe(text).collect();
    assert_eq!(sentences.len(), 2);

    assert_eq!(*sentences[0].span().char(), 0..14);
    assert_eq!(*sentences[0].span().byte(), 0..14);

    assert_eq!(*sentences[1].span().char(), 14..34);
    assert_eq!(*sentences[1].span().byte(), 14..37);
}

#[test]
fn token_spans_correct() {
    let Some(tokenizer) = TOKENIZER.as_ref() else { return };
    let text = "A short test. A test with emoji 😊.";

    let tokens: Vec<_> = tokenizer
        .pipe(text)
        .map(|x| x.into_iter())
        .flatten()
        .collect();
    assert_eq!(*tokens[0].span().byte(), 0..1);
    assert_eq!(*tokens[0].span().char(), 0..1);

    assert_eq!(*tokens[2].span().char(), 8..12);
    assert_eq!(*tokens[2].span().byte(), 8..12);

    assert_eq!(*tokens[tokens.len() - 2].span().char(), 32..33);
    assert_eq!(*tokens[tokens.len() - 2].span().byte(), 32..36);

    assert_eq!(*tokens[tokens.len() - 1].span().char(), 33..34);
    assert_eq!(*tokens[tokens.len() - 1].span().byte(), 36..37);
}

#[quickcheck]
fn no_gaps_between_sentences(text: String) {
    let Some(tokenizer) = TOKENIZER.as_ref() else { return };
    let mut prev_pos = Position::default();
    let mut contains_sentence = false;

    for sentence in tokenizer.pipe(&text) {
        assert_eq!(sentence.span().start(), prev_pos);
        prev_pos += sentence.span().len();

        contains_sentence = true;
    }

    assert_eq!(contains_sentence, !text.trim().is_empty());
}

#[test]
fn rules_can_be_disabled_enabled() {
    let Some(tokenizer) = TOKENIZER.as_ref() else { return };
    let mut rules = rules().unwrap();

    // enabled by default
    assert!(!rules
        .suggest("I can due his homework", tokenizer)
        .is_empty());

    rules
        .select_mut(
            &Category::new("confused_words")
                .join("confusion_due_do")
                .into(),
        )
        .for_each(|x| x.disable());

    // disabled now: another rule finds the word, as in LanguageTool
    let suggestions = rules.suggest("I can due his homework", tokenizer);
    assert!(suggestions.iter().all(|suggestion| !suggestion.source().to_lowercase().contains("confusion_due_do")));

    // disabled by default
    assert!(rules.suggest("I can not go", tokenizer).is_empty());

    rules
        .select_mut(&"typos/can_not".try_into().unwrap())
        .for_each(|x| x.enable());

    // enabled now
    assert!(!rules.suggest("I can not go", tokenizer).is_empty());
}
