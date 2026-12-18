import { supplementsFor } from '../typst/targets'

/**
 * The elements of a template and the properties each can have. The engine styles every
 * element of a document (the body text, each level of heading, quotes, figures, tables, footnotes,
 * the title page, and so on) through one vocabulary of properties: a font, a size, a weight, a
 * colour, the space above and below, an indent, and so on. A template's `style.toml` sets values
 * per element; an element that sets none inherits from its parent (a level-2 heading from
 * "heading", which inherits from the body text), so a change made high up reaches everything under
 * it. The registry here is the one list the engine, the validation and the template editor all read.
 *
 * A style is data from a file that may have come from somebody else: `style.ts` checks its values
 * against strict patterns and writes them into the compiler's input as literals of their type, never
 * as code, so nothing in a style can run anything.
 */

/** `factor`: a number of times (the line spacing, a factor of single spacing). */
export type PropType = 'font' | 'length' | 'color' | 'bool' | 'enum' | 'text' | 'factor'

export interface PropDef {
  id: string
  type: PropType
  de: string
  en: string
  /** The values of an `enum`. */
  values?: readonly string[]
  /** What each value of an `enum` is called. */
  valueLabels?: Readonly<Record<string, { de: string; en: string }>>
}

const SLOTS = [
  'none',
  'page',
  'chapter',
  'chapter_number',
  'section',
  'section_number',
  'title',
  'author',
] as const
/** The weights Typst names, from 100 to 900. */
export const WEIGHTS = [
  'thin',
  'extralight',
  'light',
  'regular',
  'medium',
  'semibold',
  'bold',
  'extrabold',
  'black',
] as const
/** The number of each weight (CSS and OpenType: 100 to 900). */
export const WEIGHT_NUMBERS: Readonly<Record<string, number>> = Object.fromEntries(
  WEIGHTS.map((w, i) => [w, (i + 1) * 100]),
)
const WEIGHT_LABELS: Record<string, { de: string; en: string }> = {
  thin: { de: 'Haarfein (100)', en: 'Thin (100)' },
  extralight: { de: 'Extraleicht (200)', en: 'Extra light (200)' },
  light: { de: 'Leicht (300)', en: 'Light (300)' },
  regular: { de: 'Normal (400)', en: 'Regular (400)' },
  medium: { de: 'Mittel (500)', en: 'Medium (500)' },
  semibold: { de: 'Halbfett (600)', en: 'Semibold (600)' },
  bold: { de: 'Fett (700)', en: 'Bold (700)' },
  extrabold: { de: 'Extrafett (800)', en: 'Extra bold (800)' },
  black: { de: 'Schwarz (900)', en: 'Black (900)' },
}
const ALIGNS = ['left', 'center', 'right'] as const

const SLOT_LABELS: Record<string, { de: string; en: string }> = {
  none: { de: 'Leer', en: 'Empty' },
  page: { de: 'Seitenzahl', en: 'Page number' },
  chapter: { de: 'Kapitel', en: 'Chapter' },
  chapter_number: { de: '1 Kapitel', en: '1 Chapter' },
  section: { de: 'Abschnitt', en: 'Section' },
  section_number: { de: '1.1 Abschnitt', en: '1.1 Section' },
  title: { de: 'Titel der Arbeit', en: 'Title of the work' },
  author: { de: 'Autorin oder Autor', en: 'Author' },
}

const NUMBER_FORMAT_LABELS: Record<string, { de: string; en: string }> = {
  arabic: { de: '1, 2, 3', en: '1, 2, 3' },
  roman: { de: 'I, II, III', en: 'I, II, III' },
  roman_lower: { de: 'i, ii, iii', en: 'i, ii, iii' },
  alpha: { de: 'A, B, C', en: 'A, B, C' },
  alpha_lower: { de: 'a, b, c', en: 'a, b, c' },
}

/** A line: one, two alike, or a heavy and a fine one. */
const LINE_STYLES = ['single', 'double', 'thick_thin', 'thin_thick'] as const
const LINE_STYLE_LABELS: Record<string, { de: string; en: string }> = {
  single: { de: 'Einfach', en: 'Single' },
  double: { de: 'Doppelt', en: 'Double' },
  thick_thin: { de: 'Fett über fein', en: 'Heavy over fine' },
  thin_thick: { de: 'Fein über fett', en: 'Fine over heavy' },
}

const VALUE_LABELS: Record<string, Record<string, { de: string; en: string }>> = {
  weight: WEIGHT_LABELS,
  align: {
    left: { de: 'Links', en: 'Left' },
    center: { de: 'Zentriert', en: 'Centered' },
    right: { de: 'Rechts', en: 'Right' },
  },
  text_case: {
    normal: { de: 'Normal', en: 'Normal' },
    upper: { de: 'Versalien', en: 'All caps' },
    smallcaps: { de: 'Kapitälchen', en: 'Small caps' },
    lower: { de: 'Kleinbuchstaben', en: 'Lowercase' },
  },
  initial_lines: {
    none: { de: 'Keine Initiale', en: 'No initial' },
    '2': { de: 'Zwei Zeilen', en: 'Two lines' },
    '3': { de: 'Drei Zeilen', en: 'Three lines' },
    '4': { de: 'Vier Zeilen', en: 'Four lines' },
    '5': { de: 'Fünf Zeilen', en: 'Five lines' },
  },
  placement: {
    bottom: { de: 'Unten auf der Seite', en: 'At the foot of the page' },
    margin: { de: 'Am Rand (Tufte-Stil)', en: 'In the margin (Tufte style)' },
  },
  facing: {
    facing: { de: 'Doppelseiten (Buchsatz)', en: 'Facing pages (book)' },
    single: { de: 'Einzelseiten', en: 'Single pages' },
  },
  paper: {
    a3: { de: 'A3', en: 'A3' },
    a4: { de: 'A4', en: 'A4' },
    a5: { de: 'A5', en: 'A5' },
    b5: { de: 'B5', en: 'B5' },
    'us-letter': { de: 'US Letter', en: 'US Letter' },
    'us-legal': { de: 'US Legal', en: 'US Legal' },
    custom: { de: 'Eigenes Format', en: 'Custom size' },
  },
  note_numbering: {
    arabic: { de: '1, 2, 3', en: '1, 2, 3' },
    roman_lower: { de: 'i, ii, iii', en: 'i, ii, iii' },
    alpha_lower: { de: 'a, b, c', en: 'a, b, c' },
    symbols: { de: '*, †, ‡, §', en: '*, †, ‡, §' },
  },
  marker_style: {
    super: { de: 'Hochgestellt (¹)', en: 'Superscript (¹)' },
    super_paren: { de: 'Hochgestellt mit Klammer (¹⁾)', en: 'Superscript with bracket (¹⁾)' },
    normal: { de: 'Normal (1)', en: 'Normal (1)' },
    sub: { de: 'Tiefgestellt (₁)', en: 'Subscript (₁)' },
    brackets: { de: 'Eckige Klammern ([1])', en: 'Square brackets ([1])' },
    parens: { de: 'Runde Klammern ((1))', en: 'Parentheses ((1))' },
  },
  entry_number: {
    same: { de: 'Wie im Text', en: 'As in the text' },
    period: { de: 'Normal mit Punkt (1.)', en: 'Normal with a full stop (1.)' },
    plain: { de: 'Normal (1)', en: 'Normal (1)' },
  },
  separator_style: {
    solid: { de: 'Durchgezogen', en: 'Solid' },
    dashed: { de: 'Gestrichelt', en: 'Dashed' },
    dotted: { de: 'Gepunktet', en: 'Dotted' },
    none: { de: 'Keine', en: 'None' },
  },
  divider_mark: {
    asterisks: { de: 'Sternchen (* * *)', en: 'Asterisks (* * *)' },
    asterism: { de: 'Asterismus (⁂)', en: 'Asterism (⁂)' },
    line: { de: 'Linie', en: 'Rule' },
    custom: { de: 'Eigenes Zeichen', en: 'A mark of your own' },
    space: { de: 'Nur Abstand', en: 'Space only' },
  },
  date_format: {
    numeric: { de: 'In Ziffern (05.12.2026)', en: 'In digits (05.12.2026)' },
    long: { de: 'Ausgeschrieben (5. Dezember 2026)', en: 'In words (5 December 2026)' },
    month_year: { de: 'Monat und Jahr (Dezember 2026)', en: 'Month and year (December 2026)' },
    year: { de: 'Nur das Jahr (2026)', en: 'The year only (2026)' },
  },
  author_layout: {
    lines: { de: 'Untereinander', en: 'One to a line' },
    row: { de: 'Nebeneinander', en: 'Side by side' },
  },
  zone: {
    top: { de: 'Oben', en: 'Top' },
    middle: { de: 'Mitte', en: 'Middle' },
    bottom: { de: 'Unten', en: 'Bottom' },
  },
  text_block: {
    full: { de: 'So breit wie die Fläche', en: 'As wide as the box' },
    left: { de: 'Schmal, links', en: 'Narrow, at the left' },
    center: { de: 'Schmal, in der Mitte', en: 'Narrow, in the middle' },
    right: { de: 'Schmal, rechts', en: 'Narrow, at the right' },
  },
  line_above_style: LINE_STYLE_LABELS,
  line_below_style: LINE_STYLE_LABELS,
  divider_style: LINE_STYLE_LABELS,
  rule_style: LINE_STYLE_LABELS,
  math_font: {
    new_computer_modern: { de: 'New Computer Modern Math', en: 'New Computer Modern Math' },
    libertinus: { de: 'Libertinus Math', en: 'Libertinus Math' },
  },
  label_style: {
    inherit: { de: 'Wie der Text', en: 'As the text' },
    italic: { de: 'Kursiv', en: 'Italic' },
    normal: { de: 'Aufrecht', en: 'Upright' },
  },
  orientation: {
    portrait: { de: 'Hochformat', en: 'Portrait' },
    landscape: { de: 'Querformat', en: 'Landscape' },
  },
  columns: {
    '1': { de: 'Eine', en: 'One' },
    '2': { de: 'Zwei', en: 'Two' },
    '3': { de: 'Drei', en: 'Three' },
  },
  slot_left: SLOT_LABELS,
  slot_center: SLOT_LABELS,
  slot_right: SLOT_LABELS,
  page_style: {
    plain: { de: 'Nur die Zahl (3)', en: 'The number only (3)' },
    dashes: { de: 'Mit Strichen (– 3 –)', en: 'With dashes (– 3 –)' },
    prefix: { de: 'Mit Wort (Seite 3)', en: 'With a word (Page 3)' },
  },
  front_format: NUMBER_FORMAT_LABELS,
  break_before: {
    none: { de: 'Kein Umbruch', en: 'No break' },
    page: { de: 'Neue Seite', en: 'New page' },
    odd: { de: 'Neue rechte Seite (mit Leerseite)', en: 'New right-hand page (with a blank page)' },
  },
  translation_position: {
    below: { de: 'Unter dem Original', en: 'Below the original' },
    side: { de: 'Neben dem Original', en: 'Beside the original' },
  },
  source_position: {
    after: { de: 'Nach dem Zitat', en: 'After the quote' },
    line: { de: 'Eigene Zeile rechts', en: 'Own line, at the right' },
  },
  box_border: {
    none: { de: 'Kein Rahmen', en: 'No border' },
    around: { de: 'Rundum', en: 'All around' },
    ends: { de: 'Oben und unten', en: 'Top and bottom' },
  },
  caption_position: {
    below: { de: 'Unter dem Objekt', en: 'Below' },
    above: { de: 'Über dem Objekt', en: 'Above' },
  },
  caption_separator: {
    colon: { de: 'Doppelpunkt (Abbildung 1: Text)', en: 'Colon (Figure 1: Text)' },
    period: { de: 'Punkt (Abbildung 1. Text)', en: 'Period (Figure 1. Text)' },
    dash: { de: 'Strich (Abbildung 1 – Text)', en: 'Dash (Figure 1 – Text)' },
    space: { de: 'Leerzeichen (Abbildung 1 Text)', en: 'Space (Figure 1 Text)' },
  },
  marker: {
    default: { de: 'Standard (•, ‣, –)', en: 'Standard (•, ‣, –)' },
    bullet: { de: 'Punkt (•)', en: 'Bullet (•)' },
    dash: { de: 'Strich (–)', en: 'Dash (–)' },
    circle: { de: 'Kreis (◦)', en: 'Circle (◦)' },
    square: { de: 'Quadrat (▪)', en: 'Square (▪)' },
  },
  enum_format: {
    arabic_dot: { de: '1. 2. 3.', en: '1. 2. 3.' },
    arabic_paren: { de: '1) 2) 3)', en: '1) 2) 3)' },
    arabic_brackets: { de: '(1) (2) (3)', en: '(1) (2) (3)' },
    letter_paren: { de: 'a) b) c)', en: 'a) b) c)' },
    letter_dot: { de: 'a. b. c.', en: 'a. b. c.' },
    letter_upper_dot: { de: 'A. B. C.', en: 'A. B. C.' },
    roman_dot: { de: 'i. ii. iii.', en: 'i. ii. iii.' },
  },
  number_side: {
    right: { de: 'Rechts', en: 'Right' },
    left: { de: 'Links', en: 'Left' },
  },
  number_separator: {
    point: { de: 'Punkt (1.2)', en: 'Point (1.2)' },
    dash: { de: 'Bindestrich (1-2)', en: 'Hyphen (1-2)' },
    space: { de: 'Leerzeichen (1 2)', en: 'Space (1 2)' },
  },
  number_style: {
    inline: { de: 'Fortlaufend', en: 'Inline' },
    hanging: { de: 'Hängend', en: 'Hanging' },
  },
  border_style: {
    rows: { de: 'Linien zwischen den Zeilen', en: 'Rules between rows' },
    booktabs: { de: 'Wissenschaftlich (3 Linien)', en: 'Booktabs (3 rules)' },
    grid: { de: 'Gitter', en: 'Grid' },
    none: { de: 'Keine', en: 'None' },
  },
  cell_align: {
    left: { de: 'Links', en: 'Left' },
    center: { de: 'Zentriert', en: 'Centered' },
    right: { de: 'Rechts', en: 'Right' },
  },
  leader: {
    dots: { de: 'Punkte', en: 'Dots' },
    none: { de: 'Keine', en: 'None' },
  },
  show_depth: {
    '1': { de: 'Nur Ebene 1', en: 'Level 1 only' },
    '2': { de: 'Bis Ebene 2', en: 'Down to level 2' },
    '3': { de: 'Bis Ebene 3', en: 'Down to level 3' },
    '4': { de: 'Bis Ebene 4', en: 'Down to level 4' },
    '6': { de: 'Alle Ebenen', en: 'All levels' },
  },
  chapter_weight: WEIGHT_LABELS,
  number_format: NUMBER_FORMAT_LABELS,
  number_depth: {
    '0': { de: 'Keine Nummerierung', en: 'No numbering' },
    '1': { de: 'Nur Ebene 1 (Kapitel)', en: 'Level 1 only (chapters)' },
    '2': { de: 'Bis Ebene 2', en: 'Down to level 2' },
    '3': { de: 'Bis Ebene 3', en: 'Down to level 3' },
    '4': { de: 'Bis Ebene 4', en: 'Down to level 4' },
    '5': { de: 'Bis Ebene 5', en: 'Down to level 5' },
    '6': { de: 'Alle Ebenen', en: 'All levels' },
  },
}

