import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import {
  BUILD_DIR,
  OUTPUT_FILE,
  MAIN_FILE,
  PREVIEW_DIR,
  PREVIEW_NEXT_DIR,
  buildExport,
  previewPagePattern,
} from '@core/export/build'
import {
  OUTLINE_QUERY,
  PAGES_QUERY,
  parseOutline,
  parsePages,
  svgPageSize,
} from '@core/export/previewPages'
import type { PageSize } from '@core/export/lengths'
import { miniature } from '@core/export/miniature'
import type { SampleLanguage } from '@core/export/miniature'
import { sampleProfile, sampleProject } from '@core/export/sample'
import type { SampleTitle } from '@core/export/sample'
import { SPOTS_INPUT } from '@core/export/spots'
import { ProjectSession } from '@core/project/session'
import type { PreparedExport } from '@core/project/session'
import { parseDiagnostics } from '@core/export/diagnostics'
import type { Diagnostic } from '@core/export/diagnostics'
import type { ExportProfile, MarksChoice } from '@core/export/profile'
import type { ExportSelection } from '@core/export/selection'
import {
  applyOptionOverrides,
  mergeSets,
  parseCustom,
  parseSets,
  setsToToml,
} from '@core/export/custom'
import type { OptionOverride, Sets } from '@core/export/custom'
import { DEFAULT_TEMPLATE } from '@core/export/profile'
import { parseStyle } from '@core/export/style'
import { parseFontVariants } from '@core/export/fonts'
import { EMBEDDED_SMALL_CAPS, smallCapsOf } from '@core/export/fontFeatures'
import type { SmallCaps } from '@core/export/fontFeatures'
import type { FontFamily } from '@core/export/fonts'
import { referenceStyleOf } from '@core/export/numbering'
import { documentStyle, paperCm, withPage } from '@core/export/page'
import {
  PLAIN_MAIN,
  TYPST_MAIN_FILE,
  TYPST_STARTER_FILE,
  TYPST_TEMPLATE_FILE,
  parseTypstTemplate,
} from '@core/export/typstTemplate'
import type { ReferenceStyle } from '@core/export/numbering'
import {
  CITATION_STYLES,
  CSL_DIR,
  CSL_LOCALES,
  cslFileOf,
  inFootnoteStyleOf,
  IN_FOOTNOTE_STYLES,
  MAX_STYLE_BYTES,
  styleFileOf,
  TEMPLATE_STYLE,
} from '@core/export/styles'
import { TYPST_DIR, buildTypstProject } from '@core/export/typstProject'
import type { TypstProject } from '@core/export/typstProject'
import { isInside, linkLeaving } from '../security/paths'
import {
  addTemplateFiles,
  syncTemplateFiles,
  typstFolderState,
  writeTypstFolder,
} from './typstFolder'
import { parseTemplate, resolveOptions } from '@core/export/template'
import type { TemplateInfo } from '@core/export/template'
import { IpcFailure } from '@shared/ipc'
import { ioFailure } from '../ipc/dispatch'
import type { z } from 'zod'
import type {
  exportInfoSchema,
  exportPreviewSchema,
  exportResultSchema,
  thumbnailSchema,
  typstFolderResultSchema,
} from '@shared/export'
import { unwrap } from './projectHost'
import type { ProjectHost } from './projectHost'
import { createRootedFs, renameRetrying, writeFileAtomic } from './rootedFs'

/**
 * The export: the project's files are prepared by the core, the bundled Typst compiles
 * them (a child process, `spawn`, fixed arguments, `--root` at the project; it reads the fonts of
 * the system too, so a template can name any the writer has installed), and the PDF is put where
 * the writer said.
 */

export type ExportInfo = z.infer<typeof exportInfoSchema>
export type ExportPreview = z.infer<typeof exportPreviewSchema>
export type ExportResult = z.infer<typeof exportResultSchema>
export type Thumbnail = z.infer<typeof thumbnailSchema>
export type TypstFolderResult = z.infer<typeof typstFolderResultSchema>

export interface Template {
  info: TemplateInfo
  files: { path: string; content: string }[]
  /** Set for the writer's own template: the bundled one it is made from, and the values it changes. */
  custom: { base: string; overrides: Sets; options: Record<string, OptionOverride> } | null
  /** The folder of the font files the writer added, when there are any. */
  fontsDir: string | null
  /**
   * Set for a Typst template (`core/export/typstTemplate.ts`): its folder, its main file as the
   * writer has it and as it came, and the package it was made from.
   */
  typst: { dir: string; main: string; starter: string; source: string } | null
}

/**
 * The templates: the bundled ones in `dir` (each a folder with `template.toml` and `style.toml`; the
 * engine `engine.typ` next to the folders is shared, and a template that has a `lib.typ` of its own
 * uses that), then the writer's own in `customDir` (each a folder with `custom.toml` naming its
 * base, and a `style.toml` of only the values changed; see `core/export/custom.ts`).
 */
export async function loadTemplates(
  dir: string,
  customDir?: string,
): Promise<{ templates: Template[]; prelude: string }> {
  const templates: Template[] = []
  let prelude = ''
  try {
    prelude = await readFile(join(dir, 'prelude.typ'), 'utf8')
    const engine = await readFile(join(dir, 'engine.typ'), 'utf8').catch(() => '')
    // The margin notes (a vendored package) are shared like the engine, which imports them.
    const marginNotes = await readFile(join(dir, 'marginalia.typ'), 'utf8').catch(() => '')
    // So are the citation styles for citations inside a footnote, which the engine names.
    const footnoteStyles = await Promise.all(
      IN_FOOTNOTE_STYLES.map(async (path) => ({
        path,
        content: await readFile(join(dir, path), 'utf8').catch(() => ''),
      })),
    )
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const folder = join(dir, entry.name)
      let toml: string
      try {
        toml = await readFile(join(folder, 'template.toml'), 'utf8')
      } catch {
        continue
      }
      const info = parseTemplate(toml)
      if (!info.ok) continue
      const files: Template['files'] = []
      for (const file of await readdir(folder)) {
        if (file === 'template.toml' || !/\.(typ|toml|csl)$/.test(file)) continue
        files.push({ path: file, content: await readFile(join(folder, file), 'utf8') })
      }
      if (engine && !files.some((file) => file.path === 'lib.typ'))
        files.push({ path: 'lib.typ', content: engine })
      if (marginNotes) files.push({ path: 'marginalia.typ', content: marginNotes })
      files.push(...footnoteStyles.filter((style) => style.content !== ''))
      templates.push({ info: info.value, files, custom: null, fontsDir: null, typst: null })
    }
  } catch {
    // No templates folder: nothing to export with.
  }
  if (customDir) {
    templates.push(...(await loadCustomTemplates(customDir, templates)))
    templates.push(...(await loadTypstTemplates(customDir, templates)))
  }
  return { templates, prelude }
}

