import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { MAIN_FILE } from '@core/export/build'
import { defaultProfile } from '@core/export/profile'
import type { ExportProfile } from '@core/export/profile'
import { INHERIT, mergeSets, parseSets, setsToToml } from '@core/export/custom'
import type { Sets } from '@core/export/custom'
import { pageGeometry, withPage } from '@core/export/page'
import type { PageChoice } from '@core/export/page'
import { parseStyle } from '@core/export/style'
import { resolveOptions } from '@core/export/template'
import { ProjectSession } from '@core/project/session'
import { loadTemplates } from './exporter'
import { findTypst } from './mathRenderer'
import { createRootedFs } from './rootedFs'

/**
 * Golden tests of the export: a fixture project is exported with each bundled template
 * and the pages are compared with what they were. Each page is made as SVG by the bundled Typst
 * (no rasterising, so the same on every machine for the same Typst version and fonts) and hashed.
 * A change that moves anything on a page changes its hash and fails here; after a change that is
 * meant, `UPDATE_GOLDEN=1 npm test` writes the new hashes, and the diff of `tests/golden` shows
 * which pages moved. Needs the `typst` command, in the version the app ships (another version sets
 * the pages a little differently and writes other SVG, so every hash would differ).
 */

/** The Typst the app ships (`scripts/package-resources.mjs`). */
const TYPST_VERSION = '0.15.1'
const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const version = installed ? execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim() : ''
const pinned = version.split(' ')[1] === TYPST_VERSION
const GOLDEN = resolve('tests/golden')
// GOLDEN_TEMPLATES points at another copy of the templates folder, GOLDEN_DUMP at a folder that
// receives the SVG pages: for finding out what a change moved.
const TEMPLATES = resolve(process.env['GOLDEN_TEMPLATES'] ?? 'templates')
const update = process.env['UPDATE_GOLDEN'] === '1'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)
const BIB =
  '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie}, year = {2020}, publisher = {Verlag}}\n' +
  '@article{jones2019, author = {Jones, Mary and Müller, Jörg}, title = {Ein Aufsatz}, journal = {Zeitschrift}, year = {2019}}\n'

const LONG =
  'Dieser Absatz ist lang genug, um mehrere Zeilen zu füllen und zu zeigen, wie der Text gesetzt ist, ' +
  'wie die Silben getrennt werden und wie der Blocksatz aussieht, wenn viele Wörter hintereinander stehen. '

const SHEETS: Record<string, string> = {
  'einleitung/einleitung.typ': [
    '= Einleitung <sec-einleitung>',
    '',
    `${LONG}${LONG} Ein Beleg @smith2020[S. 4] und mehrere @smith2020 @jones2019 stehen im Text.#footnote[Eine Fußnote mit @jones2019.]`,
    '',
    `${LONG}Eine _betonte_ und eine *wichtige* Stelle, ein ::markierter:: Text, ein #highlight[zweiter] und ein Link: #link("https://example.org")[Beispiel].`,
    '',
    '/* Ein offener Kommentar im Text */',
    '',
    '== Fragestellung <sec-frage>',
    '',
    `${LONG}`,
    '',
    '=== Teilfrage',
    '',
    `${LONG}`,
    '',
    '==== Unterfrage',
    '',
    `${LONG}`,
    '',
    '- Erster Punkt der Liste',
    '- Zweiter Punkt mit etwas mehr Text, der über mehr als eine Zeile gehen könnte, wenn er lang genug ist',
    '+ Erster nummerierter Punkt',
    '+ Zweiter nummerierter Punkt',
  ].join('\n'),
  'methoden/design.typ': [
    '= Methoden <sec-methoden>',
    '',
    `Siehe @sec-einleitung, @sec-frage, @eq-energie, @fig-bild und @tbl-werte. ${LONG}`,
    '',
    '#quote(block: true, attribution: [@smith2020[S. 12]])[Ein langes Zitat, das in einem eigenen Block steht und über mehrere Zeilen geht, damit man den Einzug sieht.]',
    '',
    `Dazu ein Zitat im Text: #quote[ein kurzes Zitat] @jones2019.`,
    '',
    '$ E = m c^2 + sum_(i=1)^n a_i $ <eq-energie>',
    '',
    'Und eine Formel im Text $x^2 + y^2 = z^2$ mit ```raw code``` daneben.',
    '',
    '#figure(image("assets/bild.png", width: 40%), caption: [Ein Bild]) <fig-bild>',
    '',
    '#figure(table(columns: 3, table.header[A][B][C], [1], [2], [3], [4], [5], [6]), caption: [Werte]) <tbl-werte>',
    '',
    '#quote(block: true, attribution: [Goethe, _Faust_])[Habe nun, ach! Philosophie, Juristerei und Medizin.] <epigraph>',
    '',
    `${LONG}${LONG}${LONG}`,
  ].join('\n'),
}

/** A sheet with dividers: between two paragraphs, and right before a heading. */
const TRENNER = [
  '= Zusatz',
  '',
  `${LONG}`,
  '',
  '#divider()',
  '',
  `${LONG}`,
  '',
  '#divider()',
  '',
  '== Danach',
  '',
  `${LONG}`,
].join('\n')

/** A sheet with a block quote and its translation. */
const TRANSLATED = [
  '= Übersetzt',
  '',
  'Davor ein Satz.',
  '',
  '#quote(block: true, attribution: [@smith2020[S. 3]])[Nemo enim ipsam voluptatem, quia voluptas sit, aspernatur aut odit aut fugit, sed quia consequuntur magni dolores eos.]',
  '',
  '#quote(block: true, attribution: [Übers. d. Verf.])[Niemand nämlich verschmäht die Lust selbst, weil sie Lust ist, oder hasst sie oder flieht sie, sondern weil große Schmerzen folgen.] <translation>',
  '',
  'Danach geht der Text weiter.',
].join('\n')

/**
 * A sheet with tables: one whose header has two rows and merged cells, with two subheadings and a
 * footer, and one that is longer than a page, with a subheading, a line and a footer.
 */
const TABELLEN = [
  '= Zusatz',
  '',
  '#figure(',
  '  table(',
  '    columns: 5,',
  '    align: (left, right, right, right, right),',
  '    table.header(',
  '      table.cell(rowspan: 2)[Durchgang], table.cell(colspan: 2)[Vorher], table.cell(colspan: 2)[Nachher],',
  '      [M], [SD], [M], [SD],',
  '    ),',
  '    table.header(level: 2, table.cell(colspan: 5)[Kontrolle]),',
  '    [1], [1,2], [0,4], [1,3], [0,5],',
  '    [2], [1,1], [0,3], [1,2], [0,4],',
  '    table.header(level: 2, table.cell(colspan: 5)[Versuch]),',
  '    [1], [1,4], [0,6], [2,3], [0,7],',
  '    [2], [1,5], [0,5], [2,6], [0,8],',
  '    table.footer[Gesamt][1,3][0,5][1,9][0,6],',
  '  ),',
  '  caption: [Mittelwerte vor und nach der Übung],',
  ') <tbl-mittel>',
  '',
  `${LONG}`,
  '',
  '#figure(',
  '  table(',
  '    columns: 3,',
  '    table.header[Nr.][Wert][Anmerkung],',
  ...Array.from({ length: 70 }, (_, i) => [
    ...(i === 30 ? ['    table.header(level: 2, table.cell(colspan: 3)[Zweiter Teil]),'] : []),
    ...(i === 3 ? ['    table.hline(),'] : []),
    `    [${i + 1}], [${(i * 37) % 101}], [Zeile ${i + 1}],`,
  ]).flat(),
  '    table.footer[Summe][3478][70 Zeilen],',
  '  ),',
  '  caption: [Eine Tabelle über mehrere Seiten],',
  ') <tbl-lang>',
  '',
  `${LONG}`,
].join('\n')

