import { conflictOrigin } from './conflicts'
import { fileReason, UNKNOWN_FILE_REASON } from '../fileReason'
import { own, put } from '../own'
import type { FileSystem } from '../ports'
import { analyzeSheet } from '../typst/text'
import { BUILD_DIR, buildExport } from '../export/build'
import { buildTypstProject } from '../export/typstProject'
import { ONE_LIST_OPTION, SHORT_FORMS_OPTION } from '../cite/marks'
import type { CiteWith, DocumentCitations } from '../cite/marks'
import { collectCitations } from '../cite/collect'
import { citeDocument } from '../cite/document'
import { isNoteStyle } from '../cite/format'
import { passageText } from '../cite/passage'
import type { TypstProject, TypstProjectInput } from '../export/typstProject'
import { lockedParts, mayHoldPassages, ownText, readExcerpt, readPassages } from '../excerpts/read'
import { passagesIn, printedText, sortIn, textInDocument } from '../excerpts/sheet'
import type { SortSection } from '../excerpts/sheet'
import { excerptName } from '../excerpts/write'
import type { BuildInput, BuildOutput, TiteleiInput } from '../export/build'
import { withoutHighlighted } from '../export/marked'
import { defaultProfile } from '../export/profile'
import { selectionOptions } from '../export/selection'
import {
  checkCslStyle,
  MAX_STYLE_BYTES,
  styleFileName,
  styleFileOf,
  STYLES_DIR,
} from '../export/styles'
import type { ExportSelection } from '../export/selection'
import { TITLE_PLACE, resolveOptions } from '../export/template'
import type { ExportProfile, MarksChoice } from '../export/profile'
import { citationOverview } from '../typst/citations'
import type { QuoteStyle } from '../typst/quoteStyle'
import { bibliographyForTypst } from '../bib/forTypst'
import { unclosedComment } from '../typst/comments'
import { scanFigures } from '../typst/figures'
import { convertOldQuotes } from '../typst/quoteMigration'
import { scanTargets } from '../typst/targets'
import { parseTypst } from '../typst/parser'
import { escapeMarkup } from '../typst/paste'
import { assetFileName, ASSETS_DIR, imageTypeOf, MAX_ASSET_BYTES } from './assets'
import { DEFAULT_BIBLIOGRAPHY, defaultManifest, parseManifest, serializeManifest } from './manifest'
import { DATE_PATTERN, titeleiImage, titeleiLines } from './manifest'
import type { Author, ItemSettings, Manifest, TiteleiFields } from './manifest'
import { addEntry, moveEntry, patchItem, relinkEntry, removeEntry, withOrder } from './operations'
import {
  basename,
  CONTENT_DIR,
  dirname,
  isSafeRelativePath,
  isSameOrBelow,
  EXCERPTS,
  EXCERPT_PICTURES_DIR,
  EXCERPTS_DIR,
  isExcerpt,
  isExcerptPicture,
  isMaterial,
  isSheetFile,
  join,
  MANIFEST_FILE,
  MATERIAL,
  MATERIAL_DIR,
  nameKey,
  newSheetName,
  projectFile,
  SHEET_EXT,
  isTitelei,
  slotOf,
  slotPath,
  TITELEI_DIR,
  TITELEI_SLOTS,
  treePathOf,
  validateName,
} from './paths'
import type { TiteleiSlot } from './paths'
import type { DiskDir, GroupNode, SheetNode, SheetStats, Warning } from './tree'
import { exportOrder, findNode, NO_STATS, outsideGroups, reconcile } from './tree'
import { parseCslJson } from '../bib/cslJson'
import { entryOf, readWorks } from '../bib/library'
import { bibTextOf, formatOfPath } from '../bib/sources'
import type { BibSource } from '../bib/sources'
import type { BibEntry, BibLibrary, BibProblem } from '../bib/bibtex'
import { listOfFile, listsOfWorks } from '../bib/lists'
import type { WorkList } from '../bib/lists'
import type { FootnoteRestart } from '../typst/footnotes'
import { withWord } from '../proof/issues'
import { contentHash } from './contentHash'
import { compileSearch } from '../search/search'
import type { SearchOptions } from '../search/search'
import { inlineSearch, needsLimit, SLOW, SUPERSEDED } from '../search/job'
import type { SearchEngine } from '../search/job'
import type { SheetHits } from '../search/sheets'
import { ABSTRACT_SHEET, fillPlaceholders, formulaText, imageText } from '../import/convert'
import { NO_SHEET } from '../import/problems'
import type { ConvertedDocument } from '../import/convert'
import type { ImportProblem } from '../import/problems'
import { mergeWorks } from '../import/works'
import type { CslItem } from '../bib/csl'

export type OpErrorCode =
  | 'not_a_project'
  | 'already_a_project'
  | 'manifest_invalid'
  | 'manifest_version'
  | 'invalid_name'
  | 'invalid_path'
  | 'invalid_move'
  | 'exists'
  | 'not_found'
  | 'not_an_image'
  | 'too_large'
  | 'not_a_bibliography'
  | 'not_a_citation_style'
  | 'dependent_citation_style'
  | 'conflict'
  | 'io'

export interface OpError {
  code: OpErrorCode
  message: string
  /** What went wrong, for the log: a file error's message names the path, which the page is not told. */
  cause?: unknown
}

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: OpError }

/** An imported document and what the main process made of its formulas, pictures and works. */
export interface ImportInput {
  document: ConvertedDocument
  /** The group's name: the document's title, or its file's name. */
  name: string
  /** Each formula as Typst, or null where Pandoc could not read it. */
  formulas: readonly (string | null)[]
  /** Each picture's file, or null where none was found (the main process says why). */
  images: readonly ({ name: string; bytes: Uint8Array } | null)[]
  /**
   * The literature files the document names, as the project keeps them (relative inside the
   * project, absolute outside), each with the keys it holds.
   */
  libraries: readonly { path: string; keys: readonly string[] }[]
  /** The works the document holds itself (Markdown's `references`, Word's citation fields). */
  works: readonly CslItem[]
  /** What the main process found that did not come over (a picture that is missing). */
  problems: readonly ImportProblem[]
}

export interface ImportWritten {
  group: string
  sheets: string[]
  /** The Titelei's abstract, when the import wrote it. */
  abstract: string | null
  problems: ImportProblem[]
}

const ok = <T>(value: T): Outcome<T> => ({ ok: true, value })
const fail = (code: OpErrorCode, message: string): Outcome<never> => ({
  ok: false,
  error: { code, message },
})

/** A file that could not be read or written: its reason for the page, the whole cause for the log. */
const ioFail = (cause: unknown): Outcome<never> => ({
  ok: false,
  error: { code: 'io', message: fileReason(cause) ?? UNKNOWN_FILE_REASON, cause },
})

export interface ProjectSnapshot {
  /** Increases with every change, so a late snapshot can be told from a newer one. */
  revision: number
  title: string
  language: string
  citationStyle: string
  goalWords: number | null
  /** How footnotes are numbered across the project. */
  footnoteRestart: FootnoteRestart
  /** Changes whenever a literature file does, so the editor knows to read the works again. */
  bibliographyStamp: string
  /** The literature files in the order they are read, with what each holds. */
  bibliographyFiles: BibliographyFile[]
  /** Quotation marks around block quotes, from the project language like all quotation marks. */
  quoteBlockMarks: boolean
  quoteStyle: QuoteStyle
  /** Whether versions of the project are taken automatically. */
  historyEnabled: boolean
  /** Spelling and grammar settings. `language` is '' while the project language decides. */
  proofing: {
    language: string
    level: 'default' | 'picky'
    disabledRules: string[]
    disabledCategories: string[]
  }
  titelei: TiteleiSnapshot
  /** The excerpts, in no order that says anything. */
  excerpts: ExcerptSnapshot[]
  tree: GroupNode
  warnings: Warning[]
  /** The words of the sheets in the export: what the project's goal is measured against. */
  totalWords: number
  totalSheets: number
}

/** A literature file of the project, as last read. */
export interface BibliographyFile {
  /** As stored: relative to the project, or absolute for a file outside it. */
  path: string
  /** The works it holds. */
  works: number
  /**
   * How many of them have a key that a file before it in the same kind of list has too: those are
   * not used. A work that a file of the literature and a file of a list both hold is no such work:
   * that is how a work is put into a list (`bib/lists.ts`).
   */
  shadowed: number
  /** The file is not there, or cannot be read. */
  missing: boolean
  /** The list its works go into; absent for the literature. */
  list?: WorkList
}

/** An export, and the citations in it that the bibliography has no work for. */
export type PreparedExport = BuildOutput & {
  unknownCitations: { sheet: string; line: number; key: string }[]
  /**
   * Passages that print nothing: the work's short form is only the mark for the place, and the
   * citation names no place.
   */
  emptyPassages: { sheet: string; line: number; key: string }[]
  /** Figures whose image is not chosen yet: they print as an empty frame. */
  emptyImages: { sheet: string; line: number }[]
  /** Comments that are opened and not closed: what stands after one is not printed. */
  openComments: { sheet: string; line: number }[]
  /** The title page is printed, and no author is named for it. */
  noAuthors: boolean
  /** Works are in lists of sources, and the style numbers its works: they are in one list. */
  oneListByNumber: boolean
}

/** The texts and settings an export through Pandoc is made from. */
export interface PandocSources {
  title: string
  language: string
  sheets: BuildInput['sheets']
  titelei: TiteleiInput
  works: Map<string, BibEntry>
  /** The text of a bibliography file with only the cited works, or null for none. */
  bibliography: string | null
  /** The citations as the app formatted them, when a citation style was given. */
  cited: DocumentCitations | null
  blockQuoteMarks: boolean
  quoteStyle: QuoteStyle
}

/** An excerpt in the list of them. */
export interface ExcerptSnapshot {
  path: string
  /** The citation key of the work it is of; null when the file does not say it. */
  work: string | null
  /** The passages in it, and the words the writer wrote between them. */
  passages: number
  words: number
  /** Another number when its text is another. */
  stamp: number
}

/** The Titelei: the title page fields, and the sheet of each slot (null while the slot is empty). */
export interface TiteleiSnapshot extends TiteleiFields {
  slots: Record<TiteleiSlot, SheetNode | null>
}

/** What `setTitelei` may change. */
export type TiteleiPatch = Partial<TiteleiFields>

const MAX_AUTHORS = 30
const MAX_FIELD = 300

/**
 * A field of the title page as the page is given it: as long as the form takes one. The file may
 * hold a longer one (written by hand, by another program), which stays there and is printed.
 */
function shownLine(text: string): string {
  if (text.length <= MAX_FIELD) return text
  // Not cut between the two halves of a character outside the basic plane.
  return text
    .slice(0, MAX_FIELD)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd()
}

export interface RefreshResult {
  snapshot: ProjectSnapshot
  /** Sheets whose content on disk differs from what this session last read or wrote. */
  externallyChanged: string[]
}

/** An absolute path (a file outside the project), as opposed to one relative to the project. */
export const isExternalPath = (path: string): boolean =>
  path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)

/** Where the text of a file that a save overwrote went: into the system trash, or, when the trash
 * could not take it, next to the sheet. `name` is the copy's file name. */
export interface KeptCopy {
  name: string
  trashed: boolean
}

/** How a save of a sheet checks the file on disk first. */
export interface WriteOptions {
  /**
   * The `contentHash` of the text the new content was made from. When the file on disk is no longer
   * that text (another program changed it), the save is refused with `conflict`. Without it the
   * file is written as it is.
   */
  base?: number
  /** Writes even when the file changed: its text on disk is kept first as a copy in the trash. */
  overwrite?: boolean
}

