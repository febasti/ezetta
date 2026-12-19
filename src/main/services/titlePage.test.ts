import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyChanges, mergeSets, parseSets, setsToToml } from '@core/export/custom'
import type { Sets } from '@core/export/custom'
import { defaultProfile } from '@core/export/profile'
import type { ExportProfile } from '@core/export/profile'
import { resolveOptions } from '@core/export/template'
import { TITLE_LAYOUTS, layoutChanges } from '@core/export/titleLayouts'
import { ProjectSession } from '@core/project/session'
import { bundledCiteStyle, loadTemplates, spawnEvaluator } from './exporter'
import { findTypst } from './mathRenderer'
import { createRootedFs } from './rootedFs'

/**
 * The title of a document, set by the real Typst with the app's templates: on a page of its own,
 * above the text, or nowhere; the day in the form and the language the document has; and the
 * first chapter of a book right under a title that stands above the text.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')

const SHEET = ['= Eins', '', '#lorem(60)', '', '= Zwei', '', '#lorem(60)'].join('\n')

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

interface Asked {
  /** The marks of the title: its kind and the day as printed. */
  titles: { kind: string; date: string; page: number }[]
  /** The page of each chapter's heading. */
  chapters: number[]
  /** The number each of those pages has, as the contents and the references print it. */
  numbers: number[]
  /** The pages the front matter and the text start on. */
  starts: number[]
  /** The mark of the title page's box: how much of its spaces there is, and whether it grew. */
  box: { share: number; grown: boolean }[]
}

/** Every part a title page can have: lines above the title, a subtitle, a picture, the lines at the foot. */
const EVERY_PART = {
  subtitle: 'Wie drei Häuser ihre Bestände ordnen',
  authors: [{ name: 'Erika Mustermann', affiliation: 'Universität Beispielstadt' }],
  version: '2.1',
  head: 'Universität Beispielstadt\nInstitut für Geschichte',
  foot: 'Masterarbeit\nBetreut von Prof. Dr. Max Mustermann',
  image: 'assets/siegel.svg',
}
const SEAL =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><circle cx="100" cy="100" r="90" fill="#777"/></svg>'

/** Compiles a project with a template and asks the document where things stand. */
async function set(given: {
  template: string
  language?: string
  options?: Record<string, string | boolean>
  sets?: Sets
  date?: string
  /** The title page with every part it can have, and this title. */
  everyPart?: string
  /** Texts of the Titelei, by their slot. */
  texts?: Record<string, string>
}): Promise<Asked> {
  dir = await mkdtemp(join(tmpdir(), 'ez-title-'))
  const root = join(dir, 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(
    fs,
    given.everyPart ?? 'Meine Arbeit',
    given.language ?? 'de',
  )
  if (!created.ok) throw new Error('no project')
  await mkdir(join(root, 'content'), { recursive: true })
  await writeFile(join(root, 'content', 'text.typ'), SHEET)
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, 'assets', 'siegel.svg'), SEAL)
  for (const [slot, text] of Object.entries(given.texts ?? {})) {
    await mkdir(join(root, 'titelei'), { recursive: true })
    await writeFile(join(root, 'titelei', `${slot}.typ`), text)
  }
  const session = await ProjectSession.open(fs)
  if (!session.ok) throw new Error('not opened')
  const fields = await session.value.setTitelei({
    authors: [{ name: 'A. Autor', affiliation: '' }],
    ...(given.everyPart ? EVERY_PART : {}),
    date: given.date ?? '2026-12-01',
  })
  if (!fields.ok) throw new Error('no title page fields')
  const { templates, prelude } = await loadTemplates(TEMPLATES)
  const bundled = templates.find((t) => t.info.id === given.template)!
  const template = given.sets
    ? {
        ...bundled,
        files: bundled.files.map((f) =>
          f.path === 'style.toml'
            ? { ...f, content: setsToToml(mergeSets(parseSets(f.content), given.sets!)) }
            : f,
        ),
      }
    : bundled
  const profile: ExportProfile = {
    ...defaultProfile('apa-7'),
    template: given.template,
    options: resolveOptions(template.info, { contents: false, ...given.options }),
  }
  const built = await session.value.prepareExport(profile, template, prelude, {
    write: true,
    citeproc: await bundledCiteStyle(TEMPLATES, profile.citationStyle),
  })
  if (!built.ok) throw new Error('not prepared')
  const ask = async <T>(code: string): Promise<T> => {
    const run = await spawnEvaluator(binary)(root, code, { fontPaths: [join(TEMPLATES, 'fonts')] })
    expect(run.code).toBe(0)
    return JSON.parse(run.stdout) as T
  }
  return {
    titles: await ask(
      'query(<ezetta-title>).map(m => (kind: m.value.kind, date: m.value.date, page: m.location().page()))',
    ),
    chapters: await ask('query(heading.where(level: 1)).map(h => h.location().page())'),
    numbers: await ask(
      'query(heading.where(level: 1)).map(h => counter(page).at(h.location()).first())',
    ),
    starts: await ask('query(<ezetta-first-page>).map(m => m.location().page())'),
    box: await ask('query(<ezetta-title-box>).map(m => m.value)'),
  }
}

