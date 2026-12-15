import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultProfile } from '@core/export/profile'
import type { ExportProfile } from '@core/export/profile'
import type { ExportSelection } from '@core/export/selection'
import { ProjectSession } from '@core/project/session'
import { createExporter, spawnCompiler, spawnEvaluator } from './exporter'
import { findTypst } from './mathRenderer'
import type { ProjectHost } from './projectHost'
import { createRootedFs } from './rootedFs'

/**
 * An export of a selection, compiled by the real Typst: the printed sheets carry the numbers the
 * whole document gives them, whatever the template, and a reference to a sheet left out compiles.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')

/** A 1 × 1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

const SHEETS: Record<string, string> = {
  'a/eins.typ': [
    '= Eins <sec-eins>',
    '',
    'Text#footnote[Eins.] mit Kommentar. /* Noch offen */',
    '',
    '#figure(image("assets/bild.png", width: 20%), caption: [Erstes Bild]) <fig-eins>',
  ].join('\n'),
  'b/zwei.typ': [
    '= Zwei <sec-zwei>',
    '',
    '== Zwei A <sec-zwei-a>',
    '',
    'Mehr#footnote[Zwei.] und mehr#footnote[Drei.]',
    '',
    '$ E = m c^2 $ <eq-energie>',
    '',
    '#figure(image("assets/bild.png", width: 20%), caption: [Zweites Bild]) <fig-zwei>',
    '',
    '#figure(table(columns: 2, [a], [b]), caption: [Werte]) <tbl-werte>',
    '',
    '#figure(caption: [Ein Listing])[',
    '```',
    'x = 1',
    '```',
    '] <lst-code>',
  ].join('\n'),
  'c/drei.typ': [
    '= Drei <sec-drei>',
    '',
    '== Drei A',
    '',
    'Siehe @sec-zwei-a, @fig-zwei, @tbl-werte, @eq-energie und @lst-code.#footnote[Vier.]',
    '',
    '$ a^2 + b^2 = c^2 $',
    '',
    '#figure(image("assets/bild.png", width: 20%), caption: [Drittes Bild])',
    '',
    // References in a cell and in a caption lead into the sheets left out, as those of the text do.
    '#figure(table(columns: 2, [c], [siehe @fig-zwei]), caption: [Mehr Werte, vgl. @tbl-werte])',
    '',
    '#figure(caption: [Noch ein Listing])[',
    '```',
    'y = 2',
    '```',
    ']',
  ].join('\n'),
}

/**
 * What Typst numbered: the headings, the figures by kind, the block formulas, the notes, and the
 * counter of the notes in the margin where each note is.
 */
const NUMBERS = `{
  let first(c, at) = c.at(at).first()
  (
    headings: query(heading).filter(h => h.outlined and h.numbering != none).map(h => counter(heading).at(h.location()).map(str).join(".")),
    figures: query(figure).filter(f => f.numbering != none).map(f => repr(f.kind) + " " + str(first(counter(figure.where(kind: f.kind)), f.location()))),
    equations: query(math.equation.where(block: true)).map(e => first(counter(math.equation), e.location())),
    footnotes: query(footnote).map(f => first(counter(footnote), f.location())),
    margin: query(footnote).map(f => first(counter("marginalia-note"), f.location())),
  )
}`

interface Numbers {
  headings: string[]
  figures: string[]
  equations: number[]
  footnotes: number[]
  margin: number[]
}

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

/** Texts of the Titelei with a note, a figure and a formula each, which count on their own. */
const TITELEI: Record<string, string> = {
  'titelei/preface.typ': [
    'Dank an alle.#footnote[Im Vorwort.]',
    '',
    '#figure(image("assets/bild.png", width: 20%), caption: [Bild im Vorwort]) <fig-vorwort>',
    '',
    '$ x = 1 $',
  ].join('\n'),
  'titelei/acknowledgements.typ': 'Danke.#footnote[In der Danksagung.]',
}

