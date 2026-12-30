import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join, isAbsolute } from 'node:path'
import { MARKS_CHOICES } from '@core/export/profile'
import type { MarksChoice } from '@core/export/profile'
import { own, put } from '@core/own'
import { viewValuesFit } from '@shared/settings'
import { renameRetrying, writeFileAtomic } from './rootedFs'

export interface RecentProject {
  path: string
  title: string
  /** When it was last open here, its words then, and the goal it had (null: none). */
  at?: number
  words?: number
  goal?: number | null
  /** The symbol and its colour the writer gave all of its sheets (null: none). */
  icon?: string | null
  color?: string | null
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

const isName = (value: unknown): value is string | null =>
  value === null || typeof value === 'string'

/** Where and when a project was last backed up. Machine-specific, so it is not in the project file. */
export interface BackupConfig {
  /** The folder the backups are written to. */
  folder: string
  lastAt: number | null
  /** What the project looked like then (`ProjectBackup.fingerprint`), to tell whether it changed. */
  lastFingerprint: string | null
  lastFile: string | null
  /**
   * The titles the project had when it was backed up here. A backup is named after the title, so
   * with these the backups made before the project was renamed are still found as its own.
   */
  titles?: string[]
}

/**
 * Where the writer was in a project when it was last left on this computer: the group whose sheets
 * were listed, the sheet in the editor (none: the group was read, or nothing was open) and the
 * caret in it, counted as the editor counts. Machine-specific, like the backup.
 */
export interface ProjectPlace {
  group: string
  sheet: string | null
  caret: number | null
}

/** What a format of the export through Pandoc is written with: the writer's choices for it. */
export interface PandocChoice {
  marks: MarksChoice
  comments: boolean
  numberHeadings: boolean
  /** The writer's file that sets the look, or null for Pandoc's own. */
  look: string | null
}

/**
 * How a project is exported through Pandoc on this computer: the format chosen last, and each
 * format's choices. Kept with the app, since a file for the look is this computer's.
 */
export interface PandocKept {
  format: string
  choices: Record<string, PandocChoice>
}

const MAX_RECENT = 10
/** Of how many projects the place, and the choices of the export, are kept: the ones left last. */
const MAX_PLACES = 30

/** Where the window was when it closed, to open it there again. */
export interface WindowState {
  x: number
  y: number
  width: number
  height: number
  maximized: boolean
}

export type AppTheme = 'light' | 'dark' | 'sepia' | 'system'
const THEMES: readonly AppTheme[] = ['light', 'dark', 'sepia', 'system']

/** What the window keeps (`shared/settings.ts`): values by name, which only the page reads. */
export type ViewSettings = Record<string, unknown>

/** The names this version writes into the file. Any other belongs to a later version. */
const KNOWN = [
  'recent',
  'words',
  'backups',
  'places',
  'pandoc',
  'zoteroCollections',
  'zoteroFirst',
  'window',
  'theme',
  'reopenLast',
  'zotero',
  'passages',
  'questions',
  'reader',
  'computer',
  'view',
]
const BACKUP_FIELDS = ['folder', 'lastAt', 'lastFingerprint', 'lastFile', 'titles']
const WINDOW_FIELDS = ['x', 'y', 'width', 'height', 'maximized']

/** The fields of a table that this version does not write: a later version's, kept as they are. */
function unknownFields(value: object, known: readonly string[]): Record<string, unknown> {
  const rest: Record<string, unknown> = {}
  for (const [name, field] of Object.entries(value))
    if (!known.includes(name)) put(rest, name, field)
  return rest
}

/** The works in no collection of the library: what a group shows can be them too. */
export const NO_COLLECTION = 'none'

/** The collection from Zotero each group shows, by project, as the file has them. */
function zoteroCollectionsOf(stored: unknown): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>()
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return out
  for (const [root, groups] of Object.entries(stored)) {
    if (!groups || typeof groups !== 'object' || Array.isArray(groups)) continue
    const kept: Record<string, string> = {}
    for (const [group, key] of Object.entries(groups as Record<string, unknown>))
      if (typeof key === 'string' && (/^[A-Z0-9]{8}$/.test(key) || key === NO_COLLECTION))
        put(kept, group, key)
    if (Object.keys(kept).length > 0) out.set(root, kept)
  }
  return out
}

/** What the writer chose for the index of passages. */
export interface PassagesKept {
  on: boolean
  collections: string[]
  paused: boolean
}