const prop = (
  id: string,
  type: PropType,
  de: string,
  en: string,
  values?: readonly string[],
): PropDef => ({
  id,
  type,
  de,
  en,
  ...(values ? { values, valueLabels: VALUE_LABELS[id] } : {}),
})

/** The families Typst brings with it: what a template can use without adding fonts. */
export const EMBEDDED_FONTS: readonly string[] = [
  'Libertinus Serif',
  'New Computer Modern',
  'DejaVu Sans Mono',
]

export const PROPS: Record<string, PropDef> = Object.fromEntries(
  [
    prop('font', 'font', 'Schriftart', 'Typeface'),
    prop('size', 'length', 'Größe', 'Size'),
    prop('weight', 'enum', 'Schnitt', 'Weight', WEIGHTS),
    prop('italic', 'bool', 'Kursiv', 'Italic'),
    prop('letter_spacing', 'length', 'Zeichenabstand', 'Letter spacing'),
    prop('text_case', 'enum', 'Schreibweise', 'Letter case', [
      'normal',
      'upper',
      'smallcaps',
      'lower',
    ]),
    prop('color', 'color', 'Farbe', 'Colour'),
    prop('align', 'enum', 'Ausrichtung', 'Alignment', ALIGNS),
    prop('above', 'length', 'Abstand davor', 'Space above'),
    prop('below', 'length', 'Abstand danach', 'Space below'),
    prop('indent_left', 'length', 'Einzug links', 'Indent left'),
    prop('indent_right', 'length', 'Einzug rechts', 'Indent right'),
    prop('line_height', 'factor', 'Zeilenabstand', 'Line spacing'),
    prop('paragraph_spacing', 'length', 'Abstand zwischen Absätzen', 'Space between paragraphs'),
    prop('first_line_indent', 'length', 'Einzug der ersten Zeile', 'First-line indent'),
    prop('justify', 'bool', 'Blocksatz', 'Justified'),
    prop('hyphenate', 'bool', 'Silbentrennung', 'Hyphenation'),
    prop('keep_with_next', 'bool', 'Mit dem Folgenden zusammenhalten', 'Keep with what follows'),
    prop('break_before', 'enum', 'Umbruch davor', 'Break before', ['none', 'page', 'odd']),
    prop('number_format', 'enum', 'Zahlenformat', 'Number format', [
      'arabic',
      'roman',
      'roman_lower',
      'alpha',
      'alpha_lower',
    ]),
    prop('number_separator', 'enum', 'Trenner der Ebenen', 'Separator of levels', [
      'point',
      'dash',
      'space',
    ]),
    prop('number_prefix', 'text', 'Text vor der Nummer', 'Text before the number'),
    prop('number_suffix', 'text', 'Text nach der Nummer', 'Text after the number'),
    prop('number_gap', 'length', 'Abstand zum Titel', 'Gap to the title'),
    prop('number_style', 'enum', 'Umbruch langer Titel', 'Long titles', ['inline', 'hanging']),
    prop('number_line', 'bool', 'Nummer auf eigener Zeile', 'Number on a line of its own'),
    prop('initial_lines', 'enum', 'Höhe', 'Height', ['none', '2', '3', '4', '5']),
    prop('border_style', 'enum', 'Linien', 'Rules', ['rows', 'booktabs', 'grid', 'none']),
    prop('cell_align', 'enum', 'Ausrichtung der Zellen', 'Cell alignment', [
      'left',
      'center',
      'right',
    ]),
    prop('header_fill', 'color', 'Hintergrund der Kopfzeile', 'Header background'),
    prop('header_bold', 'bool', 'Kopfzeile fett', 'Bold header'),
    prop(
      'stripe_fill',
      'color',
      'Hintergrund jeder zweiten Zeile',
      'Background of every second row',
    ),
    prop('subhead_fill', 'color', 'Hintergrund der Zwischenüberschrift', 'Subheading background'),
    prop('subhead_bold', 'bool', 'Zwischenüberschrift fett', 'Bold subheading'),
    prop('subhead_italic', 'bool', 'Zwischenüberschrift kursiv', 'Italic subheading'),
    prop('footer_fill', 'color', 'Hintergrund der Fußzeile', 'Footer background'),
    prop('footer_bold', 'bool', 'Fußzeile fett', 'Bold footer'),
    prop('padding', 'length', 'Innenabstand', 'Padding'),
    prop('border_top', 'bool', 'Oben', 'Top'),
    prop('border_bottom', 'bool', 'Unten', 'Bottom'),
    prop('border_left', 'bool', 'Links', 'Left'),
    prop('border_right', 'bool', 'Rechts', 'Right'),
    prop('border_color', 'color', 'Farbe', 'Colour'),
    prop('border_thickness', 'length', 'Stärke', 'Thickness'),
    prop('border_gap', 'length', 'Abstand zum Text', 'Distance to the text'),
    prop('show_depth', 'enum', 'Ebenen anzeigen', 'Levels shown', ['1', '2', '3', '4', '6']),
    prop('leader', 'enum', 'Füllzeichen', 'Leader', ['dots', 'none']),
    prop('chapter_weight', 'enum', 'Schnitt der Kapitel', 'Weight of chapters', WEIGHTS),
    prop('title_text', 'text', 'Titel', 'Title'),
    // A list of figures or of tables has a title property of its own, so it does not take the contents'.
    prop('list_title', 'text', 'Titel', 'Title'),
    // The titles of the list of works while it is in parts: of the whole, and of each part.
    prop('whole_title', 'text', 'Titel des Ganzen', 'Title of the whole'),
    prop('unprinted_title', 'text', 'Ungedruckte Quellen', 'Unpublished sources'),
    prop('printed_title', 'text', 'Gedruckte Quellen', 'Published sources'),
    prop('sources_title', 'text', 'Quellen', 'Sources'),
    prop('literature_title', 'text', 'Literatur', 'Literature'),
    prop('marker', 'enum', 'Aufzählungszeichen', 'Bullet', [
      'default',
      'bullet',
      'dash',
      'circle',
      'square',
    ]),
    prop('enum_format', 'enum', 'Nummerierte Listen', 'Numbered lists', [
      'arabic_dot',
      'arabic_paren',
      'arabic_brackets',
      'letter_paren',
      'letter_dot',
      'letter_upper_dot',
      'roman_dot',
    ]),
    prop('caption_gap', 'length', 'Abstand zur Abbildung', 'Distance to the figure'),
    prop('caption_fit', 'bool', 'Auf Bildbreite begrenzen', 'Limit to the width of the figure'),
    prop('label_font', 'font', 'Schriftart', 'Typeface'),
    prop('label_weight', 'enum', 'Schnitt', 'Weight', WEIGHTS),
    prop('label_style', 'enum', 'Schriftstil', 'Style', ['inherit', 'italic', 'normal']),
    prop('label_color', 'color', 'Farbe', 'Colour'),
    prop('frame_width', 'length', 'Rahmenstärke', 'Border width'),
    prop('frame_color', 'color', 'Rahmenfarbe', 'Border colour'),
    prop('frame_radius', 'length', 'Eckenradius', 'Corner radius'),
    prop('frame_distance', 'length', 'Abstand zum Bild', 'Distance to the image'),
    prop('grid_gap', 'length', 'Abstand zwischen den Bildern', 'Gap between the pictures'),
    prop('list_indent', 'length', 'Einzug der Liste', 'Indent of the list'),
    prop('level_indent', 'length', 'Einzug je Ebene', 'Indent per level'),
    prop('marker_gap', 'length', 'Abstand zum Text', 'Distance to the text'),
    prop('marker_font', 'font', 'Schriftart', 'Typeface'),
    prop('marker_weight', 'enum', 'Schnitt', 'Weight', WEIGHTS),
    prop('marker_color', 'color', 'Farbe', 'Colour'),
    prop('item_spacing', 'length', 'Abstand zwischen den Punkten', 'Space between items'),
    prop('note_gap', 'length', 'Abstand zwischen den Fußnoten', 'Space between footnotes'),
    prop('note_indent', 'length', 'Einzug der Fußnoten', 'Indent of footnotes'),
    prop('note_numbering', 'enum', 'Zahlenformat', 'Number format', [
      'arabic',
      'roman_lower',
      'alpha_lower',
      'symbols',
    ]),
    prop('marker_style', 'enum', 'Zeichen im Text', 'Marker in the text', [
      'super',
      'super_paren',
      'normal',
      'sub',
      'brackets',
      'parens',
    ]),
    prop('entry_number', 'enum', 'Nummer in der Fußnote', 'Number in the note', [
      'same',
      'period',
      'plain',
    ]),
    prop('number_color', 'color', 'Farbe der Nummer', 'Colour of the number'),
    prop('separator_color', 'color', 'Linienfarbe', 'Rule colour'),
    prop('separator_style', 'enum', 'Linienart', 'Rule style', [
      'solid',
      'dashed',
      'dotted',
      'none',
    ]),
    prop('divider_mark', 'enum', 'Zeichen', 'Mark', [
      'asterisks',
      'asterism',
      'line',
      'custom',
      'space',
    ]),
    prop('divider_text', 'text', 'Eigenes Zeichen', 'Your own mark'),
    prop('rule_style', 'enum', 'Art der Linie', 'Kind of rule', LINE_STYLES),
    prop('line_above_style', 'enum', 'Art', 'Kind', LINE_STYLES),
    prop('line_below_style', 'enum', 'Art', 'Kind', LINE_STYLES),
    prop('divider_style', 'enum', 'Art', 'Kind', LINE_STYLES),
    prop('number_side', 'enum', 'Nummernstellung', 'Number position', ['right', 'left']),
    prop('radius', 'length', 'Eckenradius', 'Corner radius'),
    prop('box_border', 'enum', 'Rahmen', 'Border', ['none', 'around', 'ends']),
    prop('line_numbers', 'bool', 'Zeilennummern', 'Line numbers'),
    prop('accent', 'color', 'Akzentfarbe', 'Accent colour'),
    prop('accent_secondary', 'color', 'Zweitfarbe', 'Second colour'),
    prop('caption_position', 'enum', 'Stellung', 'Position', ['below', 'above']),
    prop('source_position', 'enum', 'Quelle', 'Source', ['after', 'line']),
    prop('translation_position', 'enum', 'Stellung', 'Position', ['below', 'side']),
    prop('caption_separator', 'enum', 'Zeichen nach der Nummer', 'Mark after the number', [
      'colon',
      'period',
      'dash',
      'space',
    ]),
    prop('supplement_section', 'text', 'Wort für Abschnitte', 'Word for sections'),
    prop('supplement_figure', 'text', 'Wort für Abbildungen', 'Word for figures'),
    prop('supplement_table', 'text', 'Wort für Tabellen', 'Word for tables'),
    prop('supplement_equation', 'text', 'Wort für Gleichungen', 'Word for equations'),
    prop('supplement_listing', 'text', 'Wort für Listings', 'Word for listings'),
    prop('hanging_indent', 'length', 'Einzug ab Zeile 2', 'Hanging indent'),
    prop('entry_spacing', 'length', 'Eintragsabstand', 'Entry spacing'),
    prop('slot_left', 'enum', 'Links', 'Left', SLOTS),
    prop('slot_center', 'enum', 'Mitte', 'Centre', SLOTS),
    prop('slot_right', 'enum', 'Rechts', 'Right', SLOTS),
    prop('mirror', 'bool', 'Auf geraden Seiten spiegeln', 'Mirror on even pages'),
    prop('skip_chapter_start', 'bool', 'Nicht auf Kapitelseiten', 'Not on chapter pages'),
    prop('distance', 'length', 'Abstand zum Textbereich', 'Distance to the text area'),
    prop('divider', 'bool', 'Trennlinie', 'Divider line'),
    prop('divider_color', 'color', 'Farbe', 'Colour'),
    prop('divider_thickness', 'length', 'Stärke', 'Thickness'),
    prop('divider_gap', 'length', 'Abstand zum Text', 'Distance to the text'),
    prop('page_style', 'enum', 'Darstellung', 'Style', ['plain', 'dashes', 'prefix']),
    prop('front_format', 'enum', 'Zahlen im Vorspann', 'Front matter numbers', [
      'arabic',
      'roman',
      'roman_lower',
      'alpha',
      'alpha_lower',
    ]),
    prop('number_depth', 'enum', 'Nummerieren bis', 'Number down to', [
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
    ]),
    prop('line_above', 'bool', 'Linie über der Überschrift', 'Line above the heading'),
    prop('line_above_color', 'color', 'Farbe', 'Colour'),
    prop('line_above_thickness', 'length', 'Stärke', 'Thickness'),
    prop('line_above_width', 'length', 'Länge', 'Length'),
    prop('line_above_distance', 'length', 'Abstand zum Text', 'Distance to the text'),
    prop('line_below', 'bool', 'Linie unter der Überschrift', 'Line below the heading'),
    prop('line_below_color', 'color', 'Farbe', 'Colour'),
    prop('line_below_thickness', 'length', 'Stärke', 'Thickness'),
    prop('line_below_width', 'length', 'Länge', 'Length'),
    prop('line_below_distance', 'length', 'Abstand zum Text', 'Distance to the text'),
    prop('width', 'length', 'Breite', 'Width'),
    prop('inset', 'length', 'Zellabstand', 'Cell padding'),
    prop('rule_width', 'length', 'Linienstärke', 'Rule weight'),
    prop('rule_strong_width', 'length', 'Linienstärke (Kopfzeile)', 'Rule weight (header)'),
    prop('rule_length', 'length', 'Linienlänge', 'Rule length'),
    prop('underline', 'bool', 'Unterstrichen', 'Underlined'),
    prop('fill', 'color', 'Hintergrund', 'Background'),
    prop('margin_top', 'length', 'Rand oben', 'Top margin'),
    prop('margin_bottom', 'length', 'Rand unten', 'Bottom margin'),
    prop(
      'margin_inside',
      'length',
      'Rand innen (links bei Einzelseiten)',
      'Inside margin (left on single pages)',
    ),
    prop(
      'margin_outside',
      'length',
      'Rand außen (rechts bei Einzelseiten)',
      'Outside margin (right on single pages)',
    ),
    prop('placement', 'enum', 'Platzierung', 'Placement', ['bottom', 'margin']),
    prop('margin_width', 'length', 'Breite der Randspalte', 'Width of the margin column'),
    prop(
      'margin_gap',
      'length',
      'Abstand der Randspalte zum Text',
      'Distance of the margin column to the text',
    ),
    prop('facing', 'enum', 'Seitenanordnung', 'Page layout', ['facing', 'single']),
    prop('paper', 'enum', 'Papierformat', 'Paper size', [
      'a3',
      'a4',
      'a5',
      'b5',
      'us-letter',
      'us-legal',
      'custom',
    ]),
    prop('orientation', 'enum', 'Ausrichtung', 'Orientation', ['portrait', 'landscape']),
    prop('math_font', 'enum', 'Mathematikschrift', 'Math font', [
      'new_computer_modern',
      'libertinus',
    ]),
    prop('page_width', 'length', 'Breite', 'Width'),
    prop('page_height', 'length', 'Höhe', 'Height'),
    prop('columns', 'enum', 'Spalten', 'Columns', ['1', '2', '3']),
    prop('column_gap', 'length', 'Spaltenabstand', 'Column gap'),
    prop('span_columns', 'bool', 'Über alle Spalten', 'Across all columns'),
    prop('space_above', 'length', 'Abstand oben', 'Space at the top'),
    prop('space_below', 'length', 'Abstand unten', 'Space at the bottom'),
    prop('zone', 'enum', 'Bereich', 'Zone', ['top', 'middle', 'bottom']),
    prop('date_format', 'enum', 'Form', 'Form', ['numeric', 'long', 'month_year', 'year']),
    prop('author_layout', 'enum', 'Mehrere Autoren', 'Several authors', ['lines', 'row']),
    prop('label_line', 'bool', 'Bezeichnung auf eigener Zeile', 'Label on a line of its own'),
    prop('text_block', 'enum', 'Textblock', 'Text block', ['full', 'left', 'center', 'right']),
    prop('indent', 'length', 'Einzug', 'Indent'),
  ].map((p) => [p.id, p]),
)