const VARIANTS: {
  name: string
  template: string
  options: Record<string, string | boolean>
  comments?: ExportProfile['comments']
  marks?: ExportProfile['marks']
  hyphenate?: ExportProfile['hyphenate']
  binding?: ExportProfile['binding']
  /** The document's own paper, in place of the one the template was drawn for. */
  page?: PageChoice
  /** The citation style, when it is not APA. */
  citationStyle?: string
  /** Values set on top of the template's style, as a writer's own template would. */
  sets?: Sets
  /** Sheets added to the fixture for this variant, by path under `content/`. */
  extraSheets?: Record<string, string>
  /** The bibliography file, when it is not the usual one. */
  bib?: string
  /** The title page fields beyond author and subtitle, and the texts of the Titelei by slot. */
  titelei?: {
    authors?: { name: string; affiliation: string }[]
    date?: string
    version?: string
    parts?: Record<string, string>
  }
}[] = [
  {
    name: 'monographie',
    template: 'monographie',
    options: { author: 'A. Autor', subtitle: 'Eine Untersuchung' },
  },
  {
    name: 'monographie-titelei',
    template: 'monographie',
    options: { subtitle: 'Eine Untersuchung' },
    titelei: {
      authors: [
        { name: 'A. Autor', affiliation: 'Universität Beispiel' },
        { name: 'B. Beispiel', affiliation: '' },
      ],
      date: '2026-10-31',
      version: '1.2',
      parts: {
        dedication: 'Für alle, die zuhören.',
        abstract: 'Die Arbeit untersucht, wie sich der Blick des Erzählers verändert. @smith2020',
        preface: 'Dieses Buch ist aus Vorlesungen entstanden.\n\nEs will etwas anderes sein.',
        acknowledgements: 'Mein Dank gilt allen, die gelesen haben.',
      },
    },
  },
  {
    name: 'monographie-weit',
    template: 'monographie',
    options: {
      author: 'A. Autor',
      list_of_figures: true,
      list_of_tables: true,
      line_height: '1.5',
    },
    sets: { body: { size: '12pt' } },
  },
  {
    name: 'monographie-verzeichnisse',
    template: 'monographie',
    options: { author: 'A. Autor', list_of_figures: true, list_of_tables: true },
    sets: {
      list_of_figures: { list_title: 'Bilder', size: '0.9em', leader: 'none' },
      list_of_tables: { italic: true },
      citations: { color: '#b00020', fill: '#e8f0fe', underline: true },
    },
  },
  { name: 'monographie-bindung', template: 'monographie', options: {}, binding: '1.5cm' },
  // What has no caption has no number: a figure, a table and a listing without words in their
  // caption print none and are not counted, so the next ones go on without a gap, in the lists too.
  {
    name: 'monographie-ohne-beschriftung',
    template: 'monographie',
    options: { list_of_figures: true, list_of_tables: true, list_of_listings: true },
    extraSheets: {
      'zusatz/ohne.typ': [
        '= Zusatz',
        '',
        'Siehe @fig-mit, @tbl-mit und @lst-mit, nicht @fig-ohne.',
        '',
        '#figure(\n  rect(width: 30%, height: 1cm),\n  caption: [],\n) <fig-ohne>',
        '',
        '#figure(\n  rect(width: 30%, height: 1cm),\n  caption: [Mit Beschriftung],\n) <fig-mit>',
        '',
        '#figure(\n  table(\n    columns: 2,\n    [A], [B],\n  ),\n) <tbl-ohne>',
        '',
        '#figure(\n  table(\n    columns: 2,\n    [A], [B],\n  ),\n  caption: [Mit Beschriftung],\n) <tbl-mit>',
        '',
        '#figure(caption: [])[\n```\nx = 1\n```\n] <lst-ohne>',
        '',
        '#figure(caption: [Mit Beschriftung])[\n```\ny = 2\n```\n] <lst-mit>',
        '',
      ].join('\n'),
    },
  },
  // A code block with its lines numbered, plain and as a listing; code in the text has no number.
  {
    name: 'monographie-zeilennummern',
    template: 'monographie',
    options: {},
    sets: { code: { line_numbers: true, fill: '#f2f2f2', padding: '0.8em' } },
    extraSheets: {
      'zusatz/code.typ': [
        '= Zusatz',
        '',
        'Im Text steht `mean(xs)` ohne Nummer.',
        '',
        '```python',
        ...Array.from({ length: 11 }, (_, i) => `x${i} = ${i}`),
        '```',
        '',
        '#figure(caption: [Die Summe])[',
        '```r',
        's <- sum(x)',
        'print(s)',
        '```',
        '] <lst-sum>',
        '',
      ].join('\n'),
    },
  },
  // Code in the text with a colour and a ground of its own, also over a line break; the code block
  // keeps the code's colour and has no ground.
  {
    name: 'monographie-code-im-text',
    template: 'monographie',
    options: {},
    sets: { code: { color: '#333333' }, code_inline: { color: '#8a1c1c', fill: '#f0f0f0' } },
    extraSheets: {
      'zusatz/code.typ': [
        '= Zusatz',
        '',
        'Der Mittelwert steht in `mean(xs)`, und ein langer Aufruf wie `summarise(group_by(daten, gruppe), mittel = mean(wert), streuung = sd(wert))` bricht um.',
        '',
        '```python',
        'def mean(xs):',
        '    return sum(xs) / len(xs)',
        '```',
        '',
      ].join('\n'),
    },
  },
  // A term list: the terms in bold, a description that runs over a line indented under its term,
  // a colon in a term, and the list set as the template's lists are (their indent and spacing).
  {
    name: 'monographie-begriffsliste',
    template: 'monographie',
    options: {},
    sets: { list: { list_indent: '1em', item_spacing: '0.9em', above: '1.4em', below: '1.4em' } },
    extraSheets: {
      'zusatz/begriffe.typ': [
        '= Zusatz',
        '',
        'Ein Absatz vor der Liste, der über die ganze Breite der Spalte läuft und so zeigt, wo der Satzspiegel beginnt.',
        '',
        '/ Validität: Die Gültigkeit einer Messung, also die Frage, ob ein Verfahren das misst, was es messen soll, und nicht etwas anderes, das nur ähnlich aussieht.',
        '/ Reliabilität: Die Zuverlässigkeit einer _Messung_.',
        '/ Um 12\\:30 Uhr: mittags',
        '',
        'Ein Absatz nach der Liste.',
        '',
      ].join('\n'),
    },
  },
  // The term list's own values: its indent and the indent of the rows after the first (none here,
  // so they stand under the term), its space between the items and its colour, whatever the lists say.
  {
    name: 'monographie-begriffsliste-einzug',
    template: 'monographie',
    options: {},
    sets: {
      list: { list_indent: '1em', item_spacing: '0.9em', color: '#333355' },
      terms: {
        list_indent: '2.5em',
        hanging_indent: '0pt',
        item_spacing: '0.4em',
        color: '#1c4a8a',
      },
    },
    extraSheets: {
      'zusatz/begriffe.typ': [
        '= Zusatz',
        '',
        'Ein Absatz vor der Liste, der über die ganze Breite der Spalte läuft und so zeigt, wo der Satzspiegel beginnt.',
        '',
        '/ Validität: Die Gültigkeit einer Messung, also die Frage, ob ein Verfahren das misst, was es messen soll, und nicht etwas anderes, das nur ähnlich aussieht.',
        '/ Reliabilität: Die Zuverlässigkeit einer _Messung_.',
        '/ Um 12\\:30 Uhr: mittags',
        '',
        'Ein Absatz nach der Liste.',
        '',
      ].join('\n'),
    },
  },
  // A term list as a box: a background, padding, a line at the left with its distance to the text,
  // the list in a smaller type and a colour, and the terms in a type of their own (italic, not bold).
  {
    name: 'monographie-begriffsliste-kasten',
    template: 'monographie',
    options: {},
    sets: {
      terms: {
        size: '0.9em',
        color: '#333333',
        fill: '#f3f0e8',
        padding: '0.8em',
        border_left: true,
        border_color: '#7a1f2b',
        border_thickness: '2pt',
        border_gap: '1em',
        above: '1.2em',
        below: '1.2em',
      },
      terms_term: { weight: 'regular', italic: true, color: '#7a1f2b' },
    },
    extraSheets: {
      'zusatz/begriffe.typ': [
        '= Zusatz',
        '',
        'Ein Absatz vor der Liste, der über die ganze Breite der Spalte läuft und so zeigt, wo der Satzspiegel beginnt.',
        '',
        '/ Validität: Die Gültigkeit einer Messung, also die Frage, ob ein Verfahren das misst, was es messen soll, und nicht etwas anderes, das nur ähnlich aussieht.',
        '/ Reliabilität: Die Zuverlässigkeit einer _Messung_.',
        '/ Um 12\\:30 Uhr: mittags',
        '',
        'Ein Absatz nach der Liste.',
        '',
      ].join('\n'),
    },
  },
  // A code block with a border all around (with rounded corners, a colour and a weight), and with
  // a line above and one below, which have no corners whatever the radius says.
  {
    name: 'monographie-code-rahmen',
    template: 'monographie',
    options: {},
    sets: {
      code: {
        box_border: 'around',
        border_thickness: '1pt',
        border_color: '#1a56b0',
        padding: '0.6em',
        radius: '3pt',
      },
    },
    extraSheets: {
      'zusatz/code.typ': [
        '= Zusatz',
        '',
        '```python',
        'def mean(xs):',
        '    return sum(xs) / len(xs)',
        '```',
        '',
        '#figure(caption: [Die Summe])[',
        '```r',
        's <- sum(x)',
        '```',
        '] <lst-sum>',
        '',
      ].join('\n'),
    },
  },
  {
    name: 'monographie-code-linien',
    template: 'monographie',
    options: {},
    sets: { code: { box_border: 'ends', padding: '0.6em', radius: '3pt', line_numbers: true } },
    extraSheets: {
      'zusatz/code.typ': [
        '= Zusatz',
        '',
        '```python',
        'def mean(xs):',
        '    return sum(xs) / len(xs)',
        '```',
        '',
        '#figure(caption: [Die Summe])[',
        '```r',
        's <- sum(x)',
        '```',
        '] <lst-sum>',
        '',
      ].join('\n'),
    },
  },
  // The caption of a listing has values of its own: above the code, at the left, upright, with a
  // dash and a bold label, while the caption of the project's figure stays as the template has it.
  {
    name: 'monographie-listing-beschriftung',
    template: 'monographie',
    options: {},
    sets: {
      code_caption: {
        caption_position: 'above',
        caption_separator: 'dash',
        align: 'left',
        italic: false,
        size: '0.8em',
        caption_gap: '0.3em',
        label_weight: 'bold',
      },
    },
    extraSheets: {
      'zusatz/code.typ': [
        '= Zusatz',
        '',
        '#figure(caption: [Der Mittelwert])[',
        '```python',
        'def mean(xs):',
        '    return sum(xs) / len(xs)',
        '```',
        '] <lst-mean>',
        '',
      ].join('\n'),
    },
  },
  // Listings (code blocks with a caption): their list, its title, and the template's word for them.
  {
    name: 'monographie-listings',
    template: 'monographie',
    options: { list_of_listings: true },
    sets: {
      list_of_listings: { list_title: 'Quelltexte' },
      references: { supplement_listing: 'Quelltext' },
    },
    extraSheets: {
      'zusatz/code.typ': [
        '= Zusatz',
        '',
        'Der Mittelwert steht in @lst-mean, die Summe in @lst-sum.',
        '',
        '#figure(caption: [Der Mittelwert])[',
        '```python',
        'def mean(xs):',
        '    return sum(xs) / len(xs)',
        '```',
        '] <lst-mean>',
        '',
        '#figure(caption: [Die Summe])[',
        '```r',
        's <- sum(x)',
        '```',
        '] <lst-sum>',
        '',
      ].join('\n'),
    },
  },
  // The source of a block quote on a line of its own; in the second the citations are footnotes, and
  // the source follows the quote's last word all the same.
  {
    name: 'monographie-quelle-zeile',
    template: 'monographie',
    options: {},
    sets: { quote: { source_position: 'line' } },
  },
  // A block quote with its translation, under it and beside it.
  {
    name: 'monographie-uebersetzung',
    template: 'monographie',
    options: {},
    extraSheets: { 'zusatz/zusatz.typ': TRANSLATED },
  },
  {
    name: 'monographie-uebersetzung-neben',
    template: 'monographie',
    options: {},
    extraSheets: { 'zusatz/zusatz.typ': TRANSLATED },
    sets: { translation: { translation_position: 'side', italic: true } },
  },
  {
    name: 'monographie-quelle-fussnote',
    template: 'monographie',
    options: {},
    citationStyle: 'chicago-notes',
    sets: { quote: { source_position: 'line' } },
  },
  {
    name: 'monographie-pruef',
    template: 'monographie',
    options: { title_page: false },
    comments: 'footnote',
    marks: 'show',
  },
  { name: 'essay', template: 'essay', options: { author: 'A. Autor' } },
  {
    name: 'essay-titel',
    template: 'essay',
    options: { author: 'A. Autor', title_page: true, contents: true },
  },
  {
    name: 'essay-ueberschriften',
    template: 'essay',
    options: {},
    sets: {
      heading_1: {
        align: 'center',
        line_above: true,
        line_above_distance: '0.5em',
        line_below: true,
        line_below_color: '#b00020',
        line_below_thickness: '2pt',
        line_below_width: '3cm',
        line_below_distance: '0.3em',
      },
      heading_2: { align: 'right', line_below: true, line_below_width: '50%' },
    },
  },
  // An initial where a chapter begins; with notes in the margin too, which are placed on the page.
  {
    name: 'essay-initiale',
    template: 'essay',
    options: {},
    sets: { initial: { initial_lines: '3', color: '#aa2200', weight: 'bold' } },
  },
  {
    name: 'tufte-initiale',
    template: 'tufte',
    options: { author: 'A. Autor' },
    sets: { initial: { initial_lines: '4' } },
  },
  {
    name: 'zeitschrift-initiale',
    template: 'zeitschrift',
    options: { author: 'A. Autor' },
    sets: { initial: { initial_lines: '2' } },
  },
  // A chapter's number on a line of its own, in a look of its own.
  {
    name: 'essay-kapitelnummer',
    template: 'essay',
    options: {},
    sets: {
      heading: { number_depth: '2', number_prefix: 'Kapitel ' },
      heading_1: { number_line: true, align: 'center' },
      heading_1_number: {
        size: '0.5em',
        text_case: 'upper',
        letter_spacing: '0.2em',
        color: '#aa2200',
        below: '1em',
      },
    },
  },
  // A ground behind a heading, the words reversed out.
  {
    name: 'essay-ueberschrift-flaeche',
    template: 'essay',
    options: {},
    sets: {
      heading_1: { fill: '#000000', color: '#ffffff', padding: '0.5em' },
      heading_2: { fill: '#e8e8e8', padding: '0.3em' },
    },
  },
  // Small letters throughout, and the letter case of the title page.
  {
    name: 'essay-kleinbuchstaben',
    template: 'essay',
    options: { author: 'A. Autor', subtitle: 'Eine Untersuchung' },
    sets: {
      heading: { text_case: 'lower' },
      header: { text_case: 'lower' },
      title_page_title: { text_case: 'upper', letter_spacing: '0.1em' },
      title_page_subtitle: { text_case: 'lower' },
      title_page_author: { text_case: 'smallcaps' },
    },
  },
  {
    name: 'essay-versalien',
    template: 'essay',
    options: {},
    sets: {
      heading_1: { text_case: 'upper', align: 'center' },
      heading_2: { text_case: 'smallcaps' },
    },
  },
  {
    name: 'essay-zitat-im-text',
    template: 'essay',
    options: {},
    sets: { quote_inline: { italic: true, color: '#b00020' } },
  },
  {
    name: 'essay-a5',
    template: 'essay',
    options: {},
    sets: { page: { paper: 'a5' }, body: { size: '9pt' } },
  },
  {
    name: 'essay-b5',
    template: 'essay',
    options: {},
    sets: { page: { paper: 'b5' } },
  },
  {
    name: 'essay-fussnoten-klammern',
    template: 'essay',
    options: {},
    sets: {
      footnote: {
        marker_style: 'brackets',
        entry_number: 'period',
        number_color: 'accent',
        separator_style: 'dashed',
        separator_color: '#7a1f2b',
      },
    },
  },
  {
    name: 'essay-fussnoten-symbole',
    template: 'essay',
    options: {},
    sets: {
      footnote: { note_numbering: 'symbols', marker_style: 'super_paren', separator_style: 'none' },
    },
  },
  {
    name: 'tufte-fussnoten-klammern',
    template: 'tufte',
    options: {},
    sets: { footnote: { marker_style: 'parens', entry_number: 'period', number_color: '#b00020' } },
  },
  {
    name: 'essay-doppelt-fussnoten-einfach',
    template: 'essay',
    options: { line_height: '2' },
    sets: {
      footnote: { line_height: '1' },
      quote: { line_height: '1' },
      bibliography: { line_height: '1' },
      figure_caption: { line_height: '1' },
      table: { line_height: '1' },
      heading: { line_height: '1' },
    },
  },
  {
    name: 'bericht-formeln',
    template: 'bericht',
    options: {},
    sets: {
      equation: {
        color: 'accent',
        number_color: '#b00020',
        above: '2em',
        below: '2em',
        math_font: 'libertinus',
      },
    },
  },
  {
    name: 'essay-quer',
    template: 'essay',
    options: {},
    sets: { page: { orientation: 'landscape' } },
  },
  {
    name: 'essay-eigen',
    template: 'essay',
    options: {},
    sets: { page: { paper: 'custom', page_width: '12cm', page_height: '19cm' } },
  },
  // The document's own paper: a template drawn for A4 on A5, one drawn for a paperback on A4 (its
  // lines no longer than it allows), and two columns on single pages of US Letter.
  { name: 'monographie-papier-a5', template: 'monographie', options: {}, page: { paper: 'a5' } },
  { name: 'roman-papier-a4', template: 'roman', options: {}, page: { paper: 'a4' } },
  {
    name: 'zeitschrift-papier-letter',
    template: 'zeitschrift',
    options: {},
    page: { paper: 'us-letter', facing: 'single' },
  },
  {
    name: 'essay-ohne-trennung',
    template: 'essay',
    options: {},
    hyphenate: false,
  },
  {
    name: 'essay-verweise',
    template: 'essay',
    options: {},
    sets: {
      link: { color: '#1a56b0', fill: '#e8f0fe', italic: true, weight: 'bold' },
      references: { color: '#b00020', fill: '#fff2a8', italic: true, weight: 'semibold' },
    },
  },
  {
    name: 'essay-randnoten',
    template: 'essay',
    options: {},
    sets: { footnote: { placement: 'margin' } },
  },
  {
    name: 'monographie-randnoten',
    template: 'monographie',
    options: { author: 'A. Autor' },
    sets: { footnote: { placement: 'margin', margin_width: '5cm', size: '0.8em' } },
  },
  {
    name: 'monographie-randnoten-unten',
    template: 'monographie',
    options: { author: 'A. Autor' },
    sets: { footnote: { placement: 'bottom', margin_width: '5cm', size: '0.8em' } },
  },
  {
    name: 'essay-randnoten-spalten',
    template: 'essay',
    options: {},
    sets: { footnote: { placement: 'margin' }, page: { columns: '2' } },
  },
  {
    name: 'essay-nummern',
    template: 'essay',
    options: { contents: true },
    sets: {
      heading: { number_depth: '3' },
      heading_1: { number_format: 'roman' },
      heading_2: { number_format: 'alpha' },
      heading_3: { number_format: 'roman_lower' },
    },
  },
  {
    name: 'essay-schriften',
    template: 'essay',
    options: { author: 'A. Autor', title_page: true, contents: true },
    sets: {
      heading: { letter_spacing: '0.08em', font: 'DejaVu Sans Mono' },
      quote: { font: 'DejaVu Sans Mono', size: '0.8em' },
      epigraph: { font: 'Libertinus Serif', weight: 'bold' },
      figure_caption: { font: 'DejaVu Sans Mono', italic: true },
      table: { font: 'DejaVu Sans Mono', size: '0.8em' },
      footnote: { font: 'DejaVu Sans Mono', italic: true },
      contents: { font: 'DejaVu Sans Mono' },
      bibliography: { font: 'DejaVu Sans Mono' },
      title_page_title: { letter_spacing: '0.2em' },
    },
  },
  {
    name: 'essay-spalten',
    template: 'essay',
    options: { author: 'A. Autor', contents: true },
    sets: { page: { columns: '2', column_gap: '0.8cm' }, figure: { span_columns: true } },
  },
  {
    name: 'essay-tabellen',
    template: 'essay',
    options: {},
    sets: {
      table: {
        border_style: 'booktabs',
        header_bold: true,
        header_fill: '#e6e6e6',
        stripe_fill: '#f4f4f4',
        cell_align: 'center',
      },
      quote: {
        border_left: true,
        border_color: '#b00020',
        border_thickness: '3pt',
        border_gap: '1em',
        fill: '#f2f2f2',
        padding: '0.6em',
      },
    },
  },
  {
    name: 'essay-literatureinzug',
    template: 'essay',
    options: {},
    bib:
      BIB +
      '@book{lang2021, author = {Lang, Lena}, title = {Eine Studie mit einem sehr langen Titel, der ganz sicher mehr als eine einzige Zeile der Seite füllt und dann noch ein Stück weitergeht}, year = {2021}, publisher = {Verlag}}\n',
    extraSheets: { 'zusatz/zusatz.typ': '= Zusatz\n\nSiehe @lang2021.\n' },
    sets: { bibliography: { hanging_indent: '4em' } },
  },
  {
    // Two margin notes on one line, the second with citations: the notes must settle (the gap
    // between them is in em in Tufte, which the margin notes once could not work with).
    name: 'tufte-belege-am-rand',
    template: 'tufte',
    options: {},
    extraSheets: {
      'zusatz/zusatz.typ': [
        '= Zusatz',
        '',
        'Eine Fußnote.#footnote[Kurz.] Und noch eine.#footnote[Mit Belegen, etwa @smith2020 und @jones2019.]',
        '',
      ].join('\n'),
    },
  },
  {
    name: 'essay-bildunterschrift',
    template: 'essay',
    options: {},
    extraSheets: {
      'zusatz/zusatz.typ': [
        '= Zusatz',
        '',
        '#figure(image("assets/bild.png", width: 40%), caption: [Eine lange Bildunterschrift, die breiter wäre als das Bild und deshalb in mehrere Zeilen umbricht])',
        '',
      ].join('\n'),
    },
    sets: {
      figure_caption: {
        caption_gap: '2em',
        caption_fit: true,
        label_font: 'New Computer Modern',
        label_weight: 'bold',
        label_style: 'normal',
        label_color: '#b00020',
      },
      // The style of a label is a modifier, which the table's caption does not take from the figure's.
      table_caption: { label_style: 'normal' },
    },
  },
  {
    name: 'essay-bildunterschrift-rahmen',
    template: 'essay',
    options: {},
    extraSheets: {
      'zusatz/zusatz.typ': [
        '= Zusatz',
        '',
        '#figure(image("assets/bild.png", width: 40%), caption: [Eine lange Bildunterschrift, die breiter wäre als das Bild und deshalb in mehrere Zeilen umbricht])',
        '',
      ].join('\n'),
    },
    sets: {
      figure: { align: 'right', frame_width: '1pt', frame_distance: '10pt' },
      figure_caption: { caption_fit: true },
    },
  },
  {
    name: 'zeitschrift-bildunterschrift',
    template: 'zeitschrift',
    options: {},
    extraSheets: {
      'zusatz/zusatz.typ': [
        '= Zusatz',
        '',
        '#figure(image("assets/bild.png", width: 40%), caption: [Eine lange Bildunterschrift, die breiter wäre als das Bild und deshalb in mehrere Zeilen umbricht])',
        '',
      ].join('\n'),
    },
    sets: { figure_caption: { caption_fit: true } },
  },
  {
    name: 'essay-tabellenunterschrift',
    template: 'essay',
    options: {},
    extraSheets: {
      'zusatz/zusatz.typ': [
        '= Zusatz',
        '',
        '#figure(table(columns: 3, [A], [B], [C], [1], [2], [3]), caption: [Eine lange Überschrift der Tabelle, die breiter wäre als die Tabelle selbst und umbricht])',
        '',
      ].join('\n'),
    },
    sets: {
      table_caption: {
        caption_gap: '2em',
        caption_fit: true,
        label_weight: 'bold',
        label_style: 'normal',
        label_color: '#0b6e4f',
      },
    },
  },
  {
    name: 'essay-bildlinks',
    template: 'essay',
    options: {},
    extraSheets: {
      'zusatz/zusatz.typ': [
        '= Zusatz',
        '',
        '#figure(image("assets/bild.png", width: 30%), caption: [Am Rand])',
        '',
        '#image("assets/bild.png", width: 20%)',
        '',
        'Im Text #box(image("assets/bild.png", height: 1em)) mitten darin.',
        '',
      ].join('\n'),
    },
    sets: { figure: { align: 'right' } },
  },
  {
    name: 'essay-bildrahmen',
    template: 'essay',
    options: {},
    extraSheets: {
      'zusatz/zusatz.typ': [
        '= Zusatz',
        '',
        '#figure(image("assets/bild.png", width: 100%), caption: [Ganz breit])',
        '',
        '#image("assets/bild.png", width: 30%)',
        '',
        'Im Text #box(image("assets/bild.png", height: 1em)) ohne Rahmen.',
        '',
      ].join('\n'),
    },
    sets: {
      figure: {
        frame_width: '1.5pt',
        frame_color: '#b00020',
        frame_radius: '8pt',
        frame_distance: '6pt',
      },
    },
  },
  {
    name: 'essay-listeneinzug',
    template: 'essay',
    options: {},
    extraSheets: {
      'zusatz/zusatz.typ': [
        '= Zusatz',
        '',
        'Davor.',
        '',
        '- Punkt',
        '  - Unterpunkt',
        '    - Tiefer',
        '- Noch ein Punkt',
        '',
        'Danach.',
        '',
      ].join('\n'),
    },
    sets: { list: { list_indent: '4em', level_indent: '0.5em' } },
  },
  {
    name: 'essay-listenzeichen',
    template: 'essay',
    options: {},
    sets: {
      list: {
        color: '#333355',
        above: '1.6em',
        below: '2.4em',
        marker_font: 'New Computer Modern',
        marker_weight: 'bold',
        marker_color: '#b00020',
      },
    },
  },
  {
    name: 'essay-zitatlinien',
    template: 'essay',
    options: {},
    sets: {
      quote: {
        border_top: true,
        border_bottom: true,
        border_right: true,
        border_color: '#0b6e4f',
        border_thickness: '0.8pt',
        border_gap: '0.7em',
        padding: '0.2em',
      },
    },
  },
  {
    name: 'essay-nummerntext',
    template: 'essay',
    options: { contents: true },
    sets: {
      heading: {
        number_separator: 'dash',
        number_suffix: '.',
        number_gap: '1em',
        number_style: 'hanging',
      },
      heading_1: { number_prefix: 'Kapitel ' },
      contents: {
        show_depth: '2',
        leader: 'none',
        chapter_weight: 'bold',
        title_text: 'Inhalt',
      },
    },
  },
  {
    name: 'monographie-kopfzeile',
    template: 'monographie',
    options: { author: 'A. Autor', contents: true },
    sets: {
      header: {
        slot_left: 'title',
        slot_right: 'chapter_number',
        mirror: true,
        divider: true,
        divider_thickness: '0.4pt',
        size: '0.85em',
        italic: true,
        skip_chapter_start: false,
      },
      footer: { slot_center: 'none', slot_right: 'page', mirror: true },
      page_number: { page_style: 'dashes', front_format: 'roman' },
    },
  },
  {
    name: 'essay-fusszeile',
    template: 'essay',
    options: {},
    sets: {
      header: {
        slot_center: 'section',
        slot_right: 'author',
        text_case: 'smallcaps',
      },
      footer: { slot_left: 'title', slot_center: 'none', slot_right: 'page', divider: true },
      page_number: { page_style: 'prefix', number_format: 'roman_lower' },
    },
  },
  {
    name: 'monographie-kopfzeile-standard',
    template: 'monographie',
    options: { author: 'A. Autor' },
    sets: { header: { slot_left: 'title', slot_right: 'chapter_number' } },
  },
  {
    name: 'monographie-rechts',
    template: 'monographie',
    options: { title_page: false, contents: false },
    sets: { heading_1: { break_before: 'odd' } },
  },
  {
    name: 'monographie-einzelseiten',
    template: 'monographie',
    options: { title_page: false, contents: false },
    sets: {
      page: { facing: 'single', margin_inside: '4cm', margin_outside: '2cm' },
      heading_1: { break_before: 'odd' },
      header: {
        slot_left: 'title',
        slot_right: 'chapter_number',
        mirror: true,
        skip_chapter_start: false,
      },
    },
  },
  {
    name: 'monographie-doppelseiten',
    template: 'monographie',
    options: { title_page: false, contents: false },
    sets: {
      page: { facing: 'facing', margin_inside: '4cm', margin_outside: '2cm' },
      heading_1: { break_before: 'odd' },
      header: {
        slot_left: 'title',
        slot_right: 'chapter_number',
        mirror: true,
        skip_chapter_start: false,
      },
    },
  },
  {
    name: 'essay-randnoten-einzelseiten',
    template: 'essay',
    options: {},
    sets: { footnote: { placement: 'margin' }, page: { facing: 'single' } },
  },
  {
    name: 'essay-literatur',
    template: 'essay',
    options: {},
    sets: {
      bibliography: { title_text: 'Quellen', hanging_indent: '1.5em', entry_spacing: '1.2em' },
    },
  },
  {
    name: 'essay-beschriftung',
    template: 'essay',
    options: {},
    sets: {
      figure_caption: { caption_position: 'above', caption_separator: 'period', align: 'left' },
      table_caption: { caption_position: 'above', caption_separator: 'dash' },
      references: {
        supplement_figure: 'Abb.',
        supplement_table: 'Tab.',
        supplement_equation: 'Gl.',
      },
    },
  },
  {
    name: 'essay-tabellenabstand',
    template: 'essay',
    options: {},
    // A table has its own space before and after it; without, it keeps the figure's.
    sets: { table: { above: '2.5em', below: '3em' } },
  },
  {
    name: 'essay-listen',
    template: 'essay',
    options: {},
    extraSheets: {
      'zusatz/zusatz.typ': [
        '= Zusatz',
        '',
        '+ Erster Schritt',
        '+ Zweiter Schritt mit einem Fuß#footnote[Eine erste Fußnote.] und#footnote[Eine zweite, längere Fußnote, die über mehr als eine Zeile gehen soll, damit der Einzug sichtbar wird.] noch einer.',
        '',
        '- Punkt',
        '  - Unterpunkt',
        '- Noch ein Punkt',
        '',
        '```',
        'let x = 1',
        'print(x)',
        '```',
        '',
        '$ a^2 + b^2 = c^2 $',
        '',
      ].join('\n'),
    },
    sets: {
      list: {
        marker: 'dash',
        enum_format: 'letter_paren',
        marker_gap: '1em',
        item_spacing: '1em',
        list_indent: '1em',
        level_indent: '1em',
      },
      footnote: { note_gap: '1em', note_indent: '2em' },
      equation: { number_side: 'left', size: '1.2em' },
      code: { fill: '#eeeeee', padding: '0.6em', radius: '4pt' },
    },
  },
  {
    name: 'essay-farben',
    template: 'essay',
    options: {},
    sets: {
      palette: { accent: '#b00020', accent_secondary: '#2a6f3a' },
      heading_1: { color: 'accent' },
      heading_2: { color: 'accent_secondary' },
      link: { color: 'accent', underline: true },
      references: { color: 'accent', underline: true },
      highlight: { fill: '#ffd0d0' },
    },
  },
  {
    name: 'manuskript',
    template: 'manuskript',
    options: { author: 'A. Autor', subtitle: 'Eine Untersuchung' },
    comments: 'footnote',
    marks: 'show',
  },
  {
    name: 'monographie-kapitel',
    template: 'monographie',
    options: { author: 'A. Autor', subtitle: 'Eine Untersuchung' },
  },
  {
    name: 'zeitschrift',
    template: 'zeitschrift',
    options: { author: 'A. Autor' },
  },
  {
    name: 'tufte',
    template: 'tufte',
    options: { author: 'A. Autor' },
  },
  {
    name: 'bericht',
    template: 'bericht',
    options: {
      author: 'A. Autor',
      subtitle: 'Eine Untersuchung',
      list_of_figures: true,
      list_of_tables: true,
    },
  },
  {
    name: 'essay-klein',
    template: 'essay',
    options: { author: 'A. Autor' },
  },
  // A divider between two passages, in each template's own look and in each kind of mark.
  ...(['monographie', 'essay', 'bericht'] as const).map((template) => ({
    name: `${template}-trenner`,
    template,
    options: {},
    extraSheets: { 'zusatz/trenner.typ': TRENNER },
  })),
  // Tables with merged cells, a header of two rows, subheadings and a footer, and a table longer
  // than a page: with three rules, with a rule under every row, and in a grid.
  ...(['monographie', 'zeitschrift', 'bericht', 'manuskript'] as const).map((template) => ({
    name: `${template}-tabellen`,
    template,
    options: {},
    extraSheets: { 'zusatz/tabellen.typ': TABELLEN },
  })),
  // The look of a subheading and of the footer is the template's: bold, upright and on a ground.
  {
    name: 'monographie-tabellenteile',
    template: 'monographie',
    options: {},
    sets: {
      table: {
        subhead_bold: true,
        subhead_italic: false,
        subhead_fill: '#eeeeee',
        footer_bold: true,
        footer_fill: '#e0e0e0',
      },
    },
    extraSheets: { 'zusatz/tabellen.typ': TABELLEN },
  },
  // A mark of the template's own, and a rule of two lines.
  {
    name: 'monographie-trenner-eigen',
    template: 'monographie',
    options: {},
    sets: { divider: { divider_mark: 'custom', divider_text: '§ § §', color: '#b00020' } },
    extraSheets: { 'zusatz/trenner.typ': TRENNER },
  },
  {
    name: 'monographie-trenner-doppellinie',
    template: 'monographie',
    options: {},
    sets: { divider: { divider_mark: 'line', rule_style: 'double', rule_width: '0.6pt' } },
    extraSheets: { 'zusatz/trenner.typ': TRENNER },
  },
  {
    name: 'essay-doppellinien',
    template: 'essay',
    options: { author: 'A. Autor' },
    sets: {
      heading_1: {
        line_above: true,
        line_above_style: 'thick_thin',
        line_above_thickness: '2pt',
        line_below: true,
        line_below_style: 'thin_thick',
        line_below_thickness: '2pt',
      },
      heading_2: { line_below: true, line_below_style: 'double' },
      header: { divider: true, divider_style: 'double', slot_center: 'title' },
      footer: { divider: true, divider_style: 'thin_thick', divider_thickness: '1.5pt' },
    },
  },
  ...(['line', 'space'] as const).map((mark) => ({
    name: `monographie-trenner-${mark === 'line' ? 'linie' : 'abstand'}`,
    template: 'monographie',
    options: {},
    sets: { divider: { divider_mark: mark, color: '#b00020' } },
    extraSheets: { 'zusatz/trenner.typ': TRENNER },
  })),
  // The templates in the typefaces the app brings (`templates/fonts`), each with its title page
  // and, where it has them by default, its contents.
  ...(
    [
      'almanach',
      'bauhaus',
      'deco',
      'gazette',
      'handbuch',
      'klartext',
      'manifest',
      'raster',
      'roman',
      'salon',
      'terminal',
      // After typographers: these rest on initials, a chapter's number on a line of its own, a
      // ground behind a heading, and the letter case of the title page.
      'aldus',
      'baskerville',
      'bodoni',
      'gill',
      'knuth',
      'lubalin',
      'morris',
      'tschichold',
    ] as const
  ).map((template) => ({
    name: template,
    template,
    options: { author: 'A. Autor', subtitle: 'Eine Untersuchung' },
  })),
]

