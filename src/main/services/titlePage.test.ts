import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mergeSets, parseSets, setsToToml } from '@core/export/custom'
import type { Sets } from '@core/export/custom'
import { defaultProfile } from '@core/export/profile'
import type { ExportProfile } from '@core/export/profile'
import { resolveOptions } from '@core/export/template'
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
}

/** Compiles a project with a template and asks the document where things stand. */
async function set(given: {
  template: string
  language?: string
  options?: Record<string, string | boolean>
  sets?: Sets
  date?: string
}): Promise<Asked> {
  dir = await mkdtemp(join(tmpdir(), 'ez-title-'))
  const root = join(dir, 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', given.language ?? 'de')
  if (!created.ok) throw new Error('no project')
  await mkdir(join(root, 'content'), { recursive: true })
  await writeFile(join(root, 'content', 'text.typ'), SHEET)
  const session = await ProjectSession.open(fs)
  if (!session.ok) throw new Error('not opened')
  const fields = await session.value.setTitelei({
    authors: [{ name: 'A. Autor', affiliation: '' }],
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
  }
}

describe.skipIf(!installed)('the title of a document, with the real Typst compiler', () => {
  it(
    'stands on a page of its own, above the text, or nowhere, as the document says',
    { timeout: 60_000 },
    async () => {
      const page = await set({ template: 'monographie' })
      expect(page.titles.map((t) => t.kind)).toEqual(['page'])
      // The chapters of a book start a page: after the title page, the first is on the second.
      expect(page.chapters).toEqual([2, 3])

      const head = await set({ template: 'monographie', options: { title_page: false } })
      expect(head.titles).toMatchObject([{ kind: 'head', page: 1 }])
      // Right under the title block the first chapter stays on its page; the next starts its own.
      expect(head.chapters).toEqual([1, 2])

      const none = await set({
        template: 'monographie',
        options: { title_page: false, title_head: false },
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
