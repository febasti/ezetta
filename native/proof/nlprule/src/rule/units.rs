//! Adds the metric equivalent to other units, and checks one which is already there: "6 feet (1.83 m)".
//!
//! The logic is a port of LanguageTool's `AbstractUnitConversionRule` with its versions for German, American and British
//! English (LGPL 2.1 or later).

use crate::types::*;
use crate::utils::regex::Regex;
use once_cell::sync::Lazy;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Mass,
    Length,
    Area,
    Volume,
    Speed,
    Temperature,
}

/// A unit: its size in the base unit of its kind (kg, m, m², m³, m/s, °C) and what is added before multiplying.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Unit {
    kind: Kind,
    factor: f64,
    shift: f64,
    /// Litres and the like are other units than the same cubic centimetres
    is_litre: bool,
}

const fn unit(kind: Kind, factor: f64) -> Unit {
    Unit { kind, factor, shift: 0.0, is_litre: false }
}

const fn litres(count: f64) -> Unit {
    Unit { kind: Kind::Volume, factor: count * 1e-3, shift: 0.0, is_litre: true }
}

impl Unit {
    fn convert(&self, value: f64, target: &Unit) -> f64 {
        if self == target {
            return value;
        }
        (value + self.shift) * self.factor / target.factor - target.shift
    }
}

const FOOT: f64 = 0.3048;
const INCH: f64 = FOOT / 12.0;
const YARD: f64 = FOOT * 3.0;
const MILE: f64 = FOOT * 5280.0;
const POUND: f64 = 0.45359237;
const LITRE: f64 = 1e-3;
const US_QUART: f64 = LITRE * 0.946352946;
const IMPERIAL_PINT: f64 = LITRE * 0.5682612532;
const KM_PER_HOUR: f64 = 1000.0 / 3600.0;

/// Expression for the unit behind a number, the unit, its name in a suggestion, whether it is suggested
type Notation = (&'static str, Unit, &'static str, bool);

use Kind::*;

const FAHRENHEIT: Unit = Unit { kind: Temperature, factor: 5.0 / 9.0, shift: -32.0, is_litre: false };

