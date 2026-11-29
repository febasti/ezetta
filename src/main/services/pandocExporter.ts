import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { buildPandoc, formulaKey } from '@core/export/pandoc/document'
import type { PandocInput } from '@core/export/pandoc/document'
import type { FormulaResult, PandocProblem } from '@core/export/pandoc/convert'
import {
  failedFormula,
  formulaPage,
  formulasSource,
  imagePage,
  readFormulas,
} from '@core/export/pandoc/formulas'
import {
  pandocArgs,
  pandocSupported,
  parsePandocVersion,
  PANDOC_EXTENSION,
} from '@core/export/pandoc/program'
import type { PandocFormat } from '@core/export/pandoc/program'
import { IpcFailure } from '@shared/ipc'
import type { z } from 'zod'
import type { pandocInfoSchema, pandocResultSchema } from '@shared/export'
import { unwrap } from './projectHost'
import type { ProjectHost } from './projectHost'
import { writeFileAtomic } from './rootedFs'

/**
 * The export through Pandoc: the core makes the project one document in Pandoc's own format, and
 * Pandoc (the writer's own installation, a child process with fixed arguments and no shell) writes
 * the file from it. Formulas are turned to TeX by Pandoc first, and what the output cannot hold (a
 * formula Pandoc cannot read, an SVG or PDF image) is drawn as a picture by the Typst compiler.
 * Everything in between is written to a temporary folder outside the project.
 */

export type PandocInfo = z.infer<typeof pandocInfoSchema>
export type PandocResult = z.infer<typeof pandocResultSchema>

export interface PandocProgram {
  path: string
  version: string
}

interface Run {
  code: number | null
  stdout: string
  stderr: string
}

/** Starts a program and gathers what it printed; `code` is null when it could not be started or ran too long. */
function run(
  binary: string,
  args: readonly string[],
  cwd: string,
  timeoutMs = 120_000,
): Promise<Run> {
  return new Promise((done) => {
    const child = spawn(binary, [...args], {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (stdout.length < 50_000_000) stdout += chunk
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (stderr.length < 200_000) stderr += chunk
    })
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.once('error', () => {
      clearTimeout(timer)
      done({ code: null, stdout, stderr })
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      done({ code, stdout, stderr })
    })
  })
}

/** The first of the candidates that answers `--version` as Pandoc does. */
export async function findPandoc(candidates: readonly string[]): Promise<PandocProgram | null> {
  for (const path of candidates) {
    const answer = await run(path, ['--version'], tmpdir(), 10_000)
    const version = answer.code === 0 ? parsePandocVersion(answer.stdout) : null
    if (version) return { path, version }
  }
  return null
}

/** Image formats a Word file holds as they are; any other is drawn as a PNG first. */
const DIRECT = new Set(['.png', '.jpg', '.jpeg', '.gif'])
const CONVERTED = new Set(['.svg', '.pdf', '.webp'])
const PICTURE_PPI = 300

export interface PandocExporterDeps {
  host: ProjectHost
  /** Where Pandoc may be, best first. */
  candidates: () => string[]
  /** The Typst compiler, for the pictures. */
  typst: string
  pickSavePath: (
    title: string,
    filterName: string,
    extension: string,
    fileName: string,
  ) => Promise<string | null>
  /** Asks for a Word file whose styles the export takes. */
  pickReference: (title: string, filterName: string) => Promise<string | null>
  log: (message: string, cause?: unknown) => void
}

const wire = (problem: PandocProblem): PandocResult['problems'][number] => ({
  kind: problem.kind,
  sheet: problem.sheet,
  line: problem.line,
  detail:
    problem.kind === 'reference'
      ? problem.label
      : problem.kind === 'citation'
        ? problem.key
        : problem.kind === 'function'
          ? problem.name
          : problem.kind === 'image'
            ? problem.path
            : '',
})