export interface ElementDef {
  id: string
  /** Where an unset property comes from: null for the roots. */
  parent: string | null
  group: string
  de: string
  en: string
  props: readonly string[]
  /** What an unset property is before the parent is asked: a value, or `null` for "inherit, else leave it to the compiler". */
  defaults: Readonly<Record<string, string | boolean | null>>
}

export const GROUPS: readonly { id: string; de: string; en: string }[] = [
  { id: 'page', de: 'Seite', en: 'Page' },
  { id: 'title', de: 'Titel', en: 'Title' },
  { id: 'text', de: 'Text', en: 'Text' },
  { id: 'headings', de: 'Überschriften', en: 'Headings' },
  { id: 'lists', de: 'Listen', en: 'Lists' },
  { id: 'quotes', de: 'Zitate', en: 'Quotes' },
  { id: 'references', de: 'Verweise', en: 'References' },
  { id: 'indexes', de: 'Verzeichnisse', en: 'Contents and indexes' },
  { id: 'tables', de: 'Tabellen', en: 'Tables' },
  { id: 'figures', de: 'Abbildungen', en: 'Figures' },
  { id: 'equations', de: 'Formeln', en: 'Equations' },
  { id: 'code', de: 'Code', en: 'Code' },
]

/**
 * Elements the editor shows inside another's entry, below its own properties: the source of an
 * epigraph with the epigraph, a caption with its figure, table or code, code in the text with the
 * code block, the parts of the title page with
 * the title page. They are elements of their own in the style (so a template that sets them keeps
 * working); only the list of entries is shorter. So with the number of a chapter where it stands on
 * a line of its own.
 */
