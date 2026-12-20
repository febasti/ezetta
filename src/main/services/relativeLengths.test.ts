import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BUILD_DIR, MAIN_FILE } from '@core/export/build'
import { mergeSets, parseSets, setsToToml } from '@core/export/custom'
import type { Sets } from '@core/export/custom'
import { ELEMENTS, mayBeRelative } from '@core/export/elements'
import { defaultProfile } from '@core/export/profile'
import type { ExportProfile } from '@core/export/profile'
import { resolveOptions } from '@core/export/template'
import { ProjectSession } from '@core/project/session'
import { bundledCiteStyle, loadTemplates } from './exporter'
import { findTypst } from './mathRenderer'
import { createRootedFs } from './rootedFs'

/**
 * The lengths the registry lets be a percentage (`RELATIVE_LENGTHS`), set by the real Typst with
 * the app's engine: a document that holds every element is exported with each of them a
 * percentage, in every setting the engine has a way of its own for (a title page or a title block,
 * one column or two, the notes at the foot or in the margin), and the compiler finishes. Most
 * lengths stop it with a percentage, so a length is named in the registry only when this passes.
 * Where it does not, the test says which of them the compiler refuses on its own.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')
const TEMPLATE = 'monographie'
const SHARE = '4%'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)
const BIB =
  '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie mit einem Titel, der gewiss mehr als eine Zeile der Seite füllt und dann noch ein Stück weitergeht}, year = {2020}, publisher = {Verlag}}\n' +
  '@article{jones2019, author = {Jones, Mary and Müller, Jörg}, title = {Ein Aufsatz}, journal = {Zeitschrift}, year = {2019}}\n' +
  '@book{hdt, author = {Herodot}, shorthand = {Hdt.}}\n'

const LONG =
  'Dieser Absatz ist lang genug, um mehrere Zeilen zu füllen und zu zeigen, wie der Text gesetzt ist, ' +
  'wie die Silben getrennt werden und wie der Blocksatz aussieht, wenn viele Wörter hintereinander stehen. '

/** Every element of a text: headings of each level, lists, quotes, a divider, formulas, code, figures, a table, notes. */
const SHEETS: Record<string, string> = {
  'einleitung/einleitung.typ': [
    '= Einleitung mit einem Titel, der gewiss über mehr als eine Zeile der Seite geht <sec-einleitung>',
    '',
    `${LONG}${LONG} Ein Beleg @smith2020[S. 4], mehrere @smith2020 @jones2019 und eine Stelle @hdt[1,5].#footnote[Eine Fußnote mit @jones2019, lang genug für mehr als eine Zeile, damit man sieht, wie sie gesetzt ist.]`,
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
    '  - Ein Punkt darunter',
    '- Zweiter Punkt mit mehr Text, der über mehr als eine Zeile geht, weil er lang genug dafür ist',
    '',
    '+ Erster nummerierter Punkt',
    '+ Zweiter nummerierter Punkt',
    '',
    '/ Begriff: Eine Beschreibung, lang genug für mehr als eine Zeile, damit man den Einzug der folgenden Zeilen sieht.',
    '/ Zweiter: Noch eine.',
    '',
    `${LONG}`,
    '',
    '#divider()',
    '',
    `${LONG}`,
  ].join('\n'),
  'methoden/design.typ': [
    '= Methoden <sec-methoden>',
    '',
    '#quote(block: true, attribution: [Goethe, _Faust_])[Habe nun, ach! Philosophie, Juristerei und Medizin.] <epigraph>',
    '',
    `Siehe @sec-einleitung, @sec-frage, @eq-energie, @fig-bild, @lst-code und @tbl-werte. ${LONG}`,
    '',
    '#quote(block: true, attribution: [@smith2020[S. 12]])[Ein langes Zitat, das in einem eigenen Block steht und über mehrere Zeilen geht, damit man den Einzug sieht.]',
    '',
    '#quote(block: true, attribution: [@smith2020[S. 3]])[Nemo enim ipsam voluptatem, quia voluptas sit, aspernatur aut odit aut fugit.]',
    '',
    '#quote(block: true, attribution: [Übers. d. Verf.])[Niemand nämlich verschmäht die Lust selbst, weil sie Lust ist, oder hasst sie oder flieht sie.] <translation>',
    '',
    '$ E = m c^2 + sum_(i=1)^n a_i $ <eq-energie>',
    '',
    'Eine Formel im Text $x^2 + y^2 = z^2$ mit `code` daneben.',
    '',
    '```python',
    'x = 1',
    '```',
    '',
    '#figure(caption: [Ein Listing])[\n```\ny = 2\n```\n] <lst-code>',
    '',
    '#figure(image("assets/bild.png", width: 40%), caption: [Ein Bild mit einer Beschriftung, die über mehr als eine Zeile geht, wo sie nur so breit ist wie das Bild]) <fig-bild>',
    '',
    '#image("assets/bild.png", width: 30%)',
    '',
    '#figure(table(columns: 3, table.header[A][B][C], [1], [2], [3], [4], [5], [6], table.footer[S][7][9]), caption: [Werte]) <tbl-werte>',
    '',
    `${LONG}${LONG}`,
  ].join('\n'),
}

