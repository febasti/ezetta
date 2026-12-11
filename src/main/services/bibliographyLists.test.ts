import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cslLibrary } from '@core/bib/csl'
import type { WorkList } from '@core/bib/lists'
import type { CiteRequest, FormatInput, Run } from '@core/cite/format'
import { formatCitations } from '@core/cite/format'
import { defaultProfile } from '@core/export/profile'
import type { ExportProfile } from '@core/export/profile'
import { ProjectSession } from '@core/project/session'
import { createExporter, spawnCompiler, spawnEvaluator } from './exporter'
import { findTypst } from './mathRenderer'
import type { ProjectHost } from './projectHost'
import { createRootedFs } from './rootedFs'

/**
 * The list of works in parts: the sources apart from the literature (`bib/lists.ts`), each part
 * sorted and set by the citation style as a list of its own.
 */

const csl = (name: string): string => readFileSync(resolve('templates/csl', name), 'utf8')
const locales = { 'de-DE': csl('locales-de-DE.xml'), 'en-US': csl('locales-en-US.xml') }
const BIB = [
  '@book{kant, author={Kant, Immanuel}, title={Kritik der reinen Vernunft}, year={1781}, publisher={Hartknoch}, location={Riga}, langid={ngerman}}',
  '@book{kantbriefe, author={Kant, Immanuel}, title={Briefwechsel}, editor={Malter, Rudolf}, year={1986}, publisher={Meiner}, location={Hamburg}, langid={ngerman}}',
  '@book{arendt-a, author={Arendt, Hannah}, title={Vita activa}, year={1960}, publisher={Kohlhammer}, location={Stuttgart}, langid={ngerman}}',
  '@book{arendt-b, author={Arendt, Hannah}, title={Über die Revolution}, year={1960}, publisher={Piper}, location={München}, langid={ngerman}}',
  '@book{weber, author={Weber, Max}, title={Wirtschaft und Gesellschaft}, year={1922}, publisher={Mohr}, location={Tübingen}, langid={ngerman}}',
  '@book{protokoll, title={Ratsprotokolle 1520}, year={1520}, langid={ngerman}}',
  '@book{hdt, author={Herodot}, editor={Rosén, Haiim}, title={Historiae}, year={1987}, publisher={Teubner}, shorthand={Hdt.}}',
].join('\n')
const KEYS = ['kant', 'kantbriefe', 'arendt-a', 'arendt-b', 'weber', 'protokoll', 'hdt']
const library = cslLibrary(BIB, new Set(KEYS), 'de')
const LISTS = new Map<string, WorkList>([
  ['kantbriefe', 'printed'],
  ['arendt-a', 'printed'],
  ['protokoll', 'unprinted'],
  ['hdt', 'printed'],
])

const text = (runs: Run[]): string => runs.map((run) => run.t).join('')
const cite = (unit: number, key: string): CiteRequest => ({
  works: [{ key, supplement: null, prefix: '' }],
  form: null,
  unit,
  inNote: false,
  led: false,
})
const format = (style: string, more: Partial<FormatInput> = {}) =>
  formatCitations({
    style: csl(style),
    locales,
    language: 'de',
    items: library.items,
    cites: KEYS.map((key, i) => cite(i, key)),
    lists: LISTS,
    ...more,
  })
const parts = (formatted: ReturnType<typeof format>) =>
  formatted.sections?.map((section) => [section.list, section.entries.map((entry) => entry.key)])

describe('the list of works in parts', () => {
  it('prints the sources apart from the literature, each in the style’s order', () => {
    const formatted = format('apa.csl')
    expect(parts(formatted)).toEqual([
      ['unprinted', ['protokoll']],
      ['printed', ['arendt-a', 'hdt', 'kantbriefe']],
      ['literature', ['arendt-b', 'kant', 'weber']],
    ])
    // The whole list is still there, for a citation in the full form.
    expect(formatted.works?.entries).toHaveLength(7)
    // A part's entry is the style's entry.
    const vita = formatted.sections![1]!.entries[0]!
    expect(text(vita.runs)).toMatch(/^Arendt, H\. \(1960[ab]\)\. Vita activa/)
  })

  it('keeps the letter after a year the text has, though the two works stand in two lists', () => {
    const formatted = format('apa.csl')
    const inText = formatted.cites.map((c) => text(c.runs))
    const letterOf = (key: string): string => {
      const line = formatted.sections!.flatMap((s) => s.entries).find((entry) => entry.key === key)!
      return /1960([ab])/.exec(text(line.runs))![1]!
    }
    expect(inText[KEYS.indexOf('arendt-a')]).toContain(`1960${letterOf('arendt-a')}`)
    expect(inText[KEYS.indexOf('arendt-b')]).toContain(`1960${letterOf('arendt-b')}`)
    expect(letterOf('arendt-a')).not.toBe(letterOf('arendt-b'))
  })

  it('names the author again at the head of each list, where the style puts a dash for the same one', () => {
    const formatted = format('universitat-freiburg-geschichte.csl')
    const lines = (list: string) =>
      formatted.sections!.find((s) => s.list === list)!.entries.map((e) => text(e.runs))
    // In one list, the second of Kant's works would have the dash; in two, each names him.
    expect(lines('printed').find((line) => line.includes('Briefwechsel'))).toMatch(/^Kant/)
    expect(lines('literature').find((line) => line.includes('Kritik'))).toMatch(/^Kant/)
    const whole = formatted.works!.entries.map((e) => text(e.runs))
    expect(whole.some((line) => line.startsWith('—'))).toBe(true)
  })

  it('prints one list for a style that numbers its works, and says so', () => {
    const formatted = format('ieee.csl')
    expect(formatted.sections).toBeUndefined()
    expect(formatted.sectionsRefused).toBe(true)
    expect(formatted.works?.entries).toHaveLength(7)
  })

  it('has no parts while no work that is printed is in a list', () => {
    const formatted = format('apa.csl', { lists: new Map([['nobody', 'sources']]) })
    expect(formatted.sections).toBeUndefined()
    expect(formatted.sectionsRefused).toBeUndefined()
    expect(format('apa.csl', { lists: undefined }).sections).toBeUndefined()
    // A list with no work printed is left out; so is the literature without one.
    const sources = format('apa.csl', {
      cites: [cite(0, 'protokoll'), cite(1, 'kantbriefe')],
    })
    expect(parts(sources)).toEqual([
      ['unprinted', ['protokoll']],
      ['printed', ['kantbriefe']],
    ])
  })

  it('leaves out of the parts what the list of works leaves out', () => {
    // An export of some sheets lists their works only.
    const some = format('apa.csl', { listed: new Set(['kant', 'protokoll']) })
    expect(parts(some)).toEqual([
      ['unprinted', ['protokoll']],
      ['literature', ['kant']],
    ])
    // A work in the list of short forms stands there, not in its list.
    const short = format('apa.csl', { shortFormsListed: true })
    expect(short.shortForms?.map((entry) => entry.key)).toEqual(['hdt'])
    expect(parts(short)?.[1]).toEqual(['printed', ['arendt-a', 'kantbriefe']])
  })
})

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

