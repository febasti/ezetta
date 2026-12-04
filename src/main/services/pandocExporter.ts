import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import {
  basename,
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path'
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
  biblatexStyle,
  filesFolder,
  pandocArgs,
  pandocSupported,
  parsePandocVersion,
  PANDOC_FORMATS,
  PANDOC_TRAITS,
  pandocHeader,
} from '@core/export/pandoc/program'
import type { PandocFormat } from '@core/export/pandoc/program'
import { supplementsFor } from '@core/typst/targets'
import { IpcFailure } from '@shared/ipc'
import type { z } from 'zod'
import type { pandocInfoSchema, pandocResultSchema } from '@shared/export'
import { unwrap } from './projectHost'
import type { ProjectHost } from './projectHost'
import { writeFileAtomic } from './rootedFs'

/**
 * The export through Pandoc: the core makes the project one document in Pandoc's own format, and
 * Pandoc (the writer's own installation, a child process with fixed arguments and no shell) writes
 * the file from it, in the format the writer chose. Formulas are turned to TeX by Pandoc first,
 * and what the output cannot hold (a formula Pandoc cannot read, an image in a format the output
 * does not know) is drawn as a picture by the Typst compiler. Everything in between is written to
 * a temporary folder outside the project. A LaTeX or Markdown file has what it needs (its images,
 * the bibliography file its citations name) as files of their own, in a folder beside it.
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

/** The image formats the compiler reads, to draw one the output cannot hold as a PNG. */
const DRAWN = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.pdf', '.webp'])
const PICTURE_PPI = 300
/** The name of the bibliography file, in the temporary folder or beside the output. */
const BIBLIOGRAPHY = 'bibliography.bib'
/** The works as CSL data, which Pandoc formats citations from. */
const WORKS_DATA = 'bibliography.json'
/** The name of the citation style beside an output that names it. */
const CITATION_STYLE = 'citation-style.csl'