function passagesOf(stored: unknown): PassagesKept {
  const value = (stored ?? {}) as Partial<Record<keyof PassagesKept, unknown>>
  return {
    on: value.on === true,
    collections: (Array.isArray(value.collections) ? (value.collections as unknown[]) : []).filter(
      (key): key is string =>
        typeof key === 'string' && (/^[A-Z0-9]{8}$/.test(key) || key === NO_COLLECTION),
    ),
    paused: value.paused === true,
  }
}

/** What becomes of highlights. Up to 0.18 the file said only whether they are shown. */
const marksOf = (stored: unknown): MarksChoice =>
  stored === true ? 'show' : (MARKS_CHOICES.find((choice) => choice === stored) ?? 'hide')

/** The choices of the export as the file has them; what is none is left out. */
function pandocOf(stored: unknown): Map<string, PandocKept> {
  const out = new Map<string, PandocKept>()
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return out
  for (const [root, value] of Object.entries(stored)) {
    const v = value as Partial<PandocKept> | null
    if (!v || typeof v.format !== 'string' || !v.choices || typeof v.choices !== 'object') continue
    const choices: Record<string, PandocChoice> = {}
    for (const [format, choice] of Object.entries(v.choices)) {
      const c = choice as Partial<PandocChoice> | null
      if (!c || typeof c !== 'object') continue
      put(choices, format, {
        marks: marksOf(c.marks),
        comments: c.comments === true,
        numberHeadings: c.numberHeadings !== false,
        look: typeof c.look === 'string' ? c.look : null,
      })
    }
    out.set(root, { format: v.format, choices })
  }
  return out
}

/**
 * App-level settings in the user data folder. A missing file means the defaults. A file that can no
 * longer be read as settings (cut off by a crash of the computer, half synced) means the defaults
 * too, but it is moved aside first and never written over: the personal dictionary and the backup
 * folders are the writer's, and may still be got out of it by hand.
 *
 * This is the one place the app keeps its own settings in. The page has none of its own: what the
 * window remembers (language, writing face, shortcuts, its columns) is the `view` here, which the
 * page reads at its start and writes through the main process.
 */
export class SettingsStore {
  private recent: RecentProject[] = []
  /** The personal dictionary: words the spelling check accepts in every project. */
  private words: string[] = []
  /** The backup of each project, by the project's folder. */
  private backups: Record<string, BackupConfig> = {}
  /** Where each project was left, by the project's folder, the one left last at the end. */
  private places = new Map<string, ProjectPlace>()
  /** How each project is exported through Pandoc, by its folder, the one exported last at the end. */
  private pandoc = new Map<string, PandocKept>()
  private chosenCollections = new Map<string, Record<string, string>>()
  private window: WindowState | null = null
  /** The theme the renderer last chose, so the next window opens in its colours. */
  private theme: AppTheme | null = null
  /** Whether the next start opens the project that was open last (off: the welcome screen). */
  private reopenLast = false
  /** Whether the marks from the writer's Zotero are shown (off: Zotero is not asked for anything). */
  private zotero = false
  /** The index of passages in the PDFs from Zotero: whether there is one, and of which collections. */
  private passages: PassagesKept = { on: false, collections: [], paused: false }
  /** Whether questions in the text are answered from those passages. */
  private questions = false
  /** The program that reads for the answers, where the writer named it; it is looked for else. */
  private reader: string | null = null
  /** What names this computer in the versions of a project (see `ProjectHistory`). */
  private computer: string | null = null
  /** What the window keeps. */
  private view: ViewSettings = {}
  /** What a later version of the app wrote into the file: kept as it is, and written back. */
  private extra: Record<string, unknown> = {}
  /** The same inside a project's backup entry, by the project's folder, and inside the window's. */
  private backupExtra: Record<string, Record<string, unknown>> = {}
  private windowExtra: Record<string, unknown> = {}
  private readonly file: string
  /** The file is there and could not be read: nothing is written over it in this run. */
  private unreadable = false

  constructor(
    userDataDir: string,
    private readonly log?: (message: string, cause?: unknown) => void,
  ) {
    this.file = join(userDataDir, 'settings.json')
  }