const TITELEI = {
  authors: [
    { name: 'A. Autor', affiliation: 'Universität Beispiel' },
    { name: 'B. Beispiel', affiliation: 'Institut für Proben' },
  ],
  subtitle: 'Eine Untersuchung',
  date: '2026-10-31',
  version: '1.2',
  head: 'Universität Beispiel\nInstitut für Proben',
  foot: 'Dissertation zur Erlangung des Doktorgrades\nBetreut von C. Dritte',
  image: 'assets/bild.png',
}
const PARTS: Record<string, string> = {
  dedication: 'Für alle, die zuhören.',
  abstract: `Die Arbeit untersucht, wie sich der Blick des Erzählers verändert. ${LONG}`,
  preface: `Dieses Buch ist aus Vorlesungen entstanden. ${LONG}`,
  acknowledgements: 'Mein Dank gilt allen, die gelesen haben.',
}

/** Everything a template can switch on, so that the engine reads every length. */
const ALL_ON: Sets = {
  heading: { line_above: true, line_below: true, number_style: 'hanging' },
  heading_1: { fill: '#eeeeee', line_above: true, line_below: true },
  heading_2: { fill: '#eeeeee', line_above: true, line_below: true },
  heading_3: { line_above: true, line_below: true },
  heading_4: { line_above: true, line_below: true },
  title_page: {
    border_top: true,
    border_bottom: true,
    border_left: true,
    border_right: true,
    fill: '#ddeeff',
    padding: '1cm',
  },
  title_page_title: { line_above: true, line_below: true },
  title_page_mark: { divider_mark: 'line' },
  divider: { divider_mark: 'line' },
  header: { divider: true, slot_left: 'chapter_number', slot_right: 'page' },
  footer: { divider: true, slot_center: 'page' },
  quote: { border_left: true, fill: '#f4f4f4', padding: '0.5em' },
  terms: { border_left: true, fill: '#f4f4f4', padding: '0.5em' },
  code: { box_border: 'around', fill: '#f4f4f4', padding: '0.5em', line_numbers: true },
  figure: { frame_width: '1pt', frame_radius: '2pt', frame_distance: '3pt' },
  figure_caption: { caption_fit: true },
  table_caption: { caption_fit: true },
  initial: { initial_lines: '3' },
}

const LISTS = {
  contents: true,
  list_of_figures: true,
  list_of_tables: true,
  list_of_listings: true,
  list_of_short_forms: true,
}

/** The settings in which the engine goes other ways with the same lengths. */
const SETTINGS: {
  name: string
  options: Record<string, string | boolean>
  sets: Sets
  citationStyle: string
}[] = [
  {
    name: 'a title page, one column, notes at the foot',
    options: LISTS,
    sets: {},
    citationStyle: 'apa-7',
  },
  {
    name: 'a title block across two columns, a chapter’s number on its own line',
    options: { ...LISTS, title_place: 'head' },
    sets: {
      page: { columns: '2' },
      figure: { span_columns: true },
      translation: { translation_position: 'side' },
      heading: { number_style: 'inline' },
      heading_1: { number_line: true },
      table: { border_style: 'booktabs' },
    },
    citationStyle: 'ieee',
  },
  {
    name: 'notes in the margin, headings beside the text, the title page’s text narrow',
    options: LISTS,
    sets: {
      footnote: { placement: 'margin', marker_style: 'brackets' },
      heading_2: { heading_place: 'beside' },
      title_page: { text_block: 'center' },
      table: { border_style: 'grid' },
    },
    citationStyle: 'apa-7',
  },
  {
    name: 'a title block in the text, citations in footnotes',
    options: { ...LISTS, title_place: 'head' },
    sets: { title_head: { span_columns: false }, footnote: { marker_style: 'brackets' } },
    citationStyle: 'chicago-notes',
  },
]