/**
 * The Typst templates among the writer's: each a folder named after its id, with
 * `typst-template.toml`, the main file, and what the template's starter brought.
 */
async function loadTypstTemplates(dir: string, known: readonly Template[]): Promise<Template[]> {
  const out: Template[] = []
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const folder = join(dir, entry.name)
    const info = parseTypstTemplate(
      await readFile(join(folder, TYPST_TEMPLATE_FILE), 'utf8').catch(() => ''),
    )
    // The folder is named after the id, so an id can never point somewhere else.
    if (!info || info.id !== entry.name || known.some((t) => t.info.id === info.id)) continue
    const starter = await readFile(join(folder, TYPST_STARTER_FILE), 'utf8').catch(() => '')
    out.push({
      info: {
        id: info.id,
        name: { de: info.name, en: info.name },
        description: { de: '', en: '' },
        options: [],
      },
      files: [],
      custom: null,
      fontsDir: null,
      typst: {
        dir: folder,
        main: await readFile(join(folder, TYPST_MAIN_FILE), 'utf8').catch(() => PLAIN_MAIN),
        starter,
        source: info.source,
      },
    })
  }
  return out.sort((a, b) => a.info.name.de.localeCompare(b.info.name.de))
}

/** The folder of the fonts of a custom template, inside its folder. */
export const FONTS_DIR = 'fonts'

/**
 * The fonts the app brings for the templates (the faces of the bundled templates, Libertinus
 * Math), in a folder of the bundled templates that is not a template itself.
 */
export const BUNDLED_FONTS_DIR = 'fonts'

/** The folder when it has files in it, else null. */
async function hasFiles(dir: string): Promise<string | null> {
  try {
    return (await readdir(dir)).length > 0 ? dir : null
  } catch {
    return null
  }
}

async function loadCustomTemplates(dir: string, bundled: readonly Template[]): Promise<Template[]> {
  const out: Template[] = []
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const custom = parseCustom(await readFile(join(dir, entry.name, 'custom.toml'), 'utf8'))
      // The folder is named after the id, so an id can never point somewhere else.
      if (!custom || custom.id !== entry.name || bundled.some((t) => t.info.id === custom.id))
        continue
      const base = bundled.find((t) => t.info.id === custom.base)
      if (!base) continue
      const overrides = parseSets(
        await readFile(join(dir, entry.name, 'style.toml'), 'utf8').catch(() => ''),
      )
      const baseSets = parseSets(base.files.find((f) => f.path === 'style.toml')?.content ?? '')
      const style = { path: 'style.toml', content: setsToToml(mergeSets(baseSets, overrides)) }
      out.push({
        info: {
          ...base.info,
          id: custom.id,
          name: { de: custom.name, en: custom.name },
          options: applyOptionOverrides(base.info.options, custom.options),
        },
        files: [...base.files.filter((f) => f.path !== 'style.toml'), style],
        custom: { base: custom.base, overrides, options: custom.options },
        fontsDir: await hasFiles(join(dir, entry.name, FONTS_DIR)),
        typst: null,
      })
    } catch {
      // Not a template folder.
    }
  }
  return out.sort((a, b) => a.info.name.de.localeCompare(b.info.name.de))
}

export interface CompileRun {
  code: number | null
  output: string
}
/** What to make: the PDF of an export (the default), or page images for the preview. `signal` stops it. */
export interface CompileOptions {
  preview?: boolean
  /** The kind of page images: PNG (the default, the templates' pictures) or SVG (the preview's pages, sharp at any zoom). */
  format?: 'png' | 'svg'
  signal?: AbortSignal
  /** Folders with font files besides the ones the compiler brings. */
  fontPaths?: readonly string[]
  /** Resolution of the page images; the preview's by default. */
  ppi?: number
  /** The file to compile, from the working folder; the generated main file of an export by default. */
  main?: string
  /** Where the PDF or the pages go (a pattern with `{p}` for pages); in `_build` of the working folder by default. */
  out?: string
}
/** Runs the compiler in the project folder and gathers what it printed. */
export type Compiler = (cwd: string, options?: CompileOptions) => Promise<CompileRun>

/** What `typst eval` printed: the value as JSON on its standard output, the messages apart. */
export interface EvalRun {
  code: number | null
  stdout: string
}
/** Evaluates Typst code in the context of the project's compiled main file. */
export type Evaluator = (
  cwd: string,
  code: string,
  options?: Pick<CompileOptions, 'signal' | 'fontPaths' | 'main'> & {
    /** What the document reads as `sys.inputs`, each `key=value`. */
    inputs?: readonly string[]
  },
) => Promise<EvalRun>

/** The resolution of PNG pages that do not ask for one of their own. */
const PNG_PPI = 150

/** A thumbnail is a taster 9 cm wide shown about 115 pixels wide, three times that on a sharp screen. */
const THUMBNAIL_PPI = 96

/** A4 in points: the size of a page whose own cannot be read. */
const A4: PageSize = { width: 595.28, height: 841.89 }

/** The picture of a Typst template is a whole page shown about 115 pixels wide, three times that on a sharp screen. */
const TYPST_THUMBNAIL_PPI = 42

/** The rules around a Typst template, among the bundled templates. */
const TYPST_DEFAULTS = 'defaults.typ'

/** How many thumbnails are kept: one per template and look, so a few dozen is plenty. */
const THUMBNAIL_CACHE = 64