export const SUB_ELEMENTS: Readonly<Record<string, readonly string[]>> = {
  epigraph: ['epigraph_source'],
  figure: ['figure_caption'],
  table: ['table_caption'],
  code: ['code_inline', 'code_caption'],
  terms: ['terms_term'],
  heading_1: ['heading_1_number'],
  title_page: [
    'title_page_image',
    'title_page_head',
    'title_page_title',
    'title_page_subtitle',
    'title_page_mark',
    'title_page_author',
    'title_page_affiliation',
    'title_page_date',
    'title_page_version',
    'title_page_foot',
  ],
  title_head: [
    'title_head_title',
    'title_head_subtitle',
    'title_head_author',
    'title_head_date',
    'title_head_abstract',
  ],
}

/**
 * A part that is there only while its element turns it on: the number of a chapter has a look of
 * its own only where it stands on a line of its own.
 */
export const PART_SWITCH: Readonly<Record<string, string>> = { heading_1_number: 'number_line' }

const hasFrame = (v: Readonly<Record<string, unknown>>): boolean =>
  typeof v['frame_width'] === 'string' && !/^0*\.?0*[a-z%]*$/.test(v['frame_width'])

/** Whether an element is a heading: only a level of heading says what breaks before it. */
const isHeading = (v: Readonly<Record<string, unknown>>): boolean => 'break_before' in v

const hasBorder = (v: Readonly<Record<string, unknown>>): boolean =>
  ['border_top', 'border_bottom', 'border_left', 'border_right'].some((side) => v[side] === true) ||
  v['box_border'] === 'around' ||
  v['box_border'] === 'ends'

/**
 * Properties shown only when the other values of their element allow them: the width and height of
 * a page only for a custom size, the orientation only for a named one (a custom size has its own).
 */
const SHOWN_WHEN: Readonly<Record<string, (values: Readonly<Record<string, unknown>>) => boolean>> =
  {
    page_width: (v) => v['paper'] === 'custom',
    page_height: (v) => v['paper'] === 'custom',
    orientation: (v) => v['paper'] !== 'custom',
    // The rule above the footnotes: none with the notes in the margin, and no look without a rule.
    // The notes in the margin: how wide their column is and how far from the text, only there.
    margin_width: (v) => v['placement'] === 'margin',
    margin_gap: (v) => v['placement'] === 'margin',
    // The indent before a note's number is of the notes at the foot; a note in the margin has none.
    note_indent: (v) => v['placement'] !== 'margin',
    // The gap between columns only when there is more than one; that of a translation only beside
    // its original, and its distance to the original only under it.
    column_gap: (v) => v['columns'] !== '1' && v['translation_position'] !== 'below',
    above: (v) => v['translation_position'] !== 'side',
    separator_style: (v) => v['placement'] !== 'margin',
    rule_width: (v) =>
      v['placement'] !== 'margin' &&
      v['separator_style'] !== 'none' &&
      (v['divider_mark'] === undefined || v['divider_mark'] === 'line'),
    rule_length: (v) => v['placement'] !== 'margin' && v['separator_style'] !== 'none',
    separator_color: (v) => v['placement'] !== 'margin' && v['separator_style'] !== 'none',
    // A divider's rule: its length, kind and weight only when it is drawn as a rule; the mark of
    // one's own only when that is what is drawn.
    width: (v) => v['divider_mark'] === undefined || v['divider_mark'] === 'line',
    rule_style: (v) => v['divider_mark'] === 'line',
    divider_text: (v) => v['divider_mark'] === 'custom',
    // The border of an image: the rest only once it has a width.
    frame_color: hasFrame,
    frame_radius: hasFrame,
    frame_distance: hasFrame,
    // The look of the lines of a block quote: only with a line on at least one side. So with the
    // border of a code block: only once it has one. Lines above and below a box have no corners.
    radius: (v) => v['box_border'] !== 'ends',
    border_color: hasBorder,
    border_thickness: hasBorder,
    border_gap: hasBorder,
    // The padding of a heading is that of its ground: there is none to pad without one.
    padding: (v) => !isHeading(v) || (v['fill'] ?? null) !== null,
  }

/** The values of the divider line of a header or a footer, set apart from the switch that is on the page. */
const DIVIDER_LABELS = {
  divider_style: { de: 'Art der Linie', en: 'Kind of line' },
  divider_color: { de: 'Farbe der Linie', en: 'Colour of the line' },
  divider_thickness: { de: 'Stärke der Linie', en: 'Weight of the line' },
  divider_gap: { de: 'Abstand der Linie zum Text', en: 'Distance of the line to the text' },
}

/** What a property is called where its usual name would say the wrong thing. */
const LABELS_FOR: Readonly<Record<string, Readonly<Record<string, { de: string; en: string }>>>> = {
  body: {
    justify: { de: 'Satzart', en: 'Line setting' },
  },
  quote: {
    padding: { de: 'Innenabstand ohne Linie', en: 'Padding without a line' },
  },
  list: {
    marker_gap: { de: 'Abstand des Zeichens zum Text', en: 'Distance of the bullet to the text' },
  },
  initial: {
    marker_gap: { de: 'Abstand zum Text', en: 'Distance to the text' },
  },
  heading_1_number: {
    below: { de: 'Abstand zum Titel', en: 'Distance to the title' },
  },
  title_page_title: {
    line_above: { de: 'Linie über dem Titel', en: 'Line above the title' },
    line_below: { de: 'Linie unter dem Titel', en: 'Line below the title' },
  },
  title_page_mark: {
    width: { de: 'Länge der Linie', en: 'Length of the rule' },
    rule_width: { de: 'Stärke der Linie', en: 'Weight of the rule' },
  },
  title_head: {
    above: { de: 'Abstand oben', en: 'Space at the top' },
    below: { de: 'Abstand zum Text', en: 'Distance to the text' },
  },
  title_head_abstract: {
    title_text: { de: 'Bezeichnung', en: 'Label' },
    label_weight: { de: 'Schnitt der Bezeichnung', en: 'Weight of the label' },
    label_style: { de: 'Schriftstil der Bezeichnung', en: 'Style of the label' },
  },
  terms: {
    item_spacing: { de: 'Abstand zwischen den Begriffen', en: 'Space between items' },
    padding: { de: 'Innenabstand ohne Linie', en: 'Padding without a line' },
  },
  header: DIVIDER_LABELS,
  footer: DIVIDER_LABELS,
  divider: {
    width: { de: 'Länge der Linie', en: 'Length of the rule' },
    rule_width: { de: 'Stärke der Linie', en: 'Weight of the rule' },
  },
  translation: {
    above: { de: 'Abstand zum Original', en: 'Distance to the original' },
    column_gap: { de: 'Abstand zwischen den Spalten', en: 'Gap between the columns' },
  },
  table_caption: {
    caption_gap: { de: 'Abstand zur Tabelle', en: 'Distance to the table' },
    caption_fit: { de: 'Auf Tabellenbreite begrenzen', en: 'Limit to the width of the table' },
  },
  code_caption: {
    caption_gap: { de: 'Abstand zum Code', en: 'Distance to the code' },
  },
}

