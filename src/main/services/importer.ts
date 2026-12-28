import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { z } from 'zod'
import { cslLibrary } from '@core/bib/csl'
import type { CslItem } from '@core/bib/csl'
import { parseCslJson } from '@core/bib/cslJson'
import { isNoteStyle as styleTextSetsNotes } from '@core/cite/format'
import { isNoteStyle, styleFileOf } from '@core/export/styles'
import { pandocSupported, parsePandocVersion } from '@core/export/pandoc/program'
import { convertDocument } from '@core/import/convert'
import type { ConvertedDocument, ImportFormat } from '@core/import/convert'
import { NO_SHEET } from '@core/import/problems'
import type { ImportProblem } from '@core/import/problems'
import { readTree } from '@core/import/tree'
import { IpcFailure } from '@shared/ipc'
import type { importInfoSchema, importRequestSchema, importResultSchema } from '@shared/import'
import { run } from './pandocExporter'
import { unwrap } from './projectHost'
import type { ProjectHost } from './projectHost'
import { externalPathAllowed } from './rootedFs'
import { isInside } from '../security/paths'

/**
 * Importing a document into the open project. Pandoc (the writer's own, as for the export) reads
 * the file into its tree; the core makes sheets of it (`core/import/convert.ts`); this service
 * gives the core what needs a program or the disk: the formulas as Typst (Pandoc's math
 * converter, all in one call), the pictures, the literature files the document names (which the
 * project then reads where they are, as one the writer adds), and the works the document holds
 * itself. Nothing is fetched from the network: Markdown and Word are read in Pandoc's sandbox, and
 * a picture on the web is said, not downloaded. LaTeX is read without the sandbox, so `\input`
 * works (the maintainer's choice).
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
const READ_MS = 180_000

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
  /** Where Pandoc may be, best first. */
  candidates: () => string[]
  pickFile: (title: string, filterName: string, extensions: string[]) => Promise<string | null>
  log: (message: string, cause?: unknown) => void
}

/** How Pandoc reads a document of the format, to its tree or (`csljson`) to the works it holds. */
export function readerArgs(format: ImportFormat, file: string, to: 'json' | 'csljson'): string[] {
  switch (format) {
    case 'markdown':
      return ['--from', 'markdown', '--to', to, '--sandbox', file]
    case 'latex':
      // Not `raw_tex`: with it `\\input` and environments stay raw LaTeX. A command Pandoc does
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
 * picture below `base`, the document's folder (Word's: where its pictures were taken out), is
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

export function createImporter(deps: ImporterDeps): {
  info(): Promise<z.infer<typeof importInfoSchema>>
  run(request: ImportRequest): Promise<ImportResult>
} {
  /** Each formula as Typst, read by Pandoc's math converter in one call; null where it failed. */
  async function formulas(
    pandoc: string,
    dir: string,
    document: ConvertedDocument,
  ): Promise<(string | null)[]> {
    const needs = document.formulas
    if (needs.length === 0) return []
    const inlines = needs.flatMap((need, i) => [
      ...(i > 0 ? [{ t: 'Str', c: MARK }] : []),
      { t: 'Math', c: [{ t: 'InlineMath' }, need.tex] },
    ])
    const json = { 'pandoc-api-version': [1, 23, 1], meta: {}, blocks: [{ t: 'Para', c: inlines }] }
    await writeFile(join(dir, 'formulas.json'), JSON.stringify(json))
    const made = await run(
      pandoc,
      ['--from', 'json', '--to', 'typst', '--wrap=none', 'formulas.json'],
      dir,
      READ_MS,
    )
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
    pandoc: string,
    format: ImportFormat,
    file: string,
    cwd: string,
    document: ConvertedDocument,
  ): Promise<CslItem[]> {
    const cited = new Set(document.keys)
    if (cited.size === 0 || !document.meta.references) return []
    const read = await run(pandoc, readerArgs(format, file, 'csljson'), cwd, READ_MS)
    if (read.code !== 0) {
      deps.log('Pandoc could not read the works of the document', read.stderr.slice(0, 1000))
      return []
    }
    return parseCslJson(read.stdout).items.filter((item) => cited.has(item.id))
  }

  return {
    async info() {
      const found = await findPandoc(deps.candidates())
      return {
        state: !found ? 'missing' : pandocSupported(found.version) ? 'ready' : 'old',
        version: found?.version ?? null,
      }
    },

    async run(request) {
      const session = deps.host.session()
      if (!deps.host.root) throw new IpcFailure('no_project', 'No project is open')
      const found = await findPandoc(deps.candidates())
      if (!found || !pandocSupported(found.version))
        return { ok: false, reason: 'no_pandoc', message: '' }
      const file = await deps.pickFile(request.dialogTitle, request.filterName, IMPORT_EXTENSIONS)
      if (file === null) return { ok: false, reason: 'cancelled', message: '' }
      const format = FORMATS[extname(file).toLowerCase()]
      if (!format) return { ok: false, reason: 'format', message: '' }
      const size = (await stat(file).catch(() => null))?.size ?? 0
      if (size > MAX_DOCUMENT) return { ok: false, reason: 'too_large', message: '' }

      const dir = await mkdtemp(join(tmpdir(), 'ezetta-import-'))
      try {
        // Word's pictures are taken out into the temporary folder; LaTeX reads beside its file.
        const cwd = format === 'docx' ? dir : dirname(file)
        const read = await run(found.path, readerArgs(format, file, 'json'), cwd, READ_MS)
        const tree = read.code === 0 ? readTree(read.stdout) : null
        if (!tree) {
          deps.log('Pandoc could not read the document', read.stderr.slice(0, 2000))
          return {
            ok: false,
            reason: 'failed',
            message: read.stderr.trim().slice(0, 2000) || 'Pandoc could not read the file.',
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
        const typst = await formulas(found.path, dir, document)
        const images: ({ name: string; bytes: Uint8Array } | null)[] = []
        for (const need of document.images) {
          const picture = await pictureFile(need.source, cwd)
          if (typeof picture === 'string') {
            problems.push({
              kind: picture,
              sheet: need.sheet,
              line: need.line,
              detail: need.source,
            })
            images.push(null)
          } else images.push(picture)
        }
        const language = session.snapshot().language
        const named = await libraries(file, deps.host.root, document, language, problems)
        const works = await ownWorks(found.path, format, file, cwd, document)
        const name = document.meta.title || basename(file, extname(file))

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
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
  }
}
