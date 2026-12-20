import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAIN_FILE } from '@core/export/build'
import { mergeSets, parseSets, setsToToml } from '@core/export/custom'
import type { Sets } from '@core/export/custom'
import { documentStyle, pageGeometry } from '@core/export/page'
import type { PageChoice } from '@core/export/page'
import { PAGES_QUERY, parsePages } from '@core/export/previewPages'
import { defaultProfile } from '@core/export/profile'
import { sampleProject } from '@core/export/sample'
import { spotsOf } from '@core/export/spots'
import type { Spot, Spots } from '@core/export/spots'
import { SPOTS_INPUT } from '@core/export/spots'
import { parseStyle } from '@core/export/style'
import { resolveOptions } from '@core/export/template'
import { ProjectSession } from '@core/project/session'
import { bundledCiteStyle, loadTemplates } from './exporter'
import { findTypst } from './mathRenderer'
import { createRootedFs } from './rootedFs'

/**
 * Headings beside the text, with the real compiler: where they stand, that their line is the text's,
 * and that none runs into another, however short the sections are. A document of short sections once
 * did not settle (each heading asked where the one before it ended), so every one is also asked for
 * the compiler's warnings.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')
const run = promisify(execFile)
const PT = 72 / 2.54

const LONG = 'mit einem Titel, der über einige Zeilen geht'
const HARD = [
  '= Kapitel',
  '',
  'Ein Absatz vor dem ersten Abschnitt.',
  '',
  `== Ein erster Abschnitt ${LONG}`,
  'Kurz.',
  '',
  `== Ein zweiter Abschnitt ${LONG}`,
  '',
  `=== Gleich darunter ein dritter ${LONG}`,
  'Mit einer Fußnote.#footnote[Die Note.] Und einem Beleg @kuhn1962[S. 4].',
  '',
  '== Vor einer Liste',
  '- Ein Punkt',
  '- Noch einer',
  '',
  '== Vor einem Zitat',
  '#quote(block: true)[Ein Zitat, das für sich steht.]',
  '',
  `== Vor einem breiten Bild ${LONG}`,
  'Kurz.',
  '',
  '#figure(image("assets/muster.svg"), caption: [Breit]) <fig-breit> /* #layout: page-width */',
  '',
  '== Vor Code',
  '```python',
  'x = 1',
  '```',
  '',
  ...Array.from({ length: 25 }, (_, i) => [
    `== Abschnitt ${i + 1} ${LONG}`,
    'Ein Satz.',
    '',
  ]).flat(),
  '= Das nächste Kapitel',
  '',
  'Sein Text.',
  '',
].join('\n')

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ez-beside-'))
})
afterAll(() => rm(dir, { recursive: true, force: true }))

async function set(
  template: string,
  sets: Sets = {},
  page: PageChoice = {},
): Promise<{ spots: Spots; geometry: ReturnType<typeof pageGeometry>; warnings: string }> {
  const root = await mkdtemp(join(dir, `${template}-`))
  const files = sampleProject('de')
  const assets = Object.entries(files).filter(([path]) => !path.startsWith('content/'))
  const picture = assets.find(([path]) => path.startsWith('assets/'))![0]
  const sheet = HARD.replace('assets/muster.svg', picture)
  for (const [path, content] of [...assets, ['content/hart.typ', sheet] as const]) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  const opened = await ProjectSession.open(createRootedFs(root, () => Promise.resolve()))
  if (!opened.ok) throw new Error('not opened')
  const { templates, prelude } = await loadTemplates(TEMPLATES)
  const found = templates.find((t) => t.info.id === template)!
  const own = found.files.find((f) => f.path === 'style.toml')!
  const content = setsToToml(mergeSets(parseSets(own.content), sets))
  const profile = {
    ...defaultProfile('apa-7'),
    ...page,
    template,
    options: { ...resolveOptions(found.info, {}), title_place: 'none' },
  }
  const built = await opened.value.prepareExport(
    profile,
    { ...found, files: found.files.map((f) => (f === own ? { ...f, content } : f)) },
    prelude,
    { write: true, citeproc: await bundledCiteStyle(TEMPLATES, 'apa-7') },
  )
  if (!built.ok) throw new Error(JSON.stringify(built.error))
  const style = documentStyle(parseStyle(content).style, profile)
  const geometry = pageGeometry(style)
  const main = join(root, MAIN_FILE)
  const args = ['--root', root, '--ignore-system-fonts', '--font-path', join(TEMPLATES, 'fonts')]
  const { stderr } = await run(binary, ['compile', ...args, main, join(root, 'out.pdf')])
  const asked = ['eval', ...args, '--input', SPOTS_INPUT, '--in', main, PAGES_QUERY]
  const { stdout } = await run(binary, asked, { maxBuffer: 1 << 26 })
  const size = { width: geometry.width * PT, height: geometry.height * PT }
  const { spots } = parsePages(stdout, Array<typeof size>(60).fill(size), style)
  if (!spots) throw new Error('no spots')
  return { spots, geometry, warnings: stderr }
}