/**
 * What the PDF prints where a word or a title is left unset: the document language's own (Typst's
 * words for a cross-reference, the engine's titles). The editor shows it in the empty field.
 */
const DEFAULT_WORDS: Readonly<
  Record<string, Readonly<Record<string, { de: string; en: string }>>>
> = {
  contents: { title_text: { de: 'Inhaltsverzeichnis', en: 'Contents' } },
  bibliography: {
    title_text: { de: 'Literaturverzeichnis', en: 'Bibliography' },
    whole_title: { de: 'Quellen- und Literaturverzeichnis', en: 'Sources and Bibliography' },
    unprinted_title: { de: 'Ungedruckte Quellen', en: 'Unpublished Sources' },
    printed_title: { de: 'Gedruckte Quellen', en: 'Published Sources' },
    sources_title: { de: 'Quellen', en: 'Sources' },
    literature_title: { de: 'Literatur', en: 'Literature' },
  },
  list_of_figures: { list_title: { de: 'Abbildungsverzeichnis', en: 'List of figures' } },
  list_of_tables: { list_title: { de: 'Tabellenverzeichnis', en: 'List of tables' } },
  list_of_listings: { list_title: { de: 'Listingverzeichnis', en: 'List of listings' } },
  list_of_short_forms: { list_title: { de: 'Siglenverzeichnis', en: 'List of short forms' } },
  title_head_abstract: { title_text: { de: 'Abstract', en: 'Abstract' } },
}

/** The word printed for an unset word or title, in a document language (`de`, `en-GB`, …); null when there is none. */
export const defaultWord = (element: string, prop: string, language: string): string | null => {
  const supplement = SUPPLEMENT_KINDS[prop]
  if (element === 'references' && supplement) return supplementsFor(language)[supplement]
  const words = DEFAULT_WORDS[element]?.[prop]
  return words ? (language.toLowerCase().startsWith('de') ? words.de : words.en) : null
}

/** The word of a cross-reference each property sets, as the references name their kinds. */
const SUPPLEMENT_KINDS: Readonly<Record<string, 'sec' | 'fig' | 'tbl' | 'eq' | 'lst'>> = {
  supplement_section: 'sec',
  supplement_figure: 'fig',
  supplement_table: 'tbl',
  supplement_equation: 'eq',
  supplement_listing: 'lst',
}

/** The name of a property in the editor, for one element. */
export const propLabel = (element: string, def: PropDef, lang: 'de' | 'en'): string =>
  LABELS_FOR[element]?.[def.id]?.[lang] ?? def[lang]

/** Whether a property is shown, given the values its element has (its own and inherited). */
export const isShown = (prop: string, values: Readonly<Record<string, unknown>>): boolean =>
  SHOWN_WHEN[prop]?.(values) ?? true

/** The elements that have an entry of their own after the groups of the editor's list: the colours. */
export const SETUP_ELEMENTS: readonly string[] = ['palette']

const SUB_IDS = new Set(Object.values(SUB_ELEMENTS).flat())
/** The elements that have an entry of their own in the editor's list. */
export const isListed = (id: string): boolean => !SUB_IDS.has(id) && !SETUP_ELEMENTS.includes(id)

const el = (
  id: string,
  parent: string | null,
  group: string,
  de: string,
  en: string,
  props: readonly string[],
  defaults: ElementDef['defaults'] = {},
): ElementDef => ({ id, parent, group, de, en, props, defaults })

const TEXT = ['font', 'size', 'weight', 'italic', 'color'] as const

/** What a caption (of a figure, a table, a listing) has beyond its text. */
const CAPTION_LOOK = [
  'caption_gap',
  'caption_fit',
  'label_font',
  'label_weight',
  'label_style',
  'label_color',
] as const

/**
 * A decorative line: a switch and the properties of the line, drawn a `distance` from the text and
 * as long as `width` says. The space above and below the heading (`above`, `below`) is counted from
 * the outer side of the line. The editor shows each as a card of its own.
 */
export interface LineSection {
  toggle: string
  fields: readonly string[]
}
const lineSection = (toggle: string, fields: readonly string[]): LineSection => ({
  toggle,
  fields: fields.map((field) => `${toggle}_${field}`),
})
/** The lines above and below a heading. */
const HEADING_LINES: readonly LineSection[] = ['above', 'below'].map((side) =>
  lineSection(`line_${side}`, ['style', 'color', 'thickness', 'width', 'distance']),
)
/** The divider between a header or footer and the text. */
const DIVIDER = lineSection('divider', ['style', 'color', 'thickness', 'gap'])
export const LINE_SECTIONS: readonly LineSection[] = [...HEADING_LINES, DIVIDER]
const idsOf = (sections: readonly LineSection[]): string[] =>
  sections.flatMap((section) => [section.toggle, ...section.fields])
const LINE_PROPS = idsOf(HEADING_LINES)
/** The lines around a block quote: a switch for each side, and one look for all of them. */
const BORDER_PROPS = [
  'border_top',
  'border_bottom',
  'border_left',
  'border_right',
  'border_color',
  'border_thickness',
  'border_gap',
]
const DIVIDER_PROPS = idsOf([DIVIDER])
/** The lines around the box of the title page: the sides and one look, at the box's own edge. */
const TITLE_BORDER_PROPS = BORDER_PROPS.filter((id) => id !== 'border_gap')
/** The type and the alignment of a part of the title page. */
const TITLE_PART = [
  'font',
  'size',
  'weight',
  'italic',
  'text_case',
  'letter_spacing',
  'color',
  'align',
] as const

/**
 * How the editor groups the properties of an element: the type, the arrangement, numbering and
 * breaks. A property in none of them goes to a last group, and the lines of a heading are their own.
 */
export const PROP_SECTIONS: readonly {
  id: string
  de: string
  en: string
  props: readonly string[]
  /** The elements this section is for; absent: every element with one of its properties. */
  only?: readonly string[]
}[] = [
  {
    id: 'divider',
    de: 'Trenner',
    en: 'Divider',
    props: [
      'divider_mark',
      'divider_text',
      'align',
      'width',
      'rule_style',
      'rule_width',
      'above',
      'below',
    ],
    only: ['divider', 'title_page_mark'],
  },
  {
    id: 'date',
    de: 'Datum',
    en: 'Date',
    props: ['date_format'],
    only: ['title_page_date', 'title_head_date'],
  },
  {
    id: 'authors',
    de: 'Autoren',
    en: 'Authors',
    props: ['author_layout'],
    only: ['title_page_author', 'title_head_author'],
  },
  {
    id: 'abstract_label',
    de: 'Bezeichnung',
    en: 'Label',
    props: ['title_text', 'label_line', 'label_weight', 'label_style'],
    only: ['title_head_abstract'],
  },
  {
    id: 'bib_parts',
    de: 'Quellen und Literatur',
    en: 'Sources and literature',
    props: ['whole_title', 'unprinted_title', 'printed_title', 'sources_title', 'literature_title'],
    only: ['bibliography'],
  },
  {
    id: 'initial',
    de: 'Initiale',
    en: 'Initial',
    props: ['initial_lines', 'marker_gap'],
    only: ['initial'],
  },
  {
    id: 'terms',
    de: 'Einzug und Abstand',
    en: 'Indent and spacing',
    props: ['list_indent', 'hanging_indent', 'item_spacing', 'above', 'below'],
    only: ['terms'],
  },
  {
    id: 'title_box',
    de: 'Fläche',
    en: 'Box',
    props: ['margin_top', 'margin_bottom', 'margin_inside', 'margin_outside', 'fill', 'padding'],
    only: ['title_page'],
  },
  {
    id: 'title_text',
    de: 'Text',
    en: 'Text',
    props: ['text_block', 'space_above', 'space_below'],
    only: ['title_page'],
  },
  {
    id: 'type',
    de: 'Schrift',
    en: 'Type',
    props: [
      'font',
      'math_font',
      'size',
      'line_height',
      'weight',
      'italic',
      'underline',
      'text_case',
      'letter_spacing',
      'color',
    ],
  },
  {
    id: 'translation',
    de: 'Zum Original',
    en: 'Next to the original',
    props: ['translation_position', 'above', 'column_gap'],
    only: ['translation'],
  },
  {
    id: 'arrangement',
    de: 'Anordnung',
    en: 'Arrangement',
    props: [
      'zone',
      'align',
      'justify',
      'hyphenate',
      'above',
      'below',
      'space_above',
      'indent_left',
      'indent_right',
      'first_line_indent',
      'line_height',
      'paragraph_spacing',
      'width',
      'source_position',
      'break_before',
      'keep_with_next',
    ],
  },
  {
    id: 'numbering',
    de: 'Nummerierung',
    en: 'Numbering',
    props: [
      'number_depth',
      'number_format',
      'number_separator',
      'number_prefix',
      'number_suffix',
      'number_gap',
      'number_style',
      'number_line',
      'page_style',
      'front_format',
    ],
  },
  {
    id: 'running',
    de: 'Inhalt',
    en: 'Content',
    props: ['slot_left', 'slot_center', 'slot_right', 'mirror', 'skip_chapter_start', 'distance'],
  },
  {
    id: 'marker',
    de: 'Zeichen und Nummern',
    en: 'Bullets and numbers',
    props: ['marker_font', 'marker_weight', 'marker_color'],
  },
  { id: 'box', de: 'Fläche', en: 'Box', props: ['fill', 'padding', 'radius'] },
  {
    id: 'box_border',
    de: 'Rahmen',
    en: 'Border',
    props: ['box_border', 'border_thickness', 'border_color'],
    only: ['code'],
  },
  { id: 'code_lines', de: 'Zeilen', en: 'Lines', props: ['line_numbers'] },
  {
    id: 'frame',
    de: 'Rahmen',
    en: 'Border',
    props: ['frame_width', 'frame_color', 'frame_radius', 'frame_distance'],
  },
  { id: 'grid', de: 'Bildraster', en: 'Image grid', props: ['grid_gap'] },
  { id: 'border', de: 'Linien', en: 'Lines', props: BORDER_PROPS },
  {
    id: 'words',
    de: 'Wörter',
    en: 'Words',
    props: [
      'supplement_section',
      'supplement_figure',
      'supplement_table',
      'supplement_equation',
      'supplement_listing',
    ],
  },
  {
    id: 'list',
    de: 'Listen',
    en: 'Lists',
    props: ['marker', 'enum_format', 'list_indent', 'level_indent', 'marker_gap', 'item_spacing'],
  },
  {
    id: 'placement',
    de: 'Platzierung',
    en: 'Placement',
    props: ['placement', 'margin_width', 'margin_gap'],
  },
  {
    id: 'note_number',
    de: 'Nummer',
    en: 'Number',
    props: ['note_numbering', 'marker_style', 'entry_number', 'number_color'],
    only: ['footnote'],
  },
  {
    id: 'separator',
    de: 'Trennlinie',
    en: 'Separator line',
    props: ['separator_style', 'rule_width', 'rule_length', 'separator_color'],
    only: ['footnote'],
  },
  { id: 'notes', de: 'Abstände', en: 'Spacing', props: ['note_gap', 'note_indent'] },
  { id: 'equation', de: 'Nummer', en: 'Number', props: ['number_side', 'number_color'] },
  {
    id: 'caption',
    de: 'Aufbau',
    en: 'Layout',
    props: ['caption_position', 'caption_separator', 'caption_gap', 'caption_fit'],
  },
  {
    id: 'label',
    de: 'Bezeichnung und Nummer',
    en: 'Label and number',
    props: ['label_font', 'label_weight', 'label_style', 'label_color'],
  },
  {
    id: 'table',
    de: 'Linien und Zellen',
    en: 'Rules and cells',
    props: ['border_style', 'rule_width', 'rule_strong_width', 'inset', 'cell_align'],
  },
  {
    id: 'tablehead',
    de: 'Kopfzeile und Streifen',
    en: 'Header and stripes',
    props: ['header_fill', 'header_bold', 'stripe_fill'],
  },
  {
    id: 'tableparts',
    de: 'Zwischenüberschrift und Fußzeile',
    en: 'Subheading and footer',
    props: ['subhead_fill', 'subhead_bold', 'subhead_italic', 'footer_fill', 'footer_bold'],
  },
  {
    id: 'toc',
    de: 'Verzeichnis',
    en: 'List',
    props: [
      'title_text',
      'list_title',
      'show_depth',
      'indent',
      'leader',
      'chapter_weight',
      'hanging_indent',
      'entry_spacing',
    ],
  },
  {
    id: 'margins',
    de: 'Ränder',
    en: 'Margins',
    props: ['margin_top', 'margin_bottom', 'margin_inside', 'margin_outside'],
  },
  {
    id: 'columns',
    de: 'Spalten',
    en: 'Columns',
    props: ['columns', 'column_gap', 'span_columns'],
  },
]