let dir: string | null = null
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

/** The SVG of each page of each variant exported in this run, for tests that look inside a page. */
const svgPages = new Map<string, string[]>()

async function exportPages(variant: (typeof VARIANTS)[number]): Promise<string[]> {
  dir = await mkdtemp(join(tmpdir(), 'wm-golden-'))
  const root = join(dir, 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  // The title page fields are the project's, not an option of the export.
  const author = variant.options['author']
  const titelei = await created.value.setTitelei({
    authors:
      variant.titelei?.authors ??
      (typeof author === 'string' && author !== '' ? [{ name: author, affiliation: '' }] : []),
    subtitle: typeof variant.options['subtitle'] === 'string' ? variant.options['subtitle'] : '',
    date: variant.titelei?.date ?? '',
    version: variant.titelei?.version ?? '',
  })
  if (!titelei.ok) throw new Error('no title page fields')
  await writeFile(join(root, 'library.bib'), variant.bib ?? BIB)
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, 'assets', 'bild.png'), PNG)
  for (const [path, text] of Object.entries({ ...SHEETS, ...variant.extraSheets })) {
    await mkdir(join(root, 'content', dirname(path)), { recursive: true })
    await writeFile(join(root, 'content', path), text)
  }
  for (const [slot, text] of Object.entries(variant.titelei?.parts ?? {})) {
    await mkdir(join(root, 'titelei'), { recursive: true })
    await writeFile(join(root, 'titelei', `${slot}.typ`), text)
  }
  const opened = await ProjectSession.open(fs)
  if (!opened.ok) throw new Error('not opened')
  const { templates, prelude } = await loadTemplates(TEMPLATES)
  const bundled = templates.find((t) => t.info.id === variant.template)!
  const template = variant.sets
    ? {
        ...bundled,
        files: bundled.files.map((f) =>
          f.path === 'style.toml'
            ? { ...f, content: setsToToml(mergeSets(parseSets(f.content), variant.sets!)) }
            : f,
        ),
      }
    : bundled
  const profile: ExportProfile = {
    ...defaultProfile(variant.citationStyle ?? 'apa-7'),
    template: variant.template,
    comments: variant.comments ?? 'remove',
    marks: variant.marks ?? 'hide',
    ...(variant.hyphenate !== undefined ? { hyphenate: variant.hyphenate } : {}),
    ...(variant.binding !== undefined ? { binding: variant.binding } : {}),
    ...variant.page,
    options: resolveOptions(template.info, variant.options),
  }
  const built = await opened.value.prepareExport(profile, template, prelude, { write: true })
  if (!built.ok) throw new Error('not prepared')
  execFileSync(
    binary,
    [
      'compile',
      '--root',
      root,
      '--ignore-system-fonts',
      // The fonts the app brings for the templates (Libertinus Math).
      '--font-path',
      join(TEMPLATES, 'fonts'),
      '--format',
      'svg',
      MAIN_FILE,
      '_build/golden-{0p}.svg',
    ],
    // The title page prints the date: pin it, or the pages would move every day.
    { cwd: root, stdio: 'pipe', env: { ...process.env, SOURCE_DATE_EPOCH: '1767225600' } },
  )
  const files = (await readdir(join(root, '_build')))
    .filter((f) => /^golden-\d+\.svg$/.test(f))
    .sort()
  const dump = process.env['GOLDEN_DUMP']
  if (dump) {
    await mkdir(join(dump, variant.name), { recursive: true })
    for (const file of files)
      await copyFile(join(root, '_build', file), join(dump, variant.name, file))
  }
  svgPages.set(
    variant.name,
    await Promise.all(files.map((file) => readFile(join(root, '_build', file), 'utf8'))),
  )
  const hashes: string[] = []
  for (const file of files)
    hashes.push(
      createHash('sha256')
        .update(await readFile(join(root, '_build', file)))
        .digest('hex')
        .slice(0, 16),
    )
  return hashes
}

