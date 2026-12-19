import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { pageGeometry, withPage } from '@core/export/page'
import type { PageGeometry } from '@core/export/page'
import { defaultProfile } from '@core/export/profile'
import type { ExportProfile } from '@core/export/profile'
import { SPOTS_INPUT } from '@core/export/spots'
import { parseStyle } from '@core/export/style'
import { ProjectSession } from '@core/project/session'
import { createExporter, loadTemplates, spawnCompiler, spawnEvaluator } from './exporter'
import { findTypst } from './mathRenderer'
import type { ProjectHost } from './projectHost'
import { createRootedFs } from './rootedFs'

/**
 * Figures with a role (the comment behind a figure that says where it stands), set by the real
 * Typst with the app's templates: the document settles, and every figure stands where the page's
 * sums put it, on a left-hand page as on a right-hand one.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')

/** A picture of a width and a height, in any unit: its shape is what counts. */
const picture = (width: number, height: number): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#2f6f8f"/></svg>`

const figure = (path: string, caption: string, label: string, layout: string | null): string =>
  `#figure(image("${path}"), caption: [${caption}]) <${label}>${layout ? ` /* #layout: ${layout} */` : ''}`

/**
 * Every role with a wide picture, once from a right-hand page on and once from a left-hand one
 * (so each stands on both sides of a book), with notes around them; then a high picture in the
 * roles that are too wide for it, and a table and a listing.
 */
const round = (n: number, side: 'odd' | 'even'): string[] => [
  `#pagebreak(to: "${side}")`,
  '',
  '#lorem(40)#footnote[Eine Notiz davor.] #lorem(20)',
  '',
  figure('assets/breit.svg', 'So breit wie der Text', `fig-text-${n}`, 'text-width'),
  '',
  '#lorem(30)#footnote[Eine Notiz neben dem breiten Bild.]',
  '',
  figure('assets/breit.svg', 'Über Text und Rand', `fig-rand-${n}`, 'text-and-margin'),
  '',
  '#lorem(30)#footnote[Eine Notiz danach.]',
  '',
  figure('assets/breit.svg', 'Von Kante zu Kante', `fig-seite-${n}`, 'page-width'),
  '',
  figure('assets/breit.svg', 'Im Rand', `fig-im-rand-${n}`, 'margin'),
  '#lorem(30)#footnote[Eine Notiz unter dem Bild im Rand.] #lorem(30)',
  '',
]
const SHEET = [
  '= Bilder <sec-bilder>',
  '',
  'Siehe @fig-text-1, @fig-rand-1, @fig-seite-1, @fig-im-rand-1, @fig-eigen, @fig-ganz, @tbl-breit und @lst-breit.',
  '',
  ...round(1, 'odd'),
  ...round(2, 'even'),
  '#lorem(60)',
  '',
  figure('assets/breit.svg', 'Auf einer eigenen Seite', 'fig-eigen', 'own-page'),
  '',
  '#lorem(60)',
  '',
  figure('assets/breit.svg', 'Die ganze Seite', 'fig-ganz', 'full-page 100% 50%'),
  '',
  '#lorem(200)',
  '',
  figure('assets/hoch.svg', 'Hoch, von Kante zu Kante gewünscht', 'fig-hoch-seite', 'page-width'),
  '',
  figure('assets/hoch.svg', 'Hoch, textbreit gewünscht', 'fig-hoch-text', 'text-width'),
  '',
  '#lorem(40)',
  '',
  '#figure(table(columns: (1fr, auto), [a], [b]), caption: [Über Text und Rand]) <tbl-breit> /* #layout: text-and-margin */',
  '',
  '#figure(caption: [Ein Listing über Text und Rand])[',
  '```',
  'x = 1',
  '```',
  '] <lst-breit> /* #layout: text-and-margin */',
  '',
  figure('assets/breit.svg', 'Ohne Rolle', 'fig-ohne', null),
  '',
  '#image("assets/breit.svg") /* #layout: page-width */',
  '',
  '#lorem(40)',
].join('\n')

/** What the template says of every figure with a role, and where its corner stands (in mm). */
const MARKS = `query(<ezetta-role>).map(m => (
  asked: m.value.asked,
  done: m.value.done,
  page: m.location().page(),
  x: m.location().position().x.mm(),
  y: m.location().position().y.mm(),
))`

interface Mark {
  asked: string
  done: string
  page: number
  x: number
  y: number
}

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

async function project() {
  dir = await mkdtemp(join(tmpdir(), 'ez-roles-'))
  const root = join(dir, 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, 'assets', 'breit.svg'), picture(300, 100))
  await writeFile(join(root, 'assets', 'hoch.svg'), picture(100, 400))
  await mkdir(join(root, 'content'), { recursive: true })
  await writeFile(join(root, 'content', 'bilder.typ'), SHEET)
  const opened = await ProjectSession.open(fs)
  if (!opened.ok) throw new Error('not opened')
  return { root, session: opened.value }
}