/**
 * The values of the page that are the document's, not the template's: the paper and whether pages
 * face each other. A template's style says which paper it was drawn for, and the document's setup
 * may name another (`page.ts`); the editor of a template does not offer them.
 */
export const DOCUMENT_PAGE_PROPS: readonly string[] = [
  'paper',
  'orientation',
  'page_width',
  'page_height',
  'facing',
]

export const ELEMENTS: readonly ElementDef[] = [
  el(
    'page',
    null,
    'page',
    'Papier und Ränder',
    'Paper and Margins',
    [
      'paper',
      'orientation',
      'page_width',
      'page_height',
      'facing',
      'margin_top',
      'margin_bottom',
      'margin_inside',
      'margin_outside',
      'columns',
      'column_gap',
    ],
    {
      paper: 'a4',
      orientation: 'portrait',
      page_width: '21cm',
      page_height: '29.7cm',
      facing: 'facing',
      columns: '1',
      column_gap: '1cm',
      margin_top: '2.5cm',
      margin_bottom: '2.5cm',
      margin_inside: '3cm',
      margin_outside: '2.5cm',
    },
  ),
  el(
    'body',
    null,
    'text',
    'Fließtext',
    'Body text',
    [...TEXT, 'justify', 'hyphenate', 'paragraph_spacing', 'first_line_indent'],
    {
      font: 'Libertinus Serif',
      size: '11pt',
      weight: 'regular',
      italic: false,
      color: '#000000',
      justify: true,
      hyphenate: true,
      paragraph_spacing: '0.9em',
      first_line_indent: null,
    },
  ),
  // The first letter of a chapter's text, sunk over some lines of it: in the type of the text unless
  // it has its own.
  el(
    'initial',
    'body',
    'text',
    'Initiale am Kapitelanfang',
    'Initial at the start of a chapter',
    ['initial_lines', 'font', 'weight', 'italic', 'color', 'marker_gap'],
    { initial_lines: 'none', marker_gap: '0.12em' },
  ),
  el(
    'list',
    'body',
    'lists',
    'Aufzählungen',
    'Bullets and numbers',
    [
      'color',
      'above',
      'below',
      'list_indent',
      'level_indent',
      'marker',
      'enum_format',
      'marker_gap',
      'item_spacing',
      'marker_font',
      'marker_weight',
      'marker_color',
    ],
    { marker: 'default', enum_format: 'arabic_dot' },
  ),
  // A term list is set as the lists are where it says nothing of its own (their colour, the space
  // around and between the items, the indent of the list); the rows after an item's first are
  // indented by Typst's own two ems. Like a block quote it can be a box: a background, padding, and
  // a line on any side.
  el(
    'terms',
    'list',
    'lists',
    'Begriffsliste',
    'Term list',
    [
      ...TEXT,
      'list_indent',
      'hanging_indent',
      'item_spacing',
      'above',
      'below',
      'fill',
      'padding',
      ...BORDER_PROPS,
    ],
    {
      hanging_indent: '2em',
      padding: '0em',
      border_top: false,
      border_bottom: false,
      border_left: false,
      border_right: false,
      border_color: '#000000',
      border_thickness: '0.5pt',
      border_gap: '0.8em',
    },
  ),
  // The term of an item, in the type of its list: bold unless the template says otherwise. Its size
  // is a part of the list's, so it has one of its own to start from.
  el('terms_term', 'terms', 'lists', 'Begriff', 'Term', [...TEXT], { weight: 'bold', size: '1em' }),
  ...(['header', 'footer'] as const).map((id) =>
    el(
      id,
      'body',
      'page',
      id === 'header' ? 'Kopfzeile' : 'Fußzeile',
      id === 'header' ? 'Header' : 'Footer',
      [
        ...TEXT,
        'text_case',
        'letter_spacing',
        'slot_left',
        'slot_center',
        'slot_right',
        'mirror',
        'skip_chapter_start',
        'distance',
        ...DIVIDER_PROPS,
      ],
      {
        size: '1em',
        slot_left: 'none',
        slot_center: id === 'footer' ? 'page' : 'none',
        slot_right: 'none',
        mirror: false,
        skip_chapter_start: false,
        distance: '30%',
        divider: false,
        divider_style: 'single',
        divider_color: '#000000',
        divider_thickness: '0.5pt',
        divider_gap: '0.4em',
      },
    ),
  ),
  el(
    'page_number',
    null,
    'page',
    'Seitenzahl',
    'Page number',
    ['page_style', 'number_format', 'front_format'],
    { page_style: 'plain', number_format: 'arabic', front_format: 'roman_lower' },
  ),
  el(
    'heading',
    'body',
    'headings',
    'Alle Überschriften',
    'All headings',
    [
      'font',
      'weight',
      'italic',
      'text_case',
      'letter_spacing',
      'color',
      'align',
      'line_height',
      'keep_with_next',
      'number_depth',
      'number_format',
      'number_separator',
      'number_prefix',
      'number_suffix',
      'number_gap',
      'number_style',
      ...LINE_PROPS,
    ],
    {
      weight: 'bold',
      text_case: 'normal',
      align: 'left',
      keep_with_next: true,
      number_depth: '6',
      number_format: 'arabic',
      number_separator: 'point',
      number_gap: '0.6em',
      number_style: 'inline',
      line_above: false,
      line_above_style: 'single',
      line_above_color: '#000000',
      line_above_thickness: '0.5pt',
      line_above_width: '100%',
      line_above_distance: '0.4em',
      line_below: false,
      line_below_style: 'single',
      line_below_color: '#000000',
      line_below_thickness: '0.5pt',
      line_below_width: '100%',
      line_below_distance: '0.4em',
    },
  ),
  ...[1, 2, 3, 4].map((n) =>
    el(
      `heading_${n}`,
      'heading',
      'headings',
      n === 1 ? 'Überschrift 1 (Kapitel)' : `Überschrift ${n}`,
      n === 1 ? 'Heading 1 (chapter)' : `Heading ${n}`,
      [
        'size',
        'weight',
        'italic',
        'text_case',
        'letter_spacing',
        'color',
        'align',
        'above',
        'below',
        'break_before',
        'number_format',
        'number_prefix',
        'number_suffix',
        // Only a chapter's number can stand on a line of its own.
        ...(n === 1 ? ['number_line'] : []),
        'fill',
        'padding',
        ...LINE_PROPS,
      ],
      {
        size: ['1.9em', '1.4em', '1.15em', '1em'][n - 1]!,
        above: ['0em', '1.8em', '1.4em', '1.1em'][n - 1]!,
        below: ['1.4em', '0.9em', '0.7em', '0.6em'][n - 1]!,
        break_before: n === 1 ? 'page' : 'none',
        padding: '0.4em',
        ...(n === 1 ? { number_line: false } : {}),
      },
    ),
  ),
  // The number of a chapter where it stands on a line of its own, over the title ("Kapitel I"): in
  // the type of the chapter's heading unless it has its own, its size a part of the heading's.
  el(
    'heading_1_number',
    'heading_1',
    'headings',
    'Kapitelnummer',
    'Chapter number',
    ['font', 'size', 'weight', 'italic', 'text_case', 'letter_spacing', 'color', 'below'],
    { size: '1em', below: '0.6em' },
  ),
  // A quote in the text: what it leaves unset is the text around it (it may stand in a footnote or a
  // heading), so it has no parent.
  el('quote_inline', null, 'quotes', 'Zitat im Text', 'Quote in the text', [...TEXT]),
  el(
    'quote',
    'body',
    'quotes',
    'Blockzitat',
    'Block quote',
    [
      ...TEXT,
      'line_height',
      'indent_left',
      'indent_right',
      'above',
      'below',
      'fill',
      'padding',
      ...BORDER_PROPS,
      'source_position',
    ],
    {
      size: '0.95em',
      source_position: 'after',
      indent_left: '1.2em',
      indent_right: '1.2em',
      above: '1em',
      below: '1em',
      padding: '0em',
      border_top: false,
      border_bottom: false,
      border_left: false,
      border_right: false,
      border_color: '#000000',
      border_thickness: '2pt',
      border_gap: '0.8em',
    },
  ),
  // The translation of a block quote (a block quote labelled `<translation>` right behind it): under
  // its original or beside it, in the original's look unless it has its own.
  el(
    'translation',
    'quote',
    'quotes',
    'Übersetzung',
    'Translation',
    [...TEXT, 'line_height', 'translation_position', 'above', 'column_gap'],
    { translation_position: 'below', above: '0.75em', column_gap: '1.5em' },
  ),
  el(
    'epigraph',
    'quote',
    'quotes',
    'Epigraph',
    'Epigraph',
    [...TEXT, 'line_height', 'width', 'above', 'below'],
    {
      italic: true,
      width: '60%',
      above: '1.5em',
      below: '2em',
    },
  ),
  el(
    'epigraph_source',
    'epigraph',
    'quotes',
    'Quelle des Epigraphs',
    'Epigraph source',
    [...TEXT, 'above'],
    { size: '1em', italic: false, above: '0.5em' },
  ),
  // A break in the text between two passages (`#divider()`): three asterisks, an asterism, a short
  // rule (one line or two), a mark of the template's own (an ornament, a few signs), or space only,
  // with space above and below.
  el(
    'divider',
    'body',
    'text',
    'Trenner',
    'Divider',
    [
      'divider_mark',
      'divider_text',
      'font',
      'size',
      'color',
      'align',
      'width',
      'rule_style',
      'rule_width',
      'above',
      'below',
    ],
    {
      divider_mark: 'asterisks',
      divider_text: '❦',
      rule_style: 'single',
      align: 'center',
      width: '25%',
      rule_width: '0.5pt',
      above: '1.4em',
      below: '1.4em',
    },
  ),
  el(
    'figure',
    null,
    'figures',
    'Abbildung',
    'Figure',
    [
      'above',
      'below',
      'span_columns',
      'align',
      'frame_width',
      'frame_color',
      'frame_radius',
      'frame_distance',
      'grid_gap',
    ],
    {
      align: 'center',
      grid_gap: '1em',
      frame_color: '#000000',
      span_columns: false,
      above: '0.8em',
      below: '0.8em',
    },
  ),
  el(
    'figure_caption',
    'body',
    'figures',
    'Beschriftung der Abbildung',
    'Figure caption',
    [...TEXT, 'line_height', 'caption_position', 'caption_separator', 'align', ...CAPTION_LOOK],
    {
      caption_fit: false,
      label_style: 'inherit',
      size: '0.92em',
      caption_position: 'below',
      caption_separator: 'colon',
    },
  ),
  el(
    'table',
    'body',
    'tables',
    'Tabelle',
    'Table',
    [
      ...TEXT,
      'line_height',
      'above',
      'below',
      'border_style',
      'inset',
      'rule_width',
      'rule_strong_width',
      'cell_align',
      'header_fill',
      'header_bold',
      'stripe_fill',
      'subhead_fill',
      'subhead_bold',
      'subhead_italic',
      'footer_fill',
      'footer_bold',
    ],
    {
      size: '1em',
      border_style: 'rows',
      header_bold: false,
      subhead_bold: false,
      subhead_italic: true,
      footer_bold: false,
      inset: '0.5em',
      rule_width: '0.5pt',
      rule_strong_width: '0.9pt',
    },
  ),
  el(
    'table_caption',
    'figure_caption',
    'tables',
    'Beschriftung der Tabelle',
    'Table caption',
    [...TEXT, 'line_height', 'caption_position', 'caption_separator', 'align', ...CAPTION_LOOK],
    { caption_fit: false },
  ),
  // What a cross-reference looks like (a reference to a heading, a figure, a table, a formula); what
  // it leaves unset is the text around it, so it has no parent.
  el(
    'references',
    null,
    'references',
    'Querverweise',
    'References',
    [
      'color',
      'weight',
      'italic',
      'fill',
      'underline',
      'supplement_section',
      'supplement_figure',
      'supplement_table',
      'supplement_equation',
      'supplement_listing',
    ],
    { underline: false },
  ),
  // What an in-text citation looks like (the citation style says what it says); what it leaves unset
  // is the text around it, so it has no parent.
  el(
    'citations',
    null,
    'references',
    'Belege',
    'Citations',
    ['color', 'weight', 'italic', 'fill', 'underline'],
    { underline: false },
  ),
  el(
    'footnote',
    'body',
    'references',
    'Fußnote',
    'Footnote',
    [
      ...TEXT,
      'line_height',
      'placement',
      'margin_width',
      'margin_gap',
      'note_gap',
      'note_indent',
      'note_numbering',
      'marker_style',
      'entry_number',
      'number_color',
      'separator_style',
      'rule_width',
      'rule_length',
      'separator_color',
    ],
    {
      placement: 'bottom',
      note_numbering: 'arabic',
      marker_style: 'super',
      entry_number: 'same',
      number_color: null,
      separator_style: 'solid',
      separator_color: '#000000',
      margin_width: '4.5cm',
      margin_gap: '0.7cm',
      size: '0.86em',
      rule_width: '0.4pt',
      rule_length: '30%',
    },
  ),
  el(
    'contents',
    'body',
    'indexes',
    'Inhaltsverzeichnis',
    'Contents',
    [...TEXT, 'indent', 'show_depth', 'leader', 'chapter_weight', 'title_text'],
    {
      show_depth: '6',
      leader: 'dots',
      size: '1em',
      indent: '1.2em',
    },
  ),
  // The lists of figures, of tables and of listings look as the contents do, except for their own title.
  ...(
    [
      ['list_of_figures', 'Abbildungsverzeichnis', 'List of figures'],
      ['list_of_tables', 'Tabellenverzeichnis', 'List of tables'],
      ['list_of_listings', 'Listingverzeichnis', 'List of listings'],
    ] as const
  ).map(([id, de, en]) => el(id, 'contents', 'indexes', de, en, [...TEXT, 'list_title', 'leader'])),
  el(
    'bibliography',
    'body',
    'indexes',
    'Literaturverzeichnis',
    'Bibliography',
    [
      ...TEXT,
      'line_height',
      'title_text',
      'hanging_indent',
      'entry_spacing',
      'whole_title',
      'unprinted_title',
      'printed_title',
      'sources_title',
      'literature_title',
    ],
    { size: '1em' },
  ),
  // The works that are cited by a short form ("Hdt.", "KrV"), each with what it stands for. It
  // looks as the list of works does, except for its own title.
  el('list_of_short_forms', 'bibliography', 'indexes', 'Siglenverzeichnis', 'List of short forms', [
    ...TEXT,
    'line_height',
    'list_title',
    'entry_spacing',
  ]),
  el(
    'code',
    'body',
    'code',
    'Code',
    'Code',
    [
      'font',
      'size',
      'color',
      'fill',
      'padding',
      'radius',
      'box_border',
      'border_thickness',
      'border_color',
      'line_numbers',
    ],
    {
      font: 'DejaVu Sans Mono',
      size: '0.9em',
      padding: '0em',
      radius: '0pt',
      box_border: 'none',
      border_thickness: '0.5pt',
      border_color: '#000000',
      line_numbers: false,
    },
  ),
  // Code in the text is in the font and the size of the code block, and has a colour and a ground of
  // its own. It has no parent: unset, its colour is the code block's (the engine leaves it), and it
  // has no ground, whatever the box of a code block has.
  el('code_inline', null, 'code', 'Code im Text', 'Code in the text', ['color', 'fill']),
  // The caption of a listing (a code block with a caption). Its code is as wide as the text, so
  // there is no width to limit the caption to.
  el('code_caption', 'figure_caption', 'code', 'Beschriftung des Listings', 'Listing caption', [
    ...TEXT,
    'line_height',
    'caption_position',
    'caption_separator',
    'align',
    ...CAPTION_LOOK.filter((id) => id !== 'caption_fit'),
  ]),
  el('palette', null, 'page', 'Farben', 'Colours', ['accent', 'accent_secondary'], {
    accent: '#1a56b0',
    accent_secondary: '#666666',
  }),
  el(
    'equation',
    'body',
    'equations',
    'Formeln',
    'Equations',
    ['math_font', 'size', 'color', 'above', 'below', 'number_side', 'number_color'],
    {
      math_font: 'new_computer_modern',
      size: '1em',
      // Unset: the text's colour, and Typst's own space around a formula on lines of its own.
      color: null,
      above: null,
      below: null,
      number_side: 'right',
      number_color: null,
    },
  ),
  el(
    'link',
    null,
    'references',
    'Links',
    'Links',
    ['color', 'weight', 'italic', 'fill', 'underline'],
    { underline: false },
  ),
  el('highlight', null, 'text', 'Markierung', 'Highlight', ['fill'], { fill: '#fff2a8' }),
  // The title page: everything on it stands in one box, which is the text area unless it says how
  // far it is from the page's edges (unset, a distance is the page's margin), and which can have a
  // ground and a line on any side. The box has a top, a middle and a bottom, and each part says
  // where it stands. The text is as wide as the box, or as wide as its longest line and then
  // stands at the left, in the middle or at the right of the box.
  el(
    'title_page',
    'page',
    'title',
    'Titelseite',
    'Title page',
    [
      'margin_top',
      'margin_bottom',
      'margin_inside',
      'margin_outside',
      'fill',
      'padding',
      ...TITLE_BORDER_PROPS,
      'text_block',
      'space_above',
      'space_below',
    ],
    {
      padding: '0pt',
      border_top: false,
      border_bottom: false,
      border_left: false,
      border_right: false,
      border_color: '#000000',
      border_thickness: '1pt',
      text_block: 'full',
      space_above: '6cm',
      space_below: '0pt',
    },
  ),
  // The parts of the title page, in the order they are printed. Each says where it stands (the
  // top, the middle or the bottom of the box) and how far it is from the part before it there.
  el('title_page_image', null, 'title', 'Bild', 'Picture', ['width', 'align', 'zone', 'above'], {
    width: '30%',
    align: 'center',
    zone: 'top',
    above: '0pt',
  }),
  el(
    'title_page_head',
    'body',
    'title',
    'Text über dem Titel',
    'Text above the title',
    [...TITLE_PART, 'line_height', 'zone', 'above'],
    { size: '1em', align: 'center', zone: 'top', above: '0pt' },
  ),
  el(
    'title_page_title',
    'body',
    'title',
    'Titel',
    'Title',
    [...TITLE_PART, 'line_height', 'zone', 'above', ...LINE_PROPS],
    {
      size: '2.6em',
      weight: 'bold',
      align: 'center',
      zone: 'top',
      above: '2em',
      line_above: false,
      line_above_style: 'single',
      line_above_color: '#000000',
      line_above_thickness: '0.5pt',
      line_above_width: '30%',
      line_above_distance: '0.6em',
      line_below: false,
      line_below_style: 'single',
      line_below_color: '#000000',
      line_below_thickness: '0.5pt',
      line_below_width: '30%',
      line_below_distance: '0.6em',
    },
  ),
  el(
    'title_page_subtitle',
    'body',
    'title',
    'Untertitel',
    'Subtitle',
    [...TITLE_PART, 'zone', 'above'],
    { size: '1.3em', align: 'center', zone: 'top', above: '0.8em' },
  ),
  // A mark under the title and the subtitle: a divider's marks, and none until the template
  // chooses one ("space only").
  el(
    'title_page_mark',
    null,
    'title',
    'Zeichen',
    'Mark',
    [
      'divider_mark',
      'divider_text',
      'font',
      'size',
      'color',
      'width',
      'rule_style',
      'rule_width',
      'align',
      'zone',
      'above',
    ],
    {
      divider_mark: 'space',
      width: '3cm',
      rule_style: 'single',
      rule_width: '0.5pt',
      align: 'center',
      zone: 'top',
      above: '1.5em',
    },
  ),
  el(
    'title_page_author',
    'body',
    'title',
    'Autorin oder Autor',
    'Author',
    [...TITLE_PART, 'zone', 'above', 'author_layout'],
    { size: '1.2em', align: 'center', zone: 'top', above: '3em', author_layout: 'lines' },
  ),
  // The affiliation stands under its author's name, in the author's look unless it has its own.
  el(
    'title_page_affiliation',
    'title_page_author',
    'title',
    'Einrichtung',
    'Affiliation',
    ['font', 'size', 'weight', 'letter_spacing', 'color'],
    { size: '0.85em' },
  ),
  el(
    'title_page_date',
    'body',
    'title',
    'Datum',
    'Date',
    [...TITLE_PART, 'zone', 'above', 'date_format'],
    { size: '0.9em', align: 'center', zone: 'top', above: '2em', date_format: 'numeric' },
  ),
  // The version stands under the date, in the date's look unless it has its own.
  el('title_page_version', 'title_page_date', 'title', 'Version', 'Version', [
    'font',
    'size',
    'weight',
    'letter_spacing',
    'color',
  ]),
  el(
    'title_page_foot',
    'body',
    'title',
    'Text am Fuß',
    'Text at the foot',
    [...TITLE_PART, 'line_height', 'zone', 'above'],
    { size: '0.9em', align: 'center', zone: 'bottom', above: '2em' },
  ),
  // The title above the text, for a document without a title page: the title, the subtitle, the
  // authors and the date at the head of the first page, the abstract under them, then the text.
  // Each part looks as its part of the title page does, in a size of its own.
  el('title_head', null, 'title', 'Titelkopf', 'Title block', ['span_columns', 'above', 'below'], {
    span_columns: true,
    above: '0pt',
    below: '2em',
  }),
  el('title_head_title', 'title_page_title', 'title', 'Titel', 'Title', [...TITLE_PART], {
    size: '1.8em',
  }),
  el(
    'title_head_subtitle',
    'title_page_subtitle',
    'title',
    'Untertitel',
    'Subtitle',
    [...TITLE_PART, 'above'],
    { size: '1.15em', above: '0.5em' },
  ),
  el(
    'title_head_author',
    'title_page_author',
    'title',
    'Autorin oder Autor',
    'Author',
    [...TITLE_PART, 'above', 'author_layout'],
    { size: '1em', above: '1.2em', author_layout: 'row' },
  ),
  el(
    'title_head_date',
    'title_page_date',
    'title',
    'Datum',
    'Date',
    [...TITLE_PART, 'above', 'date_format'],
    { size: '0.9em', above: '0.6em' },
  ),
  el(
    'title_head_abstract',
    'body',
    'title',
    'Abstract',
    'Abstract',
    [
      ...TEXT,
      'line_height',
      'indent_left',
      'indent_right',
      'above',
      'title_text',
      'label_line',
      'label_weight',
      'label_style',
    ],
    {
      size: '0.92em',
      indent_left: '2em',
      indent_right: '2em',
      above: '1.5em',
      label_line: true,
      label_weight: 'bold',
    },
  ),
]

