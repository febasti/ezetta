import { readFile, realpath, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { z } from 'zod'
import { cslLibrary } from '@core/bib/csl'
import type { CslItem } from '@core/bib/csl'
import { parseCslJson } from '@core/bib/cslJson'
import { isNoteStyle as styleTextSetsNotes } from '@core/cite/format'
import { isNoteStyle, styleFileOf } from '@core/export/styles'
import { shareOf } from '@core/export/pandoc/progress'
import { parsePandocVersion } from '@core/export/pandoc/program'
import { convertDocument } from '@core/import/convert'
import type { ConvertedDocument, ImportFormat } from '@core/import/convert'
import { NO_SHEET } from '@core/import/problems'
import type { ImportProblem } from '@core/import/problems'
import { expectedImport } from '@core/import/progress'
import type { ImportStep } from '@core/import/progress'
import { readTree } from '@core/import/tree'
import { pathFrom } from '@core/wasi/tree'
import { IpcFailure } from '@shared/ipc'
import { ioFailure } from '../ipc/dispatch'
import type { importRequestSchema, importResultSchema } from '@shared/import'
import { notIncluded, partsBehind, treeOf } from './documentParts'
import type { Part } from './documentParts'
import { run } from './pandocExporter'
import { askPandoc, NoAnswer, whileItWorks } from './pandocProgram'
import type { PandocAnswer, PandocCall, PandocProgram } from './pandocProgram'
import { unwrap } from './projectHost'
import type { ProjectHost } from './projectHost'
import { externalPathAllowed } from './rootedFs'
import { isInside } from '../security/paths'

/**
 * Importing a document into the open project. Pandoc, which comes with the app, reads the file into
 * its tree; the core makes sheets of it (`core/import/convert.ts`); this service gives the core
 * what needs a program or the disk: the formulas as Typst (Pandoc's math converter, all in one
 * call), the pictures, the literature files the document names (which the project then reads where
 * they are, as one the writer adds), and the works the document holds itself. Nothing is fetched
 * from the network: a picture on the web is said, not downloaded.
 *
 * Of a Markdown or Word file Pandoc sees the file alone. A LaTeX document may be in parts: Pandoc
 * sees its folder, and a part elsewhere is read only after the writer said so. Until then nothing
 * is written, and the import waits (`goOn`).
 */

export type ImportRequest = z.infer<typeof importRequestSchema>
export type ImportResult = z.infer<typeof importResultSchema>

/** The endings of the files the import reads, by the format Pandoc reads them in. */
const FORMATS: Readonly<Record<string, ImportFormat>> = {
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.tex': 'latex',
  '.latex': 'latex',
  '.ltx': 'latex',
  '.docx': 'docx',
}
export const IMPORT_EXTENSIONS = Object.keys(FORMATS).map((ending) => ending.slice(1))

/** The largest document and the largest literature file read. */
const MAX_DOCUMENT = 50 * 1024 * 1024
const MAX_LITERATURE = 20 * 1024 * 1024
/** The largest picture read: the app takes none larger. */
const MAX_PICTURE = 30 * 1024 * 1024
/** Endings tried for a picture written without one (LaTeX's `\includegraphics{bild}`). */
const PICTURE_ENDINGS = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.pdf', '.eps']
/** What parts the formulas in the one call to Pandoc's math converter. */
const MARK = '\u241E'
/** Where a document that is one file lies in Pandoc's tree. */
const WORK = '/work'

/** A Pandoc the writer installed. */
export interface InstalledPandoc {
  path: string
  version: string
}

/** The first of the candidates that answers `--version` as Pandoc does. */
export async function findPandoc(candidates: readonly string[]): Promise<InstalledPandoc | null> {
  for (const path of candidates) {
    const answer = await run(path, ['--version'], tmpdir(), 10_000)
    const version = answer.code === 0 ? parsePandocVersion(answer.stdout) : null
    if (version) return { path, version }
  }
  return null
}

export interface ImporterDeps {
  host: ProjectHost
  pandoc: PandocProgram
  pickFile: (title: string, filterName: string, extensions: string[]) => Promise<string | null>
  /** How far the import is, between 0 and 1. */
  progress: (share: number) => void
  log: (message: string, cause?: unknown) => void
}

/** The document that is imported, as it was when the writer chose it. */
interface Source {
  request: ImportRequest
  root: string
  file: string
  format: ImportFormat
  bytes: Uint8Array
}

/** A document Pandoc has read, and how it is called to read it again. */
interface Read {
  answer: PandocAnswer
  call: Omit<PandocCall, 'args'>
  /** The document's place in Pandoc's tree. */
  path: string
  /** The parts outside the document's folder that were not read. */
  outside: Part[]
}

/** How Pandoc reads a document of the format, to its tree or (`csljson`) to the works it holds. */
export function readerArgs(format: ImportFormat, file: string, to: 'json' | 'csljson'): string[] {
  switch (format) {
    case 'markdown':
      return ['--from', 'markdown', '--to', to, '--sandbox', file]
    case 'latex':
      // Not in the sandbox, in which a document has no parts: what Pandoc can read is what its tree
      // holds. And not `raw_tex`: with it `\\input` and environments stay raw LaTeX. A command Pandoc does
      // not know is then left out without a word.
      return ['--from', 'latex', '--to', to, file]
    case 'docx':
      return [
        '--from',
        'docx+citations',
        '--to',
        to,
        '--track-changes=all',
        ...(to === 'json' ? ['--extract-media=media'] : []),
        '--sandbox',
        file,
      ]
  }
}

/** Each formula's Typst from what Pandoc wrote for them all, or null where it kept the TeX. */
export function readTypstFormulas(output: string, count: number): (string | null)[] {
  const pieces = output.split(MARK)
  if (pieces.length !== count) return Array<string | null>(count).fill(null)
  return pieces.map((piece) => {
    const text = piece.trim()
    if (!/^\$[^]*\$$/.test(text) || text.startsWith('\\$') || text.length < 2) return null
    const inner = text.slice(1, -1).trim()
    return inner === '' ? null : inner
  })
}

/**
 * A picture's file from the path a document writes, or the reason when there is none. Only a
 * picture below `base`, the document's folder, is
 * read: a document from someone else could name any file on the computer, which would then be
 * copied into the project.
 */
async function pictureFile(
  source: string,
  base: string,
): Promise<{ name: string; bytes: Uint8Array } | ImportProblem['kind']> {
  if (/^(?:https?|ftp):/i.test(source)) return 'image_web'
  let path = source
  if (/^file:/i.test(path)) {
    try {
      path = fileURLToPath(path)
    } catch {
      return 'image_missing'
    }
  }
  const tries = [path]
  try {
    const decoded = decodeURIComponent(path)
    if (decoded !== path) tries.push(decoded)
  } catch {
    // not written as an address
  }
  for (const tried of [...tries])
    if (extname(tried) === '') tries.push(...PICTURE_ENDINGS.map((e) => tried + e))
  const folder = await realpath(base)
  let outside = false
  for (const tried of tries) {
    const file = isAbsolute(tried) ? tried : resolve(base, tried)
    // Where the file really is, every link followed.
    const real = await realpath(file).catch(() => null)
    if (real === null) continue
    if (!isInside(folder, real)) {
      outside = true
      continue
    }
    const info = await stat(real).catch(() => null)
    if (!info?.isFile()) continue
    if (info.size > MAX_PICTURE) return 'image_type'
    return { name: basename(file), bytes: new Uint8Array(await readFile(real)) }
  }
  return outside ? 'image_outside' : 'image_missing'
}

/** A picture of a Word file, which Pandoc took out of it. */
function pictureInside(
  source: string,
  taken: ReadonlyMap<string, Uint8Array>,
): { name: string; bytes: Uint8Array } | ImportProblem['kind'] {
  if (/^(?:https?|ftp):/i.test(source)) return 'image_web'
  const bytes = taken.get(pathFrom(WORK, source))
  // One that is only linked lies somewhere on the computer the file was written on.
  if (!bytes) return /^(?:file:|[a-z]:|[\\/])/i.test(source) ? 'image_outside' : 'image_missing'
  return bytes.length > MAX_PICTURE ? 'image_type' : { name: basename(source), bytes }
}

/** A path as the writer knows it: their own folder is "~". */
function shown(file: string): string {
  const home = homedir()
  return isInside(home, file) ? join('~', relative(home, file)) : file
}

export function createImporter(deps: ImporterDeps): {
  run(request: ImportRequest): Promise<ImportResult>
  /** Goes on with the import that asked about parts elsewhere: with them, or without. */
  goOn(read: boolean): Promise<ImportResult>
  /** Ends the import that runs or waits; it writes nothing, unless it is writing already. */
  cancel(): void
} {
  /** The import that runs. */
  let running: AbortController | null = null
  /** The import that waits for the writer's answer. */
  let waiting: { source: Source; parts: Part[]; read: Read } | null = null

  /** Each formula as Typst, read by Pandoc's math converter in one call; null where it failed. */
  async function formulas(
    document: ConvertedDocument,
    signal: AbortSignal,
  ): Promise<(string | null)[]> {
    const needs = document.formulas
    if (needs.length === 0) return []
    const inlines = needs.flatMap((need, i) => [
      ...(i > 0 ? [{ t: 'Str', c: MARK }] : []),
      { t: 'Math', c: [{ t: 'InlineMath' }, need.tex] },
    ])
    const json = { 'pandoc-api-version': [1, 23, 1], meta: {}, blocks: [{ t: 'Para', c: inlines }] }
    const input = `${WORK}/formulas.json`
    const made = await askPandoc(deps.pandoc, {
      args: ['--from', 'json', '--to', 'typst', '--wrap=none', input],
      files: { [input]: JSON.stringify(json) },
      signal,
    })
    if (made.code !== 0) {
      deps.log('Pandoc could not convert the formulas', made.stderr.slice(0, 1000))
      return Array<string | null>(needs.length).fill(null)
    }
    return readTypstFormulas(made.stdout, needs.length)
  }

  /**
   * The literature files the document names, as the project keeps them (relative inside the
   * project, absolute outside) with the keys each holds; a file that cannot be read, or that is no
   * BibTeX or CSL-JSON file the app may read where it is, is said.
   */
  async function libraries(
    file: string,
    root: string,
    document: ConvertedDocument,
    language: string,
    problems: ImportProblem[],
  ): Promise<{ path: string; keys: string[] }[]> {
    const out: { path: string; keys: string[] }[] = []
    for (const named of document.meta.bibliography) {
      const candidates = extname(named) === '' ? [`${named}.bib`, `${named}.json`, named] : [named]
      let text: string | null = null
      let path = named
      for (const candidate of candidates) {
        path = isAbsolute(candidate) ? candidate : resolve(dirname(file), candidate)
        const info = await stat(path).catch(() => null)
        if (!info?.isFile() || info.size > MAX_LITERATURE) continue
        text = await readFile(path, 'utf8').catch(() => null)
        if (text !== null) break
      }
      const inside = relative(resolve(root), path)
      const own = !inside.startsWith('..') && !isAbsolute(inside)
      const stored = own ? inside.split(sep).join('/') : path
      if (
        text === null ||
        !(own ? /\.(bib|bibtex|json)$/i.test(path) : externalPathAllowed(path))
      ) {
        problems.push({ kind: 'bibliography', sheet: NO_SHEET, line: 0, detail: named })
        continue
      }
      const items = /\.json$/i.test(path)
        ? parseCslJson(text).items
        : cslLibrary(text, null, language).items
      out.push({ path: stored, keys: items.map((item) => item.id) })
    }
    return out
  }

  /** The works the document holds itself (Markdown's `references`, Word's citation fields) that it cites. */
  async function ownWorks(
    format: ImportFormat,
    { call, path }: Read,
    document: ConvertedDocument,
    signal: AbortSignal,
  ): Promise<CslItem[]> {
    const cited = new Set(document.keys)
    if (cited.size === 0 || !document.meta.references) return []
    const read = await askPandoc(deps.pandoc, {
      ...call,
      args: readerArgs(format, path, 'csljson'),
      signal,
    })
    if (read.code !== 0) {
      deps.log('Pandoc could not read the works of the document', read.stderr.slice(0, 1000))
      return []
    }
    return parseCslJson(read.stdout).items.filter((item) => cited.has(item.id))
  }

  /** Has Pandoc read the document, with these parts from elsewhere. */
  async function readDocument(
    { file, format, bytes }: Source,
    parts: readonly Part[],
    signal: AbortSignal,
  ): Promise<Read> {
    if (format !== 'latex') {
      const path = `${WORK}/${basename(file)}`
      const call = { cwd: WORK, files: { [path]: bytes } }
      const args = readerArgs(format, path, 'json')
      const answer = await askPandoc(deps.pandoc, { ...call, args, signal })
      return { answer, call, path, outside: [] }
    }
    const tree = treeOf(await realpath(dirname(file)))
    // By its name alone, as Pandoc's messages then have it.
    const path = basename(file)
    const folders: Record<string, string> = { [tree.place]: tree.folder }
    for (const part of parts) folders[part.place] = part.file
    for (;;) {
      const call = {
        cwd: tree.place,
        files: { [pathFrom(tree.place, path)]: bytes },
        folders: { ...folders },
      }
      const args = readerArgs(format, `./${path}`, 'json')
      const answer = await askPandoc(deps.pandoc, { ...call, args, signal })
      const { inside, outside } = await partsBehind(
        tree,
        answer.missed.filter((place) => !(place in folders)),
      )
      // A part in the document's own folder that it names from the root of the disk.
      if (inside.length === 0) return { answer, call, path: `./${path}`, outside }
      for (const part of inside) folders[part.place] = part.file
    }
  }

  /** Makes sheets of what Pandoc read, and brings them into the project. */
  async function bringIn(
    { request, root, file, format }: Source,
    read: Read,
    signal: AbortSignal,
    tell: (step: ImportStep, part: number, formulas: number) => void,
  ): Promise<ImportResult> {
    const session = deps.host.session()
    const { answer, outside } = read
    const tree = answer.code === 0 ? readTree(answer.stdout) : null
    if (!tree) {
      deps.log('Pandoc could not read the document', answer.stderr.slice(0, 2000))
      return {
        ok: false,
        reason: 'failed',
        message: answer.stderr.trim().slice(0, 2000) || 'Pandoc could not read the file.',
      }
    }
    const profile = session.exportProfile()
    const own = styleFileOf(profile.citationStyle)
    const ownText = own === null ? null : await session.citationStyleText(own)
    const document = convertDocument(tree, {
      from: format,
      depth: request.depth,
      noteStyle:
        ownText !== null ? styleTextSetsNotes(ownText) : isNoteStyle(profile.citationStyle),
      takenLabels: session.targetLabels(),
    })
    const problems: ImportProblem[] = []
    const say = (kind: ImportProblem['kind'], detail: string): void =>
      void problems.push({ kind, sheet: NO_SHEET, line: 0, detail })
    for (const name of new Set(outside.map((part) => shown(part.file)))) say('part_outside', name)
    // Pandoc names every part it did not read, those the writer did not want among them.
    const unwanted = new Set(outside.map((part) => part.place))
    for (const name of notIncluded(answer.stderr))
      if (!unwanted.has(pathFrom(read.call.cwd ?? '/', name))) say('part_missing', name)

    const count = document.formulas.length
    tell('read', 1, count)
    const typst = await whileItWorks(
      expectedImport({ format, size: 0, formulas: count }).formulas,
      (part) => tell('formulas', part, count),
      () => formulas(document, signal),
    )
    const images: ({ name: string; bytes: Uint8Array } | null)[] = []
    for (const need of document.images) {
      const picture =
        format === 'docx'
          ? pictureInside(need.source, answer.written)
          : await pictureFile(need.source, dirname(file))
      if (typeof picture === 'string') {
        problems.push({ kind: picture, sheet: need.sheet, line: need.line, detail: need.source })
        images.push(null)
      } else images.push(picture)
    }
    const language = session.snapshot().language
    const named = await libraries(file, root, document, language, problems)
    const works = await ownWorks(format, read, document, signal)
    const name = document.meta.title || basename(file, extname(file))

    // From here on it is not stopped any more: the project never has a part of a document.
    if (signal.aborted) throw new NoAnswer({ kind: 'stopped' })
    await deps.host.takeVersion('named', request.versionName)
    const written = unwrap(
      await session.importDocument({
        document,
        name,
        formulas: typst,
        images,
        libraries: named,
        works,
        problems,
      }),
    )
    // A literature file outside the project is watched where it is, as one the writer adds.
    deps.host.watchLiterature()
    const snapshot = deps.host.snapshot()
    if (!snapshot) throw new IpcFailure('no_project', 'No project is open')
    const sheetOf = (index: number): string =>
      index === -1 ? (written.abstract ?? '') : (written.sheets[index] ?? '')
    return {
      ok: true,
      file: basename(file),
      group: written.group,
      sheets: written.sheets,
      problems: written.problems.slice(0, 300).map((problem) => ({
        kind: problem.kind,
        sheet: problem.sheet === NO_SHEET ? '' : sheetOf(problem.sheet),
        line: problem.line,
        detail: problem.detail.slice(0, 500),
      })),
      snapshot,
    }
  }

  /**
   * Reads the document and brings it in, or stops to ask about parts that are elsewhere. `known`:
   * the document as it was read before the writer said to do without them.
   */
  async function work(source: Source, parts: Part[], known: Read | null): Promise<ImportResult> {
    const enough = new AbortController()
    running = enough
    const { signal } = enough
    let told = 0
    const tell = (step: ImportStep, part: number, count: number | null = null): void => {
      const { format, bytes } = source
      const likely = expectedImport({ format, size: bytes.length, formulas: count })
      told = Math.max(told, shareOf(likely, step, part))
      deps.progress(told)
    }
    try {
      deps.progress(0)
      const { format, bytes } = source
      const read =
        known ??
        (await whileItWorks(
          expectedImport({ format, size: bytes.length, formulas: null }).read,
          (part) => tell('read', part),
          () => readDocument(source, parts, signal),
        ))
      if (!known && read.outside.length > 0 && read.answer.code === 0) {
        waiting = { source, parts, read }
        return {
          ok: false,
          reason: 'parts',
          message: '',
          file: basename(source.file),
          parts: [...new Set(read.outside.map((part) => shown(part.file)))],
        }
      }
      return await bringIn(source, read, signal, tell)
    } catch (cause) {
      if (!(cause instanceof NoAnswer)) throw cause
      return { ok: false, ...cause.said() }
    } finally {
      if (running === enough) running = null
    }
  }

  return {
    async run(request) {
      waiting = null
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      const file = await deps.pickFile(request.dialogTitle, request.filterName, IMPORT_EXTENSIONS)
      if (file === null) return { ok: false, reason: 'cancelled', message: '' }
      const format = FORMATS[extname(file).toLowerCase()]
      if (!format) return { ok: false, reason: 'format', message: '' }
      const size = (await stat(file).catch(() => null))?.size ?? 0
      if (size > MAX_DOCUMENT) return { ok: false, reason: 'too_large', message: '' }
      let bytes: Uint8Array
      try {
        bytes = await readFile(file)
      } catch (cause) {
        deps.log('the document could not be read', cause)
        throw ioFailure(cause)
      }
      return work({ request, root, file, format, bytes }, [], null)
    },

    async goOn(read) {
      const asked = waiting
      waiting = null
      // Another project was opened meanwhile.
      if (!asked || asked.source.root !== deps.host.root)
        return { ok: false, reason: 'cancelled', message: '' }
      return read
        ? work(asked.source, [...asked.parts, ...asked.read.outside], null)
        : work(asked.source, asked.parts, asked.read)
    },

    cancel() {
      waiting = null
      running?.abort()
    },
  }
}