export function createPandocExporter(deps: PandocExporterDeps): {
  info(): Promise<PandocInfo>
  /** Asks for the Word file with the styles (`choose`), or goes back to Pandoc's own. */
  reference(request: { choose: boolean; dialogTitle: string; filterName: string }): Promise<{
    reference: string | null
  }>
  run(request: {
    format: PandocFormat
    marks: 'hide' | 'show'
    comments: 'remove' | 'footnote'
    numberHeadings: boolean
    dialogTitle: string
    filterName: string
    fileName: string
  }): Promise<PandocResult>
} {
  /** The Word file with the styles, by project folder: remembered while the app runs. */
  const references = new Map<string, string>()
  const referenceOf = (): string | null =>
    deps.host.root ? (references.get(deps.host.root) ?? null) : null

  /** A picture of one page the compiler sets from `source`, in `dir`; null when it fails. */
  async function picture(dir: string, name: string, source: string): Promise<string | null> {
    await writeFile(join(dir, `${name}.typ`), source)
    const made = await run(
      deps.typst,
      [
        'compile',
        '--root',
        dir,
        '--format',
        'png',
        '--ppi',
        String(PICTURE_PPI),
        `${name}.typ`,
        `${name}.png`,
      ],
      dir,
      60_000,
    )
    if (made.code === 0) return join(dir, `${name}.png`)
    deps.log('a picture for the export could not be made', made.stderr.slice(0, 500))
    return null
  }

  /** Each formula as TeX, read by Pandoc; one it cannot read, as a picture. */
  async function formulasOf(
    pandoc: string,
    dir: string,
    formulas: readonly { source: string; display: boolean }[],
  ): Promise<Map<string, FormulaResult>> {
    const out = new Map<string, FormulaResult>()
    if (formulas.length === 0) return out
    const skip = new Set<number>()
    let tex: (string | null)[] = Array<string | null>(formulas.length).fill(null)
    // Pandoc stops at the first formula it cannot read: it is asked again without that one.
    for (let attempt = 0; attempt <= Math.min(formulas.length, 200); attempt += 1) {
      await writeFile(join(dir, 'formulas.typ'), formulasSource(formulas, skip))
      const read = await run(pandoc, ['--from', 'typst', '--to', 'json', 'formulas.typ'], dir)
      if (read.code === 0) {
        tex = readFormulas(read.stdout, formulas.length)
        break
      }
      const failed = failedFormula(read.stderr, formulas.length)
      if (failed === null || skip.has(failed)) break
      skip.add(failed)
    }
    for (const [index, formula] of formulas.entries()) {
      const read = tex[index]
      if (read) {
        out.set(formulaKey(formula.source, formula.display), { tex: read })
        continue
      }
      const drawn = await picture(
        dir,
        `formula-${index}`,
        formulaPage(formula.source, formula.display),
      )
      if (drawn) out.set(formulaKey(formula.source, formula.display), { image: drawn })
    }
    return out
  }

  /** The file Pandoc reads for each image: the project's own, or a PNG made of it. */
  async function imagesOf(
    root: string,
    dir: string,
    paths: readonly string[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    for (const [index, path] of paths.entries()) {
      // A path is the project's, also one written from its root (`/assets/a.png`).
      const file = resolve(root, path.replace(/^[/\\]+/, ''))
      const inside = relative(root, file)
      if (inside.startsWith('..') || isAbsolute(inside)) continue
      if (!(await stat(file).catch(() => null))?.isFile()) continue
      const kind = extname(file).toLowerCase()
      if (DIRECT.has(kind)) out.set(path, file)
      else if (CONVERTED.has(kind)) {
        // The compiler reads only inside its root: the image is copied next to its page.
        const copy = `image-${index}${kind}`
        await copyFile(file, join(dir, copy))
        const drawn = await picture(dir, `image-${index}`, imagePage(copy))
        if (drawn) out.set(path, drawn)
      }
    }
    return out
  }

  return {
    async info() {
      const found = await findPandoc(deps.candidates())
      const reference = referenceOf()
      return {
        state: !found ? 'missing' : pandocSupported(found.version) ? 'ready' : 'old',
        version: found?.version ?? null,
        reference: reference ? basename(reference) : null,
      }
    },

    async reference(request) {
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      if (!request.choose) references.delete(root)
      else {
        const chosen = await deps.pickReference(request.dialogTitle, request.filterName)
        if (chosen !== null) references.set(root, chosen)
      }
      const reference = referenceOf()
      return { reference: reference ? basename(reference) : null }
    },

    async run(request) {
      const session = deps.host.session()
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      const none = { problems: [], message: '' }
      const found = await findPandoc(deps.candidates())
      if (!found || !pandocSupported(found.version))
        return { ok: false, reason: 'no_pandoc', ...none }
      const extension = PANDOC_EXTENSION[request.format]
      const target = await deps.pickSavePath(
        request.dialogTitle,
        request.filterName,
        extension,
        request.fileName,
      )
      if (target === null) return { ok: false, reason: 'cancelled', ...none }

      // Highlights and comments are the project's choice, the same for every export of it.
      const profile = session.exportProfile()
      if (profile.marks !== request.marks || profile.comments !== request.comments)
        unwrap(
          await session.saveExportProfile({
            ...profile,
            marks: request.marks,
            comments: request.comments,
          }),
        )
      const sources = unwrap(await session.pandocSources())
      const dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-'))
      try {
        let bibliography: string | null = null
        if (sources.bibliography !== null) {
          bibliography = join(dir, 'bibliography.bib')
          await writeFile(bibliography, sources.bibliography)
        }
        const input: PandocInput = {
          title: sources.title,
          language: sources.language,
          sheets: sources.sheets,
          titelei: sources.titelei,
          marks: request.marks,
          comments: request.comments === 'footnote' ? 'word' : 'remove',
          works: sources.works,
          bibliography,
          csl: null,
          blockQuoteMarks: sources.blockQuoteMarks,
          quoteStyle: sources.quoteStyle,
          numberHeadings: request.numberHeadings,
        }
        // Once to learn what the document holds, then again with the formulas and images made.
        const { needs } = buildPandoc(input)
        const built = buildPandoc(input, {
          formulas: await formulasOf(found.path, dir, needs.formulas),
          images: await imagesOf(root, dir, needs.images),
        })
        await writeFile(join(dir, 'document.json'), JSON.stringify(built.document))
        const output = join(dir, `out.${extension}`)
        const written = await run(
          found.path,
          pandocArgs({
            format: request.format,
            input: 'document.json',
            output,
            resourcePath: root,
            citations: bibliography !== null,
            referenceDoc: referenceOf(),
          }),
          dir,
        )
        const problems = built.problems.slice(0, 200).map(wire)
        if (written.code !== 0) {
          deps.log('Pandoc could not write the document', written.stderr.slice(0, 2000))
          return {
            ok: false,
            reason: 'failed',
            problems,
            message: written.stderr.trim().slice(0, 2000) || 'Pandoc could not be run.',
          }
        }
        try {
          await writeFileAtomic(target, await readFile(output))
        } catch (cause) {
          deps.log('the exported file could not be written', cause)
          throw new IpcFailure('io', String(cause))
        }
        return { ok: true, path: target, problems, message: written.stderr.trim().slice(0, 2000) }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
  }
}