/** Compiles the project with a template and returns the marks and the template's page (in mm). */
async function set(
  template: string,
  facing?: 'facing' | 'single',
): Promise<{ marks: Mark[]; page: PageGeometry; fullPages: number[]; figures: number }> {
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
    const run = await spawnEvaluator(binary)(root, code, {
      fontPaths: [join(TEMPLATES, 'fonts')],
      inputs: [SPOTS_INPUT],
    })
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
  return {
    marks: await evaluate<Mark[]>(MARKS),
    page,
    fullPages: await evaluate<number[]>('query(<ezetta-full-page>).map(m => m.location().page())'),
    figures: (
      await evaluate<string[]>(
        'query(<ezetta-spot>).map(m => m.value).filter(m => m.s == "a").map(m => m.id)',
      )
    ).filter((id) => id === 'figure').length,
  }
}

const of = (marks: Mark[], asked: string, done = asked): Mark[] =>
  marks.filter((m) => m.asked === asked && m.done === done)

describe.skipIf(!installed)('figures with a role, with the real Typst compiler', () => {
  it(
    'stand where the page’s sums put them in a book with notes in the margin, on both sides',
    { timeout: 60_000 },
    async () => {
      const { marks, page, fullPages, figures } = await set('tufte', 'facing')
      const left = (m: Mark): boolean => m.page % 2 === 0
      const textLeft = (m: Mark): number => (left(m) ? page.outside + page.notes : page.inside)
      const sides = (found: Mark[]): boolean[] => [...new Set(found.map(left))].sort()

      const text = of(marks, 'text-width')
      expect(sides(text)).toEqual([false, true])
      for (const m of text) expect(m.x).toBeCloseTo(textLeft(m), 1)

      // Over the notes' column: to the outer margin, which is at the left on a left-hand page.
      const wide = of(marks, 'text-and-margin')
      expect(sides(wide.slice(0, 2))).toEqual([false, true])
      for (const m of wide) expect(m.x).toBeCloseTo(left(m) ? page.outside : page.inside, 1)
      // The table and the listing are there too.
      expect(wide).toHaveLength(4)

      // From edge to edge, a picture by itself too.
      const edge = of(marks, 'page-width')
      expect(edge).toHaveLength(3)
      expect(sides(edge)).toEqual([false, true])
      for (const m of edge) expect(m.x).toBeCloseTo(0, 1)

      // In the notes' column: at the outer margin on a left-hand page, right of the text otherwise.
      const margin = of(marks, 'margin')
      expect(sides(margin)).toEqual([false, true])
      for (const m of margin) {
        if (left(m)) expect(m.x).toBeCloseTo(page.outside, 1)
        else expect(m.x).toBeGreaterThan(page.inside + page.text)
        expect(m.x).toBeLessThan(page.width - page.outside)
      }

      // On a page of its own: in the text's area. The whole page: from the paper's corner, and
      // the page is the one the head and the foot leave empty.
      const [own] = of(marks, 'own-page')
      expect(own!.x).toBeGreaterThanOrEqual(textLeft(own!) - 0.05)
      const [full] = of(marks, 'full-page')
      expect([full!.x, full!.y].map((n) => Math.abs(n) < 0.05)).toEqual([true, true])
      expect(fullPages).toEqual([full!.page])
      expect(full!.page).toBeGreaterThan(own!.page)

      // A picture too high for the page's width or the text's is set in a smaller role.
      expect(
        of(marks, 'page-width', 'text-width').concat(of(marks, 'page-width', 'standard')),
      ).toHaveLength(1)
      expect(of(marks, 'text-width', 'standard')).toHaveLength(1)
      // The template editor counts every picture once, whatever its role: those with a mark (the
      // table and the listing are none) and the figure without a role.
      expect(figures).toBe(marks.length - 2 + 1)
      // A figure without a role is not touched.
      expect(marks).toHaveLength(text.length + wide.length + edge.length + margin.length + 4)
    },
  )

  it(
    'are set in the next role there is where a template has no notes in the margin',
    { timeout: 60_000 },
    async () => {
      const { marks, page } = await set('monographie')
      expect(of(marks, 'margin', 'standard')).toHaveLength(2)
      const wide = of(marks, 'text-and-margin', 'text-width')
      expect(wide).toHaveLength(2)
      const textLeft = (m: Mark): number => (m.page % 2 === 0 ? page.outside : page.inside)
      for (const m of [...wide, ...of(marks, 'text-width')]) expect(m.x).toBeCloseTo(textLeft(m), 1)
      for (const m of of(marks, 'page-width')) expect(m.x).toBeCloseTo(0, 1)
    },
  )

  it(
    'settle in columns, where the wide ones reach over all of them',
    { timeout: 60_000 },
    async () => {
      const { marks, page } = await set('zeitschrift')
      expect(page.columns).toBe(2)
      for (const m of of(marks, 'text-width')) expect(m.x).toBeCloseTo(page.inside, 1)
      for (const m of of(marks, 'page-width')) expect(m.x).toBeCloseTo(0, 1)
      expect(of(marks, 'full-page')).toHaveLength(1)
    },
  )
})