/**
 * Refuses a project whose `_build` is not a folder of its own, such as a link that came with a
 * shared project: the preview deletes in it and the export writes in it, wherever it leads. A
 * project without one yet is fine; it is made where it belongs.
 */
async function ownBuildFolder(root: string): Promise<void> {
  const folder = join(root, BUILD_DIR)
  try {
    if ((await lstat(folder)).isDirectory()) return
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return
    throw cause
  }
  throw new IpcFailure('linked_build', folder)
}

/**
 * Refuses a project with a link that leads out of it, where the project is the compiler's root:
 * the compiler would read through it whatever a sheet names. The message is the link's path.
 */
async function noLinkOut(root: string): Promise<void> {
  const link = await linkLeaving(root)
  if (link !== null) throw new IpcFailure('link_outside', link)
}

/** Whether the compiler can be started: `typst --version` answers. */
export function compilerAvailable(binary: string, asking: Asking = {}): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(binary, ['--version'], {
      shell: false,
      stdio: 'ignore',
      windowsHide: true,
    })
    const timer = timeLimit(child, asking, 'typst --version', () => resolve(false))
    child.once('error', () => {
      clearTimeout(timer)
      resolve(false)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      resolve(code === 0)
    })
  })
}

/** How the compiler is asked a quick question: how long it may take, and where a silence is told. */
export interface Asking {
  /** Ten seconds unless a test says otherwise. */
  timeoutMs?: number
  log?: (message: string) => void
}

/**
 * Stops a compiler that has not answered in time (a broken installation, a program that checks it
 * at its start, a folder of fonts on a drive that does not answer) and gives up waiting for it:
 * otherwise every export, preview and list of fonts would wait for it for good.
 */
function timeLimit(
  child: ChildProcess,
  asking: Asking,
  what: string,
  giveUp: () => void,
): NodeJS.Timeout {
  const ms = asking.timeoutMs ?? 10_000
  return setTimeout(() => {
    asking.log?.(`${what} did not answer in ${ms / 1000} s: it was stopped`)
    child.kill()
    giveUp()
  }, ms)
}

/** The compilers at work, so that quitting can stop them. */
const compiling = new Set<ChildProcess>()

/** Stops every compiler at work: one left running goes on writing into the project's `_build`. */
export function stopCompilers(): void {
  for (const child of compiling) child.kill()
}

/** Starts the compiler with `args` in `cwd` and gathers what it printed: its standard output apart, and everything together. */
function runTypst(
  binary: string,
  args: string[],
  cwd: string,
  signal: AbortSignal | undefined,
): Promise<{ code: number | null; stdout: string; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(binary, args, {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      signal,
      windowsHide: true,
    })
    compiling.add(child)
    let output = ''
    let stdout = ''
    // Read as text by the streams, which keep a character whole that falls on the border of two
    // pieces: the path of a sheet in a message ("Einführung/…") would not be found again else.
    const take = (chunk: string): void => {
      if (output.length < 2_000_000) output += chunk
    }
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (stdout.length < 2_000_000) stdout += chunk
      take(chunk)
    })
    child.stderr.setEncoding('utf8').on('data', take)
    const timer = setTimeout(() => child.kill(), 180_000)
    child.once('error', () => {
      clearTimeout(timer)
      compiling.delete(child)
      resolve({ code: null, stdout, output })
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      compiling.delete(child)
      resolve({ code, stdout, output })
    })
  })
}

/** The fonts the compiler reads: its own, the system's (a template may name any font the writer has installed), and these folders. */
const fontArgs = (paths: readonly string[] | undefined): string[] =>
  (paths ?? []).flatMap((path) => ['--font-path', path])

export function spawnCompiler(binary: string): Compiler {
  return async (cwd, options = {}) => {
    const format = options.format ?? 'png'
    const run = await runTypst(
      binary,
      [
        'compile',
        '--root',
        cwd,
        ...fontArgs(options.fontPaths),
        '--diagnostic-format',
        'short',
        ...(options.preview
          ? [
              '--format',
              format,
              ...(format === 'png' ? ['--ppi', String(options.ppi ?? PNG_PPI)] : []),
            ]
          : []),
        options.main ?? MAIN_FILE,
        options.out ?? (options.preview ? previewPagePattern(format) : OUTPUT_FILE),
      ],
      cwd,
      options.signal,
    )
    return { code: run.code, output: run.output }
  }
}

export function spawnEvaluator(binary: string): Evaluator {
  return async (cwd, code, options = {}) => {
    const run = await runTypst(
      binary,
      [
        'eval',
        '--root',
        cwd,
        ...fontArgs(options.fontPaths),
        ...(options.inputs ?? []).flatMap((input) => ['--input', input]),
        '--diagnostic-format',
        'short',
        '--in',
        options.main ?? MAIN_FILE,
        code,
      ],
      cwd,
      options.signal,
    )
    return { code: run.code, stdout: run.stdout }
  }
}

/**
 * Has the compiler make a project folder from a package's template (`typst init`). It fetches the
 * package from Typst Universe when the computer does not have it. `spec` must be a checked name
 * (`packageSpec`), `dir` a folder that is not there yet.
 */
export function spawnInit(
  binary: string,
): (spec: string, dir: string) => Promise<{ code: number | null; output: string }> {
  return async (spec, dir) => {
    const run = await runTypst(binary, ['init', spec, dir], dirname(dir), undefined)
    return { code: run.code, output: run.output }
  }
}

/** Pages in a PDF: its page objects, not the page tree. */
export const countPages = (pdf: Buffer): number | null => {
  const found = pdf.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g)
  return found ? found.length : null
}

export interface ExporterDeps {
  host: ProjectHost
  templatesDir: string
  /** The writer's own templates, in the app's data folder. */
  customTemplatesDir?: string
  compiler: Compiler
  /** Lists the headings of the preview's pages; without it the preview has no outline. */
  evaluate?: Evaluator
  /** Whether a compiler can be started at all. */
  available: () => Promise<boolean>
  pickSavePath: (title: string, filterName: string, fileName: string) => Promise<string | null>
  /** Asks for a citation style, a CSL file; null when they cancel. Without it none can be added. */
  pickStyleFile?: (title: string, filterName: string) => Promise<string | null>
  /** Asks for a folder to make (or one that is there), under a proposed name; null when they cancel. */
  pickFolderPath?: (title: string, name: string) => Promise<string | null>
  log: (message: string, cause?: unknown) => void
}