describe.skipIf(!installed)('the title of a document, with the real Typst compiler', () => {
  it(
    'stands on a page of its own, above the text, or nowhere, as the document says',
    { timeout: 60_000 },
    async () => {
      const page = await set({ template: 'monographie' })
      expect(page.titles.map((t) => t.kind)).toEqual(['page'])
      // The chapters of a book start a page: after the title page and its empty back, the first is
      // on the third.
      expect(page.chapters).toEqual([3, 4])

      const head = await set({ template: 'monographie', options: { title_place: 'head' } })
      expect(head.titles).toMatchObject([{ kind: 'head', page: 1 }])
      // Right under the title block the first chapter stays on its page; the next starts its own.
      expect(head.chapters).toEqual([1, 2])

      const none = await set({
        template: 'monographie',
        options: { title_place: 'none' },
      })
      expect(none.titles).toEqual([])
      expect(none.chapters).toEqual([1, 2])
    },
  )

  it(
    'prints the day in digits, in words, as a month or as a year, in the document’s language',
    { timeout: 120_000 },
    async () => {
      const day = async (language: string, date_format: string, date?: string): Promise<string> =>
        (
          await set({
            template: 'bericht',
            language,
            sets: { title_page_date: { date_format } },
            ...(date ? { date } : {}),
          })
        ).titles[0]!.date
      expect(await day('de', 'numeric')).toBe('01.12.2026')
      expect(await day('de', 'long')).toBe('1. Dezember 2026')
      expect(await day('de', 'month_year')).toBe('Dezember 2026')
      expect(await day('de', 'year')).toBe('2026')
      expect(await day('en-GB', 'long')).toBe('1 December 2026')
      expect(await day('fr', 'long')).toBe('1er décembre 2026')
      expect(await day('fr', 'long', '2026-03-14')).toBe('14 mars 2026')
      expect(await day('es', 'long')).toBe('1 de diciembre de 2026')
      // A language without names of the months here has the day in digits.
      expect(await day('pl', 'long')).toBe('01.12.2026')
      expect(await day('pl', 'month_year')).toBe('12.2026')
      // The title above the text has the title page's form until it has its own.
      const head = await set({
        template: 'zeitschrift',
        sets: { title_page_date: { date_format: 'long' } },
      })
      expect(head.titles).toMatchObject([{ kind: 'head', date: '1. Dezember 2026' }])
    },
  )
})

describe.skipIf(!installed)('the layouts of the title page, with the real Typst compiler', () => {
  it(
    'hold every part of a title page in the box, on templates centred and flush left',
    { timeout: 120_000 },
    async () => {
      for (const template of ['monographie', 'klartext', 'bauhaus']) {
        const { templates } = await loadTemplates(TEMPLATES)
        const style = templates
          .find((t) => t.info.id === template)!
          .files.find((f) => f.path === 'style.toml')!.content
        const base = parseSets(style)
        for (const layout of TITLE_LAYOUTS) {
          const own = applyChanges({}, layoutChanges(layout.id, base, {}))
          if (!own.ok) throw new Error(own.message)
          const asked = await set({
            template,
            sets: own.sets,
            everyPart: 'Die Ordnung der Dinge im Archiv',
          })
          expect({ template, layout: layout.id, grown: asked.box[0]?.grown }).toEqual({
            template,
            layout: layout.id,
            grown: false,
          })
        }
      }
    },
  )

  it('let the spaces give way before the box grows', { timeout: 60_000 }, async () => {
    // Bauhaus sets a third of the page over the title: with every part it is less.
    const own = await set({ template: 'bauhaus', everyPart: 'Die Ordnung der Dinge im Archiv' })
    expect(own.box).toHaveLength(1)
    expect(own.box[0]!.share).toBeLessThan(1)
    expect(own.box[0]!.grown).toBe(false)
    const plain = await set({ template: 'bauhaus' })
    expect(plain.box[0]).toEqual({ share: 1, grown: false })
  })

  it(
    'starts the front matter and the text of a book on a right page, however many pages come before',
    { timeout: 60_000 },
    async () => {
      // The title page has an empty back; the contents alone are one page, with an empty back too.
      const one = await set({ template: 'monographie', options: { contents: true } })
      expect(one.starts).toEqual([3, 5])
      expect(one.chapters).toEqual([3, 5, 6])
      expect(one.numbers).toEqual([1, 1, 2])

      // With a dedication before them they are two, and the text follows at once.
      const two = await set({
        template: 'monographie',
        options: { contents: true },
        texts: { dedication: 'Für Anna.' },
      })
      expect(two.starts).toEqual([3, 5])
      expect(two.numbers.slice(-2)).toEqual([1, 2])

      const three = await set({
        template: 'monographie',
        options: { contents: true },
        texts: { dedication: 'Für Anna.', abstract: 'Kurz.' },
      })
      expect(three.starts).toEqual([3, 7])
      expect(three.numbers.slice(-2)).toEqual([1, 2])
    },
  )

  it('leaves no page empty where the pages are single', { timeout: 60_000 }, async () => {
    const single = await set({ template: 'klartext', options: { contents: true } })
    expect(single.starts).toEqual([2, 3])
    expect(single.numbers.slice(-2)[0]).toBe(1)
  })
})
