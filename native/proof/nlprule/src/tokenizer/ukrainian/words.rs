//! Splits Ukrainian sentences into words. Port of LanguageTool's `UkrainianWordTokenizer` (LGPL 2.1 or later).

use crate::utils::regex::Regex;
use once_cell::sync::Lazy;

/// Separates tokens
const BREAK: &str = "\u{E110}";
/// The separator before this character is a part of the word
const KEEP: &str = "\u{E120}";
/// Stand for whole addresses, which are found first
const FIRST_URL: u32 = 0xE300;
/// A dot which can not match the pattern of another abbreviation
const DOT: &str = "\u{E003}";
const WRAPPED_HYPHEN: &str = "\u{E103}";

/// Horizontal and vertical whitespace
const HORIZONTAL: &str = " \t\u{A0}\u{1680}\u{180e}\u{2000}-\u{200a}\u{202f}\u{205f}\u{3000}";
const VERTICAL: &str = "\n\u{0B}\u{0C}\r\u{85}\u{2028}\u{2029}";

/// Compiles a pattern where `\h` and `\v` are whitespace, in replacements, `K` is [KEEP], `B` is
/// [BREAK] and `D` is [DOT].
fn regex(pattern: &str) -> Regex {
    let mut converted = String::new();
    let mut is_class = false;
    let mut chars = pattern.chars();
    while let Some(char) = chars.next() {
        if char != '\\' {
            is_class = char == '[' || is_class && char != ']';
            converted.push(char);
            continue;
        }
        let set = match chars.next() {
            Some('h') => HORIZONTAL,
            Some('v') => VERTICAL,
            other => {
                converted.push('\\');
                converted.extend(other);
                continue;
            }
        };
        if is_class {
            converted.push_str(set);
        } else {
            converted.push('[');
            converted.push_str(set);
            converted.push(']');
        }
    }
    Regex::new(converted)
}

struct Replacements(Vec<(Regex, String)>);

impl Replacements {
    fn new(replacements: &[(&str, &str)]) -> Self {
        Replacements(
            replacements
                .iter()
                .map(|(pattern, replacement)| {
                    (regex(pattern), replacement
                        .replace('K', KEEP)
                        .replace('B', BREAK)
                        .replace('D', DOT))
                })
                .collect(),
        )
    }

    fn apply(&self, text: String) -> String {
        self.0.iter().fold(text, |text, (regex, replacement)| {
            regex.replace_all(&text, replacement)
        })
    }
}

static SEPARATOR: Lazy<Regex> = Lazy::new(|| {
    regex(concat!(
        "(?:!{2,3}|\\?{2,3}|\\.{3}|[!?][!?.]{1,2}",
        "|[\u{20}\u{A0}\n\r\t,.;!?\u{2014}\u{2015}:()\\[\\]{}<>/|\\\\…°$€₴=№§¿¡~×]",
        // "5%-й"
        "|%(?![-\u{2013}][а-яіїєґ])",
        "|[\"«»„”“]",
        "|(?<=[а-яіїєґА-ЯІЇЄҐ])[\u{B9}\u{B2}\u{B3}\u{2070}-\u{2079}]",
        // inside of words, they can replace an apostrophe
        "|(?<![а-яіїєґА-ЯІЇЄҐa-zA-Z])[_*]+",
        "|[_*]+(?![а-яіїєґА-ЯІЇЄҐa-zA-Z0-9])",
        "|[\u{2000}-\u{200F}\u{201A}\u{2020}-\u{202F}\u{2030}-\u{206F}\u{2400}-\u{27FF}\u{21B5}",
        "\u{1F000}-\u{1FFFF}\u{F000}-\u{FFFF}\u{E110}])(?!\u{E120})"
    ))
});