describe.skipIf(!installed)('the compiler', () => {
  it(`is Typst ${TYPST_VERSION}, which the golden pages were made with`, () => {
    expect(version, `${binary} (set EZETTA_TYPST to another)`).toContain(` ${TYPST_VERSION}`)
  })
})

describe.skipIf(!installed || !pinned)('the pages of the bundled templates', () => {
  for (const variant of VARIANTS) {
    it(`${variant.name} is set as it was`, async () => {
      const pages = await exportPages(variant)
      const file = join(GOLDEN, `${variant.name}.json`)
      if (update || !existsSync(file)) {
        await mkdir(GOLDEN, { recursive: true })
        await writeFile(
          file,
          `${JSON.stringify({ pages: pages.length, hashes: pages }, null, 2)}\n`,
        )
        return
      }
      const expected = JSON.parse(await readFile(file, 'utf8')) as {
        pages: number
        hashes: string[]
      }
      expect(pages.length, 'the number of pages').toBe(expected.pages)
      const moved = pages.flatMap((hash, i) => (hash === expected.hashes[i] ? [] : [i + 1]))
      expect(moved, 'pages that are set differently').toEqual([])
    })
  }
})

/**
 * Where the text of a page reaches: the last glyph of each line, the median over the lines (so a
 * note in the margin does not count). Typst places groups with `translate(x y)` and lines of text
 * with `matrix(1 0 0 -1 x y)`, each glyph a `<use x="…">` inside.
 * With `far`, the line that reaches furthest: where the text's right edge is, less the width of its
 * last letter.
 */
