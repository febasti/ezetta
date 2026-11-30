import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { renameRetrying, writeFileAtomic } from './rootedFs'

export interface RecentProject {
  path: string
  title: string
}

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

const MAX_RECENT = 10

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

/**
 * App-level settings in the user data folder. A missing file means the defaults. A file that can no
 * longer be read as settings (cut off by a crash of the computer, half synced) means the defaults
 * too, but it is moved aside first and never written over: the personal dictionary and the backup
 * folders are the writer's, and may still be got out of it by hand.
 */
export class SettingsStore {
  private recent: RecentProject[] = []
  /** The personal dictionary: words the spelling check accepts in every project. */
  private words: string[] = []
  /** The backup of each project, by the project's folder. */
  private backups: Record<string, BackupConfig> = {}
  private window: WindowState | null = null
  /** The theme the renderer last chose, so the next window opens in its colours. */
  private theme: AppTheme | null = null
  /** Whether the next start opens the project that was open last (off: the welcome screen). */
  private reopenLast = false
  /** What names this computer in the versions of a project (see `ProjectHistory`). */
  private computer: string | null = null
  private readonly file: string

  constructor(
    userDataDir: string,
    private readonly log?: (message: string, cause?: unknown) => void,
  ) {
    this.file = join(userDataDir, 'settings.json')
  }

  async load(): Promise<void> {
    let text: string
    try {
      text = await readFile(this.file, 'utf8')
    } catch {
      return // no settings yet: the defaults stand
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
      }
      const backups = (data as { backups?: unknown }).backups
      this.backups = {}
      if (backups && typeof backups === 'object') {
        for (const [root, value] of Object.entries(backups)) {
          const v = value as Partial<BackupConfig> | null
          if (v && typeof v.folder === 'string')
            this.backups[root] = {
              folder: v.folder,
              lastAt: typeof v.lastAt === 'number' ? v.lastAt : null,
              lastFingerprint: typeof v.lastFingerprint === 'string' ? v.lastFingerprint : null,
              lastFile: typeof v.lastFile === 'string' ? v.lastFile : null,
              ...(Array.isArray(v.titles)
                ? { titles: v.titles.filter((t): t is string => typeof t === 'string') }
                : {}),
            }
        }
      }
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
      const theme = (data as { theme?: unknown }).theme
      this.theme = THEMES.includes(theme as AppTheme) ? (theme as AppTheme) : null
      this.reopenLast = (data as { reopenLast?: unknown }).reopenLast === true
      const computer = (data as { computer?: unknown }).computer
      this.computer =
        typeof computer === 'string' && /^[0-9a-z]{4,32}$/.test(computer) ? computer : null
    } catch (cause) {
      this.recent = []
      this.words = []
      this.backups = {}
      this.window = null
      this.theme = null
      this.reopenLast = false
      this.computer = null
      // An empty file holds nothing to keep.
      if (text.trim() !== '') await this.setAside(cause)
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

  reopensLastProject(): boolean {
    return this.reopenLast
  }

  async setReopenLastProject(on: boolean): Promise<void> {
    if (this.reopenLast === on) return
    this.reopenLast = on
    await this.save()
  }

  recentProjects(): readonly RecentProject[] {
    return this.recent
  }

  backupConfig(root: string): BackupConfig | null {
    return this.backups[root] ?? null
  }

  async setBackupConfig(root: string, config: BackupConfig | null): Promise<void> {
    if (config === null) delete this.backups[root]
    else this.backups[root] = config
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

  async addRecent(project: RecentProject): Promise<void> {
    this.recent = [project, ...this.recent.filter((p) => p.path !== project.path)].slice(
      0,
      MAX_RECENT,
    )
    await this.save()
  }

  async removeRecent(path: string): Promise<void> {
    this.recent = this.recent.filter((p) => p.path !== path)
    await this.save()
  }

  /** The write in progress: saves follow one another, so the newest state is the last on disk. */
  private saving: Promise<void> = Promise.resolve()

  private save(): Promise<void> {
    const write = (): Promise<void> =>
      writeFileAtomic(
        this.file,
        JSON.stringify(
          {
            recent: this.recent,
            words: this.words,
            backups: this.backups,
            window: this.window,
            theme: this.theme,
            reopenLast: this.reopenLast,
            computer: this.computer,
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