static START: Lazy<Replacements> = Lazy::new(|| {
    Replacements::new(&[
        ("([бвджзклмнпрстфхш])([\"\u{201D}\u{201F}`´])([єїюя])(?i)", "$1K$2K$3"),
        ("^([\u{2014}\u{2013}])([а-яіїєґА-ЯІЇЄҐA-Z])", "$1B$2"),
        ("^(-)([А-ЯІЇЄҐA-Z])", "$1B$2"),
        ("([0-9]),([0-9])", "$1,K$2"),
    ])
});

static HYPHENS: Lazy<Replacements> = Lazy::new(|| {
    Replacements::new(&[
        ("\u{2014}([\\h\\v])", "B\u{2014}$1"),
        ("([IVXІХ]+)([\u{2013}-])([IVXІХ]+)", "$1B$2B$3"),
        (
            "([а-яіїєґa-z0-9])(\u{2013}\\h)(?!(?:та|чи|і|й)[\\h\\v])(?i)",
            "$1B$2",
        ),
        ("([\\h.,;!?]\u{2013})([а-яіїєґa-z])(?i)", "$1B$2"),
        ("с/г", "с/Kг"),
        ("Л/ДНР", "Л/KДНР"),
        ("((?:[12][0-9]{3}[—–-])?[12][0-9]{3})(рр?\\.)", "$1B$2"),
        ("(#)", "B$1"),
        ("%([^-])", "%B$1"),
        ("([а-яіїє]-)([«\"„])([а-яіїєґ'-]+)([»\"“])(?i)", "$1$2K$3K$4K"),
        ("([«\"„])([а-яіїєґ0-9'-]+)([»\"“])(-[а-яіїє])(?i)", "$1K$2K$3K$4"),
        ("([а-яіїєґ])\\[([а-яіїєґ]+)\\](?i)", "$1[K$2]K"),
    ])
});