const rightEdge = (svg: string, far = false): number => {
  const ends = new Map<number, number>()
  const stack: [number, number][] = []
  let x = 0
  let y = 0
  for (const [tag] of svg.split('<defs>')[0]!.matchAll(/<g\b[^>]*>|<\/g>|<use\b[^>]*>/g)) {
    if (tag === '</g>') {
      const [dx, dy] = stack.pop()!
      x -= dx
      y -= dy
    } else if (tag.startsWith('<g')) {
      const move = /translate\((\S+) (\S+)\)|matrix\((?:\S+ ){4}(\S+) (\S+)\)/.exec(tag)
      const dx = move ? Number(move[1] ?? move[3]) : 0
      const dy = move ? Number(move[2] ?? move[4]) : 0
      if (tag.endsWith('/>')) continue
      stack.push([dx, dy])
      x += dx
      y += dy
    } else {
      const line = Math.round(y)
      const at = x + Number(/ x="([^"]+)"/.exec(tag)?.[1] ?? 0)
      ends.set(line, Math.max(ends.get(line) ?? at, at))
    }
  }
  const sorted = [...ends.values()].sort((a, b) => a - b)
  return far ? (sorted[sorted.length - 1] ?? 0) : (sorted[Math.floor(sorted.length / 2)] ?? 0)
}

