import { SHORT_FORMS_OPTION, ONE_LIST_OPTION } from '@core/cite/marks'
import { own, put } from '@core/own'
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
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
import { documentJson, pageInPieces, pictureType } from '@core/export/pandoc/pictures'
import {
  biblatexStyle,
  filesFolder,
  pandocArgs,
  PANDOC_FORMATS,
  PANDOC_TRAITS,
  pandocHeader,
} from '@core/export/pandoc/program'
import type { PandocFormat, PandocTraits } from '@core/export/pandoc/program'
import { expected, partAfter, shareOf } from '@core/export/pandoc/progress'
import type { Step } from '@core/export/pandoc/progress'
import { sampleCitation } from '@core/export/pandoc/sample'
import type { SampleCitation } from '@core/export/pandoc/sample'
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
  pandocRequestSchema,
  pandocResultSchema,
} from '@shared/export'
import { projectCiteStyle } from './exporter'
import type { PandocAnswer, PandocCall, PandocOutcome, PandocProgram } from './pandocProgram'
import { unwrap } from './projectHost'
import type { ProjectHost } from './projectHost'
import type { PandocSources } from '@core/project/session'
import { writeFileAtomic } from './rootedFs'
import { realFileInside } from '../security/paths'
import type { PandocChoice, PandocKept } from './settings'

/**
 * The export through Pandoc: the core makes the project one document in Pandoc's own format, and
 * Pandoc (it comes with the app, `pandocProgram.ts`) writes the file from it, in the format the
 * writer chose. Formulas are turned to TeX by Pandoc first, and what the output cannot hold (a
 * formula Pandoc cannot read, an image in a format the output does not know) is drawn as a picture
 * by the Typst compiler, in a temporary folder outside the project. Pandoc sees no folder of the
 * writer's but the one of the file for the look, and the pictures one by one. A LaTeX or Markdown
 * file has what it needs (its images, the bibliography file its citations name) as files of their
 * own, in a folder beside it.
 */

