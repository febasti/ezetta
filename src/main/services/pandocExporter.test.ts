import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildPandoc } from '@core/export/pandoc/document'
import { pandocCandidates, pandocSupported } from '@core/export/pandoc/program'
import { ProjectSession } from '@core/project/session'
import { EXAMPLE_LANGUAGES } from './exampleProject'
import { findTypst } from './mathRenderer'
import { createPandocExporter, findPandoc } from './pandocExporter'
import type { PandocProgram } from './pandocExporter'
import type { ProjectHost } from './projectHost'
import { createRootedFs } from './rootedFs'

/**
 * The export through Pandoc, with the real Pandoc where one the export takes is installed
 * (`EZETTA_PANDOC` names another); the tests that need it are skipped without. The Word files it writes are read back
 * with Pandoc itself.
 */

const candidates = pandocCandidates({
  platform: process.platform,
  home: homedir(),
  override: process.env['EZETTA_PANDOC'],
  env: process.env,
})
const typst = findTypst({ override: process.env['EZETTA_TYPST'] })
const EXAMPLES = resolve('examples')

let pandoc: PandocProgram | null = null
beforeAll(async () => {
  const found = await findPandoc(candidates)
  pandoc = found && pandocSupported(found.version) ? found : null
})

/** A 1 × 1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#336"/></svg>'

const BIB = '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie}, year = {2020}}\n'

const SHEETS: Record<string, string> = {
  'einleitung/einleitung.typ': [
    '= Einleitung <sec-einleitung>',
    '',
    'Ein Satz mit ::Markierung::, einer Fußnote#footnote[Ein Fuß mit @smith2020.] und Beleg @smith2020[S. 4].',
    '/* Das ist noch offen */',
    '',
    'Siehe @sec-methoden und @eq-energie und @fig-bild und @tbl-werte.',
    '',
    '$ E = m c^2 $ <eq-energie>',
    '',
    // Brackets of two kinds, which Pandoc does not read: the formula is drawn as a picture.
    'Und das Intervall $lr(( a, b ])$ dazu.',
    '',
    '#figure(image("assets/bild.png", width: 40%), caption: [Ein Bild]) <fig-bild>',
    '',
    '#figure(image("assets/zeichnung.svg", width: 40%), caption: [Eine Zeichnung]) <fig-zeichnung>',
  ].join('\n'),
  'methoden/design.typ': [
    '= Methoden <sec-methoden>',
    '',
    'Zurück zu @sec-einleitung.',
    '',
    '#figure(table(columns: 2, table.header[A][B], [1], [2]), caption: [Werte]) <tbl-werte>',
    '',
    '#quote(block: true)[Ein langes Zitat, das in einem eigenen Block steht.]',
  ].join('\n'),
}

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

async function open(root: string): Promise<ProjectSession> {
  const opened = await ProjectSession.open(createRootedFs(root, () => Promise.resolve()))
  if (!opened.ok) throw new Error(JSON.stringify(opened.error))
  return opened.value
}

async function project(): Promise<{ root: string; session: ProjectSession; target: string }> {
  dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-test-'))
  const root = join(dir, 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  await writeFile(join(root, 'library.bib'), BIB)
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, 'assets', 'bild.png'), PNG)
  await writeFile(join(root, 'assets', 'zeichnung.svg'), SVG)
  for (const [path, text] of Object.entries(SHEETS)) {
    await mkdir(join(root, 'content', dirname(path)), { recursive: true })
    await writeFile(join(root, 'content', path), text)
  }
  return { root, session: await open(root), target: join(dir, 'out', 'Arbeit.docx') }
}

function exporter(
  session: ProjectSession,
  root: string,
  target: string | null,
  found: readonly string[] = candidates,
) {
  const host = { session: () => session, root } as unknown as ProjectHost
  return createPandocExporter({
    host,
    candidates: () => [...found],
    typst,
    pickSavePath: () => Promise.resolve(target),
    pickReference: () => Promise.resolve(null),
    log: () => undefined,
  })
}

const REQUEST = {
  format: 'docx' as const,
  marks: 'show' as const,
  comments: 'footnote' as const,
  numberHeadings: true,
  dialogTitle: 'Export',
  filterName: 'Word',
  fileName: 'Arbeit.docx',
}

/**
 * A Word file as Pandoc reads it back: plain text, the names of what the file holds, and the words
 * of its text as they stand in it (a figure's caption is not in the plain text of every version).
 */
function readBack(path: string): { text: string; files: string; body: string } {
  const text = execFileSync(
    pandoc!.path,
    ['--from', 'docx', '--to', 'plain', '--wrap=none', path],
    {
      encoding: 'utf8',
    },
  )
  // A Word file is a zip: the names of its parts stand in it as they are.
  const unzip = (...args: string[]): string =>
    execFileSync('unzip', [...args], { encoding: 'utf8', maxBuffer: 64_000_000 })
  const body = unzip('-p', path, 'word/document.xml').replace(/<[^>]+>/g, '')
  return { text, files: unzip('-Z1', path), body }
}