/** How far down a page its first line of text stands, in points (the smallest baseline). */
const firstLine = (svg: string): number => {
  const stack: number[] = []
  let y = 0
  let top = Infinity
  for (const [tag] of svg.split('<defs>')[0]!.matchAll(/<g\b[^>]*>|<\/g>|<use\b[^>]*>/g)) {
    if (tag === '</g>') y -= stack.pop()!
    else if (tag.startsWith('<g')) {
      if (tag.endsWith('/>')) continue
      const move = /translate\(\S+ (\S+)\)|matrix\((?:\S+ ){5}(\S+)\)/.exec(tag)
      const dy = move ? Number(move[1] ?? move[2]) : 0
      stack.push(dy)
      y += dy
    } else top = Math.min(top, y)
  }
  return top
}

describe.skipIf(!installed || !pinned)('the page of a document', () => {
  const PT = 72 / 2.54
  const plain = { title_page: false, contents: false }
  /** The pages of a template on a paper, and where its style says the text stands there. */
  const set = async (name: string, template: string, page: PageChoice, sets?: Sets) => {
    await exportPages({ name, template, options: plain, page, ...(sets ? { sets } : {}) })
    const { templates } = await loadTemplates(TEMPLATES)
    const style = templates
      .find((t) => t.info.id === template)!
      .files.find((f) => f.path === 'style.toml')!.content
    const merged = sets ? setsToToml(mergeSets(parseSets(style), sets)) : style
    return {
      pages: svgPages.get(name)!,
      geometry: pageGeometry(withPage(parseStyle(merged).style, page)),
    }
  }
  const sizeOf = (svg: string): [number, number] => {
    const box = /viewBox="0 0 (\S+) (\S+)"/.exec(svg)!
    return [Number(box[1]), Number(box[2])]
  }

  it('is the paper the setup names, whatever the template was drawn for', async () => {
    const own = await set('page-own', 'roman', {})
    expect(sizeOf(own.pages[0]!)[0]).toBeCloseTo(12.5 * PT, 0)
    expect(sizeOf(own.pages[0]!)[1]).toBeCloseTo(20.5 * PT, 0)
    const a4 = await set('page-a4', 'roman', { paper: 'a4' })
    expect(sizeOf(a4.pages[0]!)[0]).toBeCloseTo(21 * PT, 0)
    expect(sizeOf(a4.pages[0]!)[1]).toBeCloseTo(29.7 * PT, 0)
    const across = await set('page-across', 'roman', { paper: 'a5', orientation: 'landscape' })
    expect(sizeOf(across.pages[0]!)[0]).toBeCloseTo(21 * PT, 0)
    const custom = await set('page-custom', 'roman', {
      paper: 'custom',
      pageWidth: '16cm',
      pageHeight: '9in',
    })
    expect(sizeOf(custom.pages[0]!)[0]).toBeCloseTo(16 * PT, 0)
    expect(sizeOf(custom.pages[0]!)[1]).toBeCloseTo(9 * 72, 0)
  })

  it('keeps a line no longer than the template allows, the margins taking the rest', async () => {
    // Single pages, so the inside margin is the left one on every page.
    const held = await set('page-held', 'roman', { paper: 'a4', facing: 'single' })
    expect(held.geometry.capped).toBe(true)
    // Where the app says the text ends is where the compiler ends it.
    const right = (held.geometry.width - held.geometry.outside) * PT
    expect(right - rightEdge(held.pages[1]!, true)).toBeGreaterThanOrEqual(0)
    expect(right - rightEdge(held.pages[1]!, true)).toBeLessThan(9)
    // Without a longest line the text runs to the template's own margin, far beyond.
    const free = await set(
      'page-free',
      'roman',
      { paper: 'a4', facing: 'single' },
      { page: { measure: INHERIT } },
    )
    expect(free.geometry.capped).toBe(false)
    const wide = (free.geometry.width - free.geometry.outside) * PT
    expect(wide - rightEdge(free.pages[1]!, true)).toBeGreaterThanOrEqual(0)
    expect(wide - rightEdge(free.pages[1]!, true)).toBeLessThan(9)
    expect(wide - right).toBeGreaterThan(50)
  })

  it('takes a margin as a share of the page', async () => {
    const page = { paper: 'a4', facing: 'single' } as const
    const share = await set('page-share', 'roman', page, {
      page: { margin_top: '10%', margin_outside: '20%', measure: INHERIT },
      heading_1: { above: '0cm' },
    })
    const fixed = await set('page-fixed', 'roman', page, {
      page: { margin_top: '2.97cm', margin_outside: '4.2cm', measure: INHERIT },
      heading_1: { above: '0cm' },
    })
    expect(firstLine(share.pages[0]!)).toBeCloseTo(firstLine(fixed.pages[0]!), 0)
    expect(rightEdge(share.pages[1]!, true)).toBeCloseTo(rightEdge(fixed.pages[1]!, true), 0)
    expect((21 - 4.2) * PT - rightEdge(share.pages[1]!, true)).toBeGreaterThanOrEqual(0)
    expect((21 - 4.2) * PT - rightEdge(share.pages[1]!, true)).toBeLessThan(9)
  })
})