/// Dots which do not end a sentence
static ABBREVIATIONS: Lazy<Replacements> = Lazy::new(|| {
    const NO_ENDING: &str = concat!(
        "(?<![а-яіїєґА-ЯІЇЄҐ'\u{301}-])(абз|австрал|ам|амер|англ|акад(?:ем)?|арк|ауд|біол|бл(?:изьк)?|болг|буд",
        "|в(?!\\.+)|вип|вірм|грец(?:ьк)?|держ|див|дир|діал|дод|дол|досл|доц|доп|екон|ел|жін|зав|заст|зах|зб|зв",
        "|зневажл?|зовн|іл|ім|івр|інж|ісп|іст|італ|к|каб|каф|канд|кв|[1-9]-кімн|кімн|кін|кл|[Кк]н|коеф|крим",
        "|латин|мал|моб|н|[Нн]апр|нач|нім|нац|нпр|образн|оз|оп|оф|п|пен|перекл|перен|пл|пол|пом|пор|порівн",
        "|[Пп]оч|пп|прибл|прикм|прим|присл|пров|пром|просп|[Рр]ед|[Рр]еж|розд|розм|рос|рт|рум|с|санскр|[Сс]вв?",
        "|скор|соц|співавт|Сб|[сС]т|стор|суч|сх|табл|тт|[тТ]ел|техн|укр|[Уу]поряд|філол|фр|франц|худ|[цЦ]ит",
        "|ч|чайн|част|ц|яп|япон)\\.(?!\u{E120}|\\.+[\\h\\v]*$)"
    );
    Replacements::new(&[
        ("([0-9])\\.([0-9]+)\\.([0-9])", "$1.K$2.K$3"),
        ("([0-9])\\.([0-9])", "$1.K$2"),
        ("((?:[0-9]|рік|[рp]\\.|[-–—])[\\h\\v]+нар)\\.", "$1.KB"),
        ("\\b(нар)\\.([\\h\\v]+[0-9а-яіїєґ])", "$1.KB$2"),
        (
            "([^а-яіїєґА-ЯІЇЄҐ'\u{301}-][векнпрстцч]{1,2})\\.(\\h*(?![смкд]?м\\.)[екмнпрстч]{1,2})\\.",
            "$1.KB$2.KB",
        ),
        ("\\b([вВу])\\.([\\h\\v]*о)\\.", "$1DB$2DB"),
        ("\\b(к)\\.([\\h\\v]*с)\\.", "$1DB$2DB"),
        ("\\b(ч|ст)\\.([\\h\\v]*л)\\.", "$1DB$2DB"),
        ("([Аа]рт|[Мм]ал|[Рр]ис|[Сс]пр)\\.(\\h*(?:№\\h*)?[0-9])", "$1DB$2"),
        ("(Ман)\\.(\\h*(?:Сіті|[Юю]н))", "$1DB$2"),
        ("([0-9IІ][\\h\\v]+)(тис|арт)\\.", "$1$2DB"),
        ("(тис|арт)\\.([\\h\\v]+[а-яіїєґ0-9])", "$1DB$2"),
        ("([0-9IІVXХ](?:-[а-яєі]+)?[\\h\\v]+)(вид)\\.", "$1$2DB"),
        ("([^а-яіїєґА-ЯІЇЄҐ'\u{301}-]лат)\\.([\\h\\v]+[a-zA-Z])", "$1DB$2"),
        (
            concat!(
                "(?<![а-яіїєґА-ЯІЇЄҐ'\u{301}-])([Аа]кад|[Пп]роф|[Дд]оц|[Аа]сист|[Аа]рх|ап|тов|вул|бул|бульв|о|р|ім",
                "|упорядн?|др|[Пп]реп|Ів|Дж|Ол|[сС]вт|Авг)\\.([\\h\\v]+[А-ЯІЇЄҐа-яіїєґ])"
            ),
            "$1DB$2",
        ),
        ("(.[А-ЯІЇЄҐ][а-яіїєґ'-]+[\\h\\v]+губ)\\.", "$1DB"),
        ("\\b([А-ЯІЇЄҐ]ж?)\\.([-\u{2013}](?:[А-ЯІЇЄҐ][а-яіїєґ']{2}|[А-ЯІЇЄҐ]\\.))", "$1D$2"),
        // initials
        (
            "([А-ЯІЇЄҐ])\\.([\\h\\v]{0,5}[А-ЯІЇЄҐ])\\.([\\h\\v]{0,5}[А-ЯІЇЄҐ][а-яіїєґ']+)",
            "$1DB$2DB$3",
        ),
        ("([А-ЯІЇЄҐ])\\.([\\h\\v]{0,5}[А-ЯІЇЄҐ][а-яіїєґ']+)", "$1DB$2"),
        (
            "([А-ЯІЇЄҐ][а-яіїєґ']+)([\\h\\v]?[А-ЯІЇЄҐ])\\.([\\h\\v]?[А-ЯІЇЄҐ])\\.",
            "$1B$2DB$3DB",
        ),
        ("([А-ЯІЇЄҐ][а-яіїєґ']+)([\\h\\v]?[А-ЯІЇЄҐ])\\.", "$1B$2DB"),
        ("(кв|куб)\\.([\\h\\v]*(?:[смкд]|мк)?м)", "$1.KB$2"),
        ("\\b(с)\\.(-г)\\.", "$1D$2DB"),
        ("(чл)\\.(-кор)\\.", "$1.K$2.KB"),
        ("(наук)\\.(-[а-яіїєґ]+)\\.", "$1.K$2.KB"),
        ("(пн|пд)\\.(-(?:зах|сх))\\.", "$1.KB$2.KB"),
        ("([ій][\\h\\v]+т\\.)([\\h\\v]*(?:д|п|ін)\\.)", "$1KB$2KB"),
        ("([ву][\\h\\v]+т\\.)([\\h\\v]*ч\\.)", "$1KB$2KB"),
        ("([\\h\\v(]+т\\.)([\\h\\v]*зв\\.)", "$1KB$2KB"),
        ("([\\h\\v]+(?:[Рр]ед|[Аа]вт))\\.(\\h*[)\\]а-яіїєґ])", "$1.KB$2"),
        (NO_ENDING, "$1.KB"),
        ("([^а-яіїєґА-ЯІЇЄҐ'-]м\\.)([\\h\\v]*[А-ЯІЇЄҐ])", "$1KB$2"),
        ("(млн|млрд)\\.( [а-яіїєґ])", "$1.KB$2"),
    ])
});

