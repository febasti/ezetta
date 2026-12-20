import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAIN_FILE } from '@core/export/build'
import { mergeSets, parseSets, setsToToml } from '@core/export/custom'
import type { Sets } from '@core/export/custom'
import { ELEMENTS } from '@core/export/elements'
import { bandLength, bandPlace, bandsOf } from '@core/export/measures'
import { documentStyle } from '@core/export/page'
import { parsePages, PAGES_QUERY, svgPageSize } from '@core/export/previewPages'
import { defaultProfile } from '@core/export/profile'
import { sampleProfile, sampleProject } from '@core/export/sample'
import type { SampleTitle } from '@core/export/sample'
import { SPOTS_INPUT, spotAt, spotsOf } from '@core/export/spots'
import type { Spots } from '@core/export/spots'
import { parseStyle } from '@core/export/style'
import type { ResolvedStyle } from '@core/export/style'
import { resolveOptions } from '@core/export/template'
import { ProjectSession } from '@core/project/session'
import { bundledCiteStyle, loadTemplates } from './exporter'
import { findTypst } from './mathRenderer'
import { createRootedFs } from './rootedFs'

/**
 * Where the elements stand on the pages, asked of the real Typst with the app's engine: the marks
 * the engine puts in for the question leave every page as it is, and the boxes made of them are
 * where the sample with every element has them.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')
const FONTS = ['--font-path', join(TEMPLATES, 'fonts')]
/** Templates that take other ways through the engine: books, notes in the margin, two columns, an initial, boxes and lines, headings beside the text. */
const KINDS = (
  process.env['SPOTS_TEMPLATES'] ?? 'monographie,tufte,zeitschrift,aldus,bericht,sachbuch'
).split(',')
const run = promisify(execFile)

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ez-spots-'))
})
afterAll(() => rm(dir, { recursive: true, force: true }))

/** The sample set with a template (and values on top of it), ready to be compiled. */
async function build(
  template: string,
  title: SampleTitle,
  sets: Sets = {},
): Promise<{ root: string; style: ResolvedStyle }> {
  const root = await mkdtemp(join(dir, `${template}-`))
  for (const [path, content] of Object.entries(sampleProject('de'))) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  const opened = await ProjectSession.open(createRootedFs(root, () => Promise.resolve()))
  if (!opened.ok) throw new Error('not opened')
  const { templates, prelude } = await loadTemplates(TEMPLATES)
  const found = templates.find((t) => t.info.id === template)!
  const own = found.files.find((f) => f.path === 'style.toml')!
  const content = setsToToml(mergeSets(parseSets(own.content), sets))
  const files = found.files.map((f) => (f === own ? { ...f, content } : f))
  const profile = sampleProfile(
    { ...defaultProfile('apa-7'), template, options: resolveOptions(found.info, {}) },
    title,
    found.info.options.map((o) => o.id),
  )
  const built = await opened.value.prepareExport(profile, { ...found, files }, prelude, {
    write: true,
    citeproc: await bundledCiteStyle(TEMPLATES, 'apa-7'),
  })
  if (!built.ok) throw new Error(JSON.stringify(built.error))
  return { root, style: documentStyle(parseStyle(content).style, profile) }
}

async function pages(root: string, name: string, inputs: string[]): Promise<string[]> {
  const out = join(root, name)
  await mkdir(out)
  const args = ['compile', '--root', root, ...FONTS, ...inputs, '--format', 'svg']
  await run(binary, [...args, join(root, MAIN_FILE), join(out, 'p-{0p}.svg')])
  const files = (await readdir(out)).sort()
  return Promise.all(files.map((file) => readFile(join(out, file), 'utf8')))
}

async function spotsIn(root: string, style: ResolvedStyle, svgs: string[]): Promise<Spots> {
  const args = ['eval', '--root', root, ...FONTS, '--input', SPOTS_INPUT]
  const { stdout } = await run(binary, [...args, '--in', join(root, MAIN_FILE), PAGES_QUERY], {
    maxBuffer: 1 << 26,
  })
  const sizes = svgs.map((svg) => svgPageSize(svg.slice(0, 1024))!)
  const { spots } = parsePages(stdout, sizes, style)
  if (!spots) throw new Error('no spots')
  return spots
}

/**
 * Every sign a page prints with the point it stands at. A mark in a line can part the signs of a
 * word space from the word after it, which writes the same line as two runs: only where the signs
 * stand counts.
 */