describe.skipIf(!installed || !pinned)('the space above a heading', () => {
  // No title page, no contents, nothing at the head or the foot: page 1 starts with the chapter.
  const bare = { slot_left: 'none', slot_center: 'none', slot_right: 'none' }
  const opening = async (name: string, heading: Record<string, string>): Promise<number> => {
    await exportPages({
      name,
      template: 'monographie',
      options: { title_page: false, contents: false },
      sets: { header: bare, footer: bare, heading_1: heading },
    })
    return firstLine(svgPages.get(name)![0]!)
  }
  const CM = 72 / 2.54

  it('is kept when the heading starts a page of its own: a chapter opens lower', async () => {
    const top = await opening('opening-top', { above: '0cm' })
    const sunk = await opening('opening-sunk', { above: '3cm' })
    expect(sunk - top).toBeCloseTo(3 * CM, 0)
  })

  it('can be a share of the height the text has on the page', async () => {
    // Monographie on A4: a tenth of the page above and below the text, which is 23.76 cm high.
    const top = await opening('opening-top', { above: '0cm' })
    const share = await opening('opening-share', { above: '12.5%' })
    expect(share - top).toBeCloseTo(0.125 * 23.76 * CM, 0)
    // Without a page of its own the heading is set as any block: the share compiles and is dropped.
    const none = await opening('opening-share-none', { above: '12.5%', break_before: 'none' })
    expect(none - top).toBeCloseTo(0, 0)
  })

  it('is dropped at the top of a page the heading does not start', async () => {
    const top = await opening('opening-top', { above: '0cm', break_before: 'none' })
    const sunk = await opening('opening-none', { above: '3cm', break_before: 'none' })
    expect(sunk - top).toBeCloseTo(0, 0)
  })
})