static WEBSITES: Lazy<Replacements> = Lazy::new(|| {
    Replacements::new(&[
        (
            "([а-яіїєґ])\\.(НЕТ|net|Інфо|Info|City|Life|UA|юа|лі|media|com|фм|ru|ру|орг)\\b(?i)",
            "$1.K$2",
        ),
        ("\\.([a-z_-]+)\\.(ua)(?i)", ".K$1.K$2"),
    ])
});

static END: Lazy<Replacements> = Lazy::new(|| {
    Replacements::new(&[
        (
            "([^а-яіїєґА-ЯІЇЄҐ'\u{301}-](?:(?:та|й|і) (?:інш?|под)|атм|відс|гр|коп|дес|дол|обл|пов|р|рр|РР|руб|ст|стст|стол|стор|чол|шт|екз))\\.(?!\u{E120})",
            "$1.KB",
        ),
        ("([0-9]):([0-9])", "$1:K$2"),
        ("([а-яіїєґ])\\(([а-яіїєґ']+)\\)(?i)", "$1(K$2)K"),
        ("<([a-z_]+)>(?i)", "B<K$1>KB"),
        ("<(/)([a-z_]+)>(?i)", "B<K$1K$2>KB"),
        ("<([a-z_]+)(/)>(?i)", "B<K$1$2K>KB"),
        ("([а-яіїєґА-ЯІЇЄҐ])([»\"-]+-)", "$1B$2"),
        ("([»\"-]+-)([а-яіїєґА-ЯІЇЄҐ])", "$1B$2"),
        ("(?<!\\s)\u{AD}\n", WRAPPED_HYPHEN),
        ("(^|[\\h\\v(„«\"'])'(?!дно)(\\p{L})", "$1'B$2"),
        (
            "(\\p{L})(?<!\\bмо|\\bтре|\\bтра|\\bчо|\\bнічо|\\bбо|\\bзара|\\bпра)'([^\\p{L}-]|$)(?i)",
            "$1B'$2",
        ),
        ("(\\+)(?=[а-яіїєґА-ЯІЇЄҐ0-9])", "B$1B"),
        // "-20C"
        ("(^|[\\h\\v])([-\u{2013}])(?=[0-9])", "$1$2B"),
        (
            "((?:[\\h\\v\u{E110}]|^)[а-яїієґА-ЯІЇЄҐ'-]*[а-яїієґ']?[а-яїієґ])([0-9]+(?![а-яіїєґА-ЯІЇЄҐa-zA-Z»\"“]))",
            "$1B$2",
        ),
    ])
});

