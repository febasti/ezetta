import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import {
  BACKUP_NOTES_DIR,
  backupFileName,
  backupsToDelete,
  readBackupName,
} from '@core/history/backup'
import type { BackupFile } from '@core/history/backup'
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

  /** The files to put in a backup, with their names inside the archive. */
  private async entries(): Promise<ZipEntry[]> {
    const top = basename(resolve(this.deps.root))
    const out: ZipEntry[] = []
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(join(this.deps.root, ...(dir ? dir.split('/') : [])), {
        withFileTypes: true,
      }).catch(() => [])
      for (const entry of entries) {
        const path = dir ? `${dir}/${entry.name}` : entry.name
        if (!dir && SKIPPED_TOP_LEVEL.has(entry.name)) continue
        if (path === BACKUP_NOTES_DIR) continue
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) await walk(path)
        else if (entry.isFile()) {
          const abs = join(this.deps.root, ...path.split('/'))
          const info = await stat(abs).catch(() => null)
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

  /** What the project looks like: its files with their sizes and times. Equal while nothing changed. */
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

  /** Makes a backup now. Unless `force`, nothing is made while nothing changed since the last one. */
  run(options: { force?: boolean; signal?: AbortSignal } = {}): Promise<BackupOutcome> {
    return this.serial(async () => {
      const config = this.deps.config()
      if (!config) return { status: 'no_folder' }
      if ((await this.folderProblem(config.folder)) !== null) return { status: 'unreachable' }
      await this.sweep(config.folder)
      const fingerprint = await this.fingerprint()
      if (!options.force && fingerprint === config.lastFingerprint) return { status: 'unchanged' }

      const time = this.now()
      const name = backupFileName(this.deps.title(), time, this.computerName())
      const target = join(config.folder, name)
      const temp = join(config.folder, `.${name}.tmp`)
      try {
        await writeZip(temp, await this.entries(), options.signal)
        await renameRetrying(temp, target)
      } catch (cause) {
        await unlink(temp).catch(() => undefined)
        throw cause
      }
      await this.deps.save({
        ...config,
        lastAt: time,
        lastFingerprint: fingerprint,
        lastFile: name,
        titles: this.titles(),
      })
      await this.leaveNote(time)
      await this.thin(time)
      return { status: 'done', file: name }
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
