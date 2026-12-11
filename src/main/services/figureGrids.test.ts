import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { pageGeometry, withPage } from '@core/export/page'
import type { PageGeometry } from '@core/export/page'
import { defaultProfile } from '@core/export/profile'
import type { ExportProfile } from '@core/export/profile'
import { parseStyle } from '@core/export/style'
import { ProjectSession } from '@core/project/session'
import { parseTypst } from '@core/typst/parser'
import { numberTargets, scanTargets } from '@core/typst/targets'
import { createExporter, loadTemplates, spawnCompiler, spawnEvaluator } from './exporter'
import { findTypst } from './mathRenderer'
import type { ProjectHost } from './projectHost'
import { createRootedFs } from './rootedFs'

/**
 * Grids of figures, set by the real Typst with the app's templates: the document settles, every
 * grid stands where the page's sums put it and is as wide as its role says, and the compiler
 * counts the figures and letters the parts as the app does.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')

/** A picture of a width and a height, in any unit: its shape is what counts. */
const picture = (width: number, height: number): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#2f6f8f"/></svg>`

const cell = (file: string, caption: string, label: string): string =>
  `  [#figure(image("assets/${file}.svg"), caption: [${caption}]) <${label}>],`
const place = (layout: string | null): string => (layout ? ` /* #layout: ${layout} */` : '')

/** Figures side by side, each with its own number. */
const beside = (id: string, layout: string | null, columns = '2', file = 'quer'): string[] => [
  '#grid(',
  `  columns: ${columns},`,
  cell(file, 'Links', `fig-${id}-l`),
  cell(file, 'Rechts, mit einer Beschriftung über mehr als eine Zeile hinweg', `fig-${id}-r`),
  `)${place(layout)}`,
  '',
]

/** One figure in parts. The second part has no caption of its own. */
const parts = (
  id: string,
  layout: string | null,
  files: readonly string[] = ['quer', 'quer'],
  columns = '2',
): string[] => [
  `#figure(caption: [Eine Abbildung in Teilen])[#grid(`,
  `  columns: ${columns},`,
  ...files.map((file, n) => cell(file, n === 1 ? '' : `Teil ${n + 1}`, `fig-${id}-${n + 1}`)),
  `)] <fig-${id}>${place(layout)}`,
  '',
]

const SHEET = [
  '= Raster <sec-raster>',
  '',
  'Siehe @fig-a-l, @fig-b, @fig-b-1 und @fig-b-2, @fig-sechs-6, @fig-kante-2 und @fig-danach.',
  '',
  '#lorem(40)#footnote[Eine Notiz davor.]',
  '',
  ...beside('a', null),
  '#lorem(30)',
  '',
  ...parts('b', null, ['quer', 'hoch'], '(9fr, 4fr)'),
  '#lorem(40)#footnote[Eine Notiz neben dem Raster über Text und Rand.]',
  '',
  ...parts('sechs', 'text-and-margin', ['quer', 'hoch', 'breit', 'quer', 'quer', 'hoch'], '3'),
  '#lorem(40)#footnote[Eine Notiz danach.] #lorem(40)',
  '',
  ...parts('kante', 'page-width', ['quer', 'quer', 'quer'], '3'),
  '#lorem(40)',
  '',
  ...beside('c', 'page-width'),
  '#lorem(60)',
  '',
  ...parts('eigen', 'own-page', ['quer', 'quer', 'quer', 'quer']),
  '#lorem(150)',
  '',
  ...parts('text', 'text-width'),
  '#lorem(60)',
  '',
  // Too high from edge to edge, and too high for a page at the text's width.
  ...parts('zuhoch', 'page-width', ['turm', 'turm']),
  '#lorem(60)',
  '',
  ...parts('enge', 'own-page', ['hoch', 'hoch', 'hoch', 'hoch', 'hoch', 'hoch']),
  '#lorem(150)',
  '',
  // What a grid does not take, and a grid whose caption of the whole has no words.
  ...beside('rand', 'margin'),
  ...parts('ganz', 'full-page'),
  '#figure(caption: [])[#grid(',
  '  columns: 2,',
  cell('quer', 'Eine Abbildung für sich', 'fig-leer-1'),
  '  [#image("assets/quer.svg")],',
  ')] <fig-leer>',
  '',
  // A new grid, as the app inserts it: rows of equal height, a frame where no picture is chosen
  // yet, and a last row with fewer pictures.
  '#grid(',
  '  columns: (auto, auto),',
  '  [#figure(rect(width: 100%, height: 3cm), caption: []) <fig-rahmen>],',
  cell('quer', 'Neben einem leeren Rahmen', 'fig-neben-rahmen'),
  cell('hoch', 'Allein in der letzten Zeile', 'fig-letzte'),
  ')',
  '',
  '#pagebreak(to: "even")',
  '',
  '#lorem(40)#footnote[Eine Notiz auf der linken Seite.]',
  '',
  ...parts('links-rand', 'text-and-margin'),
  ...parts('links-kante', 'page-width', ['breit', 'breit']),
  '#pagebreak(to: "odd")',
  '',
  '#lorem(40)#footnote[Eine Notiz auf der rechten Seite.]',
  '',
  ...parts('rechts-rand', 'text-and-margin'),
  ...parts('rechts-kante', 'page-width', ['breit', 'breit']),
  '#lorem(40)',
  '',
  '#figure(image("assets/quer.svg"), caption: [Nach allen Rastern]) <fig-danach>',
].join('\n')