function signsOf(svg: string): string[] {
  let [scale, x, y] = [1, 0, 0]
  const out: string[] = []
  const parts =
    /transform="matrix\(([-\d.e]+) \S+ \S+ \S+ ([-\d.e]+) ([-\d.e]+)\)"|<use xlink:href="([^"]+)" x="([-\d.e]+)"/g
  for (const [, a, e, f, sign, at] of svg.matchAll(parts))
    if (sign === undefined) [scale, x, y] = [Number(a), Number(e), Number(f)]
    else out.push(`${sign} ${(x + scale * Number(at)).toFixed(1)} ${y.toFixed(1)}`)
  return out
}

describe.skipIf(!installed)('where the elements stand, with the real Typst compiler', () => {
  for (const template of KINDS)
    for (const title of ['page', 'head'] as const)
      it(
        `is asked without moving anything: ${template}, the title ${title === 'page' ? 'on its page' : 'above the text'}`,
        { timeout: 120_000 },
        async () => {
          const { root } = await build(template, title)
          const plain = await pages(root, 'plain', [])
          const asked = await pages(root, 'asked', ['--input', SPOTS_INPUT])
          expect(asked.length).toBe(plain.length)
          expect(plain.flatMap(signsOf).length).toBeGreaterThan(1000)
          plain.forEach((page, i) => {
            expect(signsOf(asked[i]!), `page ${i + 1}`).toEqual(signsOf(page))
          })
        },
      )

  it('finds every element the sample holds, inside its page', { timeout: 120_000 }, async () => {
    const found = new Set<string>()
    for (const title of ['page', 'head'] as const) {
      const { root, style } = await build('monographie', title, {
        initial: { initial_lines: '3' },
        heading_1: { number_line: true },
        title_page_mark: { divider_mark: 'asterisks' },
        header: { slot_left: 'title' },
      })
      const svgs = await pages(root, 'plain', [])
      const spots = await spotsIn(root, style, svgs)
      for (const spot of spots.list) {
        found.add(spot.element)
        const size = svgPageSize(svgs[spot.page - 1]!.slice(0, 1024))!
        const at = `${spot.key} on page ${spot.page}`
        expect(spot.x0, at).toBeGreaterThanOrEqual(-1)
        expect(spot.x1, at).toBeLessThanOrEqual(size.width + 1)
        expect(spot.y0, at).toBeGreaterThanOrEqual(-1)
        expect(spot.y1, at).toBeLessThanOrEqual(size.height + 1)
      }
    }
    // The colours are no thing on a page, "Alle Überschriften" stands for its levels, and the
    // sample has no quote in the text of the old form.
    const missing = ELEMENTS.map((e) => e.id).filter((id) => !found.has(id))
    expect(missing.sort()).toEqual(['heading', 'palette', 'quote_inline'])
  })

  it('has the real size of the type, the parts of a table and a distance where it is', async () => {
    const { root, style } = await build('monographie', 'page')
    const spots = await spotsIn(root, style, await pages(root, 'plain', []))
    const body = spots.page.em
    expect(body).toBe(11)
    // The type of a table is set once, whatever the engine makes of the table.
    const [table] = spotsOf(spots, 'table')
    expect(table!.em).toBeCloseTo(0.95 * body, 1)
    expect(spotsOf(spots, 'table/head')).toHaveLength(1)
    expect(spotsOf(spots, 'table/row')).toHaveLength(5)
    expect(spotsOf(spots, 'table/sub')).toHaveLength(2)
    expect(spotsOf(spots, 'table/foot')).toHaveLength(1)
    // The space above a heading ends where the heading begins, and is as long as it is set.
    const heading = spotsOf(spots, 'heading_2')[0]!
    const [above] = bandsOf(spots, style, 'heading_2', 'above', heading)
    expect(above!.y1).toBeCloseTo(heading.y0, 1)
    expect(bandLength(above!)).toBeGreaterThan(body)
    // A point on the caption is the caption, one in the margin the page.
    const caption = spotsOf(spots, 'figure_caption')[0]!
    expect(spotAt(spots, caption.page, caption.x0 + 60, caption.y0 + 3)?.key).toBe('figure_caption')
    expect(spotAt(spots, caption.page, 5, 400)?.key).toBe('page')
    // The gap between two bullets is found although the template leaves it to the compiler.
    const list = bandPlace(spots, style, 'list', 'item_spacing', null)!
    expect(bandLength(bandsOf(spots, style, 'list', 'item_spacing', list)[0]!)).toBeGreaterThan(2)
  })
})
