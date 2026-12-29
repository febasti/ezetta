import { SHORT_FORMS_OPTION, ONE_LIST_OPTION } from '@core/cite/marks'
import { own, put } from '@core/own'
import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, extname, join } from 'node:path'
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
import type { PandocFormat, PandocTraits } from '@core/export/pandoc/program'
import { sampleCitation } from '@core/export/pandoc/sample'
import type { SampleCitation } from '@core/export/pandoc/sample'
import type { MarksChoice } from '@core/export/profile'
import type { ExportSelection } from '@core/export/selection'
import { previewProblem } from '@core/typst/math'
import { supplementsFor } from '@core/typst/targets'
import { IpcFailure } from '@shared/ipc'
import { ioFailure } from '../ipc/dispatch'
import type { z } from 'zod'
import type {
  pandocCheckSchema,
  pandocChoiceSchema,
  pandocInfoSchema,
  pandocResultSchema,
} from '@shared/export'
import { projectCiteStyle } from './exporter'
import { unwrap } from './projectHost'
import type { ProjectHost } from './projectHost'
import type { PandocSources } from '@core/project/session'
import { writeFileAtomic } from './rootedFs'
import { realFileInside } from '../security/paths'
import type { PandocChoice, PandocKept } from './settings'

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
export type PandocCheck = z.infer<typeof pandocCheckSchema>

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
export function run(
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
/** The name of the citation style beside an output that names it. */
const CITATION_STYLE = 'citation-style.csl'

export interface PandocExporterDeps {
  host: ProjectHost
  /** Where Pandoc may be, best first. */
  candidates: () => string[]
  /** The Typst compiler, for the pictures. */
  typst: string
  /** The app's templates, with the citation styles the app formats with (`csl/`). */
  templatesDir: string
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
  /** Asks where Pandoc's own file for a look is saved. */
  pickPatternPath: (
    title: string,
    filterName: string,
    extension: string,
    fileName: string,
  ) => Promise<string | null>
  /** How a project is exported here: what is remembered of it, by its folder. */
  kept: (root: string) => PandocKept | null
  keep: (root: string, kept: PandocKept) => Promise<void>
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

/** What the document takes from the project and from the format, whatever is chosen for the export. */
const documentOf = (
  sources: Omit<PandocSources, 'bibliography' | 'cited'>,
  traits: PandocTraits,
): Pick<
  PandocInput,
  | 'title'
  | 'language'
  | 'sheets'
  | 'titelei'
  | 'works'
  | 'blockQuoteMarks'
  | 'quoteStyle'
  | 'styles'
  | 'listing'
  | 'numbers'
  | 'captions'
  | 'footnotes'
  | 'titled'
> => ({
  title: sources.title,
  language: sources.language,
  sheets: sources.sheets,
  titelei: sources.titelei,
  works: sources.works,
  blockQuoteMarks: sources.blockQuoteMarks,
  quoteStyle: sources.quoteStyle,
  styles: traits.styles,
  listing: traits.listing,
  numbers: traits.numbers,
  captions: traits.captions,
  footnotes: traits.footnotes,
  titled: traits.titled ?? false,
})

/**
 * The file of an image, by its path as the sheet has it, or null when there is none the export can
 * use. A path is the project's, also one written from its root (`/assets/a.png`); a link that leads
 * out of the project is not followed.
 */
async function imageFile(root: string, path: string): Promise<string | null> {
  if (!DRAWN.has(extname(path).toLowerCase())) return null
  const file = await realFileInside(root, path.replace(/^[/\\]+/, ''))
  return file !== null && (await stat(file).catch(() => null))?.isFile() ? file : null
}

export function createPandocExporter(deps: PandocExporterDeps): {
  info(): Promise<PandocInfo>
  /** Asks for the file that sets a format's look (`choose`), or goes back to Pandoc's own. */
  look(request: {
    format: PandocFormat
    choose: boolean
    dialogTitle: string
    filterName: string
  }): Promise<{ look: string | null }>
  /** Saves Pandoc's own file for a format's look where the writer says, and takes it as the look. */
  pattern(request: {
    format: PandocFormat
    dialogTitle: string
    filterName: string
    fileName: string
  }): Promise<{ look: string | null }>
  /** The file that sets a format's look, or null for Pandoc's own. */
  lookPath(format: PandocFormat): string | null
  /** Remembers the format and what was chosen for it. */
  keep(format: PandocFormat, choice: z.infer<typeof pandocChoiceSchema>): Promise<void>
  /** What an export would find in the text, without Pandoc, and the citation of the sample. */
  check(request: {
    format: PandocFormat
    marks: MarksChoice
    numberHeadings: boolean
    language: string
    selection?: ExportSelection | undefined
  }): Promise<PandocCheck>
  run(request: {
    format: PandocFormat
    marks: MarksChoice
    comments: 'remove' | 'footnote'
    numberHeadings: boolean
    /** Only these sheets are written (`core/export/selection.ts`). */
    selection?: ExportSelection | undefined
    dialogTitle: string
    filterName: string
    fileName: string
  }): Promise<PandocResult>
} {
  /** A format as it is until the writer chooses: the text alone, with its headings numbered. */
  const START: PandocChoice = { marks: 'hide', comments: false, numberHeadings: true, look: null }
  const choiceOf = (format: PandocFormat): PandocChoice => {
    const kept = deps.host.root ? deps.kept(deps.host.root) : null
    return own(kept?.choices ?? {}, format) ?? START
  }
  const lookOf = (format: PandocFormat): string | null => choiceOf(format).look
  /** Changes what is remembered of a format, which is then the one chosen last. */
  async function remember(format: PandocFormat, change: Partial<PandocChoice>): Promise<void> {
    const root = deps.host.root
    if (!root) throw new IpcFailure('no_project', 'No project is open')
    const choices = { ...deps.kept(root)?.choices }
    put(choices, format, { ...choiceOf(format), ...change })
    await deps.keep(root, { format, choices })
  }

  /** The citation of the sample, by the style's text and the language: an engine takes a while. */
  let sample: { of: string; citation: SampleCitation } | null = null
  async function citationOf(language: string): Promise<PandocCheck['citation']> {
    const session = deps.host.session()
    try {
      const cite = await projectCiteStyle(
        deps.templatesDir,
        session.exportProfile().citationStyle,
        (file) => session.citationStyleText(file),
      )
      const of = `${language}\n${cite.style}`
      if (sample?.of !== of) sample = { of, citation: sampleCitation({ ...cite, language }) }
      const { note, runs } = sample.citation
      return {
        note,
        runs: runs.slice(0, 100).map(({ t, i, b, sc, sup }) => ({
          t: t.slice(0, 300),
          ...(i ? { i } : {}),
          ...(b ? { b } : {}),
          ...(sc ? { sc } : {}),
          ...(sup ? { sup } : {}),
        })),
      }
    } catch (cause) {
      deps.log('The sample could not be cited', cause)
      return null
    }
  }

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

  /**
   * Each formula as TeX, read by Pandoc; one it cannot read, as a picture. A sheet may come from
   * someone else, and Typst code in a formula (`#read`, `#include`) would read files: Pandoc reads
   * the formulas in its sandbox, and a formula with code is never given to it but drawn by the
   * compiler, whose root is this export's own temporary folder (as the editor draws no such formula).
   */
  async function formulasOf(
    pandoc: string,
    dir: string,
    formulas: readonly { source: string; display: boolean }[],
  ): Promise<Map<string, FormulaResult>> {
    const out = new Map<string, FormulaResult>()
    if (formulas.length === 0) return out
    const skip = new Set<number>(
      formulas.flatMap((formula, index) =>
        previewProblem(formula.source) === 'code' ? [index] : [],
      ),
    )
    let tex: (string | null)[] = Array<string | null>(formulas.length).fill(null)
    // Pandoc stops at the first formula it cannot read: it is asked again without that one.
    for (let attempt = 0; attempt <= Math.min(formulas.length, 200); attempt += 1) {
      await writeFile(join(dir, 'formulas.typ'), formulasSource(formulas, skip))
      const read = await run(
        pandoc,
        ['--sandbox', '--from', 'typst', '--to', 'json', 'formulas.typ'],
        dir,
      )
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
      const file = await imageFile(root, path)
      if (file === null) continue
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
      const looks: Record<string, string> = {}
      const choices: PandocInfo['choices'] = {}
      const kept = deps.host.root ? deps.kept(deps.host.root) : null
      for (const format of PANDOC_FORMATS) {
        const { look, ...choice } = choiceOf(format)
        choices[format] = choice
        if (look) looks[format] = basename(look)
      }
      return {
        state: !found ? 'missing' : pandocSupported(found.version) ? 'ready' : 'old',
        version: found?.version ?? null,
        looks,
        format: PANDOC_FORMATS.find((format) => format === kept?.format) ?? null,
        choices,
      }
    },

    lookPath: lookOf,

    keep: (format, choice) => remember(format, choice),

    async check(request) {
      const session = deps.host.session()
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      const traits = PANDOC_TRAITS[request.format]
      const sources = unwrap(
        await session.pandocSources(undefined, request.selection, request.marks === 'omit'),
      )
      const input: PandocInput = {
        ...documentOf(sources, traits),
        marks: 'hide',
        comments: 'remove',
        // A work the bibliography does not have is found the same way whoever formats it.
        citations: 'keys',
        cited: null,
        bibliography: null,
        csl: null,
        numberHeadings: request.numberHeadings,
        selection: request.selection,
      }
      const first = buildPandoc(input)
      // An image is a problem when it is not there or has a format nothing here can draw.
      const images = new Map<string, string>()
      for (const path of first.needs.images) {
        const file = await imageFile(root, path)
        if (file !== null) images.set(path, file)
      }
      const { problems } =
        images.size === first.needs.images.length ? first : buildPandoc(input, { images })
      return {
        // Which formulas Pandoc cannot read is known once it has tried.
        problems: problems
          .filter((problem) => problem.kind !== 'formula')
          .slice(0, 200)
          .map(wire),
        citation: await citationOf(request.language),
      }
    },

    async look(request) {
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      const kind = PANDOC_TRAITS[request.format].look
      if (!kind) return { look: null }
      const chosen = request.choose
        ? await deps.pickLook(request.dialogTitle, request.filterName, kind.extensions)
        : null
      if (chosen !== null || !request.choose) await remember(request.format, { look: chosen })
      const look = lookOf(request.format)
      return { look: look ? basename(look) : null }
    },

    async pattern(request) {
      const kind = PANDOC_TRAITS[request.format].look
      const found = await findPandoc(deps.candidates())
      if (!kind?.pattern || !found) return { look: null }
      const target = await deps.pickPatternPath(
        request.dialogTitle,
        request.filterName,
        kind.extensions[0]!,
        request.fileName,
      )
      if (target === null) return { look: null }
      const dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-'))
      try {
        const made = join(dir, 'pattern')
        const printed = await run(found.path, ['--output', made, ...kind.pattern], dir, 30_000)
        if (printed.code !== 0) {
          deps.log('Pandoc could not print its file', printed.stderr.slice(0, 2000))
          throw new IpcFailure('io', 'Pandoc could not print its file')
        }
        await writeFileAtomic(target, await readFile(made))
      } catch (cause) {
        if (cause instanceof IpcFailure) throw cause
        throw ioFailure(cause)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
      await remember(request.format, { look: target })
      return { look: basename(target) }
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
      const look = lookOf(request.format)
      if (look !== null && !(await stat(look).catch(() => null))?.isFile())
        return { ok: false, reason: 'no_look', ...none, message: basename(look).slice(0, 300) }
      const target = await deps.pickSavePath(
        request.dialogTitle,
        request.filterName,
        extension,
        request.fileName,
      )
      if (target === null) return { ok: false, reason: 'cancelled', ...none }

      const profile = session.exportProfile()
      // The citation style is the project's, the one its PDF is set in: the app formats the
      // citations with it, and an output that keeps them as keys takes the style along. biblatex
      // has styles of its own.
      let citeStyle: { style: string; locales: Record<string, string> } | null = null
      try {
        if (traits.citations !== 'biblatex')
          citeStyle = await projectCiteStyle(deps.templatesDir, profile.citationStyle, (file) =>
            session.citationStyleText(file),
          )
      } catch (cause) {
        deps.log('The citation style could not be read', cause)
        return { ok: false, reason: 'failed', ...none, message: String(cause) }
      }
      const sources = unwrap(
        await session.pandocSources(
          traits.citations === 'formatted' && citeStyle
            ? // The list of short forms, and the works in one list or in parts, as the project's PDF
              // prints them.
              {
                ...citeStyle,
                shortForms: profile.options[SHORT_FORMS_OPTION] === true,
                oneList: profile.options[ONE_LIST_OPTION] === true,
              }
            : undefined,
          request.selection,
          request.marks === 'omit',
        ),
      )
      const dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-'))
      try {
        // What the output needs as files of its own is gathered in one folder, which the document
        // names by a path from the place of the output.
        const beside = traits.linked ? filesFolder(basename(target)) : null
        const placed: string[] = []
        // Citations that stay keys or commands need the works at hand: the bibliography goes
        // with the output, and with keys the citation style too, for the program that formats
        // them later.
        const kept = beside !== null && traits.citations !== 'formatted'
        let bibliography: string | null = null
        let csl: string | null = null
        if (kept && sources.bibliography !== null) {
          await mkdir(join(dir, beside), { recursive: true })
          await writeFile(join(dir, beside, BIBLIOGRAPHY), sources.bibliography)
          bibliography = `${beside}/${BIBLIOGRAPHY}`
          if (citeStyle && traits.citations === 'keys') {
            await writeFile(join(dir, beside, CITATION_STYLE), citeStyle.style)
            csl = `${beside}/${CITATION_STYLE}`
          }
        }
        const input: PandocInput = {
          ...documentOf(sources, traits),
          marks: request.marks === 'show' ? 'show' : 'hide',
          comments: request.comments === 'footnote' ? traits.comments : 'remove',
          citations: traits.citations,
          cited: sources.cited,
          bibliography,
          csl,
          biblioStyle: biblatexStyle(profile.citationStyle),
          numberHeadings: request.numberHeadings,
          selection: request.selection,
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
            titlePage: request.selection?.titelei ?? true,
            look,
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
          throw ioFailure(cause)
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
