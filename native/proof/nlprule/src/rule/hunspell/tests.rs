use super::HunspellRule;

/// The flags are the numbers of letters: A is a suffix, X the start, U the middle and Y the end of a compound
fn rule() -> HunspellRule {
    let affix = r#"{"flag": 65, "is_crossed": true, "strip": "a", "added": "or", "condition": [[false, "k"], [false, "a"]],
        "flags": []}"#;
    let json = format!(
        r#"{{"id": "HUNSPELL_RULE", "is_latin": true, "word_chars": "-.", "removed_chars": "", "ignored": ["Xyz"],
        "prohibited": ["glas"], "dictionary": {{
        "settings": {{"needs_affix": 0, "forbidden": 37, "not_suggested": 0, "only_in_compound": 0, "compound": 0,
            "compound_start": 88, "compound_middle": 85, "compound_end": 89, "compound_permitted": 0,
            "compound_forbidden": 0, "forces_uppercase": 0, "keeps_case": 0, "circumfix": 0, "checks_duplicates": true,
            "checks_replacements": true, "checks_case": false, "checks_triples": true, "simplifies_triples": true,
            "has_more_suffixes": false, "strips_all": false, "only_max_difference": true, "never_splits": true,
            "min_part_length": 1, "max_parts": null, "max_compound_suggestions": 0, "max_similar_suggestions": 4,
            "max_difference": 5}},
        "try_chars": ["a", "k", "l", "s"], "keyboard": [], "related": [], "replacements": [["e", "ä", false, false]],
        "compound_rules": [[[49, "*"], [50, ""]]], "input_conversions": [], "output_conversions": [],
        "ignored_chars": "", "breaks": ["-"], "prefixes": [], "suffixes": [{}],
        "flags_of_affixes": [], "classes": [[[]], [[65, 89]], [[85, 88]], [[37]], [[49]], [[50]]]}}}}"#,
        affix
    );
    let mut words = vec![
        ("flicka", 1), ("glas", 0), ("skola", 1), ("skol", 2), ("träd", 2), ("trädgård", 0), ("fel", 3), ("glass", 2),
        ("sko", 1), ("Stockholm", 0), ("tjugo", 4), ("ett", 5), ("mjölk", 2), ("t.ex.", 0),
    ];
    words.sort_unstable();
    let stems: String = words.iter().map(|(word, class)| format!("{}\t{}\n", word, class)).collect();
    HunspellRule::from_files(&json, &stems).unwrap()
}

#[test]
fn words() {
    let rule = rule();
    let correct = [
        "flicka", "flickor", "Flickor", "FLICKOR", "Stockholm", "STOCKHOLM", "skolflicka", "skolflickor", "mjölkskolflicka",
        "glassko", "tjugoett", "tjugotjugoett", "flicka-skola", "1.000", "t.ex.", "Xyz", "flicka.",
    ];
    for word in correct {
        assert!(!rule.is_misspelled(word), "{}", word);
    }
    // "skolor" does not fit the condition of the suffix, and "glasssko" has three equal letters
    let wrong = ["stockholm", "skolor", "flick", "flickaskol", "fel", "xyz", "glas", "glasssko", "flickan"];
    for word in wrong {
        assert!(rule.is_misspelled(word), "{}", word);
    }
}

#[test]
fn corrections() {
    let rule = rule();
    assert_eq!(rule.suggest("flika"), ["flicka"]);
    assert_eq!(rule.suggest("Trede"), Vec::<String>::new());
    assert_eq!(rule.suggest("tred"), ["träd"]);
    assert_eq!(rule.suggest("Stokholm"), ["Stockholm"]);
}

/// Compares the results with those of Hunspell, which `build/HunspellExporter.java` writes. Needs the build directory of
/// the language: `HUNSPELL_FILTERS=<directory> HUNSPELL_REFERENCE=<file> cargo test ... -- --ignored --nocapture`
#[test]
#[ignore]
fn compare_with_hunspell() {
    let read = |path: String| std::fs::read_to_string(&path).expect("the file exists");
    let variable = |name: &str| std::env::var(name).expect("the variable is set");
    let filters = variable("HUNSPELL_FILTERS");
    let rule =
        HunspellRule::from_files(&read(format!("{}/hunspell.json", filters)), &read(format!("{}/hunspell.txt", filters)))
            .unwrap();
    let (mut count, mut wrong, mut suggested, mut same_first, mut same_all) = (0, 0, 0, 0, 0);
    let mut duration = std::time::Duration::default();
    for line in read(variable("HUNSPELL_REFERENCE")).lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        let (word, is_correct) = (fields[0], fields[1] == "1");
        count += 1;
        if rule.dictionary.spell(word) != is_correct {
            wrong += 1;
            println!("SPELL {} should be {}", word, is_correct);
            continue;
        }
        if !is_correct {
            let started = std::time::Instant::now();
            let found = rule.dictionary.suggest(word);
            duration += started.elapsed();
            suggested += 1;
            same_first += (found.first().map(String::as_str) == fields.get(2).copied().filter(|text| !text.is_empty())) as u32;
            let expected: Vec<&str> = fields[2..].iter().copied().filter(|text| !text.is_empty()).collect();
            if found == expected {
                same_all += 1;
            } else {
                println!("SUGGEST {} {:?} should be {:?}", word, found, expected);
            }
        }
    }
    println!("{} words, {} wrong; {} suggested, {} same first, {} all same", count, wrong, suggested, same_first, same_all);
    println!("{:?} per suggestion", duration / suggested.max(1));
    if std::env::var("HUNSPELL_TIMES").is_ok() {
        let words: Vec<String> = read(variable("HUNSPELL_REFERENCE"))
            .lines()
            .filter_map(|line| Some(line.split_once("\t0")?.0.to_lowercase()))
            .step_by(10)
            .collect();
        let started = std::time::Instant::now();
        let count: usize = words.iter().filter(|word| rule.dictionary.has_simple_suggestion(word)).count();
        println!("{:?} for {} of {} simple", started.elapsed() / words.len() as u32, count, words.len());
        let started = std::time::Instant::now();
        for word in &words {
            rule.dictionary.add_similar_words(word, super::dictionary::Casing::Lower, &mut Vec::new());
        }
        println!("{:?} for similar words", started.elapsed() / words.len() as u32);
    }
}