type WireDiagnostic = {
  severity: 'error' | 'warning'
  sheet: string | null
  line: number
  message: string
  main?: boolean
}
const wire = (d: Diagnostic): WireDiagnostic => ({
  severity: d.severity,
  sheet: d.sheet,
  line: d.line,
  message: d.message,
})

/** The folder of the sheets' copies in a Typst project, as the compiler names it. */
const TYPST_COPIES = `${TYPST_DIR}/content/`

/**
 * A citation style of the app's by its stored id (an id the app does not know is its first style),
 * as the app formats citations with it: the CSL file's text from `templates/csl/`, and CSL's
 * language files, which every style needs.
 */
export async function bundledCiteStyle(
  templatesDir: string,
  id: string,
): Promise<{ style: string; locales: Record<string, string> }> {
  const locales: Record<string, string> = {}
  for (const name of CSL_LOCALES)
    locales[name] = await readFile(join(templatesDir, CSL_DIR, `locales-${name}.xml`), 'utf8')
  return { style: await readFile(join(templatesDir, CSL_DIR, cslFileOf(id)), 'utf8'), locales }
}

/**
 * The citation style of a project's exports, as the app formats citations with it: a style of the
 * app's by its id, or one of the project's own, a CSL file in its folder `styles/`, whose text
 * `ownText` reads. A style of the project's that is gone, and an id the app does not know, are the
 * app's first style.
 */
export async function projectCiteStyle(
  templatesDir: string,
  citationStyle: string,
  ownText: (file: string) => Promise<string | null>,
): Promise<{ style: string; locales: Record<string, string> }> {
  const own = styleFileOf(citationStyle)
  const bundled = await bundledCiteStyle(templatesDir, own === null ? citationStyle : '')
  const style = own !== null ? await ownText(own) : null
  return style === null ? bundled : { ...bundled, style }
}

/** What the compiler said of a Typst project: a message about its main file says so. */
const wireTypst = (output: string): WireDiagnostic[] =>
  parseDiagnostics(output, TYPST_COPIES).map((d) => ({
    ...wire(d),
    ...(d.sheet === null && d.file === TYPST_MAIN_FILE ? { main: true } : {}),
  }))