  async load(): Promise<void> {
    let text: string
    try {
      text = await this.read()
    } catch (cause) {
      // No settings yet: the defaults stand.
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return
      // The file is there and cannot be read now (no permission, held by another program, a disk
      // that fails). That is not "no settings": this run has the defaults and writes nothing over
      // the file, which holds the dictionary, the backup folders and the shortcuts.
      this.unreadable = true
      this.log?.('the settings could not be read: they are left as they are in this run', cause)
      return
    }
    try {
      const data: unknown = JSON.parse(text)
      if (typeof data !== 'object' || data === null || Array.isArray(data))
        throw new Error('not a table of settings')
      const stored = (data as { words?: unknown }).words
      this.words = Array.isArray(stored)
        ? stored.filter((w): w is string => typeof w === 'string')
        : []
      const list = (data as { recent?: unknown }).recent
      if (Array.isArray(list)) {
        this.recent = list
          .filter(
            (e): e is RecentProject => typeof e?.path === 'string' && typeof e?.title === 'string',
          )
          .slice(0, MAX_RECENT)
          // The file can be edited by hand: what is no number, or no name, is as good as not known.
          .map(({ at, words, goal, icon, color, ...rest }) => ({
            ...rest,
            ...(isCount(at) ? { at } : {}),
            ...(isCount(words) ? { words } : {}),
            ...(isCount(goal) || goal === null ? { goal } : {}),
            ...(isName(icon) ? { icon } : {}),
            ...(isName(color) ? { color } : {}),
          }))
      }
      const backups = (data as { backups?: unknown }).backups
      this.backups = {}
      this.backupExtra = {}
      if (backups && typeof backups === 'object') {
        for (const [root, value] of Object.entries(backups)) {
          const v = value as Partial<BackupConfig> | null
          if (v && typeof v.folder === 'string') {
            put(this.backupExtra, root, unknownFields(v, BACKUP_FIELDS))
            put(this.backups, root, {
              folder: v.folder,
              lastAt: typeof v.lastAt === 'number' ? v.lastAt : null,
              lastFingerprint: typeof v.lastFingerprint === 'string' ? v.lastFingerprint : null,
              lastFile: typeof v.lastFile === 'string' ? v.lastFile : null,
              ...(Array.isArray(v.titles)
                ? { titles: v.titles.filter((t): t is string => typeof t === 'string') }
                : {}),
            })
          }
        }
      }
      const places = (data as { places?: unknown }).places
      this.places = new Map()
      if (places && typeof places === 'object' && !Array.isArray(places)) {
        for (const [root, value] of Object.entries(places)) {
          const v = value as Partial<ProjectPlace> | null
          if (!v || typeof v.group !== 'string') continue
          this.places.set(root, {
            group: v.group,
            sheet: typeof v.sheet === 'string' ? v.sheet : null,
            caret:
              typeof v.caret === 'number' && Number.isInteger(v.caret) && v.caret >= 0
                ? v.caret
                : null,
          })
        }
      }
      this.pandoc = pandocOf((data as { pandoc?: unknown }).pandoc)
      // Before 2026-12-22 a group could only show one first, under another name: that is its choice.
      const collections = data as { zoteroCollections?: unknown; zoteroFirst?: unknown }
      this.chosenCollections = zoteroCollectionsOf(
        collections.zoteroCollections ?? collections.zoteroFirst,
      )
      const w = (data as { window?: Partial<WindowState> | null }).window
      this.window =
        w && [w.x, w.y, w.width, w.height].every((n) => typeof n === 'number' && Number.isFinite(n))
          ? {
              x: w.x!,
              y: w.y!,
              width: w.width!,
              height: w.height!,
              maximized: w.maximized === true,
            }
          : null
      this.windowExtra = this.window && w ? unknownFields(w, WINDOW_FIELDS) : {}
      const theme = (data as { theme?: unknown }).theme
      this.theme = THEMES.includes(theme as AppTheme) ? (theme as AppTheme) : null
      this.reopenLast = (data as { reopenLast?: unknown }).reopenLast === true
      this.zotero = (data as { zotero?: unknown }).zotero === true
      this.passages = passagesOf((data as { passages?: unknown }).passages)
      this.questions = (data as { questions?: unknown }).questions === true
      const { reader } = data as { reader?: unknown }
      this.reader = typeof reader === 'string' && isAbsolute(reader) ? reader : null
      const computer = (data as { computer?: unknown }).computer
      this.computer =
        typeof computer === 'string' && /^[0-9a-z]{4,32}$/.test(computer) ? computer : null
      const view = (data as { view?: unknown }).view
      this.view = {}
      if (view && typeof view === 'object' && !Array.isArray(view))
        for (const [name, value] of Object.entries(view)) put(this.view, name, value)
      this.extra = {}
      for (const [name, value] of Object.entries(data))
        if (!KNOWN.includes(name)) put(this.extra, name, value)
    } catch (cause) {
      this.recent = []
      this.words = []
      this.backups = {}
      this.backupExtra = {}
      this.places = new Map()
      this.pandoc = new Map()
      this.chosenCollections = new Map()
      this.window = null
      this.windowExtra = {}
      this.theme = null
      this.reopenLast = false
      this.zotero = false
      this.passages = passagesOf(null)
      this.questions = false
      this.reader = null
      this.computer = null
      this.view = {}
      this.extra = {}
      // An empty file holds nothing to keep.
      if (text.trim() !== '') await this.setAside(cause)
    }
  }