export type PandocInfo = z.infer<typeof pandocInfoSchema>
export type PandocResult = z.infer<typeof pandocResultSchema>
export type PandocCheck = z.infer<typeof pandocCheckSchema>
type PandocRequest = z.infer<typeof pandocRequestSchema>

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
  signal?: AbortSignal,
): Promise<Run> {
  return new Promise((done) => {
    const child = spawn(binary, [...args], {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      ...(signal ? { signal } : {}),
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

/** The image formats the compiler reads, to draw one the output cannot hold as a PNG. */
const DRAWN = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.pdf', '.webp'])
const PICTURE_PPI = 300
/** The name of the bibliography file, in the temporary folder or beside the output. */
const BIBLIOGRAPHY = 'bibliography.bib'
/** The name of the citation style beside an output that names it. */
const CITATION_STYLE = 'citation-style.csl'

/** The places of Pandoc's own tree: where it works, the pictures, and the file for the look. */
const WORK = '/work'
const PICTURES = '/pictures'
const LOOK = '/look'
/** How often the bar moves while Pandoc writes. */
const TICK_MS = 200

/** Pandoc gave no answer: it was stopped, took too long, or broke off. The export ends there. */
class NoAnswer extends Error {
  constructor(readonly outcome: Exclude<PandocOutcome, { kind: 'done' }>) {
    super(outcome.kind)
  }
}

/** The file for the look, with its folder: a stylesheet or a template may name files beside it. */
const lookIn = (look: string | null): { path: string | null; folders: Record<string, string> } =>
  look === null
    ? { path: null, folders: {} }
    : {
        path: `${LOOK}/${basename(look)}`,
        folders: { [LOOK]: dirname(look), [`${LOOK}/${basename(look)}`]: look },
      }

/** The page with its pictures in it, each as an address that holds the file. */
async function withPictures(
  page: Uint8Array,
  files: ReadonlyMap<string, string>,
): Promise<Uint8Array> {
  const out: Buffer[] = []
  for (const piece of pageInPieces(Buffer.from(page).toString('utf8'))) {
    const file = 'picture' in piece ? files.get(piece.picture) : undefined
    if ('text' in piece) out.push(Buffer.from(piece.text))
    else if (file === undefined) out.push(Buffer.from(piece.picture))
    else {
      const data = (await readFile(file)).toString('base64')
      out.push(Buffer.from(`data:${pictureType(file)};base64,${data}`))
    }
  }
  return Buffer.concat(out)
}

export interface PandocExporterDeps {
  host: ProjectHost
  pandoc: PandocProgram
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
  /** Tells how far the export is, between 0 and 1. */
  progress: (share: number) => void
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
  info(): PandocInfo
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
    numberHeadings: boolean
    language: string
    selection?: ExportSelection | undefined
  }): Promise<PandocCheck>
  run(request: PandocRequest): Promise<PandocResult>
  /** Ends the export that runs; it writes nothing, unless it is writing its file already. */
  cancel(): void
} {
  /** The export that runs. */
  let running: AbortController | null = null
  /** How much slower than expected this computer wrote the last file. */
  let pace = 1

  /** What Pandoc answers, whatever its exit code; anything else ends the export. */
  async function ask(call: PandocCall): Promise<PandocAnswer> {
    const outcome = await deps.pandoc.run(call)
    if (outcome.kind !== 'done') throw new NoAnswer(outcome)
    return outcome
  }

  /** A format as it is until the writer chooses: the text alone, with its headings numbered. */
  const START: PandocChoice = { marks: false, comments: false, numberHeadings: true, look: null }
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
  async function picture(
    dir: string,
    name: string,
    source: string,
    signal: AbortSignal,
  ): Promise<string | null> {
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
      signal,
    )
    if (signal.aborted) throw new NoAnswer({ kind: 'stopped' })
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
    dir: string,
    formulas: readonly { source: string; display: boolean }[],
    signal: AbortSignal,
    done: (part: number) => void,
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
      const read = await ask({
        args: ['--sandbox', '--from', 'typst', '--to', 'json', 'formulas.typ'],
        cwd: WORK,
        files: { [`${WORK}/formulas.typ`]: formulasSource(formulas, skip) },
        signal,
      })
      if (read.code === 0) {
        tex = readFormulas(read.stdout, formulas.length)
        break
      }
      const failed = failedFormula(read.stderr, formulas.length)
      if (failed === null || skip.has(failed)) break
      skip.add(failed)
    }
    done(0.5)
    for (const [index, formula] of formulas.entries()) {
      done(0.5 + index / formulas.length / 2)
      const read = tex[index]
      if (read) {
        out.set(formulaKey(formula.source, formula.display), { tex: read })
        continue
      }
      const drawn = await picture(
        dir,
        `formula-${index}`,
        formulaPage(formula.source, formula.display),
        signal,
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
    signal: AbortSignal,
    done: (part: number) => void,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    for (const [index, path] of paths.entries()) {
      done(index / paths.length)
      const file = await imageFile(root, path)
      if (file === null) continue
      const kind = extname(file).toLowerCase()
      if (direct.includes(kind)) out.set(path, file)
      else if (DRAWN.has(kind)) {
        // The compiler reads only inside its root: the image is copied next to its page.
        const copy = `image-${index}${kind}`
        await copyFile(file, join(dir, copy))
        const drawn = await picture(dir, `image-${index}`, imagePage(copy), signal)
        if (drawn) out.set(path, drawn)
      }
    }
    return out
  }

  /** Makes the document, has Pandoc write the file, and puts it at `target` with what it needs. */
  async function exportTo(
    target: string,
    {
      request,
      root,
      look,
      signal,
    }: { request: PandocRequest; root: string; look: string | null; signal: AbortSignal },
  ): Promise<PandocResult> {
    const goOn = (): void => {
      if (signal.aborted) throw new NoAnswer({ kind: 'stopped' })
    }
    deps.progress(0)
    const session = deps.host.session()
    const traits = PANDOC_TRAITS[request.format]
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
      return { ok: false, reason: 'failed', problems: [], message: String(cause) }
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
      ),
    )
    goOn()
    // What the compiler draws. Nothing else is written before the file itself.
    const dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-'))
    try {
      // What the output needs as files of its own goes into one folder, which the document names by
      // a path from the place of the output: each by its name, as a file or as text.
      const beside = traits.linked ? filesFolder(basename(target)) : null
      const placed = new Map<string, { file: string } | { text: string }>()
      // Citations that stay keys or commands need the works at hand: the bibliography goes
      // with the output, and with keys the citation style too, for the program that formats
      // them later.
      const kept = beside !== null && traits.citations !== 'formatted'
      const bibliography = kept ? sources.bibliography : null
      const csl = bibliography !== null && traits.citations === 'keys' ? citeStyle : null
      const input: PandocInput = {
        ...documentOf(sources, traits),
        marks: request.marks,
        comments: request.comments === 'footnote' ? traits.comments : 'remove',
        citations: traits.citations,
        cited: sources.cited,
        bibliography: bibliography === null ? null : `${beside}/${BIBLIOGRAPHY}`,
        csl: csl === null ? null : `${beside}/${CITATION_STYLE}`,
        biblioStyle: biblatexStyle(profile.citationStyle),
        numberHeadings: request.numberHeadings,
        selection: request.selection,
      }
      // Once to learn what the document holds, then again with the formulas and images made.
      const { needs } = buildPandoc(input)
      const work = {
        format: request.format,
        characters: sources.sheets.reduce((sum, sheet) => sum + sheet.text.length, 0),
        formulas: needs.formulas.length,
        drawn: needs.images.filter((path) => !traits.images.includes(extname(path).toLowerCase()))
          .length,
        pictures: 0,
      }
      let likely = expected(work)
      // What is left may turn out to be more than it seemed: the bar waits then, and never goes back.
      let told = 0
      const tell = (step: Step, part: number): void => {
        told = Math.max(told, shareOf(likely, step, part))
        deps.progress(told)
      }
      const formulas = await formulasOf(dir, needs.formulas, signal, (part) =>
        tell('formulas', part),
      )
      const images = await imagesOf(root, dir, needs.images, traits.images, signal, (part) =>
        tell('pictures', part),
      )
      goOn()

      // Each picture has a name in the document: from the place of the output, or in Pandoc's tree,
      // where it is that one file and nothing around it.
      const pictures = new Map<string, string>()
      const place = (file: string, name: string): string => {
        const fileName = `${name}${extname(file).toLowerCase()}`
        if (beside === null) {
          pictures.set(`${PICTURES}/${fileName}`, file)
          return `${PICTURES}/${fileName}`
        }
        placed.set(fileName, { file })
        return `${beside}/${fileName}`
      }
      let count = 0
      for (const [path, file] of images) images.set(path, place(file, `image-${++count}`))
      count = 0
      for (const [key, formula] of formulas)
        if ('image' in formula)
          formulas.set(key, { image: place(formula.image, `formula-${++count}`) })
      const built = buildPandoc(input, { formulas, images })
      // The bibliography is named only when something is cited.
      if (bibliography !== null && built.document.meta['bibliography'])
        placed.set(BIBLIOGRAPHY, { text: bibliography })
      if (csl !== null && built.document.meta['csl'])
        placed.set(CITATION_STYLE, { text: csl.style })

      // The app puts the pictures into a page for the browser itself (`pictures.ts`).
      const page = request.format === 'html'
      if (!page)
        for (const file of pictures.values())
          work.pictures += (await stat(file).catch(() => null))?.size ?? 0
      likely = expected(work)
      const header = pandocHeader(request.format, {
        listing: supplementsFor(sources.language).lst,
      })
      const styled = lookIn(look)
      const output = `${WORK}/out.${traits.extension}`
      const began = performance.now()
      const ticking = setInterval(
        () => tell('file', partAfter(performance.now() - began, likely.file * pace)),
        TICK_MS,
      )
      let written: PandocAnswer
      try {
        written = await ask({
          args: pandocArgs({
            format: request.format,
            input: 'document.json',
            output,
            citations: bibliography !== null,
            numberHeadings: request.numberHeadings,
            titlePage: request.selection?.titelei ?? true,
            look: styled.path,
            header: header === null ? null : 'header.txt',
          }),
          cwd: WORK,
          files: {
            [`${WORK}/document.json`]: documentJson(built.document, page),
            ...(header === null ? {} : { [`${WORK}/header.txt`]: header }),
          },
          folders: { ...styled.folders, ...(page ? {} : Object.fromEntries(pictures)) },
          signal,
        })
      } finally {
        clearInterval(ticking)
      }
      const took = performance.now() - began
      const problems = built.problems.slice(0, 200).map(wire)
      const file = written.code === 0 ? written.written.get(output) : undefined
      if (!file) {
        deps.log('Pandoc could not write the document', written.stderr.slice(0, 2000))
        return {
          ok: false,
          reason: 'failed',
          problems,
          message: written.stderr.trim().slice(0, 2000) || 'Pandoc wrote no file.',
        }
      }
      // The next export knows better how long this computer takes.
      pace = took / likely.file
      const folder = beside !== null && placed.size > 0 ? join(dirname(target), beside) : null
      try {
        const whole = page ? await withPictures(file, pictures) : file
        // From here on it is not stopped any more: a file never stands there without its folder.
        goOn()
        // Its files first, so the output never names one that is not there yet.
        if (folder !== null)
          for (const [fileName, from] of placed)
            await writeFileAtomic(
              join(folder, fileName),
              'text' in from ? from.text : await readFile(from.file),
            )
        await writeFileAtomic(target, whole)
      } catch (cause) {
        if (cause instanceof NoAnswer) throw cause
        deps.log('the exported file could not be written', cause)
        throw ioFailure(cause)
      }
      deps.progress(1)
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
  }

  return {
    info() {
      const looks: Record<string, string> = {}
      const choices: PandocInfo['choices'] = {}
      const kept = deps.host.root ? deps.kept(deps.host.root) : null
      for (const format of PANDOC_FORMATS) {
        const { look, ...choice } = choiceOf(format)
        choices[format] = choice
        if (look) looks[format] = basename(look)
      }
      return {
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
      const sources = unwrap(await session.pandocSources(undefined, request.selection))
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
      if (!kind?.pattern) return { look: null }
      const target = await deps.pickPatternPath(
        request.dialogTitle,
        request.filterName,
        kind.extensions[0]!,
        request.fileName,
      )
      if (target === null) return { look: null }
      const made = `${WORK}/pattern`
      const printed = await deps.pandoc.run({
        args: ['--output', made, ...kind.pattern],
        files: { [`${WORK}/none`]: '' },
      })
      const file = printed.kind === 'done' && printed.code === 0 ? printed.written.get(made) : null
      if (!file) {
        deps.log(
          'Pandoc could not print its file',
          printed.kind === 'done' ? printed.stderr.slice(0, 2000) : printed,
        )
        throw new IpcFailure('io', 'Pandoc could not print its file')
      }
      try {
        await writeFileAtomic(target, file)
      } catch (cause) {
        throw ioFailure(cause)
      }
      await remember(request.format, { look: target })
      return { look: basename(target) }
    },

    async run(request) {
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      const none = { problems: [], message: '' }
      const look = lookOf(request.format)
      if (look !== null && !(await stat(look).catch(() => null))?.isFile())
        return { ok: false, reason: 'no_look', ...none, message: basename(look).slice(0, 300) }
      const target = await deps.pickSavePath(
        request.dialogTitle,
        request.filterName,
        PANDOC_TRAITS[request.format].extension,
        request.fileName,
      )
      if (target === null) return { ok: false, reason: 'cancelled', ...none }
      const enough = new AbortController()
      running = enough
      try {
        return await exportTo(target, { request, root, look, signal: enough.signal })
      } catch (cause) {
        if (!(cause instanceof NoAnswer)) throw cause
        const { outcome } = cause
        if (outcome.kind === 'stopped') return { ok: false, reason: 'cancelled', ...none }
        if (outcome.kind === 'slow') return { ok: false, reason: 'slow', ...none }
        return { ok: false, reason: 'failed', ...none, message: outcome.reason.slice(0, 2000) }
      } finally {
        if (running === enough) running = null
      }
    },

    cancel: () => running?.abort(),
  }
}
