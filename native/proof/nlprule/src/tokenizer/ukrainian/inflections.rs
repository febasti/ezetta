//! Gender, case and animacy of readings. Port of LanguageTool's `InflectionHelper` (LGPL 2.1 or later).

use super::{Pattern, Reading};
use crate::utils::regex::Regex;
use once_cell::sync::Lazy;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Animacy {
    Animate,
    Inanimate,
    /// "unanim": both are possible
    Both,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Inflection {
    /// `m`, `f`, `n`, `s` (any singular) or `p`
    pub gender: char,
    pub case: String,
    pub animacy: Option<Animacy>,
}

impl Inflection {
    pub fn animacy_matters(&self) -> bool {
        !matches!(self.animacy, None | Some(Animacy::Both)) && self.case == "v_zna" && self.depends_on_animacy()
    }

    fn depends_on_animacy(&self) -> bool {
        matches!(self.gender, 'm' | 'p')
    }

    /// Whether both can belong together. The gender `s` agrees with each singular.
    pub fn agrees(&self, other: &Inflection) -> bool {
        let is_singular = |gender| matches!(gender, 'm' | 'f' | 'n');
        let genders_agree = self.gender == other.gender
            || self.gender == 's' && is_singular(other.gender)
            || other.gender == 's' && is_singular(self.gender);
        genders_agree
            && self.case == other.case
            && (self.animacy.is_none()
                || other.animacy.is_none()
                || !self.animacy_matters()
                || !other.depends_on_animacy()
                || self.animacy == other.animacy)
    }

    pub fn agrees_ignoring_gender(&self, other: &Inflection) -> bool {
        self.case == other.case
            && (self.animacy.is_none()
                || other.animacy.is_none()
                || !self.animacy_matters()
                || self.animacy == other.animacy)
    }
}

pub(crate) fn overlaps(first: &[Inflection], second: &[Inflection]) -> bool {
    // the comparison is not symmetric, Java starts with the shorter list
    let (first, second) = if first.len() > second.len() { (second, first) } else { (first, second) };
    first.iter().any(|inflection| second.iter().any(|other| inflection.agrees(other)))
}

fn push_new(inflections: &mut Vec<Inflection>, inflection: Inflection) {
    if !inflections.iter().any(|known| known.agrees(&inflection)) {
        inflections.push(inflection);
    }
}

/// The inflections of readings whose tag starts with `start`, `adj` or `numr`.
pub(crate) fn adjective_inflections<'a>(
    readings: impl IntoIterator<Item = &'a Reading>,
    start: &str,
) -> Vec<Inflection> {
    static INFLECTION: Lazy<Regex> = Lazy::new(|| Regex::new(":([mfnp]):(v_...)(:r(in)?anim)?".to_string()));
    let mut inflections = Vec::new();
    for reading in readings.into_iter().filter(|reading| reading.tag.starts_with(start)) {
        if let Some(captures) = INFLECTION.captures(&reading.tag) {
            let group = |i: usize| captures.get(i).map_or("", |group| group.as_str());
            let animacy = match group(3) {
                "" => None,
                ":ranim" => Some(Animacy::Animate),
                _ => Some(Animacy::Inanimate),
            };
            push_new(
                &mut inflections,
                Inflection {
                    gender: group(1).chars().next().unwrap_or('m'),
                    case: group(2).to_string(),
                    animacy,
                },
            );
        }
    }
    inflections
}

/// The inflections of the noun readings, without those with a tag in which `ignored` matches a part.
pub(crate) fn noun_inflections<'a>(
    readings: impl IntoIterator<Item = &'a Reading>,
    ignored: Option<&Pattern>,
) -> Vec<Inflection> {
    static INFLECTION: Lazy<Regex> =
        Lazy::new(|| Regex::new("((?:[iu]n)?anim):([mfnps]):(v_...)".to_string()));
    let mut inflections = Vec::new();
    for reading in readings {
        if ignored.map_or(false, |ignored| ignored.matches(&reading.tag)) {
            continue;
        }
        if let Some(captures) = INFLECTION.captures(&reading.tag) {
            let group = |i: usize| captures.get(i).map_or("", |group| group.as_str());
            let animacy = match group(1) {
                "anim" => Animacy::Animate,
                "inanim" => Animacy::Inanimate,
                _ => Animacy::Both,
            };
            push_new(
                &mut inflections,
                Inflection {
                    gender: group(2).chars().next().unwrap_or('m'),
                    case: group(3).to_string(),
                    animacy: Some(animacy),
                },
            );
        }
    }
    inflections
}