  /**
   * The file's text. On Windows a file that a scanner holds for a moment is tried again for about
   * a second (as `renameRetrying` does); elsewhere such an error is real and comes back at once.
   */
  private async read(): Promise<string> {
    for (let delay = 20; ; delay *= 2) {
      try {
        return await readFile(this.file, 'utf8')
      } catch (cause) {
        const code = (cause as NodeJS.ErrnoException).code ?? ''
        const held = process.platform === 'win32' && ['EBUSY', 'EPERM', 'EACCES'].includes(code)
        if (!held || delay > 640) throw cause
        await new Promise<void>((done) => setTimeout(done, delay))
      }
    }
  }

  /**
   * Moves the settings file that could not be read out of the way (`settings-damaged-<when>.json`
   * beside it), so that the next save starts a new file instead of writing over this one.
   */
  private async setAside(cause: unknown): Promise<void> {
    const when = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
    const aside = join(dirname(this.file), `settings-damaged-${when}.json`)
    try {
      await renameRetrying(this.file, aside)
      this.log?.(`the settings could not be read and were set aside: ${aside}`, cause)
    } catch (failed) {
      this.log?.('the settings could not be read, and could not be set aside', failed)
    }
  }

  /** This computer's id, made up at first use. It never leaves the computer except in the versions it takes. */
  async computerId(): Promise<string> {
    if (this.computer === null) {
      this.computer = randomBytes(4).toString('hex')
      await this.save().catch(() => undefined)
    }
    return this.computer
  }

  windowState(): WindowState | null {
    return this.window
  }

  async setWindowState(state: WindowState): Promise<void> {
    this.window = state
    await this.save()
  }

  appTheme(): AppTheme | null {
    return this.theme
  }

  async setAppTheme(theme: AppTheme): Promise<void> {
    if (this.theme === theme) return
    this.theme = theme
    await this.save()
  }

  /** What the window keeps. */
  viewSettings(): Readonly<ViewSettings> {
    return this.view
  }

  /**
   * Sets some of the window's values; null takes one out. False, and nothing is changed, when the
   * list would become more than the file keeps: each change is checked where it comes in, but
   * many of them must not add up without end.
   */
  async setViewSettings(values: Readonly<ViewSettings>): Promise<boolean> {
    const next: ViewSettings = {}
    for (const [name, value] of Object.entries(this.view)) put(next, name, value)
    let changed = false
    for (const [name, value] of Object.entries(values)) {
      const before = own(next, name)
      if (value === null) {
        if (before === undefined) continue
        delete next[name]
      } else {
        if (JSON.stringify(before) === JSON.stringify(value)) continue
        put<unknown>(next, name, value)
      }
      changed = true
    }
    if (!changed) return true
    if (!viewValuesFit(next)) return false
    this.view = next
    await this.save()
    return true
  }

  reopensLastProject(): boolean {
    return this.reopenLast
  }

  async setReopenLastProject(on: boolean): Promise<void> {
    if (this.reopenLast === on) return
    this.reopenLast = on
    await this.save()
  }

  zoteroOn(): boolean {
    return this.zotero
  }

  async setZoteroOn(on: boolean): Promise<void> {
    if (this.zotero === on) return
    this.zotero = on
    await this.save()
  }

  passagesKept(): PassagesKept {
    return this.passages
  }

  async setPassages(kept: PassagesKept): Promise<void> {
    this.passages = kept
    await this.save()
  }

  /** Whether the writer wanted answers to their questions too, and not the passages alone. */
  wantsAnswers(): boolean {
    return this.questions
  }

  async setWantsAnswers(on: boolean): Promise<void> {
    this.questions = on
    await this.save()
  }

  readerProgram(): string | null {
    return this.reader
  }

  async setReaderProgram(path: string): Promise<void> {
    this.reader = path
    await this.save()
  }

  recentProjects(): readonly RecentProject[] {
    return this.recent
  }

  backupConfig(root: string): BackupConfig | null {
    return own(this.backups, root) ?? null
  }

  async setBackupConfig(root: string, config: BackupConfig | null): Promise<void> {
    // A later version's fields go with the entry, and with the folder they were written for.
    if (config === null || own(this.backups, root)?.folder !== config.folder)
      delete this.backupExtra[root]
    if (config === null) delete this.backups[root]
    else put(this.backups, root, config)
    await this.save()
  }