pub(crate) fn split(original: &str) -> Vec<String> {
    static URL: Lazy<Regex> = Lazy::new(|| {
        regex("(?:(?:https?|ftp)://|www\\.)[^\\h\\v/$.?#),]+\\.[^\\h\\v),\">]*|(?:mailto:)?[\\p{L}0-9._-]+@[\\p{L}0-9_-]+(?:\\.[\\p{L}0-9_-]+)+(?i)")
    });
    static LAST_ABBREVIATION: Lazy<Regex> =
        Lazy::new(|| regex("(?<![а-яіїєґА-ЯІЇЄҐ'\u{301}])(?:тис|губ|[А-ЯІЇЄҐ])\\.[\\h\\v]*$"));
    static SPACED_NUMBER: Lazy<Regex> =
        Lazy::new(|| regex("(?:(?<=^)|(?<=[\\h\\v(]))[0-9]{1,3}(?:\\h[0-9]{3})+(?=[\\h\\v(]|$)"));

    let mut text: String = original
        .chars()
        .map(|char| match char {
            '\u{2019}' | '\u{02BC}' | '\u{2018}' => '\'',
            '\u{201A}' => ',',
            '\u{2011}' => '-',
            _ => char,
        })
        .collect();
    text = START.apply(text);

    let mut urls = Vec::new();
    if ["http", "www", "@", "ftp"].iter().any(|part| text.contains(part)) {
        let mut replaced = String::new();
        let mut last_end = 0;
        for url in URL.find_iter(&text) {
            replaced.push_str(&text[last_end..url.start()]);
            replaced.extend(std::char::from_u32(FIRST_URL + urls.len() as u32));
            urls.push(url.as_str().to_string());
            last_end = url.end();
        }
        replaced.push_str(&text[last_end..]);
        text = replaced;
    }

    text = HYPHENS.apply(text);
    // whether there is a dot which does not end the sentence
    let trimmed = text.trim_end();
    let first_dot = trimmed.find('.');
    let has_inner_dot = first_dot.map_or(false, |dot| dot + 1 < trimmed.len());
    if has_inner_dot || first_dot.is_some() && LAST_ABBREVIATION.captures(&text).is_some() {
        text = ABBREVIATIONS.apply(text);
    }
    if has_inner_dot {
        text = WEBSITES.apply(text);
    }
    if SPACED_NUMBER.captures(&text).is_some() {
        let mut replaced = String::new();
        let mut last_end = 0;
        for number in SPACED_NUMBER.find_iter(&text) {
            replaced.push_str(&text[last_end..number.start()]);
            for char in number.as_str().chars() {
                replaced.push(char);
                if char.is_whitespace() {
                    replaced.push_str(KEEP);
                }
            }
            last_end = number.end();
        }
        replaced.push_str(&text[last_end..]);
        text = replaced;
    }
    text = END.apply(text);

    let mut tokens = Vec::new();
    let mut last_end = 0;
    for separator in SEPARATOR.find_iter(&text) {
        tokens.push(&text[last_end..separator.start()]);
        tokens.push(separator.as_str());
        last_end = separator.end();
    }
    tokens.push(&text[last_end..]);
    tokens
        .into_iter()
        .filter(|token| *token != BREAK)
        .map(|token| {
            token.chars().fold(String::new(), |mut restored, char| {
                match char {
                    '\u{E110}' | '\u{E120}' => {}
                    '\u{E003}' => restored.push('.'),
                    '\u{E103}' => restored.push_str("\u{AD}\n"),
                    _ => match urls.get((char as u32).wrapping_sub(FIRST_URL) as usize) {
                        Some(url) => restored.push_str(&url.replace(KEEP, "").replace(BREAK, "")),
                        None => restored.push(char),
                    },
                }
                restored
            })
        })
        .filter(|token| !token.is_empty())
        .collect()
}

#[cfg(test)]
mod tests {
    #[track_caller]
    fn check(text: &str, expected: &str) {
        let tokens = super::split(text);
        assert_eq!(tokens.concat().chars().count(), text.chars().count());
        let words: Vec<_> = tokens.iter().filter(|token| *token != " ").map(String::as_str).collect();
        assert_eq!(words.join("|"), expected);
    }

    #[test]
    fn splits() {
        check("Він прийшов о 12:25, т. зв. «гість».", "Він|прийшов|о|12:25|,|т.|зв.|«|гість|»|.");
        check("А. Ковальчук має 2 000 000 грн.", "А.|Ковальчук|має|2 000 000|грн|.");
        check("Пишіть на max@example.org.ua, 5%-й", "Пишіть|на|max@example.org.ua|,|5%-й");
    }
}