const BY_ID = new Map(ELEMENTS.map((e) => [e.id, e]))
export const elementById = (id: string): ElementDef | undefined => BY_ID.get(id)

/**
 * The properties that switch a look on or off (italic, small caps or capitals, a heading's lines,
 * the style of a caption's label), with what they are when an element leaves them unset. Unlike
 * a value (a font, a size, a colour), a modifier is not taken from the element above: an element
 * is italic because it says so, not because its parent is. An element with no parent leaves an
 * unset modifier to the text around it, as before.
 */
export const MODIFIERS: Readonly<Record<string, string | boolean>> = {
  italic: false,
  text_case: 'normal',
  line_above: false,
  line_below: false,
  label_style: 'inherit',
}

export const isModifier = (prop: string): boolean => prop in MODIFIERS

/** The elements an element stands for as a whole: "Alle Überschriften" is every level of heading. */
export const ALL_OF: Readonly<Record<string, readonly string[]>> = {
  heading: ['heading_1', 'heading_2', 'heading_3', 'heading_4'],
}

/** The element that stands for this one among others (a level of heading: "Alle Überschriften"). */
export const groupOf = (id: string): string | null =>
  Object.entries(ALL_OF).find(([, members]) => members.includes(id))?.[0] ?? null

const HEADING_LEVELS = ALL_OF['heading']!
/** The parts of the title page that say how far they stand from the part before them. */
const TITLE_PARTS_APART = [
  'title_page_image',
  'title_page_head',
  'title_page_title',
  'title_page_subtitle',
  'title_page_mark',
  'title_page_author',
  'title_page_date',
  'title_page_foot',
]
/** The blocks of the text whose space above and below may be a share of the text's height. */
const BLOCKS_APART = ['list', 'terms', ...HEADING_LEVELS, 'divider', 'figure', 'table']