  /** Where the project in this folder was left, if this computer knows. */
  projectPlace(root: string): ProjectPlace | null {
    return this.places.get(root) ?? null
  }

  /** Keeps where a project was left. The file is written only when the place is another. */
  async setProjectPlace(root: string, place: ProjectPlace): Promise<void> {
    const before = this.places.get(root)
    const same =
      before?.group === place.group && before.sheet === place.sheet && before.caret === place.caret
    // Left last: it goes to the end, and the projects left longest ago give way.
    this.places.delete(root)
    this.places.set(root, { group: place.group, sheet: place.sheet, caret: place.caret })
    for (const other of this.places.keys()) {
      if (this.places.size <= MAX_PLACES) break
      this.places.delete(other)
    }
    if (!same) await this.save()
  }

  /** How the project in this folder is exported through Pandoc, if it was on this computer. */
  pandocKept(root: string): PandocKept | null {
    return this.pandoc.get(root) ?? null
  }

  async setPandocKept(root: string, kept: PandocKept): Promise<void> {
    if (JSON.stringify(this.pandoc.get(root)) === JSON.stringify(kept)) return
    this.pandoc.delete(root)
    this.pandoc.set(root, kept)
    for (const other of this.pandoc.keys()) {
      if (this.pandoc.size <= MAX_PLACES) break
      this.pandoc.delete(other)
    }
    await this.save()
  }

  /**
   * The collection from Zotero each group of the project in this folder shows, by the group's path
   * ('' for all sheets). It belongs to this computer and its Zotero, not to the project: the
   * project file goes to others, whose Zotero has other collections, and its versions do not
   * change for it.
   */
  zoteroCollections(root: string): Record<string, string> {
    return { ...this.chosenCollections.get(root) }
  }

  /** The collection a group shows; null for all of them. */
  async setZoteroCollection(root: string, group: string, collection: string | null): Promise<void> {
    const kept = { ...this.chosenCollections.get(root) }
    if (collection === null) delete kept[group]
    else put(kept, group, collection)
    this.chosenCollections.delete(root)
    if (Object.keys(kept).length > 0) this.chosenCollections.set(root, kept)
    for (const other of this.chosenCollections.keys()) {
      if (this.chosenCollections.size <= MAX_PLACES) break
      this.chosenCollections.delete(other)
    }
    await this.save()
  }

  personalWords(): readonly string[] {
    return this.words
  }

  async addPersonalWord(word: string): Promise<void> {
    const clean = word.trim()
    if (clean === '' || /[\r\n]/.test(clean) || this.words.includes(clean)) return
    this.words = [...this.words, clean].sort((a, b) => a.localeCompare(b))
    await this.save()
  }

  /** Puts a project at the top of the list. What is not said of it stays as it was known. */
  async addRecent(project: RecentProject): Promise<void> {
    const known = this.recent.find((p) => p.path === project.path)
    this.recent = [
      { ...known, ...project },
      ...this.recent.filter((p) => p.path !== project.path),
    ].slice(0, MAX_RECENT)
    await this.save()
  }

  async removeRecent(path: string): Promise<void> {
    this.recent = this.recent.filter((p) => p.path !== path)
    await this.save()
  }

  /** The write in progress: saves follow one another, so the newest state is the last on disk. */
  private saving: Promise<void> = Promise.resolve()

  private save(): Promise<void> {
    if (this.unreadable) return Promise.resolve()
    const write = (): Promise<void> =>
      writeFileAtomic(
        this.file,
        JSON.stringify(
          {
            ...this.extra,
            recent: this.recent,
            words: this.words,
            backups: Object.fromEntries(
              Object.entries(this.backups).map(([root, config]) => [
                root,
                { ...own(this.backupExtra, root), ...config },
              ]),
            ),
            places: Object.fromEntries(this.places),
            pandoc: Object.fromEntries(this.pandoc),
            zoteroCollections: Object.fromEntries(this.chosenCollections),
            window: this.window && { ...this.windowExtra, ...this.window },
            theme: this.theme,
            reopenLast: this.reopenLast,
            zotero: this.zotero,
            passages: this.passages,
            questions: this.questions,
            ...(this.reader === null ? {} : { reader: this.reader }),
            computer: this.computer,
            view: this.view,
          },
          null,
          2,
        ),
      )
    // Each write takes the state as it is when its turn comes; a failed one does not stop the next.
    const run = this.saving.then(write, write)
    this.saving = run.catch(() => undefined)
    return run
  }
}
