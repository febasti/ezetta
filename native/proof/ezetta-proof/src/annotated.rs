//! Text with markup: what the rules read, and where it stands in the source.

use serde::Deserialize;

/// A piece of the source. Markup is not read, or the rules read something else in its place: a citation is read as
/// what it prints.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum Part {
    Text {
        text: String,
    },
    Markup {
        markup: String,
        #[serde(default, rename = "interpretAs")]
        interpret_as: String,
    },
}

/// The text the rules read. Positions in the source are counted in UTF-16, as JavaScript does.
#[derive(Debug, Default)]
pub struct Annotated {
    pub plain: String,
    /// Start and end in the source for each character of the plain text
    places: Vec<(usize, usize)>,
    /// Length of the source
    length: usize,
}

impl Annotated {
    pub fn new(parts: &[Part]) -> Self {
        let mut annotated = Annotated::default();
        for part in parts {
            match part {
                Part::Text { text } => {
                    for char in text.chars() {
                        let end = annotated.length + char.len_utf16();
                        annotated.places.push((annotated.length, end));
                        annotated.length = end;
                    }
                    annotated.plain.push_str(text);
                }
                Part::Markup { markup, interpret_as } => {
                    // what is read in place of markup stands for all of it: half a citation cannot be replaced
                    let end = annotated.length + markup.encode_utf16().count();
                    annotated.places.extend(interpret_as.chars().map(|_| (annotated.length, end)));
                    annotated.length = end;
                    annotated.plain.push_str(interpret_as);
                }
            }
        }
        annotated
    }

    /// Offset and length in the source of a range of characters of the plain text.
    pub fn source_range(&self, start: usize, end: usize) -> (usize, usize) {
        let from = self.places.get(start).map_or(self.length, |(from, _)| *from);
        let to = if end > start { self.places.get(end - 1).map_or(self.length, |(_, to)| *to) } else { from };
        (from, to.max(from) - from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(text: &str) -> Part {
        Part::Text { text: text.to_string() }
    }

    fn markup(markup: &str, interpret_as: &str) -> Part {
        Part::Markup { markup: markup.to_string(), interpret_as: interpret_as.to_string() }
    }

    #[test]
    fn counts_in_utf16() {
        // the emoji is one character here and two in JavaScript
        let annotated = Annotated::new(&[text("Ein 🎉 für alle")]);
        assert_eq!(annotated.source_range(6, 9), (7, 3));
    }

    #[test]
    fn leaves_markup_out() {
        let annotated = Annotated::new(&[text("ein "), markup("*", ""), text("fettes"), markup("*", ""), text(" Wort")]);
        assert_eq!(annotated.plain, "ein fettes Wort");
        assert_eq!(annotated.source_range(4, 10), (5, 6));
        // over the end of the markup
        assert_eq!(annotated.source_range(4, 15), (5, 12));
    }

    #[test]
    fn what_is_read_in_place_of_markup_stands_for_all_of_it() {
        let annotated = Annotated::new(&[text("nach "), markup("@smith2020", "Smith 2020"), text(" gilt")]);
        assert_eq!(annotated.plain, "nach Smith 2020 gilt");
        assert_eq!(annotated.source_range(5, 10), (5, 10));
        assert_eq!(annotated.source_range(16, 20), (16, 4));
    }

    #[test]
    fn the_end_of_the_text_has_a_place() {
        let annotated = Annotated::new(&[text("Wort"), markup("#x", "")]);
        assert_eq!(annotated.source_range(4, 4), (6, 0));
        assert_eq!(Annotated::new(&[]).source_range(0, 0), (0, 0));
    }

    #[test]
    fn reads_the_parts_the_app_sends() {
        let json = r#"[{"text":"a"},{"markup":"*"},{"markup":"$x$","interpretAs":"x"}]"#;
        let parts: Vec<Part> = serde_json::from_str(json).unwrap();
        assert_eq!(Annotated::new(&parts).plain, "ax");
    }
}