const nameOf = (path: string | null): string | null => (path === null ? null : basename(path))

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
  /** Asks for the writer's file that sets the look: a Word file, a template, a stylesheet. */
  pickLook: (
    title: string,
    filterName: string,
    extensions: readonly string[],
  ) => Promise<string | null>
  /** Asks for the writer's citation style, a CSL file. */
  pickStyle: (title: string, filterName: string) => Promise<string | null>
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
  /** Asks for the file that sets a format's look (`choose`), or goes back to Pandoc's own. */
  look(request: {
    format: PandocFormat
    choose: boolean
    dialogTitle: string
    filterName: string
  }): Promise<{ look: string | null }>
  /** Asks for the citation style of the project's exports (`choose`), or goes back to Pandoc's own. */
  style(request: { choose: boolean; dialogTitle: string; filterName: string }): Promise<{
    style: string | null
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
  /** The file that sets the look, by project folder and format: remembered while the app runs. */
  const looks = new Map<string, string>()
  const lookKey = (root: string, format: PandocFormat): string => `${root}\n${format}`
  const lookOf = (format: PandocFormat): string | null =>
    deps.host.root ? (looks.get(lookKey(deps.host.root, format)) ?? null) : null
  /**
   * The citation style (a CSL file), by project folder: one for every format whose citations
   * Pandoc formats or a later program does. Remembered while the app runs.
   */
  const styles = new Map<string, string>()
  const styleOf = (): string | null =>
    deps.host.root ? (styles.get(deps.host.root) ?? null) : null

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
    direct: readonly string[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    for (const [index, path] of paths.entries()) {
      // A path is the project's, also one written from its root (`/assets/a.png`).
      const file = resolve(root, path.replace(/^[/\\]+/, ''))
      const inside = relative(root, file)
      if (inside.startsWith('..') || isAbsolute(inside)) continue
      if (!(await stat(file).catch(() => null))?.isFile()) continue
      const kind = extname(file).toLowerCase()
      if (direct.includes(kind)) out.set(path, file)
      else if (DRAWN.has(kind)) {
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
      const chosen: Record<string, string> = {}
      for (const format of PANDOC_FORMATS) {
        const look = lookOf(format)
        if (look) chosen[format] = basename(look)
      }
      return {
        state: !found ? 'missing' : pandocSupported(found.version) ? 'ready' : 'old',
        version: found?.version ?? null,
        looks: chosen,
        style: nameOf(styleOf()),
      }
    },

    async style(request) {
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      if (!request.choose) styles.delete(root)
      else {
        const chosen = await deps.pickStyle(request.dialogTitle, request.filterName)
        if (chosen !== null) styles.set(root, chosen)
      }
      return { style: nameOf(styleOf()) }
    },

    async look(request) {
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      const kind = PANDOC_TRAITS[request.format].look
      if (!kind) return { look: null }
      const key = lookKey(root, request.format)
      if (!request.choose) looks.delete(key)
      else {
        const chosen = await deps.pickLook(request.dialogTitle, request.filterName, kind.extensions)
        if (chosen !== null) looks.set(key, chosen)
      }
      const look = lookOf(request.format)
      return { look: look ? basename(look) : null }
    },

    async run(request) {
      const session = deps.host.session()
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      const none = { problems: [], message: '' }
      const found = await findPandoc(deps.candidates())
      if (!found || !pandocSupported(found.version))
        return { ok: false, reason: 'no_pandoc', ...none }
      const traits = PANDOC_TRAITS[request.format]
      const extension = traits.extension
      // biblatex has styles of its own; every other format takes the writer's citation style.
      const style = traits.citations === 'biblatex' ? null : styleOf()
      if (style !== null && !(await stat(style).catch(() => null))?.isFile())
        return { ok: false, reason: 'no_style', ...none, message: basename(style) }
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
        // What the output needs as files of its own is gathered in one folder, which the document
        // names by a path from the place of the output.
        const beside = traits.linked ? filesFolder(basename(target)) : null
        const placed: string[] = []
        // Citations that stay keys need the works at hand: the bibliography goes with the output.
        const kept = beside !== null && traits.citations !== 'citeproc'
        let bibliography: string | null = null
        if (sources.bibliography !== null) {
          if (beside !== null && kept) {
            await mkdir(join(dir, beside), { recursive: true })
            await writeFile(join(dir, beside, BIBLIOGRAPHY), sources.bibliography)
            bibliography = `${beside}/${BIBLIOGRAPHY}`
          } else if (traits.citations === 'citeproc' && sources.citedWorks !== null) {
            // Pandoc formats the citations itself: from the works as CSL data, as the app has them.
            bibliography = join(dir, WORKS_DATA)
            await writeFile(bibliography, sources.citedWorks)
          } else {
            bibliography = join(dir, BIBLIOGRAPHY)
            await writeFile(bibliography, sources.bibliography)
          }
        }
        // Pandoc reads the style where it is; with citations that stay keys it goes with the
        // output, for the program that formats them later.
        let csl = style
        if (style !== null && beside !== null && kept) {
          await mkdir(join(dir, beside), { recursive: true })
          await copyFile(style, join(dir, beside, CITATION_STYLE))
          csl = `${beside}/${CITATION_STYLE}`
        }
        const input: PandocInput = {
          title: sources.title,
          language: sources.language,
          sheets: sources.sheets,
          titelei: sources.titelei,
          marks: request.marks,
          comments: request.comments === 'footnote' ? traits.comments : 'remove',
          styles: traits.styles,
          listing: traits.listing,
          numbers: traits.numbers,
          captions: traits.captions,
          citations: traits.citations,
          works: sources.works,
          bibliography,
          csl,
          biblioStyle: biblatexStyle(profile.citationStyle),
          blockQuoteMarks: sources.blockQuoteMarks,
          quoteStyle: sources.quoteStyle,
          numberHeadings: request.numberHeadings,
        }
        // Once to learn what the document holds, then again with the formulas and images made.
        const { needs } = buildPandoc(input)
        const formulas = await formulasOf(found.path, dir, needs.formulas)
        const images = await imagesOf(root, dir, needs.images, traits.images)
        if (beside !== null) {
          const place = async (file: string, name: string): Promise<string> => {
            const fileName = `${name}${extname(file).toLowerCase()}`
            await mkdir(join(dir, beside), { recursive: true })
            await copyFile(file, join(dir, beside, fileName))
            placed.push(fileName)
            return `${beside}/${fileName}`
          }
          let count = 0
          for (const [path, file] of images) images.set(path, await place(file, `image-${++count}`))
          count = 0
          for (const [key, formula] of formulas)
            if ('image' in formula)
              formulas.set(key, { image: await place(formula.image, `formula-${++count}`) })
        }
        const built = buildPandoc(input, { formulas, images })
        await writeFile(join(dir, 'document.json'), JSON.stringify(built.document))
        // The bibliography is named only when something is cited.
        if (kept && built.document.meta['bibliography']) placed.push(BIBLIOGRAPHY)
        if (kept && built.document.meta['csl']) placed.push(CITATION_STYLE)
        const header = pandocHeader(request.format, {
          listing: supplementsFor(sources.language).lst,
        })
        if (header !== null) await writeFile(join(dir, 'header.txt'), header)
        const output = join(dir, `out.${extension}`)
        const written = await run(
          found.path,
          pandocArgs({
            format: request.format,
            input: 'document.json',
            output,
            // The temporary folder first: the gathered images are named from it.
            resourcePath: [dir, root].join(delimiter),
            citations: bibliography !== null,
            numberHeadings: request.numberHeadings,
            look: lookOf(request.format),
            header: header === null ? null : 'header.txt',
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
        const folder = beside !== null && placed.length > 0 ? join(dirname(target), beside) : null
        try {
          // Its files first, so the output never names one that is not there yet.
          if (folder !== null && beside !== null)
            for (const fileName of placed)
              await writeFileAtomic(
                join(folder, fileName),
                await readFile(join(dir, beside, fileName)),
              )
          await writeFileAtomic(target, await readFile(output))
        } catch (cause) {
          deps.log('the exported file could not be written', cause)
          throw new IpcFailure('io', String(cause))
        }
        return {
          ok: true,
          path: target,
          folder,
          problems,
          message: written.stderr.trim().slice(0, 2000),
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
  }
}