/** What the template says of every grid, and where its corner stands (in mm). */
const MARKS = `query(<ezetta-role>).filter(m => m.value.at("grid", default: false)).map(m => (
  asked: m.value.asked,
  done: m.value.done,
  width: m.value.width.mm(),
  level: m.value.level,
  page: m.location().page(),
  x: m.location().position().x.mm(),
))`

/** Every figure and every part with a label, as the compiler counts it. */
const COUNTED = `query(figure).filter(f => f.kind in (image, "ezetta-part") and f.has("label")).map(f => (
  label: str(f.label),
  part: f.kind != image,
  count: if f.numbering == none { 0 } else { f.counter.at(f.location()).first() },
))`

interface Mark {
  asked: string
  done: string
  width: number
  level: boolean
  page: number
  x: number
}

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

async function project() {
  dir = await mkdtemp(join(tmpdir(), 'ez-grids-'))
  const root = join(dir, 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, 'assets', 'quer.svg'), picture(300, 200))
  await writeFile(join(root, 'assets', 'hoch.svg'), picture(200, 300))
  await writeFile(join(root, 'assets', 'breit.svg'), picture(400, 100))
  await writeFile(join(root, 'assets', 'turm.svg'), picture(100, 400))
  await mkdir(join(root, 'content'), { recursive: true })
  await writeFile(join(root, 'content', 'raster.typ'), SHEET)
  const opened = await ProjectSession.open(fs)
  if (!opened.ok) throw new Error('not opened')
  return { root, session: opened.value }
}

/** Compiles the project with a template: the grids' marks, the page (in mm), and the numbers. */
async function set(
  template: string,
  facing?: 'facing' | 'single',
): Promise<{ marks: Mark[]; page: PageGeometry; numbers: Map<string, string> }> {
  const { root, session } = await project()
  const host = { session: () => session, root } as unknown as ProjectHost
  const exporter = createExporter({
    host,
    templatesDir: TEMPLATES,
    compiler: spawnCompiler(binary),
    evaluate: spawnEvaluator(binary),
    available: () => Promise.resolve(installed),
    pickSavePath: () => Promise.resolve(null),
    log: () => undefined,
  })
  const profile: ExportProfile = {
    ...defaultProfile('apa-7'),
    template,
    ...(facing ? { facing } : {}),
  }
  // No warning: above all, the document settled.
  expect(await exporter.preview(profile)).toMatchObject({ ok: true, diagnostics: [] })
  const evaluate = async <T>(code: string): Promise<T> => {
    const run = await spawnEvaluator(binary)(root, code, { fontPaths: [join(TEMPLATES, 'fonts')] })
    expect(run.code).toBe(0)
    return JSON.parse(run.stdout) as T
  }
  const { templates } = await loadTemplates(TEMPLATES)
  const style = templates
    .find((t) => t.info.id === template)!
    .files.find((f) => f.path === 'style.toml')!.content
  const cm = pageGeometry(withPage(parseStyle(style).style, facing ? { facing } : {}))
  const page = Object.fromEntries(
    Object.entries(cm).map(([key, value]) => [key, key === 'columns' ? value : value * 10]),
  ) as unknown as PageGeometry
  // The numbers as the document prints them: a part is its figure's number and its own letter.
  const numbers = new Map<string, string>()
  let whole = 0
  for (const f of await evaluate<{ label: string; part: boolean; count: number }[]>(COUNTED)) {
    if (!f.part) whole = f.count
    if (f.count > 0)
      numbers.set(f.label, f.part ? `${whole}${String.fromCharCode(96 + f.count)}` : `${f.count}`)
  }
  return { marks: await evaluate<Mark[]>(MARKS), page, numbers }
}

const of = (marks: Mark[], asked: string, done = asked): Mark[] =>
  marks.filter((m) => m.asked === asked && m.done === done)

/** The numbers the app gives: what a reference chip and a caption in the editor say. */
const expected = new Map(
  numberTargets([
    { path: 'raster.typ', inExport: true, targets: scanTargets(parseTypst(SHEET), SHEET) },
  ]).flatMap((t) => (t.kind === 'fig' && t.label ? [[t.label, t.number] as const] : [])),
)