const GENERAL: &[Notation] = &[
    ("kg", unit(Mass, 1.0), "kg", true),
    ("g", unit(Mass, 1e-3), "g", true),
    ("t", unit(Mass, 1e3), "t", true),
    ("lb", unit(Mass, POUND), "lb", false),
    ("mi", unit(Length, MILE), "mi", false),
    ("yd", unit(Length, YARD), "yd", false),
    // not "5's"
    (r"(?:ft|′|')(?!(\w|\d))", unit(Length, FOOT), "ft", false),
    (r"(?:inch|″)(?!(\w|\d))", unit(Length, INCH), "inch", false),
    ("(?:km/h|kmh)", unit(Speed, KM_PER_HOUR), "km/h", true),
    ("(?:mph)", unit(Speed, MILE / 3600.0), "mph", false),
    ("km", unit(Length, 1e3), "km", true),
    ("m", unit(Length, 1.0), "m", true),
    ("cm", unit(Length, 1e-2), "cm", true),
    ("mm", unit(Length, 1e-3), "mm", true),
    ("µm", unit(Length, 1e-6), "µm", true),
    ("nm", unit(Length, 1e-9), "nm", true),
    (r"m(?:\^2|2|²)", unit(Area, 1.0), "m²", true),
    ("ha", unit(Area, 1e4), "ha", true),
    ("a", unit(Area, 1e2), "a", true),
    (r"km(?:\^2|2|²)", unit(Area, 1e6), "km²", true),
    (r"cm(?:\^2|2|²)", unit(Area, 1e-4), "cm²", true),
    (r"mm(?:\^2|2|²)", unit(Area, 1e-6), "mm²", true),
    (r"µm(?:\^2|2|²)", unit(Area, 1e-12), "µm²", true),
    (r"nm(?:\^2|2|²)", unit(Area, 1e-18), "nm²", true),
    ("(?:sq|square) (?:in(?:ch)?|inches)", unit(Area, INCH * INCH), "sq in", false),
    (r"(?:inches|in|inch) (?:\^2|2|²)", unit(Area, INCH * INCH), "in²", false),
    ("(?:sq|square) (?:ft|feet|foot)", unit(Area, FOOT * FOOT), "sq ft", false),
    ("sf", unit(Area, FOOT * FOOT), "sf", false),
    (r"ft(?:\^2|2|²)", unit(Area, FOOT * FOOT), "ft²", false),
    ("(?:sq|square) (?:yds?|yards?)", unit(Area, YARD * YARD), "sq yd", false),
    (r"(?:yards?|yds?)(?:\^2|2|²)", unit(Area, YARD * YARD), "yd²", false),
    (r"m(?:\^3|3|³)", unit(Volume, 1.0), "m³", true),
    (r"km(?:\^3|3|³)", unit(Volume, 1e9), "km³", true),
    (r"cm(?:\^3|3|³)", unit(Volume, 1e-6), "cm³", true),
    (r"mm(?:\^3|3|³)", unit(Volume, 1e-9), "mm³", true),
    (r"µm(?:\^3|3|³)", unit(Volume, 1e-18), "µm³", true),
    (r"nm(?:\^3|3|³)", unit(Volume, 1e-27), "nm³", true),
    ("(?:cubic|cu) (?:feet|ft|foot)", unit(Volume, FOOT * FOOT * FOOT), "cubic feet", false),
    (r"(?:feet|ft|foot)(?:\^3|3|³)", unit(Volume, FOOT * FOOT * FOOT), "ft³", false),
    ("(?:cubic|cu) (?:inch|in|inches)", unit(Volume, INCH * INCH * INCH), "cubic inch", false),
    (r"(?:inch|in)(?:\^3|3|³)", unit(Volume, INCH * INCH * INCH), "inch³", false),
    ("(?:cubic|cu) (?:yards?|yds?)", unit(Volume, YARD * YARD * YARD), "cubic yard", false),
    (r"(?:yard|yd)(?:\^3|3|³)", unit(Volume, YARD * YARD * YARD), "yard³", false),
    ("l", litres(1.0), "l", true),
    ("ml", litres(1e-3), "ml", true),
    ("°F", FAHRENHEIT, "°F", false),
    ("°C", unit(Temperature, 1.0), "°C", true),
];