/**
 * The lengths that may be a percentage, by property, with the elements each may be one in. The
 * engine reads such a value as a share of one whole:
 * of the page (a margin and the column of notes, of its width at the sides and of its height at the
 * top and the bottom; the padding of the title page's box, of its width),
 * of the width the text has (a width, the length of a rule, the indent of the contents' levels, the
 * gap between the page's columns; on the title page, of the width its box leaves the text),
 * of the height the text has on the page (the space above and below a heading, a list, a divider,
 * a figure and a table, the distance of a heading's rule; on the title page, of the height its box
 * leaves the text),
 * or of the margin a header or a footer stands in (its distance to the text).
 * Any other length is absolute or in em. The compiler takes no percentage for most of them (a
 * size, a rule's weight, an indent of a paragraph) and stops; for others it would count from the
 * size of the thing itself (the padding of a box, an indent of a block that is not as wide as the
 * text), which is no share a template can reckon with. A test compiles every one named here with
 * a percentage (`main/services/relativeLengths.test.ts`): a length is added here only with it.
 */
export const RELATIVE_LENGTHS: Readonly<Record<string, readonly string[]>> = {
  margin_top: ['page', 'title_page'],
  margin_bottom: ['page', 'title_page'],
  margin_inside: ['page', 'title_page'],
  margin_outside: ['page', 'title_page'],
  margin_width: ['footnote'],
  margin_gap: ['footnote'],
  padding: ['title_page'],
  column_gap: ['page'],
  width: ['epigraph', 'divider', 'title_page_image', 'title_page_mark'],
  line_above_width: ['heading', ...HEADING_LEVELS, 'title_page_title'],
  line_below_width: ['heading', ...HEADING_LEVELS, 'title_page_title'],
  rule_length: ['footnote'],
  indent: ['contents'],
  above: [...BLOCKS_APART, ...TITLE_PARTS_APART],
  below: BLOCKS_APART,
  line_above_distance: ['heading', ...HEADING_LEVELS],
  line_below_distance: ['heading', ...HEADING_LEVELS],
  space_above: ['title_page'],
  space_below: ['title_page'],
  distance: ['header', 'footer'],
}

/** Whether a length of an element may be a percentage (`30%`), a share the engine counts out. */
export const mayBeRelative = (element: string, prop: string): boolean =>
  RELATIVE_LENGTHS[prop]?.includes(element) ?? false