describe.skipIf(!installed)('grids of figures, with the real Typst compiler', () => {
  it('are counted and lettered by the app as the compiler does', { timeout: 60_000 }, async () => {
    const { numbers } = await set('monographie')
    expect(Object.fromEntries(numbers)).toEqual(Object.fromEntries(expected))
    // Side by side each has its number; a figure in parts has one, and its parts have letters,
    // with words or without; with no words in the caption of the whole the cells count for themselves.
    expect(expected.get('fig-a-l')).toBe('1')
    expect(expected.get('fig-a-r')).toBe('2')
    expect(expected.get('fig-b')).toBe('3')
    expect(expected.get('fig-b-2')).toBe('3b')
    expect(expected.get('fig-sechs-6')).toBe('4f')
    expect(expected.has('fig-leer')).toBe(false)
    expect(expected.has('fig-rahmen')).toBe(false)
    expect(expected.get('fig-leer-1')).toBe(String(Number(expected.get('fig-ganz')) + 1))
  })

  it(
    'stand where the page’s sums put them in a book with notes in the margin, on both sides',
    { timeout: 60_000 },
    async () => {
      const { marks, page } = await set('tufte', 'facing')
      const left = (m: Mark): boolean => m.page % 2 === 0
      const textLeft = (m: Mark): number => (left(m) ? page.outside + page.notes : page.inside)
      const sides = (found: Mark[]): boolean[] => [...new Set(found.map(left))].sort()

      // Over the notes' column: to the outer margin, which is at the left on a left-hand page.
      const wide = of(marks, 'text-and-margin')
      expect(wide).toHaveLength(3)
      expect(sides(wide)).toEqual([false, true])
      for (const m of wide) {
        expect(m.x).toBeCloseTo(left(m) ? page.outside : page.inside, 1)
        expect(m.width).toBeCloseTo(page.text + page.notes, 1)
      }

      // From edge to edge, figures side by side too.
      const edge = of(marks, 'page-width')
      expect(edge).toHaveLength(4)
      expect(sides(edge)).toEqual([false, true])
      for (const m of edge) {
        expect(m.x).toBeCloseTo(0, 1)
        expect(m.width).toBeCloseTo(page.width, 1)
      }

      // As wide as the text, and a standard one, which is that wide in one column.
      for (const m of [...of(marks, 'text-width'), ...of(marks, null as never, 'standard')]) {
        expect(m.x).toBeCloseTo(textLeft(m), 1)
        expect(m.width).toBeCloseTo(page.text, 1)
      }
      const standard = marks.filter((m) => m.asked === 'standard')
      expect(standard).toHaveLength(4)
      // One of them has rows of equal height.
      expect(marks.filter((m) => m.level)).toHaveLength(1)
      for (const m of standard) expect(m.x).toBeCloseTo(textLeft(m), 1)

      // On a page of its own, in the middle of the text's width.
      const [own] = of(marks, 'own-page')
      expect(own!.x).toBeCloseTo(textLeft(own!) + (page.text - own!.width) / 2, 1)

      // Too high from edge to edge: in a smaller role. Too high for a page: narrower.
      expect(marks.filter((m) => m.asked === 'page-width' && m.done !== 'page-width')).toHaveLength(
        1,
      )
      const narrow = of(marks, 'own-page').at(-1)!
      expect(narrow.width).toBeLessThan(page.text - 1)
      // In the notes' column and over a whole page a grid is a standard one.
      expect(of(marks, 'margin', 'standard')).toHaveLength(1)
      expect(of(marks, 'full-page', 'standard')).toHaveLength(1)
      expect(marks).toHaveLength(17)
    },
  )

  it('settle without notes in the margin', { timeout: 60_000 }, async () => {
    const { marks, page } = await set('monographie')
    const textLeft = (m: Mark): number => (m.page % 2 === 0 ? page.outside : page.inside)
    const wide = of(marks, 'text-and-margin', 'text-width')
    expect(wide).toHaveLength(3)
    for (const m of [...wide, ...of(marks, 'text-width')]) {
      expect(m.x).toBeCloseTo(textLeft(m), 1)
      expect(m.width).toBeCloseTo(page.text, 1)
    }
    for (const m of of(marks, 'page-width')) expect(m.x).toBeCloseTo(0, 1)
    expect(marks).toHaveLength(17)
  })

  it(
    'settle in columns, where a grid reaches over all of them as the template’s figures do',
    { timeout: 60_000 },
    async () => {
      const { marks, page, numbers } = await set('zeitschrift')
      expect(page.columns).toBe(2)
      for (const m of [...of(marks, 'text-width'), ...marks.filter((m) => m.done === 'standard')])
        expect(m.width).toBeLessThanOrEqual(page.text + 0.05)
      for (const m of of(marks, 'text-width')) expect(m.x).toBeCloseTo(page.inside, 1)
      for (const m of of(marks, 'page-width')) expect(m.x).toBeCloseTo(0, 1)
      expect(marks).toHaveLength(17)
      // What floats is set where there is room, but the count follows the text.
      expect(Object.fromEntries(numbers)).toEqual(Object.fromEntries(expected))
    },
  )
})