const GERMAN: &[Notation] = &[
    ("Kilo(gramm)?", unit(Mass, 1.0), "Kilogramm", true),
    ("Gramm", unit(Mass, 1e-3), "Gramm", true),
    ("Tonnen?", unit(Mass, 1e3), "Tonnen", true),
    ("Pfund", unit(Mass, POUND), "Pfund", false),
    ("Meilen?", unit(Length, MILE), "Meile", false),
    ("Yard", unit(Length, YARD), "Yard", false),
    ("Fuß", unit(Length, FOOT), "Fuß", false),
    ("Zoll", unit(Length, INCH), "Zoll", false),
    ("(Kilometer pro Stunde|Stundenkilometer)", unit(Speed, KM_PER_HOUR), "Kilometer pro Stunde", true),
    ("Meilen pro Stunde", unit(Speed, MILE / 3600.0), "Meilen pro Stunde", false),
    ("Meter", unit(Length, 1.0), "Meter", true),
    ("Kilometer", unit(Length, 1e3), "Kilometer", true),
    ("Zentimeter", unit(Length, 1e-2), "Zentimeter", true),
    ("Millimeter", unit(Length, 1e-3), "Millimeter", true),
    ("Mikrometer", unit(Length, 1e-6), "Mikrometer", true),
    ("Nanometer", unit(Length, 1e-9), "Nanometer", true),
    ("Pikometer", unit(Length, 1e-12), "Pikometer", true),
    ("Femtometer", unit(Length, 1e-15), "Femtometer", true),
    ("Quadratmeter", unit(Area, 1.0), "Quadratmeter", true),
    ("Hektar", unit(Area, 1e4), "Hektar", true),
    ("Ar", unit(Area, 1e2), "Ar", true),
    ("Quadratkilometer", unit(Area, 1e6), "Quadratkilometer", true),
    ("Quadratzentimeter", unit(Area, 1e-4), "Quadratzentimeter", true),
    ("Quadratmillimeter", unit(Area, 1e-6), "Quadratmillimeter", true),
    ("Quadratmikrometer", unit(Area, 1e-12), "Quadratmikrometer", true),
    ("Quadratnanometer", unit(Area, 1e-18), "Quadratnanometer", true),
    ("Kubikmeter", unit(Volume, 1.0), "Kubikmeter", true),
    ("Kubikkilometer", unit(Volume, 1e9), "Kubikkilometer", true),
    ("Kubikzentimeter", unit(Volume, 1e-6), "Kubikzentimeter", true),
    ("Kubikmillimeter", unit(Volume, 1e-9), "Kubikmillimeter", true),
    ("Kubikmikrometer", unit(Volume, 1e-18), "Kubikmikrometer", true),
    ("Kubiknanometer", unit(Volume, 1e-27), "Kubiknanometer", true),
    ("Liter", litres(1.0), "Liter", true),
    ("Milliliter", litres(1e-3), "Milliliter", true),
    ("(?:Grad)? Fahrenheit", FAHRENHEIT, "Grad Fahrenheit", false),
    ("(?:Grad)? Celsius", unit(Temperature, 1.0), "Grad Celsius", true),
];

const ENGLISH: &[Notation] = &[
    ("miles per hour", unit(Speed, MILE / 3600.0), "miles per hour", false),
    ("kilograms?", unit(Mass, 1.0), "kilogram", true),
    ("grams?", unit(Mass, 1e-3), "gram", true),
    ("tons?", unit(Mass, 1e3), "ton", true),
    ("pounds?", unit(Mass, POUND), "pounds", false),
    ("ounces?", unit(Mass, POUND / 12.0), "ounces", false),
    ("feet", unit(Length, FOOT), "feet", false),
    ("miles?", unit(Length, MILE), "miles", false),
    ("yards?", unit(Length, YARD), "yards", false),
    ("inch(es)?", unit(Length, INCH), "inches", false),
    ("(?:degrees?)? Fahrenheit", FAHRENHEIT, "degree Fahrenheit", false),
    ("(?:degrees?)? Celsius", unit(Temperature, 1.0), "degree Celsius", true),
];