/** `2026-11-13 15-40-07`: a moment in a form a file name can hold on every system. */
function fileStamp(date: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ` +
    `${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}`
  )
}

/**
 * The authors as the form sent them, each with what the project file holds of it beyond name and
 * affiliation (`extra`, which the form never sees): the author of that name before, or else, while
 * the list is as long as it was, the author at that place (a name that was corrected).
 */
function withExtrasOf(before: readonly Author[], authors: readonly Author[]): Author[] {
  const left = before.map((author, index) => ({ author, index }))
  const take = (found: number): Author['extra'] =>
    found < 0 ? undefined : left.splice(found, 1)[0]!.author.extra
  const byName = authors.map((author) => take(left.findIndex((b) => b.author.name === author.name)))
  return authors.map((author, index) => {
    const extra =
      byName[index] ??
      (authors.length === before.length
        ? take(left.findIndex((b) => b.index === index))
        : undefined)
    return extra ? { ...author, extra } : author
  })
}

async function scanDir(fs: FileSystem, path: string): Promise<DiskDir> {
  const dir: DiskDir = { dirs: new Map(), files: [] }
  let entries
  try {
    entries = await fs.readDir(path)
  } catch {
    return dir
  }
  for (const entry of entries) {
    if (entry.kind === 'dir') dir.dirs.set(entry.name, await scanDir(fs, join(path, entry.name)))
    // A conflict copy of a sheet is a second text of that sheet, not a sheet (see `conflicts.ts`).
    else if (isSheetFile(entry.name) && conflictOrigin(entry.name) === null)
      dir.files.push(entry.name)
  }
  return dir
}

function listSheets(dir: DiskDir, folder = ''): string[] {
  const out = dir.files.map((name) => join(folder, name))
  for (const [name, sub] of dir.dirs) out.push(...listSheets(sub, join(folder, name)))
  return out
}

/** A stretch of a file: replaced in, or, where it is a source's words, left as it is. */
interface Piece {
  text: string
  locked: boolean
}

/** What a sheet that is no excerpt counts: with passages in it, once printed and once without them. */
function statsOfSheet(text: string): SheetStats {
  if (!mayHoldPassages(text)) return analyzeSheet(text)
  const tree = parseTypst(text)
  const held = readPassages(tree, text)
  if (held.passages.length + held.out.length === 0) return analyzeSheet(text)
  return {
    ...analyzeSheet(printedText(text, held)),
    passages: passagesIn(tree, text, held),
    own: analyzeSheet(ownText(text, held)),
  }
}

function piecesOf(path: string, text: string): Piece[] {
  if (!mayHoldPassages(text)) return [{ text, locked: false }]
  const read = isExcerpt(path) ? readExcerpt : readPassages
  const pieces: Piece[] = []
  let at = 0
  for (const lock of lockedParts(read(parseTypst(text), text))) {
    pieces.push({ text: text.slice(at, lock.from), locked: false })
    pieces.push({ text: text.slice(lock.from, lock.to), locked: true })
    at = lock.to
  }
  return [...pieces, { text: text.slice(at), locked: false }]
}

/** The pictures of excerpts that a text names, by their files. */
const excerptPicturesIn = (text: string): Set<string> =>
  new Set([...text.matchAll(/"\/?(excerpts\/pictures\/[^"\\/]+)"/g)].map((match) => match[1]!))

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i])

export class ProjectSession {
  private disk: DiskDir = { dirs: new Map(), files: [] }
  /** The slots of the Titelei that have a sheet on disk. */
  private slotFiles = new Set<TiteleiSlot>()
  /** The excerpts on disk, by their tree paths, with what the list of them says. */
  private excerpts = new Map<string, Omit<ExcerptSnapshot, 'path' | 'words' | 'stamp'>>()
  private stats = new Map<string, SheetStats>()
  private hashes = new Map<string, number>()
  /** Counts the changes of `stats`, which is changed in place: the tree is built from it. */
  private statsVersion = 0
  /** The tree as it was last built, and what it was built from (see `reconciled`). */
  private built: {
    manifest: Manifest
    disk: DiskDir
    stats: number
    tree: ReturnType<typeof reconcile>
  } | null = null
  /** The literature files as last read: a stamp of their paths and texts, and what they hold. */
  private bibliography = {
    stamp: null as string | null,
    library: { entries: [], problems: [] } as BibLibrary,
    files: [] as BibliographyFile[],
  }
  private revision = 0
  private queue: Promise<unknown> = Promise.resolve()
  /** Set while project.toml on disk cannot be read. Nothing is written until it is fixed. */
  private manifestProblem: { problem: 'unreadable' | 'version'; detail: string } | null = null
  private manifestWarnings: string[] = []
  /** Who searches by regular expression: under a time limit, where one was given. */
  private limitedSearch: SearchEngine = inlineSearch

  private constructor(
    private readonly fs: FileSystem,
    private manifest: Manifest,
  ) {}

  /** Creates the folder skeleton of a new project in an empty location. */
  static async create(
    fs: FileSystem,
    title: string,
    language = 'de',
  ): Promise<Outcome<ProjectSession>> {
    try {
      if (await fs.exists(MANIFEST_FILE))
        return fail('already_a_project', 'This folder already contains a project')
      const manifest = defaultManifest(title, language)
      await fs.mkdir(CONTENT_DIR)
      await fs.mkdir('assets')
      // An empty literature file: a list without works, where the file is CSL data.
      for (const library of manifest.project.bibliography)
        if (!(await fs.exists(library)))
          await fs.writeFileAtomic(library, formatOfPath(library) === 'csl-json' ? '[]\n' : '')
      if (!(await fs.exists(manifest.proofing.dictionary)))
        await fs.writeFileAtomic(manifest.proofing.dictionary, '')
      await fs.writeFileAtomic(MANIFEST_FILE, serializeManifest(manifest))
      const session = new ProjectSession(fs, manifest)
      await session.rescan(null)
      return ok(session)
    } catch (cause) {
      return ioFail(cause)
    }
  }

  static async open(fs: FileSystem): Promise<Outcome<ProjectSession>> {
    let text: string
    try {
      if (!(await fs.exists(MANIFEST_FILE)))
        return fail('not_a_project', 'No project.toml in this folder')
      text = await fs.readFile(MANIFEST_FILE)
    } catch (cause) {
      return ioFail(cause)
    }
    const parsed = parseManifest(text)
    if (!parsed.ok)
      return parsed.error.code === 'invalid_toml'
        ? fail('manifest_invalid', parsed.error.message)
        : // A project file of a later version: the message is the version alone.
          fail('manifest_version', String(parsed.error.version))
    const session = new ProjectSession(fs, parsed.value.manifest)
    session.manifestWarnings = parsed.value.warnings
    await session.rescan(null)
    await session.moveExcludedFoldersToMaterial()
    return ok(session)
  }

  // --- reading ------------------------------------------------------------------------------

  snapshot(): ProjectSnapshot {
    const { root, warnings } = this.reconciled()
    const all: Warning[] = [
      ...warnings,
      ...this.manifestWarnings.map((key): Warning => ({
        kind: 'manifest',
        problem: 'ignored',
        detail: key,
      })),
    ]
    if (this.manifestProblem) all.push({ kind: 'manifest', ...this.manifestProblem })
    return {
      revision: this.revision,
      title: this.manifest.project.title,
      language: this.manifest.project.language,
      citationStyle: this.manifest.project.citationStyle,
      goalWords: this.manifest.goals.words ?? null,
      footnoteRestart: this.manifest.footnotes.restart,
      bibliographyStamp: this.bibliography.stamp ?? '',
      bibliographyFiles: this.bibliography.files,
      quoteBlockMarks: this.manifest.quotes.blockMarks,
      quoteStyle: this.manifest.quotes.style,
      historyEnabled: this.manifest.history.enabled,
      proofing: {
        language: this.manifest.proofing.language ?? '',
        level: this.manifest.proofing.level === 'picky' ? 'picky' : 'default',
        disabledRules: this.manifest.proofing.disabledRules,
        disabledCategories: this.manifest.proofing.disabledCategories,
      },
      titelei: this.titeleiSnapshot(),
      excerpts: [...this.excerpts].map(([path, known]) => ({
        path,
        ...known,
        words: this.stats.get(path)?.words ?? 0,
        stamp: this.hashes.get(path) ?? 0,
      })),
      tree: root,
      warnings: all,
      totalWords: exportOrder(root).reduce((sum, sheet) => sum + sheet.words, 0),
      totalSheets: root.sheetCount,
    }
  }

  private titeleiSnapshot(): TiteleiSnapshot {
    const slots = {} as TiteleiSnapshot['slots']
    for (const slot of TITELEI_SLOTS) {
      const path = slotPath(slot)
      const settings = own(this.manifest.items, path) ?? {}
      slots[slot] = this.slotFiles.has(slot)
        ? {
            kind: 'sheet',
            path,
            name: slot,
            status: settings.status ?? 'draft',
            goal: settings.goal ?? null,
            export: true,
            inExport: true,
            ...(this.stats.get(path) ?? NO_STATS),
          }
        : null
    }
    // What the file holds of an author beyond name and affiliation stays here: the form has no
    // field for it, and `setTitelei` gives it back to the author it belongs to.
    const authors = this.manifest.titelei.authors.map(({ name, affiliation }) => ({
      name: shownLine(name),
      affiliation: shownLine(affiliation),
    }))
    return { ...this.manifest.titelei, authors, slots }
  }

  /**
   * The tree of the project: the manifest merged with what is on disk. It is asked for by every
   * read and write of a sheet and several times by a change, so it is built once for a state and
   * kept until the manifest, the scan of the disk or a sheet's statistics are other ones.
   */
  private reconciled(): ReturnType<typeof reconcile> {
    const built = this.built
    if (
      built &&
      built.manifest === this.manifest &&
      built.disk === this.disk &&
      built.stats === this.statsVersion
    )
      return built.tree
    const tree = reconcile(this.manifest, this.disk, (path) => this.stats.get(path) ?? NO_STATS)
    this.built = { manifest: this.manifest, disk: this.disk, stats: this.statsVersion, tree }
    return tree
  }

  async readSheet(path: string): Promise<Outcome<string>> {
    return this.serial(async () => {
      const checked = this.checkSheetPath(path)
      if (checked) return checked
      try {
        const content = await this.fs.readFile(projectFile(path))
        this.remember(path, content)
        return ok(content)
      } catch (cause) {
        return ioFail(cause)
      }
    })
  }

  /** Reads several sheets at once, for the continuous view. Paths that are invalid, gone, or
   * unreadable are left out instead of failing the whole call. */
  async readSheets(
    paths: readonly string[],
  ): Promise<Outcome<{ path: string; content: string }[]>> {
    return this.serial(async () => {
      const out: { path: string; content: string }[] = []
      for (const path of paths) {
        if (this.checkSheetPath(path)) continue
        try {
          const content = await this.fs.readFile(projectFile(path))
          this.remember(path, content)
          out.push({ path, content })
        } catch {
          // the file vanished since the last scan; the next refresh shows it as missing
        }
      }
      return ok(out)
    })
  }

  // --- search across sheets -------------------------------------------------------------------

  /** Searches by regular expression are done by `engine` from now on (a worker with a time limit). */
  useSearch(engine: SearchEngine): void {
    this.limitedSearch = engine
  }

  /** A regular expression can run away, so it goes to the engine with the limit. */
  private searchEngine(options: SearchOptions): SearchEngine {
    return needsLimit(options) ? this.limitedSearch : inlineSearch
  }

  /**
   * What the sheets hold of a query, in the order asked: the sheets with a match, each with its
   * count and its first matches, of which `HITS_LISTED` are listed over all sheets. The files are
   * read as they are on disk now. Sheets that are invalid, gone or unreadable are left out. `slow`
   * says that the search was stopped at its time limit: nothing is known then.
   */
  async searchSheets(
    paths: readonly string[],
    options: SearchOptions,
  ): Promise<Outcome<{ sheets: SheetHits[]; invalid: boolean; slow: boolean }>> {
    // The files are read in the queue, as every read; the search itself is not: it can take its
    // whole time limit, and a save must not wait for it.
    const read = await this.serial(async () => {
      if (options.query === '' || compileSearch(options) === null) return null
      const sheets: { path: string; text: string }[] = []
      for (const path of paths) {
        if (this.checkSheetPath(path)) continue
        try {
          sheets.push({ path, text: await this.fs.readFile(projectFile(path)) })
        } catch {
          // gone since the last look at the disk
        }
      }
      return sheets
    })
    if (read === null) return ok({ sheets: [], invalid: options.query !== '', slow: false })
    try {
      const found = await this.searchEngine(options).run({ kind: 'sheets', sheets: read, options })
      if (found === SLOW) return ok({ sheets: [], invalid: false, slow: true })
      // Asked again meanwhile: whoever asked this is waiting for the newer answer, not this one.
      if (found === SUPERSEDED) return ok({ sheets: [], invalid: false, slow: false })
      return ok({ sheets: found, invalid: false, slow: false })
    } catch (cause) {
      return ioFail(cause)
    }
  }

  /**
   * Replaces every match in the sheets, each file written atomically. The caller has kept the
   * state before (a version) and tells the window afterwards: the session does not take the new
   * texts for known, so the next look at the disk finds them as changes. A sheet that cannot be
   * read or written is named in `failed`, and the others are still done. With `slow` the search
   * was stopped at its time limit, and nothing was written.
   */
  async replaceInSheets(
    paths: readonly string[],
    options: SearchOptions,
    replacement: string,
    wordsOnly = false,
  ): Promise<
    Outcome<{
      replaced: { path: string; file: string; count: number }[]
      failed: string[]
      slow: boolean
      /** Matches left as they are, in what is not a sheet's words (with `wordsOnly`). */
      skipped: number
    }>
  > {
    return this.serial(async () => {
      const replaced: { path: string; file: string; count: number }[] = []
      const failed: string[] = []
      if (compileSearch(options) === null) return ok({ replaced, failed, slow: false, skipped: 0 })
      // A sheet is replaced in as one text. Where it holds passages of a work only what the writer
      // wrote is: that is in pieces of its own, and what a passage holds is only counted.
      const sheets: { path: string; file: string; before: string; pieces: Piece[] }[] = []
      for (const path of new Set(paths)) {
        if (this.checkSheetPath(path)) continue
        const file = projectFile(path)
        try {
          const before = await this.fs.readFile(file)
          const pieces = piecesOf(path, before)
          sheets.push({ path, file, before, pieces })
        } catch {
          failed.push(path)
        }
      }
      // All texts are worked out before the first is written: a search that is stopped at its
      // limit has changed no file. The queue is held meanwhile, so no save comes between the
      // reading and the writing.
      let texts:
        { text: string; count: number; skipped: number }[] | typeof SLOW | typeof SUPERSEDED
      try {
        texts = await this.searchEngine(options).run({
          kind: 'replace',
          texts: sheets.flatMap((sheet) => sheet.pieces.map((piece) => piece.text)),
          options,
          replacement,
          wordsOnly,
        })
      } catch (cause) {
        return ioFail(cause)
      }
      if (texts === SUPERSEDED) return fail('io', 'The search was stopped')
      if (texts === SLOW) return ok({ replaced, failed: [], slow: true, skipped: 0 })
      let skipped = 0
      let at = 0
      for (const { path, file, before, pieces } of sheets) {
        let text = ''
        let count = 0
        for (const piece of pieces) {
          const after = texts[at++]
          skipped += (after?.skipped ?? 0) + (piece.locked ? (after?.count ?? 0) : 0)
          text += piece.locked ? piece.text : (after?.text ?? piece.text)
          if (!piece.locked) count += after?.count ?? 0
        }
        if (count === 0 || text === before) continue
        try {
          await this.fs.writeFileAtomic(file, text)
          replaced.push({ path, file, count })
        } catch {
          failed.push(path)
        }
      }
      if (replaced.length > 0) this.revision += 1
      return ok({ replaced, failed, slow: false, skipped })
    })
  }

  /**
   * Writes the quotes of an earlier version (`#quote[…]` in the text) as quotation marks in every
   * sheet, where they print the same (`quoteMigration.ts`). All texts are worked out first; then,
   * when one changes, `before` is asked once (the version that is the way back) and nothing is
   * written when it says no. A sheet that cannot be read or written is left as it is.
   */
  async convertOldQuotes(before: () => Promise<boolean>): Promise<
    Outcome<{
      converted: { path: string; file: string; count: number }[]
      kept: number
      failed: string[]
      refused: boolean
    }>
  > {
    return this.serial(async () => {
      const converted: { path: string; file: string; count: number }[] = []
      const failed: string[] = []
      const changes: { path: string; file: string; text: string; count: number }[] = []
      let kept = 0
      const sheets = [...listSheets(this.disk), ...[...this.slotFiles].map(slotPath)]
      for (const path of sheets) {
        const file = projectFile(path)
        let text: string
        try {
          text = await this.fs.readFile(file)
        } catch {
          continue
        }
        const done = convertOldQuotes(text, { blockMarks: this.manifest.quotes.blockMarks })
        kept += done.kept
        if (done.converted > 0) changes.push({ path, file, text: done.text, count: done.converted })
      }
      if (changes.length === 0) return ok({ converted, kept, failed, refused: false })
      if (!(await before())) return ok({ converted, kept, failed, refused: true })
      for (const { path, file, text, count } of changes) {
        try {
          await this.fs.writeFileAtomic(file, text)
          this.remember(path, text)
          converted.push({ path, file, count })
        } catch {
          failed.push(path)
        }
      }
      if (converted.length > 0) this.revision += 1
      return ok({ converted, kept, failed, refused: false })
    })
  }

  // --- writing sheet content ------------------------------------------------------------------

  /**
   * Writes a sheet. With `base` the file on disk is read first: when another program changed it
   * since the text was read, the save is refused (`conflict`), or with `overwrite` its text on disk
   * is kept as a copy in the system trash before the new one is written. Nothing is ever lost
   * without a copy.
   */
  async writeSheet(
    path: string,
    content: string,
    options: WriteOptions = {},
  ): Promise<Outcome<SheetStats & { kept: KeptCopy | null }>> {
    return this.serial(async () => {
      const checked = this.checkSheetPath(path)
      if (checked) return checked
      const file = projectFile(path)
      let kept: KeptCopy | null = null
      try {
        if (options.base !== undefined) {
          const disk = await this.fs.readFile(file).catch(() => null)
          if (disk !== null && disk !== content && contentHash(disk) !== options.base) {
            if (!options.overwrite) return fail('conflict', path)
            kept = await this.keepAside(file, disk)
          }
        }
        await this.fs.writeFileAtomic(file, content)
      } catch (cause) {
        return ioFail(cause)
      }
      const stats = this.remember(path, content)
      this.revision += 1
      return ok({ ...stats, kept })
    })
  }

  /**
   * Keeps the text of a file that is about to be overwritten: as a copy next to it, named after it
   * and the moment (`s-k4x9tm 2026-11-13 15-40-07.typ`), which then goes to the system trash. If the
   * trash cannot take it, the copy stays in the folder, where the writer sees it as a sheet.
   */
  private async keepAside(file: string, text: string): Promise<KeptCopy> {
    const folder = dirname(file)
    const stem = basename(file).slice(0, -SHEET_EXT.length)
    const stamp = fileStamp(new Date())
    let name = `${stem} ${stamp}${SHEET_EXT}`
    for (let n = 2; await this.fs.exists(join(folder, name)); n += 1)
      name = `${stem} ${stamp} ${n}${SHEET_EXT}`
    const copy = join(folder, name)
    await this.fs.writeFileAtomic(copy, text)
    try {
      await this.fs.trash(copy)
      return { name, trashed: true }
    } catch {
      return { name, trashed: false }
    }
  }

  // --- images ---------------------------------------------------------------------------------

  /**
   * Adds an image to `assets/` and returns its path, relative to the project. The type is checked
   * from the bytes. The name is made safe and never reuses an existing file.
   */
  addAsset(suggestedName: string, bytes: Uint8Array): Promise<Outcome<{ path: string }>> {
    return this.addImage(ASSETS_DIR, suggestedName, bytes)
  }

  /**
   * Adds a picture from Zotero: to `assets/` for the text, or a small one to the pictures of the
   * excerpts. One that is there with the same bytes is used again.
   */
  addPicture(
    place: 'text' | 'excerpt',
    name: string,
    bytes: Uint8Array,
  ): Promise<Outcome<{ path: string }>> {
    return this.addImage(place === 'text' ? ASSETS_DIR : EXCERPT_PICTURES_DIR, name, bytes, true)
  }

  /** The bytes of a picture of an excerpt; null when it is not there. */
  excerptPicture(path: string): Promise<Uint8Array | null> {
    if (!isExcerptPicture(path)) return Promise.resolve(null)
    return this.fs.readBytes(path).catch(() => null)
  }

  private addImage(
    dir: string,
    suggestedName: string,
    bytes: Uint8Array,
    again = false,
  ): Promise<Outcome<{ path: string }>> {
    return this.serial(async () => {
      if (bytes.length > MAX_ASSET_BYTES) return fail('too_large', `${bytes.length} bytes`)
      const type = imageTypeOf(bytes)
      if (!type) return fail('not_an_image', suggestedName)
      try {
        let taken: string[] = []
        try {
          taken = (await this.fs.readDir(dir)).map((entry) => entry.name)
        } catch {
          // no such folder yet: it is created with the first image
        }
        if (again) {
          const stem = assetFileName(suggestedName, type, []).replace(/\.[^.]*$/, '')
          for (const name of taken) {
            if (!name.startsWith(stem) || !/^(?:-\d+)?\.[^.]*$/.test(name.slice(stem.length)))
              continue
            const there = await this.fs.readBytes(join(dir, name)).catch(() => null)
            if (there && sameBytes(there, bytes)) return ok({ path: join(dir, name) })
          }
        }
        const path = join(dir, assetFileName(suggestedName, type, taken))
        await this.fs.writeBytesAtomic(path, bytes)
        return ok({ path })
      } catch (cause) {
        return ioFail(cause)
      }
    })
  }

  // --- citation styles of the project's own ---------------------------------------------------

  /** The CSL files in the project's folder `styles/`, each by its path there and its own title. */
  async citationStyles(): Promise<{ id: string; label: string }[]> {
    // No such folder: the project has no styles of its own.
    const names = await this.fs.readDir(STYLES_DIR).then(
      (entries) => entries.map((entry) => entry.name),
      () => [] as string[],
    )
    const styles: { id: string; label: string }[] = []
    for (const name of names.sort((a, b) => a.localeCompare(b))) {
      const id = styleFileOf(`${STYLES_DIR}/${name}`)
      const text = id === null ? null : await this.citationStyleText(id)
      const checked = text === null ? null : checkCslStyle(text)
      if (id !== null && checked?.ok) styles.push({ id, label: checked.title || name })
    }
    return styles
  }

  /** The text of a style of the project's own; null when it is not there or no such style. */
  async citationStyleText(id: string): Promise<string | null> {
    const path = styleFileOf(id)
    if (path === null) return null
    try {
      return await this.fs.readFile(path)
    } catch {
      return null
    }
  }

  /**
   * Takes a CSL file into the project (a copy in `styles/`, so the project is whole wherever it
   * is opened). A style the project has already, word for word, is not copied again.
   */
  async addCitationStyle(
    suggestedName: string,
    text: string,
  ): Promise<Outcome<{ id: string; label: string }>> {
    return this.serial(async () => {
      if (text.length > MAX_STYLE_BYTES) return fail('too_large', `${text.length} characters`)
      const checked = checkCslStyle(text)
      if (!checked.ok)
        return checked.problem === 'dependent'
          ? fail('dependent_citation_style', suggestedName)
          : fail('not_a_citation_style', suggestedName)
      try {
        let taken: string[] = []
        try {
          taken = (await this.fs.readDir(STYLES_DIR)).map((entry) => entry.name)
        } catch {
          // no styles folder yet: it is created with the first style
        }
        for (const name of taken) {
          const id = `${STYLES_DIR}/${name}`
          if ((await this.citationStyleText(id)) === text)
            return ok({ id, label: checked.title || name })
        }
        const file = styleFileName(suggestedName, taken)
        await this.fs.writeFileAtomic(`${STYLES_DIR}/${file}`, text)
        return ok({ id: `${STYLES_DIR}/${file}`, label: checked.title || file })
      } catch (cause) {
        return ioFail(cause)
      }
    })
  }

  // --- structure ----------------------------------------------------------------------------

  /**
   * Creates an empty sheet. Without a `name` it gets a generated one, `s-` and six letters or
   * digits. It is the last item of its folder, or, with `after` (an item of the same folder), the
   * one right behind that.
   */
  async createSheet(
    parent: string,
    name?: string,
    after?: string,
  ): Promise<Outcome<{ path: string }>> {
    return this.mutate(async () => {
      if (parent === MATERIAL) return fail('invalid_move', 'The material holds folders only')
      const chosen = name ?? (await this.generatedName(parent))
      const bad = await this.checkNewName(parent, chosen)
      if (bad) return bad
      const file = `${chosen}${SHEET_EXT}`
      const path = join(parent, file)
      await this.fs.writeFileAtomic(projectFile(path), '')
      this.remember(path, '')
      const ordered = this.withEffectiveOrder()
      const before =
        after !== undefined && dirname(after) === parent
          ? (own(ordered.order, parent) ?? []).indexOf(basename(after))
          : -1
      this.manifest = addEntry(ordered, parent, file, before < 0 ? undefined : before + 1)
      return ok({ path })
    })
  }

  /** Creates the empty sheet of a slot of the Titelei. A slot holds one sheet. */
  async createSlotSheet(slot: TiteleiSlot): Promise<Outcome<{ path: string }>> {
    return this.mutate(async () => {
      if (!TITELEI_SLOTS.includes(slot)) return fail('invalid_path', slot)
      if (this.slotFiles.has(slot)) return fail('exists', slotPath(slot))
      const path = slotPath(slot)
      await this.fs.mkdir(TITELEI_DIR)
      await this.fs.writeFileAtomic(projectFile(path), '')
      this.remember(path, '')
      this.slotFiles.add(slot)
      return ok({ path })
    })
  }

  /**
   * Creates the excerpt of a work with its text (`core/excerpts/write.ts`). A work has one: when it
   * is there already, it is named and nothing is written.
   */
  async createExcerpt(work: string, text: string): Promise<Outcome<{ path: string }>> {
    return this.mutate(async () => {
      const there = this.excerptOf(work)
      if (there !== null) return ok({ path: there })
      const listing = await this.fs.readDir(EXCERPTS_DIR).catch(() => [])
      const taken = new Set(listing.map((entry) => nameKey(entry.name.replace(/\.typ$/i, ''))))
      const path = join(EXCERPTS, `${excerptName(work, taken)}${SHEET_EXT}`)
      await this.fs.mkdir(EXCERPTS_DIR)
      await this.fs.writeFileAtomic(projectFile(path), text)
      this.remember(path, text)
      return ok({ path })
    })
  }

  /** Creates a scrapsheet that begins with its name as a heading. */
  async createScrapsheet(parent: string, title: string): Promise<Outcome<{ path: string }>> {
    const name = title.replace(/\s+/g, ' ').trim()
    if (name === '') return fail('invalid_name', title)
    return this.mutate(async () => {
      if (parent === MATERIAL || (parent !== '' && this.nodeOnDisk(parent) !== 'group'))
        return fail('not_found', parent)
      const file = `${await this.generatedName(parent)}${SHEET_EXT}`
      const path = join(parent, file)
      const text = `= ${escapeMarkup(name, false)}\n`
      await this.fs.writeFileAtomic(projectFile(path), text)
      this.remember(path, text)
      const listed = addEntry(this.withEffectiveOrder(), parent, file)
      this.manifest = patchItem(listed, path, { export: false })
      return ok({ path })
    })
  }

  /**
   * Sorts a passage of an excerpt into a sheet (`excerpts/sheet.ts`). `section`: a heading it has,
   * a new one, or none. `source` is refused when it is anything but a passage. The caller tells the
   * window of the change, as after `replaceInSheets`.
   */
  async sortPassage(
    path: string,
    source: string,
    section: SortSection,
  ): Promise<Outcome<{ file: string; at: number }>> {
    return this.serial(async () => {
      if (isExcerpt(path)) return fail('invalid_path', path)
      const bad = this.checkSheetPath(path)
      if (bad) return bad
      try {
        const file = projectFile(path)
        const before = await this.fs.readFile(file)
        const sorted = sortIn(before, source, section)
        if (!sorted) return fail('not_found', path)
        if (sorted.text !== before) await this.fs.writeFileAtomic(file, sorted.text)
        this.revision += 1
        return ok({ file, at: sorted.at })
      } catch (cause) {
        return ioFail(cause)
      }
    })
  }

  /** The excerpt of a work, or null while it has none. */
  excerptOf(work: string): string | null {
    return [...this.excerpts].find(([, excerpt]) => excerpt.work === work)?.[0] ?? null
  }

  /** Changes the title page fields. Text is one line of up to 300 characters; a date is a day or empty. */
  async setTitelei(patch: TiteleiPatch): Promise<Outcome<null>> {
    return this.mutate(async () => {
      const line = (value: string): string | null => {
        const text = value.replace(/[\r\n]+/g, ' ').trim()
        return text.length > MAX_FIELD || [...text].some((c) => c.charCodeAt(0) < 32) ? null : text
      }
      const next: TiteleiFields = { ...this.manifest.titelei }
      if (patch.subtitle !== undefined) {
        const value = line(patch.subtitle)
        if (value === null) return fail('invalid_name', 'subtitle')
        next.subtitle = value
      }
      if (patch.version !== undefined) {
        const value = line(patch.version)
        if (value === null) return fail('invalid_name', 'version')
        next.version = value
      }
      if (patch.date !== undefined) {
        if (patch.date !== '' && !DATE_PATTERN.test(patch.date)) return fail('invalid_name', 'date')
        next.date = patch.date
      }
      for (const key of ['head', 'foot'] as const) {
        if (patch[key] === undefined) continue
        const value = titeleiLines(patch[key])
        if (value === null) return fail('invalid_name', key)
        next[key] = value
      }
      if (patch.image !== undefined) {
        const value = titeleiImage(patch.image)
        if (value === null) return fail('invalid_name', 'image')
        next.image = value
      }
      if (patch.authors !== undefined) {
        if (patch.authors.length > MAX_AUTHORS) return fail('invalid_name', 'authors')
        // A field longer than the form takes comes back as the page was given it: the file keeps it whole.
        const whole = (value: string, field: 'name' | 'affiliation'): string | null => {
          const text = line(value)
          if (text === null) return null
          return (
            this.manifest.titelei.authors
              .map((before) => before[field])
              .find((before) => before.length > MAX_FIELD && shownLine(before) === text) ?? text
          )
        }
        const authors: Author[] = []
        for (const author of patch.authors) {
          const name = whole(author.name, 'name')
          const affiliation = whole(author.affiliation, 'affiliation')
          if (name === null || affiliation === null) return fail('invalid_name', 'authors')
          authors.push({ name, affiliation })
        }
        next.authors = withExtrasOf(this.manifest.titelei.authors, authors)
      }
      this.manifest = { ...this.manifest, titelei: next }
      return ok(null)
    })
  }

  async createGroup(parent: string, name: string): Promise<Outcome<{ path: string }>> {
    return this.mutate(async () => {
      const bad = await this.checkNewName(parent, name)
      if (bad) return bad
      const path = join(parent, name)
      await this.fs.mkdir(projectFile(path))
      this.manifest = addEntry(this.withEffectiveOrder(), parent, name)
      return ok({ path })
    })
  }

  /** Every label the project's sheets give a target, so an import makes new ones that are free. */
  targetLabels(): Set<string> {
    const labels = new Set<string>()
    for (const [path, stats] of this.stats)
      for (const [, label] of isExcerpt(path) ? [] : stats.targets)
        if (label !== '') labels.add(label)
    return labels
  }

  /**
   * Brings an imported document into the project (`import/convert.ts`): its sheets as a new group at
   * the end, its pictures into `assets/` under names no file has there, the literature files it
   * names into the project's list of them, the works it holds itself into the first literature file
   * in the project (one is made when there is none), its abstract into the Titelei's slot when that
   * is empty, and its subtitle, authors and date into the Titelei's fields that are empty. The sheets are written into a hidden folder first and renamed into place; what
   * was written goes to the trash when something fails.
   */
  async importDocument(input: ImportInput): Promise<Outcome<ImportWritten>> {
    return this.mutate(async () => {
      const { document } = input
      const problems: ImportProblem[] = [...document.problems, ...input.problems]
      const written: string[] = []
      const hidden = `.ezetta-import-${newSheetName(() => false).slice(2)}`
      try {
        // The pictures, each under a name no file in `assets/` has.
        const taken = await this.fs
          .readDir(ASSETS_DIR)
          .then((entries) => entries.map((entry) => entry.name))
          .catch(() => [] as string[])
        const paths: (string | null)[] = []
        for (const [index, file] of input.images.entries()) {
          const need = document.images[index]
          const type = file && file.bytes.length <= MAX_ASSET_BYTES ? imageTypeOf(file.bytes) : null
          if (!file || !need || !type) {
            if (file && need)
              problems.push({
                kind: 'image_type',
                sheet: need.sheet,
                line: need.line,
                detail: need.source,
              })
            paths.push(null)
            continue
          }
          const name = assetFileName(file.name, type, taken)
          taken.push(name)
          const path = join(ASSETS_DIR, name)
          await this.fs.writeBytesAtomic(path, file.bytes)
          written.push(path)
          paths.push(path)
        }
        for (const [index, need] of document.formulas.entries())
          if ((input.formulas[index] ?? null) === null)
            problems.push({ kind: 'formula', sheet: need.sheet, line: need.line, detail: need.tex })
        const fill = (text: string): string =>
          fillPlaceholders(
            text,
            (i) =>
              document.formulas[i]
                ? formulaText(document.formulas[i], input.formulas[i] ?? null)
                : '',
            (i) => (document.images[i] ? imageText(document.images[i], paths[i] ?? null) : ''),
          )

        // The abstract goes into the Titelei's slot when it has no sheet, else it leads the group.
        const sheets = document.sheets.map(fill)
        let abstract: string | null = null
        if (document.abstract !== null) {
          const text = fill(document.abstract)
          if (this.slotFiles.has('abstract')) {
            // It leads the group: what was said of a sheet is said of the one after it.
            sheets.unshift(text)
            for (const problem of problems) if (problem.sheet >= ABSTRACT_SHEET) problem.sheet += 1
          } else abstract = text
        }
        if (sheets.length === 0) sheets.push('')

        // The group, written whole in a hidden folder and then renamed into place.
        const group = await this.freeGroupName(input.name)
        await this.fs.mkdir(projectFile(hidden))
        written.push(projectFile(hidden))
        const names = new Set<string>()
        const files: string[] = []
        for (const text of sheets) {
          const name = newSheetName((candidate) => names.has(candidate))
          names.add(name)
          const file = `${name}${SHEET_EXT}`
          await this.fs.writeFileAtomic(projectFile(join(hidden, file)), text)
          files.push(file)
        }
        await this.fs.rename(projectFile(hidden), projectFile(group))
        written.pop()
        written.push(projectFile(group))
        let manifest = addEntry(this.withEffectiveOrder(), '', group)
        for (const file of files) manifest = addEntry(manifest, group, file)

        let abstractPath: string | null = null
        if (abstract !== null) {
          abstractPath = slotPath('abstract')
          await this.fs.mkdir(TITELEI_DIR)
          await this.fs.writeFileAtomic(projectFile(abstractPath), abstract)
          written.push(projectFile(abstractPath))
        }

        // The Titelei's fields that are empty.
        const { meta } = document
        const titelei = { ...manifest.titelei }
        if (titelei.subtitle === '' && meta.subtitle !== '') titelei.subtitle = meta.subtitle
        if (titelei.date === '' && meta.date !== '') titelei.date = meta.date
        if (titelei.authors.length === 0 && meta.authors.length > 0)
          titelei.authors = meta.authors.map((a) => ({ name: a.name, affiliation: a.affiliation }))
        manifest = { ...manifest, titelei }

        // The literature. The files the document names become literature files of the project,
        // read and watched where they are; the works the document holds itself (Markdown's
        // `references`, Word's citation fields) go into the first literature file in the project.
        // A key the project has keeps the project's work: its file comes first.
        const known = new Set(this.bibliography.library.entries.map((entry) => entry.key))
        const cited = new Set(document.keys)
        const keysTaken = new Set<string>()
        let literature = false
        for (const named of input.libraries) {
          if (manifest.project.bibliography.includes(named.path)) continue
          const allowed =
            /\.(bib|bibtex|json)$/i.test(named.path) &&
            (isExternalPath(named.path) || isSafeRelativePath(named.path))
          if (!allowed) {
            problems.push({ kind: 'bibliography', sheet: NO_SHEET, line: 0, detail: named.path })
            continue
          }
          manifest = {
            ...manifest,
            project: {
              ...manifest.project,
              bibliography: [...manifest.project.bibliography, named.path],
            },
          }
          literature = true
          for (const key of named.keys) if (known.has(key) && cited.has(key)) keysTaken.add(key)
        }
        if (input.works.length > 0) {
          const library =
            manifest.project.bibliography.find((path) => !isExternalPath(path)) ??
            DEFAULT_BIBLIOGRAPHY
          const format = formatOfPath(library) === 'csl-json' ? 'csl-json' : 'bibtex'
          const before = (await this.fs.exists(library)) ? await this.fs.readFile(library) : ''
          const merged = mergeWorks(before, format, input.works, known)
          if (merged === null)
            problems.push({ kind: 'bibliography', sheet: NO_SHEET, line: 0, detail: library })
          else {
            for (const key of merged.taken) keysTaken.add(key)
            if (merged.text !== null) {
              await this.fs.writeFileAtomic(library, merged.text)
              literature = true
            }
            if (!manifest.project.bibliography.includes(library)) {
              manifest = {
                ...manifest,
                project: {
                  ...manifest.project,
                  bibliography: [...manifest.project.bibliography, library],
                },
              }
              literature = true
            }
          }
        }
        for (const key of keysTaken)
          problems.push({ kind: 'key_taken', sheet: NO_SHEET, line: 0, detail: key })

        this.manifest = manifest
        files.forEach((file, i) => this.remember(join(group, file), sheets[i]!))
        if (abstractPath !== null && abstract !== null) {
          this.remember(abstractPath, abstract)
          this.slotFiles.add('abstract')
        }
        if (literature) await this.reloadBibliography()
        // What is cited and in no literature file, now that the document's files are read too.
        const found = new Set(this.bibliography.library.entries.map((entry) => entry.key))
        for (const key of cited)
          if (!found.has(key))
            problems.push({ kind: 'citation', sheet: NO_SHEET, line: 0, detail: key })
        return ok({
          group,
          sheets: files.map((file) => join(group, file)),
          abstract: abstractPath,
          problems,
        })
      } catch (cause) {
        for (const path of written.reverse()) await this.fs.trash(path).catch(() => undefined)
        throw cause
      }
    })
  }

  /** A name for a new group at the top: the wanted one made safe, with a number when it is taken. */
  private async freeGroupName(wanted: string): Promise<string> {
    const base =
      wanted
        .replace(/[\\/:*?"<>|]/g, '-')
        .split('')
        .filter((c) => c.charCodeAt(0) >= 32)
        .join('')
        .replace(/\s+/g, ' ')
        .replace(/^[.\s]+|[.\s]+$/g, '')
        .slice(0, 80)
        .trim() || 'Import'
    const safe = validateName(base) === null ? base : 'Import'
    for (let n = 1; ; n += 1) {
      const name = n === 1 ? safe : `${safe} (${n})`
      if (!(await this.nameTaken('', name)) && !(await this.nameTaken('', `${name}${SHEET_EXT}`)))
        return name
    }
  }

  /** Renames a group or sheet. For sheets, `name` is the title without extension. */
  async rename(path: string, name: string): Promise<Outcome<{ path: string }>> {
    return this.mutate(async () => {
      const node = this.nodeOnDisk(path)
      if (!node || path === MATERIAL) return fail('not_found', path)
      const parent = dirname(path)
      const bad = await this.checkNewName(parent, name, path)
      if (bad) return bad
      const entry = node === 'sheet' ? `${name}${SHEET_EXT}` : name
      const target = join(parent, entry)
      if (target !== path) await this.fs.rename(projectFile(path), projectFile(target))
      const withOrder_ = this.withEffectiveOrder()
      const index = (own(withOrder_.order, parent) ?? []).indexOf(basename(path))
      this.manifest = moveEntry(withOrder_, path, target, index < 0 ? undefined : index)
      this.moveCaches(path, target)
      return ok({ path: target })
    })
  }

  /** Moves or reorders a group or sheet: into `toParent` ("" for the top level) at `index`. */
  async move(path: string, toParent: string, index?: number): Promise<Outcome<{ path: string }>> {
    return this.mutate(async () => {
      const kind = this.nodeOnDisk(path)
      if (!kind || path === MATERIAL) return fail('not_found', path)
      if (toParent !== '' && toParent !== MATERIAL && this.nodeOnDisk(toParent) !== 'group')
        return fail('not_found', toParent)
      if (toParent === MATERIAL && kind !== 'group')
        return fail('invalid_move', 'The material holds folders only')
      if (kind === 'group' && isSameOrBelow(toParent, path))
        return fail('invalid_move', 'A group cannot move into itself')
      const target = join(toParent, basename(path))
      if (target !== path) {
        if (await this.nameTaken(toParent, basename(path))) return fail('exists', target)
        if (isMaterial(target)) await this.fs.mkdir(MATERIAL_DIR)
        await this.fs.rename(projectFile(path), projectFile(target))
      }
      this.manifest = moveEntry(this.withEffectiveOrder(), path, target, index)
      this.moveCaches(path, target)
      return ok({ path: target })
    })
  }

  /** The pictures of an excerpt that no other text of the project names. */
  private async picturesOnlyIn(path: string): Promise<string[]> {
    const read = (file: string): Promise<string | null> =>
      this.fs.readFile(projectFile(file)).catch(() => null)
    const pictures = excerptPicturesIn((await read(path)) ?? '')
    if (pictures.size === 0) return []
    for (const other of this.stats.keys()) {
      if (other === path) continue
      const text = await read(other)
      // What cannot be read may name any of them.
      if (text === null) return []
      for (const picture of excerptPicturesIn(text)) pictures.delete(picture)
    }
    const there = new Set(
      (await this.fs.readDir(EXCERPT_PICTURES_DIR).catch(() => [])).map((entry) =>
        join(EXCERPT_PICTURES_DIR, entry.name),
      ),
    )
    return [...pictures].filter((picture) => there.has(picture))
  }

  /** Moves to the system trash. The manifest entry and its settings go with it. */
  async remove(path: string): Promise<Outcome<null>> {
    return this.mutate(async () => {
      if (this.excerpts.has(path)) {
        const pictures = await this.picturesOnlyIn(path)
        await this.fs.trash(projectFile(path))
        this.dropCaches(path)
        // One that cannot be moved stays where it is: the excerpt is gone all the same.
        for (const picture of pictures) await this.fs.trash(picture).catch(() => undefined)
        return ok(null)
      }
      const slot = slotOf(path)
      if (slot !== null && this.slotFiles.has(slot)) {
        await this.fs.trash(projectFile(path))
        this.manifest = removeEntry(this.manifest, path)
        this.dropCaches(path)
        this.slotFiles.delete(slot)
        return ok(null)
      }
      if (!this.nodeOnDisk(path) || path === MATERIAL) return fail('not_found', path)
      await this.fs.trash(projectFile(path))
      this.manifest = removeEntry(this.withEffectiveOrder(), path)
      this.dropCaches(path)
      return ok(null)
    })
  }

  async setItem(
    path: string,
    patch: Partial<Pick<ItemSettings, 'status' | 'goal' | 'export' | 'icon' | 'color' | 'label'>>,
  ): Promise<Outcome<null>> {
    return this.mutate(async () => {
      if (!isSafeRelativePath(path) || path === MATERIAL) return fail('invalid_path', path)
      // The row of all sheets has a look of its own and what it says; its goal is the project's.
      // Every other folder is called what it is on disk.
      const ofAll = ['icon', 'color', 'label']
      if (path === '' ? Object.keys(patch).some((key) => !ofAll.includes(key)) : 'label' in patch)
        return fail('invalid_path', path)
      if (isTitelei(path) && slotOf(path) === null) return fail('invalid_path', path)
      // An excerpt has no status, no goal and no say in the export: the project file knows none.
      if (isExcerpt(path)) return fail('invalid_path', path)
      this.manifest = patchItem(this.withEffectiveOrder(), path, patch)
      return ok(null)
    })
  }

  /** Forgets a manifest entry whose file or folder is gone ("Entfernen"). */
  async removeMissing(path: string): Promise<Outcome<null>> {
    return this.mutate(async () => {
      if (!isSafeRelativePath(path) || path === '') return fail('invalid_path', path)
      if (this.nodeOnDisk(path)) return fail('invalid_move', 'The item exists on disk')
      this.manifest = removeEntry(this.withEffectiveOrder(), path)
      return ok(null)
    })
  }

  /** Points a missing entry at an existing item ("Neu verknüpfen"): the existing item takes over
   * the position and settings of the missing one. */
  async relink(missingPath: string, targetPath: string): Promise<Outcome<null>> {
    return this.mutate(async () => {
      if (!isSafeRelativePath(missingPath) || missingPath === '')
        return fail('invalid_path', missingPath)
      if (this.nodeOnDisk(missingPath)) return fail('invalid_move', 'The item exists on disk')
      if (!this.nodeOnDisk(targetPath)) return fail('not_found', targetPath)
      if (missingPath === targetPath) return fail('invalid_move', targetPath)
      const base = this.withEffectiveOrder()
      const index = (own(base.order, dirname(missingPath)) ?? []).indexOf(basename(missingPath))
      // A manifest-only move: position, settings, and everything below follow to the new path.
      const samePlace = dirname(missingPath) === dirname(targetPath) && index >= 0
      this.manifest = relinkEntry(base, missingPath, targetPath, samePlace ? index : undefined)
      return ok(null)
    })
  }

  async setProjectTitle(title: string): Promise<Outcome<null>> {
    return this.mutate(async () => {
      // A line or paragraph separator (pasted with the title, and seen by no one) is a space.
      const clean = title.replace(/[\u0085\u2028\u2029]+/g, ' ').trim()
      if (clean === '' || clean.length > 200 || [...clean].some((c) => c.charCodeAt(0) < 32)) {
        return fail('invalid_name', 'title')
      }
      this.manifest = {
        ...this.manifest,
        project: { ...this.manifest.project, title: clean },
      }
      return ok(null)
    })
  }

  /** The project's word goal (`[goals] words`); null takes it away. */
  async setProjectGoal(words: number | null): Promise<Outcome<null>> {
    return this.mutate(async () => {
      if (words !== null && (!Number.isInteger(words) || words < 1))
        return fail('invalid_name', 'goal')
      const goals = { ...this.manifest.goals }
      if (words === null) delete goals.words
      else goals.words = words
      this.manifest = { ...this.manifest, goals }
      return ok(null)
    })
  }

  async setFootnoteRestart(restart: FootnoteRestart): Promise<Outcome<null>> {
    return this.mutate(async () => {
      this.manifest = { ...this.manifest, footnotes: { ...this.manifest.footnotes, restart } }
      return ok(null)
    })
  }

  /**
   * The language of the text: hyphenation, quotation marks, citations and the words the PDF sets
   * follow it. So does the check, unless the writer chose another language for it: a variant of the
   * language the text had is none for the new one.
   */
  async setLanguage(language: string): Promise<Outcome<null>> {
    const familyOf = (code: string): string => code.toLowerCase().split('-')[0]!
    return this.mutate(async () => {
      const { project, proofing } = this.manifest
      const next = { ...proofing }
      if (
        proofing.language !== undefined &&
        familyOf(proofing.language) === familyOf(project.language) &&
        familyOf(language) !== familyOf(project.language)
      )
        delete next.language
      this.manifest = { ...this.manifest, project: { ...project, language }, proofing: next }
      // The dates and titles of a .bib file are read in the language of the text.
      await this.reloadBibliography()
      return ok(null)
    })
  }

  async setQuoteBlockMarks(blockMarks: boolean): Promise<Outcome<null>> {
    return this.mutate(async () => {
      this.manifest = { ...this.manifest, quotes: { ...this.manifest.quotes, blockMarks } }
      return ok(null)
    })
  }

  async setQuoteStyle(style: QuoteStyle): Promise<Outcome<null>> {
    return this.mutate(async () => {
      this.manifest = { ...this.manifest, quotes: { ...this.manifest.quotes, style } }
      return ok(null)
    })
  }

  async setHistoryEnabled(enabled: boolean): Promise<Outcome<null>> {
    return this.mutate(async () => {
      this.manifest = { ...this.manifest, history: { ...this.manifest.history, enabled } }
      return ok(null)
    })
  }

  /** Changes the spelling and grammar settings. A missing field stays as it is; `language` null goes back to the project's. */
  async setProofing(patch: {
    language?: string | null
    level?: 'default' | 'picky'
    disabledRules?: string[]
    disabledCategories?: string[]
  }): Promise<Outcome<null>> {
    return this.mutate(async () => {
      const proofing = { ...this.manifest.proofing }
      if (patch.language === null) delete proofing.language
      else if (patch.language !== undefined) proofing.language = patch.language
      if (patch.level !== undefined) proofing.level = patch.level
      if (patch.disabledRules !== undefined)
        proofing.disabledRules = [...new Set(patch.disabledRules)]
      if (patch.disabledCategories !== undefined)
        proofing.disabledCategories = [...new Set(patch.disabledCategories)]
      this.manifest = { ...this.manifest, proofing }
      return ok(null)
    })
  }

  /** The text of the project dictionary (one word per line). */
  async readDictionary(): Promise<string> {
    try {
      return await this.fs.readFile(this.manifest.proofing.dictionary)
    } catch {
      return ''
    }
  }

  /** Adds a word to the project dictionary. Nothing happens if it is there already. */
  async addDictionaryWord(word: string): Promise<Outcome<null>> {
    return this.serial(async () => {
      const next = withWord(await this.readDictionary(), word)
      if (next === null) return ok(null)
      try {
        await this.fs.writeFileAtomic(this.manifest.proofing.dictionary, next)
      } catch (cause) {
        return ioFail(cause)
      }
      return ok(null)
    })
  }

  // --- export -------------------------------------------------------------------------------

  /** The project's title, without building a snapshot. */
  title(): string {
    return this.manifest.project.title
  }

  /** Whether versions of the project are kept, without building a snapshot. */
  historyEnabled(): boolean {
    return this.manifest.history.enabled
  }

  /** The export profile in use: the first one in `project.toml`, or the default one. */
  exportProfile(): ExportProfile {
    return this.manifest.exports[0] ?? defaultProfile(this.manifest.project.citationStyle)
  }

  /** Remembers the profile as the first one in `project.toml`. */
  async saveExportProfile(profile: ExportProfile): Promise<Outcome<null>> {
    return this.mutate(async () => {
      this.manifest = { ...this.manifest, exports: [profile, ...this.manifest.exports.slice(1)] }
      return ok(null)
    })
  }

  /**
   * The texts of an export as they are on disk: the sheets in export order, the Titelei's sheets,
   * and every citation in them. With a selection, `sheets` is still all of them (the numbers are
   * counted from them), but only the chosen ones, and the Titelei only if it is printed, are checked
   * and cited. With `omit` they come without the text that is highlighted in them, each line in its
   * place (`export/marked.ts`): everything that is counted or cited is what is printed.
   */
  private async exportTexts(
    selection?: ExportSelection,
    omit = false,
  ): Promise<{
    sheets: BuildInput['sheets']
    parts: { slot: TiteleiSlot; text: string }[]
    /** The sheets and the Titelei's, for the labels a citation is told from. */
    all: { path: string; text: string }[]
    /** The sheets and the Titelei's that are printed, for what is checked in an export. */
    checked: { path: string; text: string }[]
    cited: { sheet: { path: string; text: string }; spans: [string, number, number][] }[]
    /** The keys of the works the bibliography has, and of those that are cited. */
    known: Set<string>
    citedKeys: Set<string>
  }> {
    const read = async (path: string): Promise<string> => {
      const text = textInDocument(await this.fs.readFile(path))
      return omit ? withoutHighlighted(text) : text
    }
    const sheets: BuildInput['sheets'] = []
    for (const sheet of exportOrder(this.reconciled().root)) {
      let text = ''
      try {
        text = await read(projectFile(sheet.path))
      } catch {
        // A sheet that vanished since the tree was read counts as empty.
      }
      sheets.push({ path: sheet.path, text })
    }
    // The Titelei's sheets are part of the export too, for what is checked in it.
    const parts: { slot: TiteleiSlot; text: string }[] = []
    for (const slot of TITELEI_SLOTS) {
      if (!this.slotFiles.has(slot)) continue
      try {
        parts.push({ slot, text: await read(projectFile(slotPath(slot))) })
      } catch {
        // gone since the last scan: the slot counts as empty
      }
    }
    const titelei = parts.map((part) => ({ path: slotPath(part.slot), text: part.text }))
    const all = [...sheets, ...titelei]
    const chosen = selection ? new Set(selection.sheets) : null
    const checked = chosen
      ? [
          ...sheets.filter((sheet) => chosen.has(sheet.path)),
          ...(selection!.titelei ? titelei : []),
        ]
      : all
    // Every citation of the export, in the text, in notes and in captions.
    const cited = checked.map((sheet) => ({
      sheet,
      spans: citationOverview(sheet.text).spans,
    }))
    const known = new Set(this.bibliography.library.entries.map((e) => e.key))
    const citedKeys = new Set(cited.flatMap((c) => c.spans.map(([key]) => key)))
    return { sheets, parts, all, checked, cited, known, citedKeys }
  }

  /**
   * A clean copy of the bibliography with only the cited works, or null when nothing that is cited
   * is in it. Several files are one text for the copy, in their order: it keeps the first entry of
   * a key, as the editor does, so no key is in it twice.
   */
  private async bibliographyCopy(
    known: ReadonlySet<string>,
    citedKeys: ReadonlySet<string>,
  ): Promise<string | null> {
    if (![...citedKeys].some((key) => known.has(key))) return null
    // A file of CSL data is written as BibTeX for it.
    const sources = (await this.bibliographySources()).map(bibTextOf)
    return bibliographyForTypst(sources.join('\n\n'), citedKeys)
  }

  /** The literature files that can be read, in their order, each with its kind. */
  private async bibliographySources(): Promise<BibSource[]> {
    const sources: BibSource[] = []
    for (const path of this.manifest.project.bibliography) {
      const text = await this.readBibliographyText(path)
      if (text !== null) sources.push({ text, format: formatOfPath(path) })
    }
    return sources
  }

  /**
   * The citations of the export, formatted by the app with a citation style (`cite/document.ts`).
   * `all` are the sheets and the Titelei's texts, `checked` those of them that are printed: the
   * others count (the first mention of a work, the footnotes), and get no citations.
   */
  private async citedBy(
    citeproc: CiteWith,
    all: readonly { path: string; text: string }[],
    checked: readonly { path: string; text: string }[],
    sheets: readonly { path: string; text: string }[],
    known: ReadonlySet<string>,
  ): Promise<DocumentCitations> {
    const inText = new Set(sheets)
    return citeDocument({
      // The Titelei's texts stand before the sheets.
      sheets: [
        ...all.filter((sheet) => !inText.has(sheet)),
        ...all.filter((sheet) => inText.has(sheet)),
      ],
      ...(checked.length < all.length
        ? { printed: new Set(checked.map((sheet) => sheet.path)) }
        : {}),
      bibliography: await this.bibliographySources(),
      works: known,
      style: citeproc.style,
      locales: citeproc.locales,
      ...(citeproc.shortForms ? { shortFormsListed: true } : {}),
      ...(citeproc.oneList ? {} : { lists: this.workLists() }),
      language: this.manifest.project.language,
    })
  }

  /** The list of each work that is in a list of sources, as the literature files say. */
  private workLists(): Map<string, WorkList> {
    const lists = new Map<string, WorkList>()
    for (const entry of this.bibliography.library.entries)
      if (entry.list) lists.set(entry.key, entry.list)
    return lists
  }

  /**
   * What an export through Pandoc is made from: the sheets in export order, the Titelei, the works
   * of the bibliography and a clean copy of it. With `citeproc` (a citation style and CSL's
   * language files) the citations are formatted as an export to PDF has them. With a selection the
   * sheets are still all of them, for their numbers; the works are those of the chosen ones, and
   * the citations keep the numbers and letters of the whole document. Only where the style sets
   * them in footnotes are they those of a document of its own: the output counts its footnotes
   * from one, so a citation could not name one of the sheets left out. With `omit` the text that is
   * highlighted is left out. Nothing is written.
   */
  async pandocSources(
    citeproc?: CiteWith,
    selection?: ExportSelection,
    omit = false,
  ): Promise<Outcome<PandocSources>> {
    return this.serial(async () => {
      try {
        const { sheets, parts, all, checked, known, citedKeys } = await this.exportTexts(
          selection,
          omit,
        )
        const cites = citeproc && selection && isNoteStyle(citeproc.style) ? checked : all
        return ok({
          title: this.manifest.project.title,
          language: this.manifest.project.language,
          sheets,
          titelei: { ...this.manifest.titelei, parts },
          works: new Map(this.bibliography.library.entries.map((entry) => [entry.key, entry])),
          bibliography: await this.bibliographyCopy(known, citedKeys),
          cited: citeproc ? await this.citedBy(citeproc, cites, checked, sheets, known) : null,
          blockQuoteMarks: this.manifest.quotes.blockMarks,
          quoteStyle: this.manifest.quotes.style,
        })
      } catch (cause) {
        return ioFail(cause)
      }
    })
  }

  /**
   * Prepares an export: reads the sheets that are in the export, in order,
   * preprocesses them, and builds the generated files. With `write` the files go into `_build/`
   * (the compiler may only read inside the project, so a bibliography file outside it is copied
   * there too); without, nothing is written and the result tells what an export would find. With
   * `selection`, only the chosen sheets are printed, with the numbers of the whole document
   * (`export/selection.ts`), and only they are checked.
   */
  async prepareExport(
    profile: ExportProfile,
    template: BuildInput['template'],
    prelude: string,
    options: {
      write: boolean
      selection?: ExportSelection
      /**
       * The citations are formatted by the app with this citation style (a CSL file's text) and
       * these language files. Without it the compiler cites.
       */
      citeproc?: CiteWith
    },
  ): Promise<Outcome<PreparedExport>> {
    const selection = options.selection
    return this.serial(async () => {
      try {
        const { sheets, parts, all, checked, cited, known, citedKeys } = await this.exportTexts(
          selection,
          profile.marks === 'omit',
        )
        // The compiler gets a clean copy of the bibliography (bib/forTypst.ts): only the cited works,
        // each once, with readable dates, so one flaw elsewhere in the writer's file does not stop
        // the whole document. It is written into `_build/`, which the compiler may read; the
        // writer's file is never changed. With nothing cited that the file has, there is none (the
        // compiler would still print its heading).
        let bibliography: string | null = null
        const copy = options.citeproc ? null : await this.bibliographyCopy(known, citedKeys)
        // The template's list of short forms takes its works out of the list of works.
        const chosen = resolveOptions(template.info, profile.options)
        const shortForms = chosen[SHORT_FORMS_OPTION] === true
        const oneList = chosen[ONE_LIST_OPTION] === true
        const formatted = options.citeproc
          ? await this.citedBy(
              { ...options.citeproc, shortForms, oneList },
              all,
              checked,
              sheets,
              known,
            )
          : undefined
        if (copy !== null) {
          if (options.write) await this.fs.writeFileAtomic(`${BUILD_DIR}/bibliography.bib`, copy)
          bibliography = `/${BUILD_DIR}/bibliography.bib`
        }
        const output = buildExport({
          title: this.manifest.project.title,
          language: this.manifest.project.language,
          sheets,
          profile,
          template,
          prelude,
          bibliography,
          works: known,
          // A picture of the title page that is no longer in the project is left out: the compiler
          // would stop at a file it does not find.
          titelei: {
            ...this.manifest.titelei,
            image:
              this.manifest.titelei.image !== '' &&
              (await this.fs.exists(this.manifest.titelei.image))
                ? this.manifest.titelei.image
                : '',
            parts,
          },
          blockQuoteMarks: this.manifest.quotes.blockMarks,
          quoteStyle: this.manifest.quotes.style,
          ...(selection ? { selection } : {}),
          ...(formatted ? { cited: formatted } : {}),
        })
        if (options.write)
          for (const file of output.files) await this.fs.writeFileAtomic(file.path, file.content)
        // Citations of works the bibliography does not have, in their sheets: they print as a
        // placeholder (export/preprocess.ts), and the export says where they are. A key that is a
        // label of the export (of any sheet, printed or not) is a cross-reference, not a citation.
        const labels = new Set(
          all.flatMap((sheet) =>
            scanTargets(parseTypst(sheet.text), sheet.text).flatMap((t) =>
              t.label ? [t.label] : [],
            ),
          ),
        )
        const unknownCitations: PreparedExport['unknownCitations'] = []
        for (const { sheet, spans } of cited)
          for (const [key, from] of spans)
            if (!known.has(key) && !labels.has(key))
              unknownCitations.push({
                sheet: sheet.path,
                line: sheet.text.slice(0, from).split('\n').length,
                key,
              })
        // A work that is cited by its place alone prints nothing where no place is given.
        const emptyPassages: PreparedExport['emptyPassages'] = []
        const citedBy = new Map(
          this.bibliography.library.entries.flatMap((entry) =>
            entry.shortForm === undefined ? [] : [[entry.key, entry.shortForm] as const],
          ),
        )
        if (citedBy.size > 0)
          for (const sheet of checked)
            for (const cluster of collectCitations(sheet.text, (key) => known.has(key)).clusters)
              for (const work of cluster.form === 'none' ? [] : cluster.works) {
                const short = citedBy.get(work.key)
                if (short !== undefined && passageText(short, work.supplement) === '')
                  emptyPassages.push({
                    sheet: sheet.path,
                    line: sheet.text.slice(0, cluster.from).split('\n').length,
                    key: work.key,
                  })
              }
        // Figures without an image print as an empty frame: list them, so none is exported by accident.
        const emptyImages: PreparedExport['emptyImages'] = []
        // A comment that is not closed takes the rest of its sheet out of the PDF without a word.
        const openComments: PreparedExport['openComments'] = []
        for (const sheet of checked) {
          const tree = parseTypst(sheet.text)
          for (const figure of scanFigures(tree, sheet.text))
            if (figure.empty)
              emptyImages.push({
                sheet: sheet.path,
                line: sheet.text.slice(0, figure.from).split('\n').length,
              })
          const open = unclosedComment(tree, sheet.text)
          if (open !== null)
            openComments.push({
              sheet: sheet.path,
              line: sheet.text.slice(0, open).split('\n').length,
            })
        }
        // The authors are printed on the title page, or above the text where there is none.
        const printed = selectionOptions(resolveOptions(template.info, profile.options), selection)
        const titled = printed[TITLE_PLACE] !== 'none'
        const noAuthors = titled && !this.manifest.titelei.authors.some((a) => a.name !== '')
        const oneListByNumber = formatted?.formatted.sectionsRefused === true
        return ok({
          ...output,
          unknownCitations,
          emptyPassages,
          emptyImages,
          openComments,
          noAuthors,
          oneListByNumber,
        })
      } catch (cause) {
        return ioFail(cause)
      }
    })
  }

  /**
   * The project as a plain Typst project, for a template that is not the app's: the files of the
   * folder `ezetta/` and the pictures that go into it. Nothing is written; the folder is outside
   * the project.
   */
  async typstProject(
    options: Pick<
      TypstProjectInput,
      'comments' | 'citationStyle' | 'footnoteStyle' | 'ownStyle'
    > & {
      marks: MarksChoice
      /** The app formats the citations, with this style and these language files (`prepareExport`). */
      citeproc?: CiteWith
    },
    defaults: string,
    selection?: ExportSelection,
  ): Promise<Outcome<TypstProject>> {
    return this.serial(async () => {
      try {
        const { citeproc, marks, ...rest } = options
        const { sheets, parts, all, checked, known, citedKeys } = await this.exportTexts(
          selection,
          marks === 'omit',
        )
        const cited = citeproc
          ? await this.citedBy(citeproc, all, checked, sheets, known)
          : undefined
        return ok(
          buildTypstProject({
            title: this.manifest.project.title,
            language: this.manifest.project.language,
            sheets,
            titelei: { ...this.manifest.titelei, parts },
            bibliography: await this.bibliographyCopy(known, citedKeys),
            works: known,
            marks: marks === 'show' ? 'show' : 'hide',
            ...rest,
            blockQuoteMarks: this.manifest.quotes.blockMarks,
            quoteStyle: this.manifest.quotes.style,
            defaults,
            ...(selection ? { selection } : {}),
            ...(cited ? { cited } : {}),
          }),
        )
      } catch (cause) {
        return ioFail(cause)
      }
    })
  }

  // --- reconciling with the disk --------------------------------------------------------------

  /**
   * Re-reads the disk after external changes. `changed` lists project-relative paths
   * that the watcher reported, or null for "everything".
   */
  async refresh(changed: readonly string[] | null = null): Promise<RefreshResult> {
    return this.serial(async () => {
      const externallyChanged = await this.rescan(changed)
      return { snapshot: this.snapshot(), externallyChanged }
    })
  }

  private async rescan(changed: readonly string[] | null): Promise<string[]> {
    if (changed === null || changed.includes(MANIFEST_FILE)) await this.reloadManifest()
    const libraries = this.manifest.project.bibliography
    if (
      changed === null ||
      changed.some((path) => libraries.includes(path)) ||
      libraries.join('\n') !== this.bibliography.files.map((file) => file.path).join('\n')
    )
      await this.reloadBibliography()
    this.disk = await this.scanDisk()
    const sheets = [
      ...listSheets(this.disk),
      ...[...this.slotFiles].map(slotPath),
      ...(await this.scanExcerpts()),
    ]
    const present = new Set(sheets)
    for (const known of [...this.stats.keys()]) if (!present.has(known)) this.dropCaches(known)
    const externallyChanged: string[] = []
    const touched =
      changed === null
        ? null
        : new Set(
            changed.flatMap((p) => {
              const path = treePathOf(p)
              return path === null ? [] : [path]
            }),
          )
    for (const sheet of sheets) {
      const isNew = !this.stats.has(sheet)
      if (!isNew && touched !== null && !touched.has(sheet)) continue
      let content: string
      try {
        content = await this.fs.readFile(projectFile(sheet))
      } catch {
        continue
      }
      const previous = this.hashes.get(sheet)
      const next = contentHash(content)
      this.remember(sheet, content)
      if (previous !== undefined && previous !== next) externallyChanged.push(sheet)
    }
    this.revision += 1
    return externallyChanged
  }

  /** The text of a literature file, in the project or outside it; null when it cannot be read. */
  private async readBibliographyText(path: string): Promise<string | null> {
    try {
      return isExternalPath(path)
        ? await this.fs.readExternalText(path)
        : await this.fs.readFile(path)
    } catch {
      return null
    }
  }

  /**
   * Reads the literature files, in their order. A key that an earlier file has stays that file's
   * work; a file that is missing or cannot be read holds nothing and says so.
   */
  private async reloadBibliography(): Promise<void> {
    const paths = this.manifest.project.bibliography
    const texts: (string | null)[] = []
    for (const path of paths) texts.push(await this.readBibliographyText(path))
    const listOf = (path: string): WorkList | undefined =>
      listOfFile(this.manifest.bibliographyLists, path)
    const stamp = [
      this.manifest.project.language,
      ...paths.map((path, i) => {
        const text = texts[i] ?? null
        return `${path}:${listOf(path) ?? ''}:${text === null ? '-' : `${text.length}:${contentHash(text)}`}`
      }),
    ].join('|')
    if (stamp === this.bibliography.stamp) return
    // A work's data is that of the first file that holds it; its list, that of the first file in a
    // list that holds it. So a key counts twice only within one kind of file.
    const seen = new Set<string>()
    const seenIn = { literature: new Set<string>(), lists: new Set<string>() }
    const keysOf: { list?: WorkList | undefined; keys: string[] }[] = []
    const entries: BibLibrary['entries'] = []
    const problems: BibProblem[] = []
    const files: BibliographyFile[] = []
    paths.forEach((path, i) => {
      const text = texts[i] ?? null
      // The works of a file are CSL data, whatever the file is; the editor shows them from that.
      const works =
        text === null
          ? { items: [], problems: [] }
          : readWorks({ text, format: formatOfPath(path) }, this.manifest.project.language)
      const library = { entries: works.items.map(entryOf), problems: works.problems }
      const list = listOf(path)
      const kind = list === undefined ? seenIn.literature : seenIn.lists
      keysOf.push({ list, keys: library.entries.map((entry) => entry.key) })
      let shadowed = 0
      for (const entry of library.entries) {
        if (kind.has(entry.key)) shadowed += 1
        kind.add(entry.key)
        if (!seen.has(entry.key)) {
          seen.add(entry.key)
          entries.push(entry)
        }
      }
      // With several files a note says which one it is about.
      const name = path.split('/').pop() ?? path
      problems.push(
        ...(paths.length > 1
          ? library.problems.map((p) => ({ ...p, file: name }))
          : library.problems),
      )
      files.push({
        path,
        works: library.entries.length,
        shadowed,
        missing: text === null,
        ...(list ? { list } : {}),
      })
    })
    const lists = listsOfWorks(keysOf)
    const listed = entries.map((entry) => {
      const list = lists.get(entry.key)
      return list ? { ...entry, list } : entry
    })
    this.bibliography = { stamp, library: { entries: listed, problems }, files }
  }

  /**
   * Whether `path` can be a literature file of the project: a BibTeX file (.bib) or a file of CSL
   * data (.json) that can be read; the second must be a list of works.
   */
  private async checkBibliography(path: string): Promise<Outcome<null>> {
    if (!/\.(bib|bibtex|json)$/i.test(path))
      return fail('not_a_bibliography', 'A literature file must be a .bib or a CSL-JSON file')
    if (!isExternalPath(path) && !isSafeRelativePath(path))
      return fail('invalid_path', 'This path is not allowed')
    const text = await this.readBibliographyText(path)
    if (text === null) return fail('not_a_bibliography', 'This file cannot be read')
    if (
      formatOfPath(path) === 'csl-json' &&
      parseCslJson(text).problems.some((problem) => problem.kind === 'unreadable')
    )
      return fail('not_a_bibliography', 'This file is no list of works in CSL-JSON')
    return ok(null)
  }

  /**
   * Changes the list of literature files. The new list is made from the one the manifest holds when
   * the change is saved, not from one read before: a refresh that read the project file meanwhile
   * (a synced folder) or another change of the list would be written over otherwise.
   */
  private changeBibliographyFiles(
    change: (paths: string[]) => Outcome<string[]>,
  ): Promise<Outcome<null>> {
    return this.mutate(async () => {
      const before = this.manifest.project.bibliography
      const changed = change(before)
      if (!changed.ok) return changed
      const paths = changed.value
      // A file keeps its list where it stays; one in the place of another (the same index, a new
      // path) takes that one's list; one taken out takes its list along.
      const lists: Record<string, string> = {}
      paths.forEach((path, i) => {
        const was = before.includes(path) ? path : before[i]
        const list = was === undefined ? undefined : own(this.manifest.bibliographyLists, was)
        if (list !== undefined && (before.includes(path) || !paths.includes(was!)))
          put(lists, path, list)
      })
      this.manifest = {
        ...this.manifest,
        project: { ...this.manifest.project, bibliography: paths },
        bibliographyLists: lists,
      }
      await this.reloadBibliography()
      return ok(null)
    })
  }

  /**
   * Adds `path` to the literature files, after the ones there: relative to the project, or absolute
   * for a file outside it (such as a Zotero export), which is read where it is and never copied.
   * It must be readable BibTeX. A file that is one of them already stays where it is.
   */
  async addBibliography(path: string): Promise<Outcome<null>> {
    if (this.manifest.project.bibliography.includes(path)) return ok(null)
    const checked = await this.checkBibliography(path)
    if (!checked.ok) return checked
    return this.changeBibliographyFiles((paths) =>
      ok(paths.includes(path) ? paths : [...paths, path]),
    )
  }

  /** Takes `path` out of the literature files. The file itself is not touched. */
  async removeBibliography(path: string): Promise<Outcome<null>> {
    return this.changeBibliographyFiles((paths) =>
      paths.includes(path)
        ? ok(paths.filter((p) => p !== path))
        : fail('not_found', 'This is not a literature file of the project'),
    )
  }

  /**
   * Sets the list the works of the literature file `path` go into, or the literature (null). Only a
   * file of the project's list has one.
   */
  async setBibliographyList(path: string, list: WorkList | null): Promise<Outcome<null>> {
    return this.mutate(async () => {
      if (!this.manifest.project.bibliography.includes(path))
        return fail('not_found', 'This is not a literature file of the project')
      const lists = Object.fromEntries(
        Object.entries(this.manifest.bibliographyLists).filter(([p]) => p !== path),
      )
      if (list !== null) put(lists, path, list)
      this.manifest = { ...this.manifest, bibliographyLists: lists }
      await this.reloadBibliography()
      return ok(null)
    })
  }

  /** Puts `path` in the place of the literature file `old` (one that moved, or was renamed). */
  async replaceBibliography(old: string, path: string): Promise<Outcome<null>> {
    if (!this.manifest.project.bibliography.includes(old))
      return fail('not_found', 'This is not a literature file of the project')
    const checked = await this.checkBibliography(path)
    if (!checked.ok) return checked
    return this.changeBibliographyFiles((paths) =>
      paths.includes(old)
        ? ok([...new Set(paths.map((p) => (p === old ? path : p)))])
        : fail('not_found', 'This is not a literature file of the project'),
    )
  }

  /** The literature files outside the project, so that they can be watched where they are. */
  externalBibliographies(): string[] {
    return this.manifest.project.bibliography.filter(isExternalPath)
  }

  /** The works of the bibliography file, for citations. */
  library(): BibLibrary {
    return this.bibliography.library
  }

  private async reloadManifest(): Promise<void> {
    try {
      const parsed = parseManifest(await this.fs.readFile(MANIFEST_FILE))
      if (parsed.ok) {
        this.manifest = parsed.value.manifest
        this.manifestWarnings = parsed.value.warnings
        this.manifestProblem = null
      } else {
        this.manifestProblem =
          parsed.error.code === 'invalid_toml'
            ? { problem: 'unreadable', detail: parsed.error.message }
            : { problem: 'version', detail: String(parsed.error.version) }
      }
    } catch (cause) {
      this.manifestProblem = { problem: 'unreadable', detail: String(cause) }
    }
  }

  // --- internals ----------------------------------------------------------------------------

  /**
   * Resolves once everything asked of the session so far is done: a save that is still being
   * written is on disk then (or has failed, which its caller hears). Never rejects.
   */
  idle(): Promise<void> {
    return this.queue.then(() => undefined)
  }

  /** Runs `fn` after all earlier operations finished, so commands never interleave. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  /** A structural change: run it, then save the manifest. Nothing is saved when it fails. */
  private mutate<T>(fn: () => Promise<Outcome<T>>): Promise<Outcome<T>> {
    return this.serial(async () => {
      if (this.manifestProblem)
        return fail(
          this.manifestProblem.problem === 'version' ? 'manifest_version' : 'manifest_invalid',
          this.manifestProblem.detail,
        )
      const before = this.manifest
      try {
        const result = await fn()
        if (!result.ok) {
          this.manifest = before
          return result
        }
        await this.saveManifest()
        await this.rescanDisk()
        this.revision += 1
        return result
      } catch (cause) {
        // Disk and manifest may disagree after a failure; reconciliation repairs that on next load.
        this.manifest = before
        await this.rescanDisk().catch(() => undefined)
        return ioFail(cause)
      }
    })
  }

  /** The excerpts on disk. The files directly in their folder are ones; folders in it are not. */
  private async scanExcerpts(): Promise<string[]> {
    const { files } = await scanDir(this.fs, EXCERPTS_DIR)
    return files.filter(isSheetFile).map((file) => join(EXCERPTS, file))
  }

  /** What is on disk: the document in `content/`, and the material, which stands in the tree as a folder of its own. */
  private async scanDisk(): Promise<DiskDir> {
    const disk = await scanDir(this.fs, CONTENT_DIR)
    const titelei = await scanDir(this.fs, TITELEI_DIR)
    this.slotFiles = new Set(
      TITELEI_SLOTS.filter((slot) => titelei.files.includes(`${slot}${SHEET_EXT}`)),
    )
    // Without a folder for it there is no material: the tree has none until the first folder is made.
    if (await this.fs.exists(MATERIAL_DIR))
      disk.dirs.set(MATERIAL, await scanDir(this.fs, MATERIAL_DIR))
    return disk
  }

  /**
   * Folders that are marked `export = false` (how a folder used to be left out of the export) move
   * into the material, as folders of its top level, and lose the mark: leaving a folder out is a
   * place now. A name the material already has gets a number. Nothing happens without such a folder.
   */
  private async moveExcludedFoldersToMaterial(): Promise<void> {
    if (this.manifestProblem) return
    const flagged = outsideGroups(this.reconciled().root).filter((group) => group.path !== MATERIAL)
    if (flagged.length === 0) return
    await this.mutate(async () => {
      let manifest = this.withEffectiveOrder()
      const taken = new Set([...(this.disk.dirs.get(MATERIAL)?.dirs.keys() ?? [])].map(nameKey))
      await this.fs.mkdir(MATERIAL_DIR)
      for (const group of flagged) {
        const base = basename(group.path)
        let name = base
        for (let n = 2; taken.has(nameKey(name)); n += 1) name = `${base} ${n}`
        taken.add(nameKey(name))
        const target = join(MATERIAL, name)
        await this.fs.rename(projectFile(group.path), projectFile(target))
        manifest = patchItem(moveEntry(manifest, group.path, target), target, { export: undefined })
        this.moveCaches(group.path, target)
      }
      this.manifest = manifest
      return ok(null)
    })
  }

  private async rescanDisk(): Promise<void> {
    this.disk = await this.scanDisk()
  }

  private async saveManifest(): Promise<void> {
    await this.fs.writeFileAtomic(MANIFEST_FILE, serializeManifest(this.manifest))
  }

  private withEffectiveOrder(): Manifest {
    const { order, items } = this.reconciled()
    return withOrder(this.manifest, order, items)
  }

  private remember(path: string, content: string): SheetStats {
    const hash = contentHash(content)
    // The text the sheet had when it was last looked at: there is nothing to work out again.
    const known = this.stats.get(path)
    if (known && this.hashes.get(path) === hash) return known
    // Of an excerpt only the writer's own words are counted, not those of the source.
    const excerpt = isExcerpt(path) ? readExcerpt(parseTypst(content), content) : null
    if (excerpt) this.excerpts.set(path, { work: excerpt.work, passages: excerpt.passages.length })
    const stats = excerpt ? analyzeSheet(ownText(content, excerpt)) : statsOfSheet(content)
    this.stats.set(path, stats)
    this.hashes.set(path, hash)
    this.statsVersion += 1
    return stats
  }

  private dropCaches(path: string): void {
    this.excerpts.delete(path)
    for (const key of [...this.stats.keys()]) {
      if (isSameOrBelow(key, path)) {
        this.stats.delete(key)
        this.hashes.delete(key)
        this.statsVersion += 1
      }
    }
  }

  private moveCaches(from: string, to: string): void {
    // A reorder inside a folder keeps the path: the caches stay where they are.
    if (from === to) return
    for (const key of [...this.stats.keys()]) {
      if (!isSameOrBelow(key, from)) continue
      const next = key === from ? to : join(to, key.slice(from.length + 1))
      this.stats.set(next, this.stats.get(key)!)
      this.hashes.set(next, this.hashes.get(key)!)
      this.stats.delete(key)
      this.hashes.delete(key)
      this.statsVersion += 1
    }
  }

  private nodeOnDisk(path: string): 'group' | 'sheet' | null {
    if (!isSafeRelativePath(path) || path === '') return null
    const node = findNode(this.reconciled().root, path)
    return node && node.kind !== 'missing' ? node.kind : null
  }

  /**
   * The file or folder of the project (from its root) that a sheet or a group of the tree is, for
   * showing it outside the app. The empty path is the folder of all sheets.
   */
  fileOf(path: string): Outcome<string> {
    if (this.excerpts.has(path)) return ok(projectFile(path))
    const slot = slotOf(path)
    const known = slot !== null ? this.slotFiles.has(slot) : path === '' || this.nodeOnDisk(path)
    return known ? ok(projectFile(path)) : fail('not_found', path)
  }

  private checkSheetPath(path: string): Outcome<never> | null {
    if (isExcerpt(path)) return this.excerpts.has(path) ? null : fail('not_found', path)
    if (isTitelei(path)) {
      const slot = slotOf(path)
      if (slot === null) return fail('invalid_path', path)
      return this.slotFiles.has(slot) ? null : fail('not_found', path)
    }
    if (!isSafeRelativePath(path) || path === '' || !isSheetFile(basename(path)))
      return fail('invalid_path', path)
    if (this.nodeOnDisk(path) !== 'sheet') return fail('not_found', path)
    return null
  }

  private async nameTaken(parent: string, entry: string, except?: string): Promise<boolean> {
    // The material's folder is made with the first folder in it.
    const listing = await this.fs.readDir(projectFile(parent)).catch(() => [])
    return listing.some(
      (e) => nameKey(e.name) === nameKey(entry) && join(parent, e.name) !== except,
    )
  }

  /** A generated sheet name that nothing in the folder has. */
  private async generatedName(parent: string): Promise<string> {
    const tried = new Set<string>()
    for (;;) {
      const name = newSheetName((candidate) => tried.has(candidate))
      tried.add(name)
      if (
        !(await this.nameTaken(parent, `${name}${SHEET_EXT}`)) &&
        !(await this.nameTaken(parent, name))
      )
        return name
    }
  }

  /** Validates the name for a new or renamed item in `parent`. `except` is the item being renamed. */
  private async checkNewName(
    parent: string,
    name: string,
    except?: string,
  ): Promise<Outcome<never> | null> {
    if (!isSafeRelativePath(parent)) return fail('invalid_path', parent)
    if (parent !== '' && parent !== MATERIAL && this.nodeOnDisk(parent) !== 'group')
      return fail('not_found', parent)
    const problem = validateName(name)
    if (problem) return fail('invalid_name', problem)
    for (const candidate of [name, `${name}${SHEET_EXT}`]) {
      if (await this.nameTaken(parent, candidate, except))
        return fail('exists', join(parent, candidate))
    }
    return null
  }
}
