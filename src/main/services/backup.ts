import { createHash } from 'node:crypto'
import { mkdir, open, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import {
  BACKUP_NOTES_DIR,
  backupFileName,
  backupsToDelete,
  readBackupName,
} from '@core/history/backup'
import type { BackupFile } from '@core/history/backup'
import { MANIFEST_FILE } from '@core/project/paths'
import { isInside } from '../security/paths'
import type { BackupConfig } from './settings'
import { isCompressedAlready, writeZip } from './zip'
import type { ZipEntry } from './zip'
import { renameRetrying } from './rootedFs'

export type BackupOutcome =
  | { status: 'done'; file: string }
  | { status: 'unchanged' }
  | { status: 'no_folder' }
  /** The folder is not there (a drive that is not plugged in) or cannot be written to. */
  | { status: 'unreachable' }
  /** The project's own folder cannot be read, or has no project file: there is nothing to save. */
  | { status: 'no_project' }
  /**
   * A folder or a file inside the project is there and cannot be read (`path`, from the project's
   * folder): no backup is made, since one without it would pass for a backup of the whole project.
   */
  | { status: 'unreadable'; path: string }

/**
 * A folder or a file of the project that is there and cannot be read: no permission, a disk that
 * fails. `path` is its place in the project, empty for the project's own folder.
 */
export class UnreadableError extends Error {
  constructor(
    readonly path: string,
    cause: unknown,
  ) {
    super(`${path || 'the project folder'} cannot be read`, { cause })
  }
}

/**
 * What a look at `path` in the project gives, or null for a folder or file that is no longer there
 * (it was removed while the project was read). Anything else that keeps it from being read is
 * raised: left out without a word, its files would be missing from the backup.
 */
async function unlessGone<T>(path: string, look: Promise<T>): Promise<T | null> {
  try {
    return await look
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw new UnreadableError(path, cause)
  }
}

export interface BackupDeps {
  root: string
  title: () => string
  config: () => BackupConfig | null
  save: (config: BackupConfig) => Promise<void>
  /** Moves a file to the system trash: old backups are thinned out, never deleted for good. */
  trash: (absPath: string) => Promise<void>
  now?: () => number
  log?: (message: string, cause?: unknown) => void
  /** The computer the app runs on: its name goes into a backup's name, its id names its note. */
  computer?: { id: string; name: string }
}

/** What a computer says in the project of its backups: its name and when it last made one. */
export interface BackupNote {
  computer: string
  at: number
}

/**
 * A half-written backup that nothing has written to for this long is left over from an app that was
 * ended in the middle of it, and is removed. One that another computer is writing into the same
 * folder is younger: a backup that runs touches its file all the time.
 */
const STALE_TEMP_MS = 60 * 60 * 1000

/** Folders and files of the project that are not backed up: made again by the export, or from outside. */
const SKIPPED_TOP_LEVEL = new Set(['_build', 'node_modules'])

/**
 * A backup of one project: a zip of the project folder, history included, in a folder
 * the writer chose, named with the title and the time. Made as a hidden temporary file in that
 * folder and renamed when it is complete, so the folder never holds a half-written backup. Old
 * backups of this project are thinned out (`backupsToDelete`), to the system trash. Runs are
 * queued, so two never write at once.
 *
 * The folder is this computer's (a path means nothing on another one), but that the project is
 * backed up is worth knowing on every computer it is synced to. So after a backup the computer
 * leaves a note in the project's hidden folder (`.ezetta/backups/<id>.json`), a file of its own
 * that no other computer writes; the notes are no part of a backup and do not count as a change
 * of the project.
 */
/**
 * Has the system write a file (or, where it can, a folder's list of names) to the disk. A file is
 * opened for writing: Windows flushes only a handle that may write.
 */
async function flushed(path: string, folder = false): Promise<void> {
  const handle = await open(path, folder ? 'r' : 'r+')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** The hidden name a file has while it is written, before it gets its own. */
const TEMPORARY = /^\..*\.tmp$/

export class ProjectBackup {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: BackupDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }

  /**
   * The titles a backup of this project may be named after: the one it has, and those it had when
   * it was backed up before (a backup's name starts with the title, and a project can be renamed).
   */
  private titles(): string[] {
    return [...new Set([this.deps.title(), ...(this.deps.config()?.titles ?? [])])]
  }

  /** What a file's name says of a backup of this project, or null when it is not one. */
  private readName(name: string): ReturnType<typeof readBackupName> {
    for (const title of this.titles()) {
      const read = readBackupName(name, title)
      if (read !== null) return read
    }
    return null
  }

  /**
   * The files to put in a backup, with their names inside the archive. All of them or none: a
   * folder or file that cannot be read ends the walk with an `UnreadableError`.
   */
  private async entries(): Promise<ZipEntry[]> {
    const top = basename(resolve(this.deps.root))
    const out: ZipEntry[] = []
    const walk = async (dir: string): Promise<void> => {
      const entries =
        (await unlessGone(
          dir,
          readdir(join(this.deps.root, ...(dir ? dir.split('/') : [])), { withFileTypes: true }),
        )) ?? []
      for (const entry of entries) {
        const path = dir ? `${dir}/${entry.name}` : entry.name
        if (!dir && SKIPPED_TOP_LEVEL.has(entry.name)) continue
        if (path === BACKUP_NOTES_DIR) continue
        if (entry.isSymbolicLink()) continue
        // A file being written (a sheet saved a moment ago): half of it, and gone in a moment.
        if (TEMPORARY.test(entry.name)) continue
        if (entry.isDirectory()) await walk(path)
        else if (entry.isFile()) {
          const abs = join(this.deps.root, ...path.split('/'))
          const info = await unlessGone(path, stat(abs))
          if (info) {
            const name = `${top}/${path}`
            // Compressing an image or a stored git object again only costs time.
            out.push({
              name,
              path: abs,
              mtime: info.mtimeMs,
              store: isCompressedAlready(path),
              size: info.size,
            })
          }
        }
      }
    }
    await walk('')
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }

  /** True while the project's folder can be read and holds its project file. */
  private projectThere(): Promise<boolean> {
    return stat(join(this.deps.root, MANIFEST_FILE)).then(
      (info) => info.isFile(),
      () => false,
    )
  }

  /**
   * What the project looks like: its files with their sizes and times. Equal while nothing changed.
   * Fails with an `UnreadableError` while a folder or file of the project cannot be read.
   */
  async fingerprint(): Promise<string> {
    const hash = createHash('sha1')
    for (const entry of await this.entries()) {
      const info = await stat(entry.path).catch(() => null)
      if (info) hash.update(`${entry.name}\u0000${info.size}\u0000${Math.floor(info.mtimeMs)}\n`)
    }
    return hash.digest('hex')
  }

  /** Whether the folder can be used: it exists, is not inside the project, and can be written to. */
  async folderProblem(folder: string): Promise<'missing' | 'inside' | 'unwritable' | null> {
    const info = await stat(folder).catch(() => null)
    if (!info?.isDirectory()) return 'missing'
    if (
      resolve(folder) === resolve(this.deps.root) ||
      isInside(resolve(this.deps.root), resolve(folder))
    )
      return 'inside'
    const probe = join(folder, `.ezetta-${process.pid}-${Date.now()}.tmp`)
    try {
      await writeFile(probe, '')
      await unlink(probe)
      return null
    } catch {
      return 'unwritable'
    }
  }

  /** The backups of this project in the folder, newest first. */
  async list(): Promise<BackupFile[]> {
    const folder = this.deps.config()?.folder
    if (!folder) return []
    const names = await readdir(folder).catch(() => [])
    const files: BackupFile[] = []
    for (const name of names) {
      const read = this.readName(name)
      if (read === null) continue
      const info = await stat(join(folder, name)).catch(() => null)
      if (info?.isFile())
        files.push({ name, time: read.time, size: info.size, computer: read.computer })
    }
    return files.sort((a, b) => b.time - a.time)
  }

  /**
   * Makes a backup now. Unless `force`, nothing is made while nothing changed since the last one,
   * and nothing at all while a part of the project cannot be read: the outcome says which.
   */
  run(options: { force?: boolean; signal?: AbortSignal } = {}): Promise<BackupOutcome> {
    return this.serial<BackupOutcome>(async () => {
      const config = this.deps.config()
      if (!config) return { status: 'no_folder' }
      if ((await this.folderProblem(config.folder)) !== null) return { status: 'unreachable' }
      // A project whose folder is gone (a drive unplugged, a folder moved) reads as no files at
      // all. An archive of that would be the newest backup, and count when the old ones are thinned.
      if (!(await this.projectThere())) return { status: 'no_project' }
      await this.sweep(config.folder)
      const fingerprint = await this.fingerprint()
      if (!options.force && fingerprint === config.lastFingerprint) return { status: 'unchanged' }

      const time = this.now()
      const name = backupFileName(this.deps.title(), time, this.computerName())
      const target = join(config.folder, name)
      const temp = join(config.folder, `.${name}.tmp`)
      try {
        const { gone } = await writeZip(temp, await this.entries(), options.signal)
        // Removed or renamed after the list was made: it is not in the project any more either.
        if (gone.length > 0) this.deps.log?.('left out of the backup, gone while it was made', gone)
        // On the disk before it gets its name: older backups are thinned out right after, and an
        // archive that only the system's cache holds is cut short when a stick is pulled.
        await flushed(temp)
        await renameRetrying(temp, target)
        await flushed(config.folder, true).catch(() => undefined)
      } catch (cause) {
        await unlink(temp).catch(() => undefined)
        throw cause
      }
      // The settings as they are now: the writer may have turned backups off or chosen another
      // folder while this one was written. Then they stay as the writer left them.
      const now = this.deps.config()
      const still = now !== null && now.folder === config.folder
      if (still)
        await this.deps.save({
          ...now,
          lastAt: time,
          lastFingerprint: fingerprint,
          lastFile: name,
          titles: this.titles(),
        })
      await this.leaveNote(time)
      if (still) await this.thin(time)
      return { status: 'done', file: name }
    }).catch((cause: unknown) => {
      if (!(cause instanceof UnreadableError)) throw cause
      this.deps.log?.('no backup was made', cause)
      return cause.path === ''
        ? { status: 'no_project' }
        : { status: 'unreadable', path: cause.path }
    })
  }

  /**
   * Removes what backups of this project left half-written in the folder (the hidden file a backup
   * is written to before it gets its name), when the app was ended while one was being made.
   * Nothing else in the folder is looked at, and nothing that is still being written.
   */
  private async sweep(folder: string): Promise<void> {
    for (const name of await readdir(folder).catch(() => [] as string[])) {
      const backup = /^\.(.+\.zip)\.tmp$/.exec(name)?.[1]
      if (!backup || this.readName(backup) === null) continue
      const file = join(folder, name)
      const info = await stat(file).catch(() => null)
      if (info?.isFile() && this.now() - info.mtimeMs > STALE_TEMP_MS)
        await unlink(file).catch((cause) =>
          this.deps.log?.('a half-written backup could not be removed', cause),
        )
    }
  }

  private computerName(): string {
    return this.deps.computer ? this.deps.computer.name || this.deps.computer.id : ''
  }

  private notesDir(): string {
    return join(this.deps.root, ...BACKUP_NOTES_DIR.split('/'))
  }

  /** Says in the project that this computer backed it up. A failure is logged: the backup is made. */
  private async leaveNote(at: number): Promise<void> {
    const computer = this.deps.computer
    if (!computer) return
    try {
      await mkdir(this.notesDir(), { recursive: true })
      const file = join(this.notesDir(), `${computer.id}.json`)
      const temp = `${file}.${process.pid}.tmp`
      await writeFile(temp, JSON.stringify({ computer: this.computerName(), at }))
      await renameRetrying(temp, file)
    } catch (cause) {
      this.deps.log?.('the note of the backup could not be written', cause)
    }
  }

  /** The newest backup another computer says it made of this project, or null. */
  async elsewhere(): Promise<BackupNote | null> {
    let newest: BackupNote | null = null
    for (const name of await readdir(this.notesDir()).catch(() => [] as string[])) {
      if (!name.endsWith('.json') || name === `${this.deps.computer?.id ?? ''}.json`) continue
      try {
        const data: unknown = JSON.parse(await readFile(join(this.notesDir(), name), 'utf8'))
        const { computer, at } = data as { computer?: unknown; at?: unknown }
        if (typeof computer !== 'string' || typeof at !== 'number' || !Number.isFinite(at)) continue
        if (newest === null || at > newest.at) newest = { computer: computer.slice(0, 80), at }
      } catch {
        // Not a note, or one that is still being synced: the next look reads it.
      }
    }
    return newest
  }

  /** Moves the backups that are no longer needed to the trash. A failure is logged, never raised. */
  private async thin(now: number): Promise<void> {
    const folder = this.deps.config()?.folder
    if (!folder) return
    try {
      for (const file of backupsToDelete(await this.list(), now))
        await this.deps
          .trash(join(folder, file.name))
          .catch((cause) => this.deps.log?.('could not trash a backup', cause))
    } catch (cause) {
      this.deps.log?.('thinning backups failed', cause)
    }
  }
}