/** Every length that may be a percentage, as one. */
const PAIRS = ELEMENTS.flatMap((def) =>
  def.props.filter((prop) => mayBeRelative(def.id, prop)).map((prop) => [def.id, prop] as const),
)
const setsOf = (pairs: readonly (readonly [string, string])[]): Sets => {
  const sets: Sets = {}
  for (const [element, prop] of pairs) (sets[element] ??= {})[prop] = SHARE
  return sets
}

let dir: string | null = null
let root = ''
let session: ProjectSession | null = null

beforeAll(async () => {
  if (!installed) return
  dir = await mkdtemp(join(tmpdir(), 'wm-relative-'))
  root = join(dir, 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit über einen Gegenstand', 'de')
  if (!created.ok) throw new Error('no project')
  if (!(await created.value.setTitelei(TITELEI)).ok) throw new Error('no title page fields')
  await writeFile(join(root, 'library.bib'), BIB)
  if (!(await created.value.addBibliography('library.bib')).ok) throw new Error('no literature')
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, 'assets', 'bild.png'), PNG)
  for (const [path, text] of Object.entries(SHEETS)) {
    await mkdir(join(root, 'content', dirname(path)), { recursive: true })
    await writeFile(join(root, 'content', path), text)
  }
  await mkdir(join(root, 'titelei'), { recursive: true })
  for (const [slot, text] of Object.entries(PARTS))
    await writeFile(join(root, 'titelei', `${slot}.typ`), text)
  const opened = await ProjectSession.open(fs)
  if (!opened.ok) throw new Error('not opened')
  session = opened.value
})
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

/**
 * Exports the document in a setting with values of its own over the template's, as a writer's own
 * template would have them, and compiles it. Gives the style the compiler was handed and what it
 * said when it did not finish (null when it did).
 */
async function compile(
  setting: (typeof SETTINGS)[number],
  over: Sets,
): Promise<{ style: string; failed: string | null }> {
  const { templates, prelude } = await loadTemplates(TEMPLATES)
  const bundled = templates.find((t) => t.info.id === TEMPLATE)!
  const sets = mergeSets(mergeSets(ALL_ON, setting.sets), over)
  const template = {
    ...bundled,
    files: bundled.files.map((f) =>
      f.path === 'style.toml'
        ? { ...f, content: setsToToml(mergeSets(parseSets(f.content), sets)) }
        : f,
    ),
  }
  const profile: ExportProfile = {
    ...defaultProfile(setting.citationStyle),
    template: TEMPLATE,
    options: resolveOptions(template.info, setting.options),
  }
  const built = await session!.prepareExport(profile, template, prelude, {
    write: true,
    citeproc: await bundledCiteStyle(TEMPLATES, profile.citationStyle),
  })
  if (!built.ok) throw new Error('not prepared')
  const done = spawnSync(
    binary,
    [
      'compile',
      '--root',
      root,
      '--ignore-system-fonts',
      '--font-path',
      join(TEMPLATES, 'fonts'),
      MAIN_FILE,
      `${BUILD_DIR}/relative.pdf`,
    ],
    // A compile that does not end is stopped and counts as one that failed.
    { cwd: root, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' },
  )
  const style = await readFile(join(root, BUILD_DIR, 'template', 'style.typ'), 'utf8')
  return { style, failed: done.status === 0 ? null : done.stderr || 'the compiler did not end' }
}

describe('the lengths that may be a percentage', () => {
  it('are lengths of the page, of widths, of the space around blocks and of the title page', () => {
    // Not a list to keep in step with the registry: a count that says the test has what to try.
    expect(PAIRS.length).toBeGreaterThan(50)
    expect(PAIRS).toContainEqual(['page', 'margin_top'])
    expect(PAIRS).not.toContainEqual(['body', 'size'])
  })
})

describe.skipIf(!installed)('a document with every relative length a percentage', () => {
  for (const setting of SETTINGS) {
    it(`compiles with ${setting.name}`, async () => {
      // The document itself compiles: what fails after this is a percentage.
      expect((await compile(setting, {})).failed).toBeNull()
      const all = await compile(setting, setsOf(PAIRS))
      // Each percentage passed the check and stands in the style the compiler read.
      for (const [element, prop] of PAIRS) {
        const line = all.style.split('\n').find((l) => l.startsWith(`  ${element}: (`)) ?? ''
        expect(line, `${element}.${prop}`).toMatch(new RegExp(`[(,] ?${prop}: ${SHARE}[,)]`))
      }
      if (all.failed === null) return
      // Which of them the compiler does not take: each on its own.
      const refused: string[] = []
      for (const pair of PAIRS)
        if ((await compile(setting, setsOf([pair]))).failed !== null) refused.push(pair.join('.'))
      expect(refused.length > 0 ? refused : all.failed).toEqual([])
    }, 120_000)
  }
})