/**
 * A project whose library is one file and whose sources are a second, exported: what the PDF has
 * as headings, and under which the works stand.
 */
async function exported(profile: ExportProfile, lists = true) {
  dir = await mkdtemp(join(tmpdir(), 'ez-lists-'))
  const root = join(dir, 'Arbeit')
  await mkdir(join(root, 'content'), { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  await writeFile(
    join(root, 'content', 'belege.typ'),
    '= Belege\n\nWie @kant und @kantbriefe, @arendt-a und @arendt-b, nach @protokoll.\n',
  )
  await writeFile(join(root, 'library.bib'), BIB)
  await writeFile(
    join(root, 'quellen.bib'),
    '@book{kantbriefe, title={Briefwechsel}}\n@book{arendt-a, title={Vita activa}}',
  )
  await writeFile(join(root, 'archiv.bib'), '@book{protokoll, title={Ratsprotokolle 1520}}')
  const session = created.value
  for (const file of ['library.bib', 'quellen.bib', 'archiv.bib'])
    if (!(await session.addBibliography(file)).ok) throw new Error('no literature')
  if (lists) {
    expect((await session.setBibliographyList('quellen.bib', 'printed')).ok).toBe(true)
    expect((await session.setBibliographyList('archiv.bib', 'unprinted')).ok).toBe(true)
  }
  const opened = await ProjectSession.open(fs)
  if (!opened.ok) throw new Error('not opened')
  const exporter = createExporter({
    host: { session: () => opened.value, root } as unknown as ProjectHost,
    templatesDir: TEMPLATES,
    compiler: spawnCompiler(binary),
    evaluate: spawnEvaluator(binary),
    available: () => Promise.resolve(installed),
    pickSavePath: () => Promise.resolve(null),
    log: () => undefined,
  })
  const done = await exporter.preview(profile)
  expect(done).toMatchObject({ ok: true })
  expect(done.diagnostics).toEqual([])
  const run = await spawnEvaluator(binary)(
    root,
    // The headings after the text's, and the works under each, in the order of the document.
    `query(selector.or(heading.where(numbering: none), ${KEYS.map((key) => `label("ezetta-work-${key}")`).join(', ')})).map(e => if e.func() == heading { "# " + if e.body.has("text") { e.body.text } else { "?" } } else { str(e.label).slice(12) })`,
    { fontPaths: [join(TEMPLATES, 'fonts')] },
  )
  expect(run.code).toBe(0)
  const all = JSON.parse(run.stdout) as string[]
  // From the heading of the list of works on (the contents have a heading without a number too).
  return all.slice(all.findIndex((line) => line.endsWith('Literaturverzeichnis')))
}

describe.skipIf(!installed)('the list of works in parts, with the real Typst compiler', () => {
  it('prints the sources apart under headings of their own', { timeout: 60_000 }, async () => {
    const printed = await exported({ ...defaultProfile('apa-7'), template: 'monographie' })
    expect(printed).toEqual([
      '# Quellen- und Literaturverzeichnis',
      '# Ungedruckte Quellen',
      'protokoll',
      '# Gedruckte Quellen',
      'arendt-a',
      'kantbriefe',
      '# Literatur',
      'arendt-b',
      'kant',
    ])
  })

  it(
    'prints one list without lists of sources, with the option, and with a style that numbers',
    { timeout: 90_000 },
    async () => {
      const one = [
        '# Literaturverzeichnis',
        'arendt-b',
        'arendt-a',
        'kant',
        'kantbriefe',
        'protokoll',
      ]
      expect(
        await exported({ ...defaultProfile('apa-7'), template: 'monographie' }, false),
      ).toEqual(one)
      expect(
        await exported({
          ...defaultProfile('apa-7'),
          template: 'tufte',
          options: { bibliography_one_list: true },
        }),
      ).toEqual(one)
      const numbered = await exported({ ...defaultProfile('ieee'), template: 'monographie' })
      expect(numbered[0]).toBe('# Literaturverzeichnis')
      expect(numbered).toHaveLength(6)
    },
  )
})