/// The metric units with an American name. In Britain, the names end in "-re".
const ENGLISH_METRIC: &[Notation] = &[
    ("(kilometre|kilometer)s? per hour", unit(Speed, KM_PER_HOUR), "kilometers per hour", true),
    ("kilomet(re|er)s?", unit(Length, 1e3), "kilometers", true),
    ("met(re|er)s?", unit(Length, 1.0), "meters", true),
    ("decimet(re|er)s?", unit(Length, 1e-1), "decimeters", false),
    ("centimet(re|er)s?", unit(Length, 1e-2), "centimeters", true),
    ("millimet(re|er)s?", unit(Length, 1e-3), "millimeters", true),
    ("micromet(re|er)s?", unit(Length, 1e-6), "micrometers", true),
    ("nanomet(re|er)s?", unit(Length, 1e-9), "nanometers", true),
    ("square met(re|er)s?", unit(Area, 1.0), "square meters", true),
    ("square kilomet(re|er)s?", unit(Area, 1e6), "square kilometers", true),
    ("square decimet(re|er)s?", unit(Area, 1e-2), "square decimeters", false),
    ("square centimet(re|er)s?", unit(Area, 1e-4), "square centimeters", true),
    ("square millimet(re|er)s?", unit(Area, 1e-6), "square millimeters", true),
    ("square micromet(re|er)s?", unit(Area, 1e-12), "square micrometers", true),
    ("square nanomet(re|er)s?", unit(Area, 1e-18), "square nanometers", true),
    ("cubic met(re|er)s?", unit(Volume, 1.0), "cubic meters", true),
    ("cubic kilomet(re|er)s?", unit(Volume, 1e9), "cubic kilometers", true),
    ("cubic decimet(re|er)s?", unit(Volume, 1e-3), "cubic decimeters", false),
    ("cubic centimet(re|er)s?", unit(Volume, 1e-6), "cubic centimeters", true),
    ("cubic millimet(re|er)s?", unit(Volume, 1e-9), "cubic millimeters", true),
    ("cubic micromet(re|er)s?", unit(Volume, 1e-18), "cubic micrometers", true),
    ("cubic nanomet(re|er)s?", unit(Volume, 1e-27), "cubic nanometers", true),
    ("lit(re|er)s?", litres(1.0), "liters", true),
    ("millilit(re|er)s?", litres(1e-3), "milliliters", true),
];

const AMERICAN: &[Notation] = &[
    (r"qt\.", unit(Volume, US_QUART), "qt.", false),
    ("gal", unit(Volume, US_QUART * 4.0), "gal", false),
    ("pt", unit(Volume, US_QUART / 2.0), "pt", false),
    ("(?:fl.? oz.?|oz. fl.)", unit(Volume, US_QUART / 32.0), "fl oz", false),
    ("quarts?", unit(Volume, US_QUART), "quarts", false),
    ("gallons?", unit(Volume, US_QUART * 4.0), "gallons", false),
    ("pints?", unit(Volume, US_QUART / 2.0), "pints", false),
    ("cups?", unit(Volume, US_QUART / 4.0), "cups", false),
    ("(fluid )?ounces?", unit(Volume, US_QUART / 32.0), "fluid ounces", false),
];

const IMPERIAL: &[Notation] = &[
    (r"qt\.", unit(Volume, IMPERIAL_PINT * 2.0), "qt.", false),
    ("gal", unit(Volume, IMPERIAL_PINT * 8.0), "gal", false),
    ("pt", unit(Volume, IMPERIAL_PINT), "pt", false),
    ("(?:fl.? oz.?|oz. fl.)", unit(Volume, IMPERIAL_PINT / 20.0), "fl oz", false),
    ("quarts?", unit(Volume, IMPERIAL_PINT * 2.0), "quarts", false),
    ("gallons?", unit(Volume, IMPERIAL_PINT * 8.0), "gallons", false),
    ("pints?", unit(Volume, IMPERIAL_PINT), "pints", false),
    ("(fluid )?ounces?", unit(Volume, IMPERIAL_PINT / 20.0), "fluid ounces", false),
];

/// Message and short message
type Text = (&'static str, &'static str);

pub(crate) struct UnitRule {
    id: &'static str,
    is_german: bool,
    /// The numbers with a unit, the first group is the number
    notations: Vec<(Regex, Unit, String, bool)>,
    /// The units which are suggested, each once
    metric: Vec<Unit>,
    add: Text,
    wrong: Text,
    unknown: Text,
    incompatible: Text,
}

static GERMAN_RULE: Lazy<UnitRule> = Lazy::new(|| UnitRule {
    id: "EINHEITEN_METRISCH",
    is_german: true,
    add: (
        "Wollen Sie eine Umwandlung ins metrische System automatisch hinzufügen?", "Metrisches Äquivalent hinzufügen?",
    ),
    wrong: (
        "Diese Umrechnung scheint falsch zu sein. Wollen Sie sie automatisch korrigieren lassen?",
        "Falsche Umrechnung. Automatisch korrigieren?",
    ),
    unknown: ("Die in dieser Umrechnung verwendete Einheit wurde nicht erkannt.", "Unbekannte Einheit."),
    incompatible: ("Diese Einheiten sind nicht kompatibel.", "Inkompatible Einheiten."),
    ..UnitRule::new("", &[GENERAL, GERMAN], false)
});

