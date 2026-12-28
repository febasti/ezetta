import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { ProjectSession } from '@core/project/session'
import { findTypst } from '../services/mathRenderer'
import { createPandocExporter } from '../services/pandocExporter'
import { createPandocProgram } from '../services/pandocProgram'
import type { PandocProgram } from '../services/pandocProgram'
import type { ProjectHost } from '../services/projectHost'
import { createRootedFs } from '../services/rootedFs'
import type { PandocKept } from '../services/settings'
import { listZip, readZipEntry } from '../services/unzip'
import { buildPandocWorker, PANDOC_WASM } from './pandoc'

/** What the tests of the export through Pandoc share: a small project, and reading what came out. */

export const typst = findTypst({ override: process.env['EZETTA_TYPST'] })
export const noTypst = typst === 'typst'
export const EXAMPLES = resolve('examples')
export const TEMPLATES = resolve('templates')

let built = ''
export let pandoc: PandocProgram
/** Makes Pandoc ready for the tests of a file, and takes each test's folder away. */
export function usePandoc(): void {
  beforeAll(async () => {
    built = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-worker-'))
    pandoc = createPandocProgram({
      workerFile: PANDOC_WASM ? await buildPandocWorker(built) : '',
      wasmFile: PANDOC_WASM ?? '',
      log: () => undefined,
    })
  }, 60_000)
  afterAll(async () => {
    pandoc.stop()
    await rm(built, { recursive: true, force: true })
  })
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
    dir = null
  })
}

/** What Pandoc prints of a file, as plain text or as `args` say. */
export async function read(path: string, args = ['--to', 'plain', '--wrap=none']): Promise<string> {
  const place = `/in/${basename(path)}`
  const answer = await pandoc.run({ args: [...args, place], folders: { [place]: path } })
  if (answer.kind !== 'done' || answer.code !== 0) throw new Error(JSON.stringify(answer))
  return answer.stdout
}

/** A 1 × 1 PNG. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)
export const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#336"/></svg>'

export const BIB =
  '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie}, year = {2020}}\n'

export const SHEETS: Record<string, string> = {
  'einleitung/einleitung.typ': [
    '= Einleitung <sec-einleitung>',
    '',
    'Ein Satz mit ::Markierung::, einer Fußnote#footnote[Ein Fuß mit @smith2020.] und Beleg @smith2020[S. 4].',
    '/* Das ist noch offen */',
    '',
    // Words before a citation are a part of it.
    'Mit Worten #[vgl. @smith2020[S. 7--9]].',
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
    '',
    '/ Stichprobe: Die _befragten_ Personen.',
    '/ Erhebung: Ein Fragebogen.',
  ].join('\n'),
}

/** The sheets without what the compiler has to draw. */
export const PLAIN_SHEETS: Record<string, string> = Object.fromEntries(
  Object.entries(SHEETS).map(([path, text]) => [
    path,
    text
      .split('\n')
      .filter((line) => !/lr\(|zeichnung/.test(line))
      .join('\n'),
  ]),
)

export let dir: string | null = null
/** A folder for one test, which is gone after it. */
export async function newDir(): Promise<string> {
  dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-test-'))
  return dir
}

export async function open(root: string): Promise<ProjectSession> {
  const opened = await ProjectSession.open(createRootedFs(root, () => Promise.resolve()))
  if (!opened.ok) throw new Error(JSON.stringify(opened.error))
  return opened.value
}

export async function project(
  sheets = SHEETS,
): Promise<{ root: string; session: ProjectSession; target: string }> {
  const root = join(await newDir(), 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  await writeFile(join(root, 'library.bib'), BIB)
  // The works of these tests are a BibTeX file; a new project starts with one of CSL data.
  if (!(await created.value.addBibliography('library.bib')).ok) throw new Error('no literature')
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, 'assets', 'bild.png'), PNG)
  await writeFile(join(root, 'assets', 'zeichnung.svg'), SVG)
  for (const [path, text] of Object.entries(sheets)) {
    await mkdir(join(root, 'content', dirname(path)), { recursive: true })
    await writeFile(join(root, 'content', path), text)
  }
  return { root, session: await open(root), target: join(dir!, 'out', 'Arbeit.docx') }
}

/** A citation style that is told from every other: the title in braces, "WERK:" before a work. */
export const CSL = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">',
  '  <info><title>Test</title><id>ezetta-test</id><updated>2026-01-01T00:00:00+00:00</updated></info>',
  '  <citation><layout prefix="{" suffix="}" delimiter="; "><text variable="title"/></layout></citation>',
  '  <bibliography><layout><text variable="title" prefix="WERK: "/></layout></bibliography>',
  '</style>',
  '',
].join('\n')

export function exporter(
  session: ProjectSession,
  root: string,
  target: string | null,
  files: { look?: string; pattern?: string } = {},
  other: { pandoc?: PandocProgram; progress?: (share: number) => void } = {},
) {
  // What the app's settings remember of the project.
  let kept: PandocKept | null = null
  const host = { session: () => session, root } as unknown as ProjectHost
  return createPandocExporter({
    host,
    pandoc: other.pandoc ?? pandoc,
    typst,
    templatesDir: TEMPLATES,
    pickSavePath: () => Promise.resolve(target),
    pickLook: () => Promise.resolve(files.look ?? null),
    pickPatternPath: () => Promise.resolve(files.pattern ?? null),
    kept: () => kept,
    keep: (_root, now) => {
      kept = now
      return Promise.resolve()
    },
    progress: other.progress ?? (() => undefined),
    log: () => undefined,
  })
}

export const REQUEST = {
  format: 'docx' as const,
  marks: 'show' as const,
  comments: 'footnote' as const,
  numberHeadings: true,
  dialogTitle: 'Export',
  filterName: 'Word',
  fileName: 'Arbeit.docx',
}

/** The names of what a zip holds (a Word file and an e-book are one), one to a line. */
export async function namesInZip(path: string): Promise<string> {
  return (await listZip(path)).map(({ name }) => name).join('\n')
}

/** The text of one file in a zip. */
export async function inZip(path: string, name: string): Promise<string> {
  const entry = (await listZip(path)).find((one) => one.name === name)
  if (!entry) throw new Error(`No ${name}`)
  return (await readZipEntry(path, entry, 64_000_000)).toString('utf8')
}

/**
 * A Word file as Pandoc reads it back: plain text, the names of what the file holds, and the words
 * of its text as they stand in it (a figure's caption is not in the plain text of every version).
 */
export async function readBack(
  path: string,
): Promise<{ text: string; files: string; body: string }> {
  const text = await read(path)
  const body = (await inZip(path, 'word/document.xml')).replace(/<[^>]+>/g, '')
  return { text, files: await namesInZip(path), body }
}