export function createExporter(deps: ExporterDeps): {
  /** With `marks` what is open is that of a text whose highlights are treated so. */
  info(selection?: ExportSelection, marks?: MarksChoice): Promise<ExportInfo>
  /** How the template of the saved profile numbers headings. */
  numbering(): Promise<ReferenceStyle & { page: { width: number; height: number } }>
  /** `profile` previews with the profile as it is being edited; without, the saved one. */
  preview(
    profile?: ExportProfile,
    selection?: ExportSelection,
    /** The sample with every element, in place of the project: where its title stands. */
    sample?: SampleTitle,
  ): Promise<ExportPreview>
  /** Remembers the profile as the project's. */
  saveProfile(profile: ExportProfile): Promise<void>
  /**
   * Asks for a citation style (a CSL file) and copies it into the project; null when they cancel.
   * What is no style the app can format with is refused (`not_a_citation_style`,
   * `dependent_citation_style`).
   */
  addStyle(dialogTitle: string, filterName: string): Promise<{ id: string; label: string } | null>
  /** The first page of a template, made from a sample text. */
  thumbnail(templateId: string, language: SampleLanguage): Promise<Thumbnail>
  /** Asks where, and writes the project there as a plain Typst project with the profile's Typst template. */
  saveTypstFolder(request: {
    profile: ExportProfile
    dialogTitle: string
    name: string
  }): Promise<TypstFolderResult>
  /** Resolves when the previews and exports that were asked for so far are done. */
  free(): Promise<unknown>
  /** Takes away the folders Typst templates and the sample were compiled in. */
  dispose(): Promise<void>
  run(request: {
    profile: ExportProfile
    selection?: ExportSelection | undefined
    dialogTitle: string
    filterName: string
    fileName: string
  }): Promise<ExportResult>
} {
  /** The folders of fonts the compiler gets besides the system's: the app's, and a template's own. */
  const fontPathsOf = (template: Template): string[] => [
    join(deps.templatesDir, BUNDLED_FONTS_DIR),
    ...(template.fontsDir ? [template.fontsDir] : []),
  ]
  const warningsOf = (built: PreparedExport): ExportInfo['warnings'] => ({
    unknownCitations: built.unknownCitations,
    emptyPassages: built.emptyPassages,
    emptyImages: built.emptyImages,
    openComments: built.openComments,
    noAuthors: built.noAuthors,
    oneListByNumber: built.oneListByNumber,
    highlights: built.counts.highlights,
    comments: built.counts.comments,
    missingCitations: built.counts.missingCitations,
    checks: built.counts.checks,
    open: built.open,
    references: built.problems.map((p) => ({
      sheet: p.sheet,
      line: p.line,
      label: p.message.label,
    })),
  })

  async function templateFor(
    profile: ExportProfile,
  ): Promise<{ template: Template; prelude: string }> {
    const { templates, prelude } = await loadTemplates(deps.templatesDir, deps.customTemplatesDir)
    const template =
      templates.find((t) => t.info.id === profile.template) ??
      templates.find((t) => t.info.id === DEFAULT_TEMPLATE) ??
      templates[0]
    if (!template) throw new IpcFailure('not_found', 'No export template is installed')
    return { template, prelude }
  }

  /**
   * A Typst template is not compiled in the project: the project is written as a plain Typst
   * project into a folder of its own (`typstFolder.ts`), one for each project that was open, and
   * kept while the app runs, so that a refresh writes only what changed. The template reads that
   * folder and nothing else of the project.
   */
  const typstFolders = new Map<string, string>()
  /**
   * The citation style the app formats the citations with (citeproc-js, `core/cite/`): a style of
   * the app's from `templates/csl/`, or one of the project's own, a CSL file in its folder
   * `styles/`. A style of the project's that is gone, and an id the app does not know, are the
   * app's first style. Nothing for a Typst template that sets the style itself, and when no style
   * can be read: the compiler cites then.
   */
  async function citeprocFor(
    profile: ExportProfile,
    session: ReturnType<ProjectHost['session']>,
  ): Promise<{ citeproc?: { style: string; locales: Record<string, string> } }> {
    if (profile.citationStyle === TEMPLATE_STYLE) return {}
    try {
      return {
        citeproc: await projectCiteStyle(deps.templatesDir, profile.citationStyle, (file) =>
          session.citationStyleText(file),
        ),
      }
    } catch (cause) {
      deps.log('The citation style could not be read', cause)
      return {}
    }
  }
  /** The project as a Typst project, with what the profile says of highlights, comments and the citation style. */
  async function typstProjectOf(
    profile: ExportProfile,
    session: ReturnType<ProjectHost['session']>,
    selection?: ExportSelection,
  ): Promise<TypstProject> {
    const defaults = await readFile(join(deps.templatesDir, TYPST_DEFAULTS), 'utf8')
    const citationStyle = profile.citationStyle === TEMPLATE_STYLE ? null : profile.citationStyle
    const inFootnote = citationStyle === null ? null : inFootnoteStyleOf(citationStyle)
    const { citeproc } = await citeprocFor(profile, session)
    return unwrap(
      await session.typstProject(
        {
          marks: profile.marks,
          comments: profile.comments,
          citationStyle,
          ...(citeproc ? { citeproc } : {}),
          // A style of the project's own goes into the folder, for the compiler to format with too.
          ...(citeproc && styleFileOf(profile.citationStyle) !== null
            ? { ownStyle: citeproc.style }
            : {}),
          ...(inFootnote
            ? {
                footnoteStyle: {
                  name: inFootnote,
                  content: await readFile(join(deps.templatesDir, inFootnote), 'utf8'),
                },
              }
            : {}),
        },
        defaults,
        selection,
      ),
    )
  }
  async function prepareTypst(
    template: Template & { typst: NonNullable<Template['typst']> },
    profile: ExportProfile,
    session: ReturnType<ProjectHost['session']>,
    root: string,
    selection?: ExportSelection,
  ): Promise<{ folder: string; fontPaths: string[] }> {
    const project = await typstProjectOf(profile, session, selection)
    let folder = typstFolders.get(root)
    if (!folder) {
      folder = await mkdtemp(join(tmpdir(), 'ezetta-typst-'))
      typstFolders.set(root, folder)
    }
    await syncTemplateFiles(template.typst.dir, folder)
    await writeTypstFolder({ projectRoot: root, target: folder, project, prune: true })
    // A template may bring fonts of its own in its folder.
    return { folder, fontPaths: [...fontPathsOf(template), folder] }
  }
  const isTypst = (
    template: Template,
  ): template is Template & { typst: NonNullable<Template['typst']> } => template.typst !== null

  /**
   * The preview in progress, so a newer one (or an export) can stop it, and the queue of everything
   * that writes `_build`: previews and exports take turns, in the order they were asked for, so
   * that none compiles files another is writing.
   */
  let previewJob: AbortController | null = null
  let buildQueue: Promise<unknown> = Promise.resolve()

  /** The folder the sample of the template editor is set in, by its language. */
  const samples = new Map<SampleLanguage, string>()
  async function sampleSession(
    language: SampleLanguage,
  ): Promise<{ session: ProjectSession; root: string }> {
    let root = samples.get(language)
    if (!root) {
      root = await mkdtemp(join(tmpdir(), 'ezetta-sample-'))
      for (const [path, content] of Object.entries(sampleProject(language))) {
        await mkdir(dirname(join(root, path)), { recursive: true })
        await writeFile(join(root, path), content)
      }
      samples.set(language, root)
    }
    const fs = createRootedFs(root, () => Promise.reject(new Error('nothing is deleted here')))
    return { session: unwrap(await ProjectSession.open(fs)), root }
  }

  async function makePreview(
    controller: AbortController,
    given: ExportProfile | undefined,
    selection: ExportSelection | undefined,
    sample: SampleTitle | undefined,
  ): Promise<ExportPreview> {
    const superseded = (): ExportPreview => ({ ok: false, reason: 'superseded', diagnostics: [] })
    if (controller.signal.aborted) return superseded()
    const session = deps.host.session()
    const root = deps.host.root
    if (!root) throw new IpcFailure('no_project', 'No project is open')
    if (!(await deps.available())) return { ok: false, reason: 'no_compiler', diagnostics: [] }
    await ownBuildFolder(root)
    const wanted = given ?? session.exportProfile()
    const { template, prelude } = await templateFor(wanted)
    const profile: ExportProfile = {
      ...wanted,
      template: template.info.id,
      options: resolveOptions(template.info, wanted.options),
    }
    const chosen = selection ? { selection } : {}
    // A Typst template reads a copy of the project, made with links checked (`typstFolder.ts`).
    if (!isTypst(template)) await noLinkOut(root)
    const typst = isTypst(template)
      ? await prepareTypst(template, profile, session, root, selection)
      : null
    // The sample of the template editor is a project of its own, in the language of this one.
    const example =
      sample && !typst
        ? await sampleSession(session.snapshot().language.startsWith('de') ? 'de' : 'en')
        : null
    if (!typst)
      unwrap(
        await (example?.session ?? session).prepareExport(
          example
            ? sampleProfile(
                profile,
                sample!,
                template.info.options.map((o) => o.id),
              )
            : profile,
          template,
          prelude,
          { write: true, ...(example ? {} : chosen), ...(await citeprocFor(profile, session)) },
        ),
      )
    if (controller.signal.aborted) return superseded()
    // The new pages are made beside the old ones and take their place when they are all there, so a
    // page that is being looked at is never gone meanwhile.
    const made = join(root, PREVIEW_NEXT_DIR)
    await rm(made, { recursive: true, force: true })
    await mkdir(made, { recursive: true })
    const fontPaths = typst?.fontPaths ?? fontPathsOf(template)
    // A Typst project and the sample are compiled in their own folder, and the pages go where the
    // preview's always are.
    const cwd = typst?.folder ?? example?.root ?? root
    const main = typst ? { main: TYPST_MAIN_FILE } : {}
    // The outline is asked for at the same time: it lays the document out again, on other cores.
    // With it where the template's elements stand, which a Typst template does not say: the
    // engine's marks are for this question only, and not in the pages.
    const query = typst ? OUTLINE_QUERY : PAGES_QUERY
    const [run, listed] = await Promise.all([
      deps.compiler(cwd, {
        preview: true,
        format: 'svg',
        signal: controller.signal,
        fontPaths,
        ...main,
        out: join(made, 'p-{p}.svg'),
      }),
      deps.evaluate?.(cwd, query, {
        signal: controller.signal,
        fontPaths,
        ...main,
        ...(typst ? {} : { inputs: [SPOTS_INPUT] }),
      }),
    ])
    if (controller.signal.aborted) return superseded()
    const diagnostics = typst ? wireTypst(run.output) : parseDiagnostics(run.output).map(wire)
    const pages = (await readdir(made))
      .map((f) => /^p-(\d+)\.svg$/.exec(f))
      .flatMap((m) => (m ? [Number(m[1])] : []))
      .sort((a, b) => a - b)
    if (run.code !== 0 || pages.length === 0) {
      if (diagnostics.every((d) => d.severity !== 'error'))
        diagnostics.push({
          severity: 'error',
          sheet: null,
          line: 0,
          message: run.output.trim().split('\n').slice(0, 3).join(' ') || 'The compiler failed.',
        })
      return { ok: false, reason: 'failed', diagnostics }
    }
    const sizes = await Promise.all(pages.map((n) => pageOf(join(made, `p-${n}.svg`))))
    await rm(join(root, PREVIEW_DIR), { recursive: true, force: true })
    await renameRetrying(made, join(root, PREVIEW_DIR))
    const answer = listed && listed.code === 0 ? listed.stdout : ''
    const { outline, spots } = typst
      ? { outline: parseOutline(answer, pages.length), spots: null }
      : parsePages(
          answer,
          sizes,
          documentStyle(
            parseStyle(template.files.find((f) => f.path === 'style.toml')?.content ?? '').style,
            profile,
          ),
        )
    return { ok: true, pages: pages.length, sizes, outline, spots, diagnostics }
  }

  /**
   * A page's size from the start of its file (A4 when it cannot be read, so the column still has a
   * length), and what tells its picture from another: a page that did not change is not loaded again.
   */
  async function pageOf(path: string): Promise<PageSize & { hash: string }> {
    const file = await readFile(path)
    const size = svgPageSize(file.subarray(0, 1024).toString('utf8')) ?? A4
    return { ...size, hash: createHash('sha1').update(file).digest('hex').slice(0, 16) }
  }

  /** Thumbnails made so far, by what they were made from: a template that did not change is not compiled again. */
  const thumbnails = new Map<string, string>()
  let thumbnailQueue: Promise<unknown> = Promise.resolve()

  /** What a thumbnail depends on, as one key: the template's files, its options, its fonts, the language. */
  async function thumbnailKey(template: Template, language: SampleLanguage): Promise<string> {
    const hash = createHash('sha1')
    hash.update(language)
    hash.update(
      JSON.stringify([template.files, template.info, template.typst?.main, template.typst?.source]),
    )
    if (template.fontsDir) {
      for (const file of (await readdir(template.fontsDir)).sort()) {
        const info = await stat(join(template.fontsDir, file))
        hash.update(`${file}:${info.size}:${info.mtimeMs}`)
      }
    }
    return hash.digest('hex')
  }

  async function makeThumbnail(templateId: string, language: SampleLanguage): Promise<Thumbnail> {
    if (!(await deps.available())) return { png: null }
    const { templates, prelude } = await loadTemplates(deps.templatesDir, deps.customTemplatesDir)
    const template = templates.find((t) => t.info.id === templateId)
    if (!template) return { png: null }
    const key = await thumbnailKey(template, language)
    const known = thumbnails.get(key)
    if (known) return { png: known }
    // A folder of its own outside every project: the compiler reads only inside its root.
    const root = await mkdtemp(join(tmpdir(), 'ezetta-thumbnail-'))
    try {
      if (isTypst(template)) {
        // A Typst template has no values to make a taster from: its picture is the top of the
        // first page it makes of a sample text, under the template's name as the title.
        const name = template.info.name[language]
        const sample = miniature(parseStyle('').style, name, language)
        const project = buildTypstProject({
          title: name,
          language,
          sheets: [{ path: 'sample.typ', text: sample.sheet }],
          bibliography: null,
          marks: 'hide',
          comments: 'remove',
          citationStyle: null,
          blockQuoteMarks: false,
          defaults: await readFile(join(deps.templatesDir, TYPST_DEFAULTS), 'utf8'),
        })
        await syncTemplateFiles(template.typst.dir, root)
        await writeTypstFolder({ projectRoot: root, target: root, project })
        const pages = join(root, 'pages')
        await mkdir(pages)
        const run = await deps.compiler(root, {
          preview: true,
          ppi: TYPST_THUMBNAIL_PPI,
          fontPaths: [...fontPathsOf(template), root],
          main: TYPST_MAIN_FILE,
          out: join(pages, 'p-{p}.png'),
        })
        const first = (await readdir(pages))
          .map((f) => /^p-(\d+)\.png$/.exec(f))
          .flatMap((m) => (m ? [Number(m[1])] : []))
          .sort((a, b) => a - b)[0]
        if (run.code !== 0 || first === undefined) return { png: null }
        const png = (await readFile(join(pages, `p-${first}.png`))).toString('base64')
        if (thumbnails.size >= THUMBNAIL_CACHE) thumbnails.delete(thumbnails.keys().next().value!)
        thumbnails.set(key, png)
        return { png }
      }
      // A taster of the template on a small page, its name as the chapter heading, set larger than
      // life (`core/export/miniature.ts`).
      const name = template.info.name[language]
      const styleFile = template.files.find((file) => file.path === 'style.toml')
      const mini = miniature(parseStyle(styleFile?.content ?? '').style, name, language)
      const files = template.files.map((file) =>
        file === styleFile
          ? { ...file, content: setsToToml(mergeSets(parseSets(file.content), mini.sets)) }
          : file,
      )
      const built = buildExport({
        title: name,
        language,
        sheets: [{ path: 'sample.typ', text: mini.sheet }],
        profile: {
          name: 'Thumbnail',
          template: template.info.id,
          citationStyle: CITATION_STYLES[0]!.id,
          marks: 'hide',
          comments: 'remove',
          options: resolveOptions(template.info, mini.options),
        },
        template: { ...template, files },
        prelude,
        bibliography: null,
        blockQuoteMarks: false,
        quoteStyle: 'auto',
      })
      for (const file of built.files) {
        await mkdir(dirname(join(root, file.path)), { recursive: true })
        await writeFile(join(root, file.path), file.content)
      }
      await mkdir(join(root, PREVIEW_DIR), { recursive: true })
      const run = await deps.compiler(root, {
        preview: true,
        ppi: THUMBNAIL_PPI,
        fontPaths: fontPathsOf(template),
      })
      const pages = (await readdir(join(root, PREVIEW_DIR)))
        .map((f) => /^p-(\d+)\.png$/.exec(f))
        .flatMap((m) => (m ? [Number(m[1])] : []))
        .sort((a, b) => a - b)
      // The first page: the taster has no title page and no contents before the text.
      const first = pages[0]
      if (run.code !== 0 || first === undefined) return { png: null }
      const png = (await readFile(join(root, PREVIEW_DIR, `p-${first}.png`))).toString('base64')
      if (thumbnails.size >= THUMBNAIL_CACHE) thumbnails.delete(thumbnails.keys().next().value!)
      thumbnails.set(key, png)
      return { png }
    } catch (cause) {
      deps.log('a thumbnail could not be made', cause)
      return { png: null }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  /** Compiles the project with the profile and puts the PDF at `target`, in its turn of the queue. */
  async function exportTo(
    target: string,
    asked: ExportProfile,
    selection: ExportSelection | undefined,
    session: ReturnType<ProjectHost['session']>,
    root: string,
  ): Promise<ExportResult> {
    const { template, prelude } = await templateFor(asked)
    const profile: ExportProfile = {
      ...asked,
      template: template.info.id,
      options: resolveOptions(template.info, asked.options),
    }
    unwrap(await session.saveExportProfile(profile))
    await ownBuildFolder(root)
    if (!isTypst(template)) await noLinkOut(root)
    const typst = isTypst(template)
      ? await prepareTypst(template, profile, session, root, selection)
      : null
    if (!typst)
      unwrap(
        await session.prepareExport(profile, template, prelude, {
          write: true,
          ...(selection ? { selection } : {}),
          ...(await citeprocFor(profile, session)),
        }),
      )
    else await mkdir(join(root, BUILD_DIR), { recursive: true })
    // The compiler writes through a link where the PDF was: the last one goes first.
    await rm(join(root, OUTPUT_FILE), { force: true })

    const run = typst
      ? await deps.compiler(typst.folder, {
          fontPaths: typst.fontPaths,
          main: TYPST_MAIN_FILE,
          out: join(root, OUTPUT_FILE),
        })
      : await deps.compiler(root, { fontPaths: fontPathsOf(template) })
    const diagnostics = typst ? wireTypst(run.output) : parseDiagnostics(run.output).map(wire)
    const failed = run.code !== 0
    if (failed) {
      if (diagnostics.every((d) => d.severity !== 'error'))
        diagnostics.push({
          severity: 'error',
          sheet: null,
          line: 0,
          message: run.output.trim().split('\n').slice(0, 3).join(' ') || 'The compiler failed.',
        })
      return { ok: false, reason: 'failed', diagnostics }
    }
    const pdf = await readFile(join(root, OUTPUT_FILE))
    try {
      await writeFileAtomic(target, pdf)
    } catch (cause) {
      deps.log('the PDF could not be written', cause)
      throw ioFailure(cause)
    }
    return { ok: true, path: target, pages: countPages(pdf), diagnostics }
  }

  return {
    preview(profile, selection, sample) {
      previewJob?.abort()
      const controller = new AbortController()
      previewJob = controller
      const result = buildQueue.then(() => makePreview(controller, profile, selection, sample))
      buildQueue = result.catch(() => undefined)
      return result
    },

    thumbnail(templateId, language) {
      // One at a time: the list asks for all of them at once, and the compiler should not fight the preview.
      const result = thumbnailQueue.then(() => makeThumbnail(templateId, language))
      thumbnailQueue = result.catch(() => undefined)
      return result
    },

    async saveTypstFolder(request) {
      const session = deps.host.session()
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      const { template } = await templateFor(request.profile)
      if (!isTypst(template) || template.info.id !== request.profile.template)
        throw new IpcFailure('invalid_request', 'The profile names no Typst template')
      const picked = await deps.pickFolderPath?.(request.dialogTitle, request.name)
      if (!picked) return { ok: false, reason: 'cancelled' }
      const target = resolve(picked)
      // In the project the folder would be taken for a part of it (and be backed up with it).
      if (target === resolve(root) || isInside(resolve(root), target))
        return { ok: false, reason: 'in_project' }
      // A folder that holds anything else is left alone: nothing of the writer's is mixed with
      // the project's files or written over.
      if ((await typstFolderState(target)) === 'other') return { ok: false, reason: 'not_empty' }
      const project = await typstProjectOf(request.profile, session)
      try {
        await mkdir(target, { recursive: true })
        // A main file that is there already may be the writer's own by now: it stays.
        const kept = await addTemplateFiles(template.typst.dir, target)
        // Nothing is taken out of a folder the writer keeps, not even from the app's part of it.
        const written = await writeTypstFolder({ projectRoot: root, target, project })
        return { ok: true, path: target, kept, missing: written.missing }
      } catch (cause) {
        deps.log('the Typst folder could not be written', cause)
        throw ioFailure(cause)
      }
    },

    async dispose() {
      const folders = [...typstFolders.values(), ...samples.values()]
      typstFolders.clear()
      samples.clear()
      for (const folder of folders)
        await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    },

    async saveProfile(profile) {
      unwrap(await deps.host.session().saveExportProfile(profile))
    },

    async addStyle(dialogTitle, filterName) {
      const session = deps.host.session()
      const picked = (await deps.pickStyleFile?.(dialogTitle, filterName)) ?? null
      if (picked === null) return null
      // Read where it is (Zotero's folder of styles, a download): only its copy is the project's.
      const info = await stat(picked)
      if (!info.isFile() || info.size > MAX_STYLE_BYTES)
        throw new IpcFailure('not_a_citation_style', 'This is no file of a citation style')
      return unwrap(
        await session.addCitationStyle(basename(picked), await readFile(picked, 'utf8')),
      )
    },

    async numbering() {
      const profile = deps.host.session().exportProfile()
      const { template } = await templateFor(profile)
      const source = template.files.find((file) => file.path === 'style.toml')?.content ?? ''
      const { style } = parseStyle(source)
      // The paper is the document's: the profile's, or the one the template was drawn for.
      const [width, height] = paperCm(withPage(style, profile)['page'] ?? {})
      return { ...referenceStyleOf(style), page: { width, height } }
    },

    async info(selection, marks) {
      const session = deps.host.session()
      const saved = session.exportProfile()
      const { templates } = await loadTemplates(deps.templatesDir, deps.customTemplatesDir)
      const { template, prelude } = await templateFor(saved)
      const profile: ExportProfile = {
        ...saved,
        template: template.info.id,
        options: resolveOptions(template.info, saved.options),
      }
      // What is open in the text is the same with every template: for a Typst template it is
      // worked out with one of the app's. Whether an author is named is that template's business.
      const checkWith = template.typst
        ? (templates.find((t) => t.info.id === DEFAULT_TEMPLATE) ?? template)
        : template
      const built = unwrap(
        await session.prepareExport(
          {
            ...profile,
            ...(marks ? { marks } : {}),
            ...(checkWith === template ? {} : { options: resolveOptions(checkWith.info, {}) }),
          },
          checkWith,
          prelude,
          { write: false, ...(selection ? { selection } : {}) },
        ),
      )
      return {
        templates: templates.map((t) => ({
          ...t.info,
          builtin: t.custom === null && t.typst === null,
          typst: t.typst !== null,
        })),
        // The app's styles, then those of the project's own.
        styles: [
          ...CITATION_STYLES.map((s) => ({ id: s.id, label: s.label })),
          ...(await session.citationStyles()),
        ],
        profile,
        missingTemplate: template.info.id === saved.template ? null : saved.template,
        warnings: warningsOf(template.typst ? { ...built, noAuthors: false } : built),
        compiler: await deps.available(),
      }
    },

    async run(request) {
      const session = deps.host.session()
      const root = deps.host.root
      if (!root) throw new IpcFailure('no_project', 'No project is open')
      if (!(await deps.available())) return { ok: false, reason: 'no_compiler', diagnostics: [] }
      // Said before the writer chooses where the PDF goes, and again when its turn comes.
      await ownBuildFolder(root)
      if (!isTypst((await templateFor(request.profile)).template)) await noLinkOut(root)
      const target = await deps.pickSavePath(
        request.dialogTitle,
        request.filterName,
        request.fileName,
      )
      if (target === null) return { ok: false, reason: 'cancelled', diagnostics: [] }
      // An export and a preview both write `_build`: a preview in progress stops, the export
      // waits for its end, and a preview that is asked for meanwhile waits for the export.
      previewJob?.abort()
      const result = buildQueue.then(() =>
        exportTo(target, request.profile, request.selection, session, root),
      )
      buildQueue = result.catch(() => undefined)
      return result
    },

    free: () => buildQueue,
  }
}

/**
 * The font families the compiler finds, with their variants: its own, the system's, and those in
 * the folders of `fontsDirs` (the fonts the app brings for the templates, a template's own). None
 * when it cannot be asked.
 */
export function listFontVariants(
  binary: string,
  fontsDirs: readonly string[],
  asking: Asking = {},
): Promise<FontFamily[]> {
  return new Promise((resolve) => {
    const child = spawn(binary, ['fonts', '--variants', ...fontArgs(fontsDirs)], {
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (output.length < 8_000_000) output += chunk
    })
    const timer = timeLimit(child, asking, 'typst fonts', () => resolve([]))
    child.once('error', () => {
      clearTimeout(timer)
      resolve([])
    })
    child.once('exit', () => {
      clearTimeout(timer)
      resolve(withSmallCaps(parseFontVariants(output)))
    })
  })
}

/** What each font file has, by its path and when it was changed: a file is read once. */
const smallCapsCache = new Map<string, Promise<SmallCaps>>()

/** Whether one font file has small caps, reading only its table directory and feature list. */
async function smallCapsOfFile(path: string): Promise<SmallCaps> {
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) return 'unknown'
  const key = `${path}:${info.size}:${info.mtimeMs}`
  const known = smallCapsCache.get(key)
  if (known) return known
  const found = (async () => {
    const handle = await open(path, 'r').catch(() => null)
    if (!handle) return 'unknown' as const
    try {
      return await smallCapsOf(async (offset, length) => {
        const buffer = new Uint8Array(Math.max(0, Math.min(length, 1_000_000)))
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
        return buffer.subarray(0, bytesRead)
      })
    } finally {
      await handle.close()
    }
  })()
  smallCapsCache.set(key, found)
  return found
}

/**
 * The families with whether each has real small caps: yes when a file of the family has them, no
 * when every file can be read and none has, else not known. The paths stay here; the families go
 * to the editor without them.
 */
async function withSmallCaps(families: FontFamily[]): Promise<FontFamily[]> {
  return Promise.all(
    families.map(async (family) => {
      const paths = [...new Set(family.variants.flatMap((v) => (v.path ? [v.path] : [])))]
      const found =
        paths.length === 0
          ? (EMBEDDED_SMALL_CAPS[family.name] ?? 'unknown')
          : await Promise.all(paths.map(smallCapsOfFile)).then((all) =>
              all.includes('yes') ? 'yes' : all.includes('unknown') ? 'unknown' : 'no',
            )
      return {
        name: family.name,
        variants: family.variants.map((v) => ({ style: v.style, weight: v.weight })),
        smallCaps: found,
      }
    }),
  )
}