/** Where each line of a page starts: its baseline and its first glyph, from the top down. */
const lineStarts = (svg: string): { y: number; x: number }[] => {
  const starts = new Map<number, number>()
  const stack: [number, number][] = []
  let x = 0
  let y = 0
  for (const [tag] of svg.split('<defs>')[0]!.matchAll(/<g\b[^>]*>|<\/g>|<use\b[^>]*>/g)) {
    if (tag === '</g>') {
      const [dx, dy] = stack.pop()!
      x -= dx
      y -= dy
    } else if (tag.startsWith('<g')) {
      const move = /translate\((\S+) (\S+)\)|matrix\((?:\S+ ){4}(\S+) (\S+)\)/.exec(tag)
      const dx = move ? Number(move[1] ?? move[3]) : 0
      const dy = move ? Number(move[2] ?? move[4]) : 0
      if (tag.endsWith('/>')) continue
      stack.push([dx, dy])
      x += dx
      y += dy
    } else {
      const line = Math.round(y * 10) / 10
      const at = x + Number(/ x="([^"]+)"/.exec(tag)?.[1] ?? 0)
      starts.set(line, Math.min(starts.get(line) ?? at, at))
    }
  }
  return [...starts].map(([line, at]) => ({ y: line, x: at })).sort((a, b) => a.y - b.y)
}

describe.skipIf(!installed || !pinned)('the opening of a chapter', () => {
  // No title page, no contents, nothing at the head or the foot: page 1 starts with the chapter.
  const bare = { slot_left: 'none', slot_center: 'none', slot_right: 'none' }
  const opening = async (
    name: string,
    sets: Record<string, Record<string, string | boolean>>,
  ): Promise<string> => {
    await exportPages({
      name,
      template: 'monographie',
      options: { title_page: false, contents: false },
      sets: { header: bare, footer: bare, ...sets },
    })
    return svgPages.get(name)![0]!
  }
  const CM = 72 / 2.54

  it('sets the first lines of its text beside an initial, and the lines after them under it', async () => {
    const plain = lineStarts(await opening('initial-none', {}))
    const sunk = lineStarts(await opening('initial-three', { initial: { initial_lines: '3' } }))
    const startOf = (lines: { y: number; x: number }[], y: number): number | undefined =>
      lines.find((line) => Math.abs(line.y - y) < 0.5)?.x
    // The lines that start further right than they did: the first two of the chapter's text (the
    // letter stands on the third line's baseline, so that line starts with it, where it did).
    const moved = sunk.filter((line) => {
      const before = startOf(plain, line.y)
      return before !== undefined && line.x > before + 5
    })
    expect(moved).toHaveLength(2)
    expect(moved[1]!.x).toBeCloseTo(moved[0]!.x, 1)
    // The same lines of text, at the same height: the letter takes room beside them, none above.
    expect(sunk.slice(0, 6).map((line) => line.y)).toEqual(plain.slice(0, 6).map((line) => line.y))
  })

  it('puts the number of the chapter on a line of its own, as far over the title as it says', async () => {
    const number = { number_depth: '1' }
    const inline = lineStarts(await opening('number-inline', { heading: number }))
    const near = lineStarts(
      await opening('number-line', {
        heading: number,
        heading_1: { number_line: true },
        heading_1_number: { below: '0cm' },
      }),
    )
    const far = lineStarts(
      await opening('number-line-far', {
        heading: number,
        heading_1: { number_line: true },
        heading_1_number: { below: '2cm' },
      }),
    )
    // One line more at the top of the page, and the title under it.
    expect(near[1]!.y).toBeGreaterThan(inline[0]!.y + 5)
    expect(far[1]!.y - near[1]!.y).toBeCloseTo(2 * CM, 0)
  })

  it('draws a rule over a heading as one line or as two, a heavy and a fine one', async () => {
    /** The strokes of a page in a colour, by their weight. */
    const strokes = (svg: string, colour: string): number[] =>
      [...svg.matchAll(/<path\b[^>]*>/g)]
        .map(([tag]) => tag)
        .filter((tag) => tag.includes(`stroke="${colour}"`))
        .map((tag) => Number(/stroke-width="([^"]+)"/.exec(tag)?.[1] ?? 0))
    const line = { line_above: true, line_above_color: '#12ab34', line_above_thickness: '2pt' }
    const single = strokes(await opening('rule-single', { heading_1: line }), '#12ab34')
    const pair = strokes(
      await opening('rule-pair', { heading_1: { ...line, line_above_style: 'thick_thin' } }),
      '#12ab34',
    )
    const alike = strokes(
      await opening('rule-alike', { heading_1: { ...line, line_above_style: 'double' } }),
      '#12ab34',
    )
    expect(single).toEqual([2])
    // The heavy line is the weight that is set, the fine one three tenths of it, in that order.
    expect(pair).toHaveLength(2)
    expect(pair[0]).toBeCloseTo(2, 2)
    expect(pair[1]).toBeCloseTo(0.6, 2)
    expect(alike).toEqual([2, 2])
  })

  it('draws a ground behind a heading that has one, and none otherwise', async () => {
    const without = await opening('ground-none', {})
    const withOne = await opening('ground', {
      heading_1: { fill: '#12ab34', color: '#ffffff', padding: '0.5em' },
    })
    expect(without).not.toContain('#12ab34')
    expect(withOne).toContain('#12ab34')
  })
})

describe.skipIf(!installed || !pinned)('the margin notes and the front matter', () => {
  it('leave the title page and the contents as they are with notes at the foot of the page', async () => {
    const read = async (name: string): Promise<string[]> =>
      (JSON.parse(await readFile(join(GOLDEN, `${name}.json`), 'utf8')) as { hashes: string[] })
        .hashes
    const margin = await read('monographie-randnoten')
    const foot = await read('monographie-randnoten-unten')
    // Page 1 is the title page, page 2 the contents (its numbers differ: the text is longer), page 3 the text.
    expect(margin[0]).toBe(foot[0])
    expect(margin[2]).not.toBe(foot[2])
  })

  it('give the contents the full width of the page, as without notes in the margin', async () => {
    const margin = await exportPages(VARIANTS.find((v) => v.name === 'monographie-randnoten')!)
    const foot = await exportPages(VARIANTS.find((v) => v.name === 'monographie-randnoten-unten')!)
    // The narrower text never takes fewer pages (with the chapters' openings it takes as many here).
    expect(margin.length).toBeGreaterThanOrEqual(foot.length)
    const contentsOf = (name: string) => svgPages.get(name)![1]!
    const wide = rightEdge(contentsOf('monographie-randnoten-unten'))
    const mine = rightEdge(contentsOf('monographie-randnoten'))
    expect(Math.abs(wide - mine)).toBeLessThan(3)
    // The text on page 3 stops where the notes' column begins, well short of that.
    const text = rightEdge(svgPages.get('monographie-randnoten')![2]!)
    expect(text).toBeLessThan(wide - 100)
  })
})