describe('without Pandoc', () => {
  it('says that Pandoc is missing, and exports nothing', async () => {
    const { root, session, target } = await project()
    const none = exporter(session, root, target, [join(root, 'no-such-pandoc')])
    expect(await none.info()).toEqual({ state: 'missing', version: null, reference: null })
    expect(await none.run(REQUEST)).toEqual({
      ok: false,
      reason: 'no_pandoc',
      problems: [],
      message: '',
    })
  })
})

describe('with Pandoc', () => {
  it('finds it and tells its version', async ({ skip }) => {
    if (!pandoc) skip()
    const { root, session, target } = await project()
    const info = await exporter(session, root, target).info()
    expect(info.state).toBe('ready')
    expect(info.version).toBe(pandoc!.version)
  })

  it('writes nothing when the writer names no file', async ({ skip }) => {
    if (!pandoc) skip()
    const { root, session } = await project()
    const result = await exporter(session, root, null).run(REQUEST)
    expect(result).toMatchObject({ ok: false, reason: 'cancelled' })
  })

  it('exports the project as a Word file', async ({ skip }) => {
    if (!pandoc) skip()
    const { root, session, target } = await project()
    const result = await exporter(session, root, target).run(REQUEST)
    expect(result.ok, result.message).toBe(true)
    const { text, files, body } = readBack(target)
    // The headings carry their numbers, and the references name them.
    expect(text).toContain('1 Einleitung')
    expect(text).toContain('2 Methoden')
    expect(text).toContain(
      'Siehe Abschnitt\u00A02 und Gleichung\u00A0(1) und Abbildung\u00A01 und Tabelle\u00A01.',
    )
    expect(text).toContain('Zurück zu Abschnitt\u00A01.')
    // Pandoc formats the citations and lists the work.
    expect(text).toMatch(/Beleg \(Smith 2020, 4\)/)
    expect(text).toContain('Smith, Anna. 2020. Eine Studie.')
    expect(body).toContain('Abbildung\u00A01: Ein Bild')
    expect(text).toContain('Tabelle\u00A01: Werte')
    expect(text).toContain('Ein langes Zitat, das in einem eigenen Block steht.')
    // The comment is a comment of the file, and the note a footnote.
    expect(files).toContain('word/comments.xml')
    expect(files).toContain('word/footnotes.xml')
    expect(files).toMatch(/word\/media\/\S+\.png/)
    // The choice of highlights and comments is the project's, for the next export too.
    expect(session.exportProfile()).toMatchObject({ marks: 'show', comments: 'footnote' })
  })

  it('draws what the file cannot hold as pictures, with the compiler', async ({ skip }) => {
    if (!pandoc || typst === 'typst') skip()
    const { root, session, target } = await project()
    const result = await exporter(session, root, target).run(REQUEST)
    expect(result.ok, result.message).toBe(true)
    // Nothing is left to say: a formula Pandoc cannot read and the SVG image are pictures.
    expect(result.problems).toEqual([])
    const media = readBack(target).files.match(/word\/media\/\S+\.png/g) ?? []
    expect(media.length).toBeGreaterThanOrEqual(3)
  })

  for (const language of EXAMPLE_LANGUAGES)
    it(`exports the example project (${language})`, async ({ skip }) => {
      if (!pandoc || typst === 'typst') skip()
      dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-test-'))
      const root = join(dir, language)
      await cp(join(EXAMPLES, language), root, { recursive: true })
      const target = join(dir, 'out', 'example.docx')
      const result = await exporter(await open(root), root, target).run(REQUEST)
      expect(result.ok, result.message).toBe(true)
      expect(result.problems).toEqual([])
      const { text, body } = readBack(target)
      expect(body).toMatch(language === 'de' ? /Abbildung\u00A01: / : /Figure\u00A01: /)
      expect(text).toMatch(/Kant, Immanuel\. 1784\./)
    })
})

describe('the example projects', () => {
  // Every element the examples show has a place in Pandoc's document: a new element that the
  // export does not know shows up here, without Pandoc being installed.
  for (const language of EXAMPLE_LANGUAGES)
    it(`holds nothing the export does not know (${language})`, async () => {
      dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-test-'))
      const root = join(dir, language)
      await cp(join(EXAMPLES, language), root, { recursive: true })
      const sources = (await (await open(root)).pandocSources()) as {
        ok: true
        value: Awaited<ReturnType<ProjectSession['pandocSources']>> extends infer R
          ? R extends { ok: true; value: infer V }
            ? V
            : never
          : never
      }
      expect(sources.ok).toBe(true)
      const { problems } = buildPandoc({
        ...sources.value,
        bibliography: sources.value.bibliography === null ? null : 'library.bib',
        csl: null,
        marks: 'show',
        comments: 'word',
        numberHeadings: true,
      })
      // Formulas are not converted here, so only they are left to say.
      expect(problems.filter((problem) => problem.kind !== 'formula')).toEqual([])
      expect(await readFile(join(root, 'project.toml'), 'utf8')).toBe(
        await readFile(join(EXAMPLES, language, 'project.toml'), 'utf8'),
      )
    })
})
