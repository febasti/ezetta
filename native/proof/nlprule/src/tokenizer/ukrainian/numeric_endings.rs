//! Endings after a number, as in "3-й". From LanguageTool's `LetterEndingForNumericHelper` (LGPL 2.1 or later).

use super::Pattern;

/// Ending, pattern of the number (or empty), ends of the tags. The first row which matches is used.
const ADJECTIVES: &[(&str, &str, &str)] = &[
    ("й", r"", ":m:v_naz :m:v_zna:rinanim :f:v_dav :f:v_mis"),
    ("ий", r"", ":m:v_naz :m:v_zna:rinanim"),
    ("ій", r".*([^3]|13)", ":f:v_dav :f:v_mis"),
    ("ій", r"", ":m:v_naz :m:v_zna:rinanim :f:v_dav :f:v_mis"),
    ("го", r"", ":m:v_rod :m:v_zna:ranim :n:v_rod"),
    ("му", r".*7", ":m:v_dav :m:v_mis :n:v_dav :n:v_mis :f:v_zna"),
    ("му", r".*8", ":f:v_zna :m:v_dav :m:v_mis :n:v_dav :n:v_mis"),
    ("му", r"", ":m:v_dav :m:v_mis :n:v_dav :n:v_mis"),
    ("ма", r".*[78]", ":f:v_naz"),
    ("м", r"", ":m:v_oru :n:v_oru :p:v_dav"),
    ("им", r"", ":m:v_oru :n:v_oru :p:v_dav"),
    ("ім", r".*3", ":m:v_oru :m:v_mis :n:v_oru :n:v_mis"),
    ("ім", r"", ":m:v_mis :n:v_oru :n:v_mis"),
    ("а", r"", ":f:v_naz"),
    ("ва", r"", ":f:v_naz"),
    ("ша", r"", ":f:v_naz"),
    ("га", r"", ":f:v_naz"),
    ("тя", r"", ":f:v_naz"),
    ("я", r".*3", ":f:v_naz"),
    ("та", r"", ":f:v_naz"),
    ("ї", r"", ":f:v_rod"),
    ("ої", r"", ":f:v_rod"),
    ("у", r"", ":f:v_zna"),
    ("шу", r"", ":f:v_zna"),
    ("гу", r"", ":f:v_zna"),
    ("ту", r"", ":f:v_zna"),
    ("тю", r"", ":f:v_zna"),
    ("ою", r"", ":f:v_oru"),
    ("ю", r".*([^3]|13)", ":f:v_oru"),
    ("ю", r"", ":f:v_zna :f:v_oru"),
    ("е", r"", ":n:v_naz :n:v_zna"),
    ("є", r"", ":n:v_naz :n:v_zna"),
    ("ше", r"", ":n:v_naz :n:v_zna"),
    ("ге", r"", ":n:v_naz :n:v_zna"),
    ("тє", r"", ":n:v_naz :n:v_zna"),
    ("те", r"", ":n:v_naz :n:v_zna"),
    ("ме", r".*[78]", ":n:v_naz :n:v_zna"),
    ("і", r"", ":p:v_naz :p:v_zna:rinanim"),
    ("ті", r"", ":p:v_naz :p:v_zna:rinanim"),
    ("ні", r"", ":p:v_naz :p:v_zna:rinanim"),
    ("ми", r"", ":p:v_oru"),
    ("х", r"", ":p:v_rod :p:v_zna:ranim :p:v_mis"),
    ("их", r"", ":p:v_rod :p:v_zna:ranim :p:v_mis"),
    ("ві", r".*40", ":p:v_naz :p:v_zna:rinanim"),
    ("ві", r".*%", ":p:v_naz :p:v_zna:rinanim"),
    ("тій", r".*([^3]|13)", ":f:v_dav:bad :f:v_mis:bad"),
    ("тій", r"", ":m:v_naz:bad :m:v_zna:rinanim:bad :f:v_dav:bad :f:v_mis:bad"),
    ("мій", r"", ":f:v_dav:bad :f:v_mis:bad"),
    ("мою", r"", ":f:v_oru:bad"),
    ("тою", r"", ":f:v_oru:bad"),
    ("тої", r"", ":f:v_rod:bad"),
    ("того", r"", ":m:v_rod:bad :n:v_rod:bad"),
    ("тього", r"", ":m:v_rod:bad :n:v_rod:bad"),
    ("тому", r"", ":m:v_dav:bad :m:v_mis:bad :n:v_rod:bad :n:v_mis:bad"),
    ("тьому", r"", ":m:v_dav:bad :m:v_mis:bad :n:v_rod:bad :n:v_mis:bad"),
    ("тими", r"", ":p:v_oru:bad"),
    ("тім", r"", ":m:v_mis:bad :n:v_mis:bad"),
    ("мої", r"", ":f:v_rod:bad"),
    ("тий", r"", ":m:v_naz:bad :m:v_zna:rinanim:bad"),
    ("мий", r"", ":m:v_naz:bad :m:v_zna:rinanim:bad"),
    ("тих", r"", ":p:v_rod:bad :p:v_mis:bad"),
    ("ого", r"", ":m:v_rod:bad :m:v_zna:ranim:bad :n:v_rod:bad"),
    ("ому", r"", ":m:v_dav:bad :m:v_mis:bad :n:v_dav:bad :n:v_mis:bad"),
    ("тим", r"", ":m:v_oru:bad :n:v_oru:bad :p:v_dav:bad"),
    ("ома", r"", ":f:v_naz:bad :p:v_oru:bad"),
    ("ший", r"", ":m:v_naz:bad :m:v_zna:rinanim:bad"),
    ("гій", r"", ":f:v_mis:bad :f:v_dav:bad"),
];

/// Like [ADJECTIVES], for numbers which are used as nouns.
const NOUNS: &[(&str, &str, &str)] = &[
    ("ти", r".*([0569]|1[0-9])", ":p:v_rod:bad :p:v_dav:bad :p:v_mis:bad"),
    ("ці", r".*([03456789]|1[0-9])", ":f:v_dav:bad :f:v_mis:bad"),
    ("ма", r".*([023456789]|1[0-9])", ":p:v_oru:bad"),
    ("ми", r"", ":p:v_rod:bad :p:v_mis:bad"),
    ("ох", r"", ":p:v_rod:bad :p:v_zna:ranim:bad"),
    ("ві", r".*2", ":p:v_naz:bad :p:v_zna:rinanim:bad"),
    ("ть", r"", ":p:v_naz:bad :p:v_zna:rinanim:bad"),
    ("ка", r"", ":f:v_naz:bad"),
];

fn find(table: &'static [(&str, &str, &str)], number: &str, ending: &str) -> Option<impl Iterator<Item = &'static str>> {
    table
        .iter()
        .find(|(candidate, pattern, _)| {
            *candidate == ending && (pattern.is_empty() || Pattern::new(pattern).matches(number))
        })
        .map(|(_, _, tags)| tags.split(' '))
}

pub(super) fn is_adjective_ending(ending: &str) -> bool {
    ADJECTIVES.iter().any(|(candidate, _, _)| *candidate == ending)
}

/// The ends of the tags of an ordinal number.
pub(super) fn adjective_tags(number: &str, ending: &str) -> Option<impl Iterator<Item = &'static str>> {
    find(ADJECTIVES, number, ending)
}

/// The ends of the tags of a cardinal number.
pub(super) fn noun_tags(number: &str, ending: &str) -> Option<impl Iterator<Item = &'static str>> {
    find(NOUNS, number, ending)
}