static AMERICAN_RULE: Lazy<UnitRule> =
    Lazy::new(|| UnitRule::new("METRIC_UNITS_EN_US", &[GENERAL, ENGLISH, ENGLISH_METRIC, AMERICAN], false));

static IMPERIAL_RULE: Lazy<UnitRule> =
    Lazy::new(|| UnitRule::new("METRIC_UNITS_EN_IMPERIAL", &[GENERAL, ENGLISH, ENGLISH_METRIC, IMPERIAL], true));

/// The rule for a language. English has one for the USA and one for all other countries with English variants.
pub(crate) fn rule_for(language: Option<&str>, variant: Option<&str>) -> Option<&'static UnitRule> {
    match (language?, variant) {
        ("de", _) => Some(&GERMAN_RULE),
        ("en", Some("en-US") | None) => Some(&AMERICAN_RULE),
        ("en", _) => Some(&IMPERIAL_RULE),
        _ => None,
    }
}

const NUMBER: &str = r"(-?\b[0-9]{1,32}[0-9,.]{0,32})";

static NUMBER_AT_END: Lazy<Regex> = Lazy::new(|| Regex::new(format!("{}$", NUMBER)));
static CONVERTED: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\A\s*\((?:ca. )?(-?[0-9]{1,32}[0-9,.]{0,32})\s*([^)]+)\s*\)".to_string()));
/// 5'6" = 5 feet and 6 inches
static FEET_AND_INCHES: Lazy<[Regex; 2]> = Lazy::new(|| {
    let after = |before: &str| Regex::new(format!(r#"{}(\d+)(?:ft|′|')\s*(\d+)\s*(?:in|"|″)?"#, before));
    [after(r"(?<=[^º°\d])\s"), after(r"(?<=[^º°\d\s])")]
});
static FEET_AND_INCHES_IN_BRACKETS: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\A\(\d+ (feet|ft) \d+ inch\)\z".to_string()));
static EXCEPTIONS: Lazy<Vec<Regex>> = Lazy::new(|| {
    let patterns = [
        // thousands in Switzerland
        r"\s?\d+'\d\d\d\s?", r"\d+[-‐–]\d+", r"\d+/\d+", r"\d+:\d+", "Pfund Sterling", r"\d+⁄\d+",
    ];
    patterns.iter().map(|pattern| Regex::new(pattern.to_string())).collect()
});

/// A match with positions in the sentence, in bytes.
#[derive(Debug)]
struct Found {
    start: usize,
    end: usize,
    text: Text,
    replacements: Vec<String>,
}

impl UnitRule {
    fn new(id: &'static str, notations: &[&[Notation]], is_british: bool) -> Self {
        let mut rule = UnitRule {
            id,
            is_german: false,
            notations: Vec::new(),
            metric: Vec::new(),
            add: (
                "Writing for an international audience? Consider adding the metric equivalent.", "Add metric equivalent?",
            ),
            wrong: (
                "This unit conversion doesn't seem right. Do you want to correct it automatically?",
                "Incorrect unit conversion. Correct it?",
            ),
            unknown: (
                "This unit conversion doesn't seem right, unable to recognize the used unit.",
                "Unknown unit used in conversion.",
            ),
            incompatible: ("These units don't seem to be compatible.", "Units incompatible."),
        };
        for (pattern, unit, name, is_metric) in notations.iter().flat_map(|list| list.iter()) {
            let regex = Regex::new(format!(r"{}[\s\u00A0]{{0,5}}{}\b", NUMBER, pattern));
            let name = match is_british && *is_metric {
                true => name.replace("meter", "metre").replace("liter", "litre"),
                false => name.to_string(),
            };
            if *is_metric && !rule.metric.contains(unit) {
                rule.metric.push(*unit);
            }
            rule.notations.push((regex, *unit, name, *is_metric));
        }
        rule
    }

    pub fn id(&self) -> &'static str {
        self.id
    }

    pub fn apply(&self, sentence: &Sentence) -> Vec<Suggestion> {
        let text = sentence.text();
        // each notation needs a number
        if !text.bytes().any(|byte| byte.is_ascii_digit()) {
            return Vec::new();
        }
        let start = sentence.span().start();
        let place = |byte: usize| Position { byte: start.byte + byte, char: start.char + text[..byte].chars().count() };
        let to_suggestion = |found: Found| {
            let span = Span::from_positions(place(found.start), place(found.end));
            let mut suggestion = Suggestion::new(self.id.to_string(), found.text.0.to_string(), span, found.replacements);
            suggestion.set_short(Some(found.text.1.to_string()));
            suggestion
        };
        self.find(text).into_iter().map(to_suggestion).collect()
    }

    fn find(&self, text: &str) -> Vec<Found> {
        let mut found = Vec::new();
        let mut done: Vec<(usize, usize)> = Vec::new();
        for regex in FEET_AND_INCHES.iter() {
            for captures in regex.captures_iter(text) {
                let whole = captures.get(0).unwrap();
                let number = |group: usize| captures.get(group).and_then(|group| self.parse(group.as_str()));
                let feet = match number(1) {
                    Some(feet) => feet,
                    None => continue,
                };
                let value = feet + number(2).unwrap_or(0.0) / 12.0;
                let place = (whole.start(), whole.end());
                if !is_done(&done, place) {
                    found.extend(self.convert(text, place, value, unit(Length, FOOT), &mut done));
                }
            }
        }
        // the metric units first, so that 5 miles in "10 km (5 miles)" are known as a conversion
        for is_metric in [true, false] {
            for (regex, unit, _, _) in self.notations.iter().filter(|notation| notation.3 == is_metric) {
                for captures in regex.captures_iter(text) {
                    let whole = captures.get(0).unwrap();
                    let place = (whole.start(), whole.end());
                    if is_done(&done, place) {
                        continue;
                    }
                    done.push(place);
                    let mut number = captures.get(1).unwrap().as_str();
                    // the hyphen of "1-5 miles" is no minus
                    if number.starts_with('-') && NUMBER_AT_END.find_at(&text[..place.0], 0).is_some() {
                        number = &number[1..];
                    }
                    if let Some(value) = self.parse(number) {
                        found.extend(self.convert(text, place, value, *unit, &mut done));
                    }
                }
            }
        }
        // the longest match at a place: miles per hour, not miles
        found.sort_by_key(|found| (found.start, std::cmp::Reverse(found.end)));
        found.dedup_by_key(|found| found.start);
        if found.is_empty() {
            return found;
        }
        for exception in EXCEPTIONS.iter() {
            for place in exception.find_iter(text) {
                let touches = |position: usize| place.start() <= position && place.end() >= position;
                found.retain(|found| !touches(found.start) && !touches(found.end));
            }
        }
        found
    }

    /// Suggests a conversion for a number, or checks the one behind it.
    fn convert(
        &self,
        text: &str,
        (start, end): (usize, usize),
        value: f64,
        unit: Unit,
        done: &mut Vec<(usize, usize)>,
    ) -> Option<Found> {
        done.push((start, end));
        let original = &text[start..end];
        let equivalents = self.equivalents(value, &unit);
        let converted = self.format_all(&equivalents);
        let with_original = |converted: &[String]| -> Vec<String> {
            converted.iter().map(|converted| format!("{} ({})", original, converted)).collect()
        };
        let captures = match CONVERTED.captures(&text[end..]) {
            Some(captures) => captures,
            None if converted.is_empty() => return None,
            None => return Some(Found { start, end, text: self.add, replacements: with_original(&converted) }),
        };
        let group = |index: usize| {
            let group = captures.get(index).unwrap();
            (end + group.start(), end + group.end())
        };
        done.push(group(0));
        let whole = captures.get(0).unwrap().as_str().trim();
        let inner = &whole[1..whole.len() - 1];
        if converted.iter().any(|converted| converted == inner) {
            return None;
        }
        let known = self.notations.iter().find(|(regex, _, _, _)| regex.find_at(whole, 0).is_some());
        let other = match known {
            Some((_, other, _, _)) => other,
            None if converted.is_empty() => return None,
            None => return Some(Found { start: group(1).0, end: group(2).1, text: self.unknown, replacements: converted }),
        };
        if *other == unit || FEET_AND_INCHES_IN_BRACKETS.is_match(whole) {
            return None;
        }
        let given = self.parse(captures.get(1).unwrap().as_str())?;
        const DELTA: f64 = 1e-2;
        if let (Some((best, expected)), false) = (equivalents.first(), converted.is_empty()) {
            if other == best && (given - expected).abs() < DELTA {
                return None;
            }
            return Some(Found { start, end: group(0).1, text: self.wrong, replacements: with_original(&converted) });
        }
        if unit.kind != other.kind {
            return Some(Found { start, end: group(0).1, text: self.incompatible, replacements: Vec::new() });
        }
        let expected = unit.convert(value, other);
        let replacements = self.format_all(&[(*other, expected)]);
        if (expected - given).abs() <= DELTA || replacements.iter().any(|replacement| replacement == inner) {
            return None;
        }
        Some(Found { start: group(1).0, end: group(1).1, text: self.wrong, replacements })
    }

    /// The value in all metric units of the same kind, the most natural first. Empty if it is already metric.
    fn equivalents(&self, value: f64, unit: &Unit) -> Vec<(Unit, f64)> {
        let mut equivalents = Vec::new();
        for metric in self.metric.iter().filter(|metric| metric.kind == unit.kind) {
            if metric == unit {
                return Vec::new();
            }
            equivalents.push((*metric, unit.convert(value, metric)));
        }
        let score = |value: f64| {
            let size = value.abs();
            if size < 1.0 {
                1.0 / (size * size * 2.0)
            } else if size < 100.0 {
                size - 50.0
            } else {
                size * size
            }
        };
        equivalents.sort_by(|(_, a), (_, b)| score(*a).total_cmp(&score(*b)));
        equivalents
    }

    fn format_all(&self, values: &[(Unit, f64)]) -> Vec<String> {
        const MAX: usize = 5;
        let mut all: Vec<String> = Vec::new();
        for (unit, value) in values {
            let rounded = (value + 0.5).floor();
            let names = self.notations.iter().filter(|(_, other, _, _)| other == unit).map(|(_, _, name, _)| name);
            for name in names {
                if all.len() > MAX {
                    break;
                }
                let mut add = |text: String| {
                    if !all.contains(&text) {
                        all.push(text);
                    }
                };
                if (value - rounded).abs() / value.abs() < 0.05 && rounded != 0.0 {
                    add(format!("ca. {} {}", self.format(rounded), name));
                }
                let number = self.format(*value);
                if number != "0" {
                    add(format!("{} {}", number, name));
                }
            }
        }
        all
    }

    /// Reads the number at the start of a text like Java's `DecimalFormat`.
    fn parse(&self, text: &str) -> Option<f64> {
        let (decimal, group) = if self.is_german { (',', '.') } else { ('.', ',') };
        let mut number = String::new();
        for char in text.chars() {
            match char {
                '-' if number.is_empty() => number.push('-'),
                '0'..='9' => number.push(char),
                _ if char == decimal && !number.contains('.') => number.push('.'),
                _ if char == group && !number.contains('.') => {}
                _ => break,
            }
        }
        number.parse().ok()
    }

    /// Two decimal places at most, rounded half up, with marks for thousands.
    fn format(&self, value: f64) -> String {
        let (decimal, group) = if self.is_german { (',', '.') } else { ('.', ',') };
        // all digits the number has, so that they are rounded once
        let exact = format!("{:.60}", value.abs());
        let (whole, fraction) = exact.split_once('.').unwrap_or((&exact, ""));
        let digits: String = whole.chars().chain(fraction.chars().take(2)).collect();
        let mut digits: u128 = digits.parse().unwrap_or(0);
        if fraction.as_bytes().get(2).map_or(false, |digit| *digit >= b'5') {
            digits += 1;
        }
        let whole = (digits / 100).to_string();
        let fraction = format!("{:02}", digits % 100);
        let mut text = if value.is_sign_negative() { "-".to_string() } else { String::new() };
        for (i, digit) in whole.chars().enumerate() {
            if i > 0 && (whole.len() - i) % 3 == 0 {
                text.push(group);
            }
            text.push(digit);
        }
        let fraction = fraction.trim_end_matches('0');
        if !fraction.is_empty() {
            text.push(decimal);
            text.push_str(fraction);
        }
        text
    }
}

fn is_done(done: &[(usize, usize)], (start, end): (usize, usize)) -> bool {
    done.iter().any(|(done_start, done_end)| start >= *done_start && end <= *done_end)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn first(rule: &UnitRule, text: &str) -> Option<(String, String)> {
        let found = rule.find(text).into_iter().next()?;
        Some((text[found.start..found.end].to_string(), found.replacements.first().cloned().unwrap_or_default()))
    }

    #[test]
    fn numbers() {
        assert_eq!(GERMAN_RULE.parse("1.234,5"), Some(1234.5));
        assert_eq!(AMERICAN_RULE.parse("1,234.5"), Some(1234.5));
        assert_eq!(AMERICAN_RULE.parse("5."), Some(5.0));
        assert_eq!(GERMAN_RULE.format(1234567.891), "1.234.567,89");
        assert_eq!(AMERICAN_RULE.format(0.125), "0.13");
        assert_eq!(AMERICAN_RULE.format(2.0), "2");
        assert_eq!(AMERICAN_RULE.format(0.001), "0");
    }

    #[test]
    fn suggests_conversions() {
        let text = |text: &str, replacement: &str| Some((text.to_string(), replacement.to_string()));
        assert_eq!(first(&GERMAN_RULE, "Ich bin 6 Fuß groß."), text("6 Fuß", "6 Fuß (1,83 m)"));
        assert_eq!(first(&GERMAN_RULE, "Ich bin 2 Meter groß."), None);
        assert_eq!(first(&GERMAN_RULE, "Es kostet 1.800 Pfund Sterling."), None);
        assert_eq!(first(&AMERICAN_RULE, "It was 60 miles per hour."), text(
            "60 miles per hour", "60 miles per hour (ca. 97 km/h)",
        ));
        assert_eq!(first(&AMERICAN_RULE, "A walk of 3-5 miles."), None);
    }

    #[test]
    fn checks_conversions() {
        assert_eq!(first(&AMERICAN_RULE, "It is 6 feet (1.83 m) high."), None);
        assert_eq!(first(&AMERICAN_RULE, "It is 6 feet (2.02 m) high."), Some((
            "6 feet (2.02 m)".to_string(), "6 feet (1.83 m)".to_string(),
        )));
        assert_eq!(first(&AMERICAN_RULE, "It is 10 km (6.21 miles) away."), None);
        assert_eq!(first(&AMERICAN_RULE, "It is 10 km (5 pounds) away.").unwrap().0, "10 km (5 pounds)");
    }
}