async function project(titelei: Record<string, string> = {}) {
  dir = await mkdtemp(join(tmpdir(), 'wm-selection-'))
  const root = join(dir, 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, 'assets', 'bild.png'), PNG)
  for (const [path, text] of Object.entries(SHEETS)) {
    await mkdir(join(root, 'content', dirname(path)), { recursive: true })
    await writeFile(join(root, 'content', path), text)
  }
  for (const [path, text] of Object.entries(titelei)) {
    await mkdir(join(root, dirname(path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  const opened = await ProjectSession.open(fs)
  if (!opened.ok) throw new Error('not opened')
  return { root, session: opened.value, target: join(dir, 'out', 'Teil.pdf') }
}

function exporter(session: ProjectSession, root: string, target: string | null = null) {
  const host = { session: () => session, root } as unknown as ProjectHost
  return createExporter({
    host,
    templatesDir: TEMPLATES,
    compiler: spawnCompiler(binary),
    evaluate: spawnEvaluator(binary),
    available: () => Promise.resolve(installed),
    pickSavePath: () => Promise.resolve(target),
    log: () => undefined,
  })
}

/** Makes the preview's files with the profile and the selection, and asks Typst for its numbers. */
async function numbersOf(
  session: ProjectSession,
  root: string,
  profile: ExportProfile,
  selection?: ExportSelection,
): Promise<Numbers> {
  const preview = await exporter(session, root).preview(profile, selection)
  expect(preview).toMatchObject({ ok: true })
  const run = await spawnEvaluator(binary)(root, NUMBERS, {
    fontPaths: [join(TEMPLATES, 'fonts')],
  })
  expect(run.code).toBe(0)
  return JSON.parse(run.stdout) as Numbers
}

describe.skipIf(!installed)('an export of a selection, with the real Typst compiler', () => {
  it('prints the chosen sheets with the numbers the whole document gives them', async () => {
    const { root, session } = await project()
    const profile = defaultProfile('apa-7')
    const whole = await numbersOf(session, root, profile)
    expect(whole.headings).toEqual(['1', '2', '2.1', '3', '3.1'])
    expect(whole.figures).toEqual([
      'image 1',
      'image 2',
      'table 1',
      'raw 1',
      'image 3',
      'table 2',
      'raw 2',
    ])
    expect(whole.equations).toEqual([1, 2])
    expect(whole.footnotes).toEqual([1, 2, 3, 4])

    // The third chapter alone: what it has, numbered as in the whole.
    const third = await numbersOf(session, root, profile, {
      sheets: ['c/drei.typ'],
      titelei: false,
    })
    expect(third).toMatchObject({
      headings: ['3', '3.1'],
      figures: ['image 3', 'table 2', 'raw 2'],
      equations: [2],
      footnotes: [4],
    })
    // Its references to the second chapter are text: there is nothing in the PDF to link to.
    const copy = await readFile(join(root, '_build/content/c/drei.typ'), 'utf8')
    expect(copy).toContain(
      'Siehe Abschnitt 2.1, Abbildung 2, Tabelle 1, Gleichung (1) und Listing 1.',
    )

    // With a gap: the first and the third chapter.
    const gap = await numbersOf(session, root, profile, {
      sheets: ['a/eins.typ', 'c/drei.typ'],
      titelei: false,
    })
    expect(gap).toMatchObject({
      headings: ['1', '3', '3.1'],
      figures: ['image 1', 'image 3', 'table 2', 'raw 2'],
      footnotes: [1, 4],
    })
  })

  it('counts the Titelei on its own: the text starts at one after it, with or without it', async () => {
    const { root, session } = await project(TITELEI)
    // A title page: the Titelei's texts stand together in the front matter and count together.
    const profile = defaultProfile('apa-7')
    const whole = await numbersOf(session, root, profile)
    expect(whole).toMatchObject({
      headings: ['1', '2', '2.1', '3', '3.1'],
      figures: ['image 1', 'image 1', 'image 2', 'table 1', 'raw 1', 'image 3', 'table 2', 'raw 2'],
      equations: [1, 1, 2],
      footnotes: [1, 2, 1, 2, 3, 4],
    })
    // The third chapter alone, without the Titelei and with it: the same numbers as in the whole.
    for (const titelei of [false, true]) {
      const third = await numbersOf(session, root, profile, { sheets: ['c/drei.typ'], titelei })
      expect(third.figures.slice(-3)).toEqual(['image 3', 'table 2', 'raw 2'])
      expect(third.footnotes.slice(-1)).toEqual([4])
    }
    // A title block: the preface stands before the text, the acknowledgements after the list of
    // works or at the end, each counted on its own.
    const head = await numbersOf(session, root, { ...profile, template: 'essay' })
    expect(head.footnotes).toEqual([1, 1, 2, 3, 4, 1])
    expect(head.equations).toEqual([1, 1, 2])
  })

  it('counts the comments that become notes in the sheets left out', async () => {
    const { root, session } = await project()
    const profile: ExportProfile = { ...defaultProfile('apa-7'), comments: 'footnote' }
    const third = await numbersOf(session, root, profile, {
      sheets: ['c/drei.typ'],
      titelei: false,
    })
    expect(third.footnotes).toEqual([5])
  })

  it('counts the notes in the margin on, in a template that sets them there', async () => {
    const { root, session } = await project()
    const profile: ExportProfile = { ...defaultProfile('apa-7'), template: 'tufte' }
    const whole = await numbersOf(session, root, profile)
    const third = await numbersOf(session, root, profile, {
      sheets: ['c/drei.typ'],
      titelei: false,
    })
    expect(whole.margin).toHaveLength(4)
    expect(third.margin).toEqual(whole.margin.slice(-1))
    expect(third.footnotes).toEqual([4])
  })

  it('reports what is open only in the chosen sheets, and exports them to a PDF of their own', async () => {
    const { root, session, target } = await project()
    const run = exporter(session, root, target)
    expect((await run.info()).warnings.comments).toBe(1)
    const selection = { sheets: ['c/drei.typ'], titelei: false }
    expect((await run.info(selection)).warnings.comments).toBe(0)
    const result = await run.run({
      profile: defaultProfile('apa-7'),
      selection,
      dialogTitle: 'Speichern',
      filterName: 'PDF',
      fileName: 'Teil.pdf',
    })
    expect(result).toMatchObject({ ok: true, path: target, diagnostics: [] })
    // Without the title page and the contents, the chapter is all there is: one or two pages.
    if (result.ok) expect(result.pages).toBeLessThanOrEqual(2)
  })
})