const beside = (spots: Spots): Spot[] =>
  [...spotsOf(spots, 'heading_2'), ...spotsOf(spots, 'heading_3')].sort(
    (a, b) => a.page - b.page || a.y0 - b.y0,
  )

describe.skipIf(!installed)('headings beside the text, with the real Typst compiler', () => {
  const PLACED: Sets = {
    heading_2: { heading_place: 'beside' },
    heading_3: { heading_place: 'beside' },
  }
  const CASES: [string, string, Sets, PageChoice][] = [
    ['Sachbuch', 'sachbuch', {}, {}],
    ['Sachbuch on single pages', 'sachbuch', {}, { facing: 'single' }],
    ['Sachbuch on A5', 'sachbuch', {}, { paper: 'a5' }],
    ['a numbered template', 'klartext', PLACED, {}],
    ['a book with larger headings', 'monographie', PLACED, {}],
    ['beside notes in the margin', 'tufte', PLACED, {}],
    ['beside notes in the margin of a book', 'tufte', PLACED, { facing: 'facing' }],
  ]
  for (const [name, template, sets, page] of CASES)
    it(`never overlap and settle: ${name}`, { timeout: 120_000 }, async () => {
      const { spots, geometry, warnings } = await set(template, sets, page)
      expect(warnings).not.toMatch(/converge|stabilize/)
      const headings = beside(spots)
      expect(headings).toHaveLength(32)
      const column = spots.page.headings
      const foot = (geometry.height - geometry.bottom) * PT
      headings.forEach((heading, i) => {
        const at = `${name}, heading ${i + 1} on page ${heading.page}`
        // In its column, at the side it is on: at the left, in a book outside, or inside where the
        // notes stand outside.
        const left = spots.page.facing && heading.page % 2 === 0
        const outside = left ? geometry.outside * PT : spots.page.width - geometry.outside * PT
        const inside = left ? spots.page.width - geometry.inside * PT : geometry.inside * PT
        const edge = geometry.headingsOutside ? outside : inside
        const atLeft = geometry.headingsOutside === left
        expect(atLeft ? heading.x0 : heading.x1, at).toBeCloseTo(edge, 0)
        expect(heading.x1 - heading.x0, at).toBeCloseTo(column, 0)
        // On its page, and clear of the next one.
        expect(heading.y1, at).toBeLessThanOrEqual(foot + 3)
        const next = headings[i + 1]
        if (next?.page === heading.page) expect(next.y0, at).toBeGreaterThanOrEqual(heading.y1 - 1)
      })
      // A picture that reaches over the column begins under the heading before it.
      const [wide] = spotsOf(spots, 'figure')
      const before = headings.filter((h) => h.page === wide!.page && h.y0 < wide!.y0).at(-1)
      if (before) expect(wide!.y0).toBeGreaterThanOrEqual(before.y1 - 1)
    })

  it(
    'stand on the first line of their text, in the size of the text',
    { timeout: 120_000 },
    async () => {
      const { spots } = await set('sachbuch')
      const body = spotsOf(spots, 'body')
      const first = spotsOf(spots, 'heading_2')[0]!
      for (const heading of [...beside(spots), ...spotsOf(spots, 'heading_1')])
        expect(heading.em).toBeCloseTo(spots.page.em, 1)
      const beneath = body.find((p) => p.page === first.page && Math.abs(p.y0 - first.y0) < 1)
      expect(beneath).toBeDefined()
      // A chapter's title has the width of the text, not that of the column too.
      const chapter = spotsOf(spots, 'heading_1').find((h) => h.page === first.page)!
      expect(chapter.x0).toBeCloseTo(beneath!.x0, 0)
      expect(chapter.x1).toBeCloseTo(beneath!.x1, 0)
    },
  )

  it('take their room from the text, as the app counts it', { timeout: 120_000 }, async () => {
    const { spots, geometry } = await set('klartext', {
      heading_2: { heading_place: 'beside' },
      heading: { heading_column: '25%', heading_column_gap: '1cm' },
    })
    const [paragraph] = spotsOf(spots, 'body')
    expect((paragraph!.x1 - paragraph!.x0) / PT).toBeCloseTo(geometry.text, 1)
    expect(spots.page.headings / PT).toBeCloseTo(21 * 0.25, 1)
  })

  it(
    'stand above the text in two columns, which have no room beside them',
    { timeout: 120_000 },
    async () => {
      const { spots, geometry } = await set('zeitschrift', PLACED)
      expect(geometry.headings).toBe(0)
      expect(spots.page.headings).toBe(0)
      for (const heading of beside(spots)) expect(heading.x1 - heading.x0).toBeGreaterThan(150)
    },
  )
})
