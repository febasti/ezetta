import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { MAX_ASSET_BYTES } from '@core/project/assets'
import { SHEET_EXT, isSafeRelativePath, newSheetName } from '@core/project/paths'
import type { FileSystem } from '@core/ports'
import { readLeftAt } from '@core/project/leftAt'
import type { ShownPiece } from '@core/project/leftAt'
import { ProjectSession } from '@core/project/session'
import type { OpError, Outcome, ProjectSnapshot } from '@core/project/session'
import type { SearchEngine } from '@core/search/job'
import type { SearchOptions } from '@core/search/search'
import { fileReason, UNKNOWN_FILE_REASON } from '@core/fileReason'
import { IpcFailure } from '@shared/ipc'
import { ioFailure } from '../ipc/dispatch'
import type { ProjectChangedDto } from '@shared/project'
import { isInside, realFileInside } from '../security/paths'
import { createRootedFs, externalPathAllowed, renameRetrying } from './rootedFs'
import type { SettingsStore } from './settings'
import { ProjectBackup } from './backup'
import { ZipError, extractZip, folderHolding, listZip } from './unzip'
import type { BackupOutcome } from './backup'
import { compareConflictCopy, findConflictCopies } from './conflictCopies'
import type { ConflictCopy } from './conflictCopies'
import { ProjectHistory, isFileError } from './history'
import type { VersionChanges, VersionEntry, VersionFile } from './history'
import { prepareExample } from './exampleProject'
import type { ExampleLanguage } from './exampleProject'
import { watchProject } from './watcher'
import type { ProjectWatcher } from './watcher'
import {
  AUTO_INTERVAL_MS,
  MAX_VERSIONED_BYTES,
  isBinary,
  isVersioned,
} from '@core/history/versions'
import { backupDue } from '@core/history/backup'
import type { BackupFile } from '@core/history/backup'
import type { BackupStatusDto } from '@shared/backup'
import type { VersionKind } from '@core/history/versions'

export interface ProjectHostDeps {
  settings: SettingsStore
  trashItem: (absPath: string) => Promise<void>
  pickFolderToOpen: (title: string) => Promise<string | null>
  /** Asks for the location and name of a new project folder. */
  pickNewProjectPath: (title: string) => Promise<string | null>
  /** Asks for an image file anywhere on the computer. */
  pickImageFile: (title: string, filterName: string) => Promise<string | null>
  /** The system dialog to pick the folder backups are written to. */
  pickBackupFolder: (title: string) => Promise<string | null>
  /** The system dialog to pick a backup file (a zip). */
  pickBackupFile: (title: string, filterName: string) => Promise<string | null>
  /** The system dialog to pick the folder a backup is unpacked into. */
  pickRestoreFolder: (title: string) => Promise<string | null>
  /** The system dialog to pick a BibTeX file. */
  pickBibliographyFile: (title: string, filterName: string) => Promise<string | null>
  emitChanged: (payload: ProjectChangedDto) => void
  /** The versions could not be read: they were set aside as `folder`, and new ones begun. */
  emitVersionsSetAside?: (payload: { folder: string }) => void
  /** Conflict copies appeared in the project folder, or went. */
  emitConflicts?: (payload: { conflicts: ConflictCopy[] }) => void
  log: (message: string, cause?: unknown) => void
  /** Who searches the sheets by regular expression: a thread with a time limit. Tests go without. */
  search?: SearchEngine
  watch?: typeof watchProject
  /** The versions of a project folder. Tests pass a fake. */
  history?: (root: string) => ProjectHistory
  /** Milliseconds between automatic versions, and before the first one (tests change them). */
  versionIntervalMs?: number
  firstVersionDelayMs?: number
  /** Where the example projects are (one folder per language) and where their copies are made. Without them there is no example. */
  examples?: { examplesDir: string; copiesDir: string }
  /** Tells the renderer that a backup started, finished or failed. */
  emitBackup?: (status: BackupStatusDto) => void
  /** Milliseconds between the checks whether a backup is due, and before the first (tests change them). */
  backupCheckMs?: number
  firstBackupDelayMs?: number
  /** Milliseconds a backup may take while the project closes, before it is stopped (tests change it). */
  backupCloseMs?: number
  /** Milliseconds between the looks for a project folder that is gone (tests change it). */
  returnCheckMs?: number
}

/** Turns a failed core outcome into the typed failure the IPC layer sends to the renderer. */
export function unwrap<T>(outcome: Outcome<T>): T {
  if (outcome.ok) return outcome.value
  throw fromError(outcome.error)
}

const fromError = (error: OpError): IpcFailure =>
  new IpcFailure(error.code, error.message, { cause: error.cause })

/**
 * Owns the one open project: its core session, the folder watcher, and the pushes to the renderer.
 * Adapter only; every rule lives in `core`.
 */
export class ProjectHost {
  private open_: {
    session: ProjectSession
    root: string
    watcher: ProjectWatcher
    history: ProjectHistory
    timer: NodeJS.Timeout | null
    /** Runs while the project's folder is gone: looks whether it is there again. */
    returnTimer: NodeJS.Timeout | null
    /** The first version and the first backup check, which come a moment after opening. */
    firstTimers: NodeJS.Timeout[]
    /** Set as the project starts closing: no check starts a backup from then on. */
    closing: boolean
    backup: ProjectBackup
    backupTimer: NodeJS.Timeout | null
    backupRunning: boolean
    backupJob: Promise<BackupOutcome['status']> | null
    /** Whether the running backup is made whatever changed ("Jetzt sichern"), not only if something did. */
    backupForced: boolean
    /** Stops the backup that is running (the project is closing). */
    backupAbort: AbortController | null
    backupError: string | null
    /** With the error `unreadable`: the folder or file of the project that cannot be read. */
    backupErrorPath: string | null
    /** The other computers' newest backup, as the window was last told. */
    backupElsewhere: string
  } | null = null
  private lastSent = ''
  /** The conflict copies the window was last told of. */
  private lastConflicts = ''
  /** How often the folder was searched for conflict copies: only the newest search tells the window. */
  private conflictLooks = 0
  /**
   * Opening and closing run one after the other. Two openings at once (a double click on a recent
   * project, a restore while another opens) would otherwise both close the same project and both
   * set up their own, and the one set up first would keep its watcher and timers running unseen.
   */
  private lifecycle: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: ProjectHostDeps) {}

  /** Absolute folder of the open project, for the asset protocol. */
  get root(): string | null {
    return this.open_?.root ?? null
  }

  session(): ProjectSession {
    if (!this.open_) throw new IpcFailure('no_project', 'No project is open')
    return this.open_.session
  }

  /** The current snapshot. Remembers it, so the watcher does not push what the renderer has. */
  snapshot(): ProjectSnapshot | null {
    if (!this.open_) return null
    const snapshot = this.open_.session.snapshot()
    this.lastSent = fingerprint(snapshot)
    return snapshot
  }

  async pickAndOpen(dialogTitle: string): Promise<ProjectSnapshot | null> {
    const path = await this.deps.pickFolderToOpen(dialogTitle)
    return path === null ? null : this.openPath(path)
  }

  async pickAndCreate(language: string, dialogTitle: string): Promise<ProjectSnapshot | null> {
    const path = await this.deps.pickNewProjectPath(dialogTitle)
    if (path === null) return null
    try {
      await mkdir(path, { recursive: true })
    } catch (cause) {
      throw ioFailure(cause)
    }
    return this.inTurn(async () => {
      const session = await ProjectSession.create(
        createRootedFs(path, this.deps.trashItem),
        basename(path),
        language,
      )
      if (!session.ok) throw fromError(session.error)
      if (this.deps.search) session.value.useSearch(this.deps.search)
      return this.attachNow(path, session.value)
    })
  }

  /** A picked .bib file as the project stores it: relative inside the project, else absolute. */
  private async pickBibliography(dialogTitle: string, filterName: string): Promise<string | null> {
    const picked = await this.deps.pickBibliographyFile(dialogTitle, filterName)
    if (picked === null) return null
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    const root = resolve(open.root)
    const abs = resolve(picked)
    return isInside(root, abs) ? relative(root, abs).split(sep).join('/') : abs
  }

  /**
   * Picks a BibTeX file with the system dialog and adds it to the project's literature files. A
   * file outside the project is kept where it is, and watched there: another program (Zotero)
   * writes it.
   */
  async addBibliography(dialogTitle: string, filterName: string): Promise<ProjectSnapshot | null> {
    const stored = await this.pickBibliography(dialogTitle, filterName)
    if (stored === null) return null
    unwrap(await this.session().addBibliography(stored))
    this.syncExternalWatch()
    return this.snapshot()
  }

  /** Takes a literature file out of the project's list; the file stays where it is. */
  async removeBibliography(path: string): Promise<void> {
    unwrap(await this.session().removeBibliography(path))
    this.syncExternalWatch()
  }

  /** Picks the BibTeX file that takes the place of the literature file `path`. */
  async relinkBibliography(
    path: string,
    dialogTitle: string,
    filterName: string,
  ): Promise<ProjectSnapshot | null> {
    const stored = await this.pickBibliography(dialogTitle, filterName)
    if (stored === null) return null
    unwrap(await this.session().replaceBibliography(path, stored))
    this.syncExternalWatch()
    return this.snapshot()
  }

  /** Where a sheet or a group of the project is on disk. Any other path is refused. */
  itemPath(path: string): string {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    return join(open.root, unwrap(open.session.fileOf(path)))
  }

  /** Where a literature file of the project is on disk. Any other path is refused. */
  bibliographyPath(path: string): string {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    const known = open.session.snapshot().bibliographyFiles.some((file) => file.path === path)
    if (!known) throw new IpcFailure('not_found', 'This is not a literature file of the project')
    return isAbsolute(path) ? path : join(open.root, path)
  }

  /** Watches the literature files that are outside the project folder (after an import named one). */
  watchLiterature(): void {
    this.syncExternalWatch()
  }

  /** Watches the literature files that are outside the project folder. */
  private syncExternalWatch(): void {
    const open = this.open_
    if (!open) return
    // Only what would also be read: a path the file adapter refuses is not called up by watching.
    open.watcher.setExternal(
      open.session.externalBibliographies().filter((path) => externalPathAllowed(path)),
    )
  }

  /** Picks an image with the system dialog and copies it into the project's `assets/` folder. */
  async chooseImage(dialogTitle: string, filterName: string): Promise<string | null> {
    const source = await this.deps.pickImageFile(dialogTitle, filterName)
    if (source === null) return null
    const session = this.session()
    let bytes: Uint8Array
    try {
      if ((await stat(source)).size > MAX_ASSET_BYTES)
        throw new IpcFailure('too_large', basename(source))
      bytes = await readFile(source)
    } catch (cause) {
      if (cause instanceof IpcFailure) throw cause
      // The system's own message: it names the reason, which the page has a sentence for.
      throw ioFailure(cause)
    }
    return unwrap(await session.addAsset(basename(source), bytes)).path
  }

  /** Opens the project in `path`; an opening asked for later is opened after this one. */
  openPath(path: string): Promise<ProjectSnapshot> {
    return this.inTurn(() => this.openNow(path))
  }

  private async openNow(path: string): Promise<ProjectSnapshot> {
    try {
      if (!(await stat(path)).isDirectory()) throw new Error('not a folder')
    } catch (cause) {
      // A folder that is there but may not be looked into (no permission, on macOS a folder in
      // Documents the app has not been allowed into yet, a share that wants a new sign-in) stays in
      // the list, and the writer is told the system's reason.
      const code = (cause as NodeJS.ErrnoException).code
      if (code !== undefined && code !== 'ENOENT' && code !== 'ENOTDIR') throw ioFailure(cause)
      // A project that is gone from a place that is still there was moved or deleted: it leaves
      // the list of recent projects. Where the place is gone too, the project may be on a drive
      // that is not plugged in or a share that is not connected: it stays in the list, to be
      // opened when it is back.
      const placeIsThere = await stat(dirname(path)).then(
        (info) => info.isDirectory(),
        () => false,
      )
      if (placeIsThere) await this.deps.settings.removeRecent(path).catch(() => undefined)
      throw new IpcFailure('not_found', 'The project folder does not exist')
    }
    const session = await ProjectSession.open(createRootedFs(path, this.deps.trashItem))
    if (!session.ok) throw fromError(session.error)
    if (this.deps.search) session.value.useSearch(this.deps.search)
    return this.attachNow(path, session.value)
  }

  /**
   * Opens a copy of the example project in `language`. A copy the writer has changed is not opened
   * until they have said whether to go on with it (`continue`) or start over (`fresh`).
   */
  async openExample(
    language: ExampleLanguage,
    choice?: 'continue' | 'fresh',
  ): Promise<{ status: 'opened'; snapshot: ProjectSnapshot } | { status: 'modified' }> {
    const { examples } = this.deps
    if (!examples) throw new IpcFailure('not_found', 'There is no example project')
    let outcome
    try {
      outcome = await prepareExample(
        { ...examples, trashItem: this.deps.trashItem },
        language,
        choice,
      )
    } catch (cause) {
      this.deps.log('example project failed', cause)
      // A file error says its reason; anything else is the app's own fault.
      if (isFileError(cause)) throw ioFailure(cause)
      throw new IpcFailure('internal', 'The example project could not be prepared')
    }
    if (outcome.status === 'modified') return { status: 'modified' }
    return { status: 'opened', snapshot: await this.openPath(outcome.path) }
  }

  /**
   * The last lines before the caret in a project that is not open, for the welcome screen; none
   * when it was not left in a sheet, or its files cannot be read now (a drive that is not plugged
   * in). Only for a project of the recent ones: the page cannot ask for any other folder.
   */
  async leftAt(path: string): Promise<ShownPiece[]> {
    const { settings } = this.deps
    const place = settings.projectPlace(path)
    if (!place || !settings.recentProjects().some((recent) => recent.path === path)) return []
    try {
      return await readLeftAt(createRootedFs(path, this.deps.trashItem), place)
    } catch {
      return []
    }
  }

  /** Keeps in the list of recent projects when the open one was last open, and how far it is. */
  private async noteRecent(root: string, snapshot: ProjectSnapshot): Promise<void> {
    await this.deps.settings
      .addRecent({
        path: root,
        title: snapshot.title,
        at: Date.now(),
        words: snapshot.totalWords,
        goal: snapshot.goalWords,
      })
      .catch((cause) => this.deps.log('could not save recent projects', cause))
  }

  close(): Promise<void> {
    return this.inTurn(() => this.closeNow())
  }

  /** Runs `job` after every opening and closing before it has finished. */
  private inTurn<T>(job: () => Promise<T>): Promise<T> {
    const run = this.lifecycle.then(job, job)
    this.lifecycle = run.catch(() => undefined)
    return run
  }

  private async closeNow(): Promise<void> {
    const current = this.open_
    if (current) {
      current.closing = true
      if (current.timer) clearInterval(current.timer)
      if (current.returnTimer) clearInterval(current.returnTimer)
      if (current.backupTimer) clearInterval(current.backupTimer)
      current.firstTimers.forEach(clearTimeout)
      // What the editor sent to be written is on disk before anything lets go of the project: the
      // last version holds it, and quitting does not cut a save short.
      await current.session.idle()
      // While its folder is away (a drive pulled out) the project counts no words: what was known
      // of it stays.
      const last = this.snapshot()
      const isThere = await stat(join(current.root, 'project.toml')).then(
        () => true,
        () => false,
      )
      if (last && isThere) await this.noteRecent(current.root, last)
      // A backup that is running is not left to be cut off in the middle by the quit.
      const stopped = await this.settleBackup(current)
      // The last state of the project is kept as a version, before anything else lets go of it.
      if (current.session.historyEnabled())
        await current.history
          .snapshot('auto')
          .catch((cause) => this.deps.log('version failed', cause))
      // The last state is backed up too, if it changed; a big project must not hold the closing up
      // (one that had to be stopped a moment ago would not finish now either). A backup that a
      // check started while the closing began is settled first: the one at closing would not run
      // beside it, and the quit would cut it off.
      if (!stopped && !(await this.settleBackup(current))) await this.backupAtClose(current)
    }
    this.open_ = null
    this.lastSent = ''
    this.lastConflicts = ''
    await current?.watcher.close()
  }

  // --- versions ---------------------------------------------------------------------

  private historyOf(): ProjectHistory {
    if (!this.open_) throw new IpcFailure('no_project', 'No project is open')
    return this.open_.history
  }

  /** Takes a version now, if the project changed and versions are on; `name` for one the writer named. */
  async takeVersion(kind: VersionKind, name: string | null = null): Promise<VersionEntry | null> {
    const open = this.open_
    if (!open || !open.session.historyEnabled()) return null
    try {
      return await open.history.snapshot(kind, name)
    } catch (cause) {
      this.deps.log('version failed', cause)
      return null
    }
  }

  /**
   * Takes a version the writer names. A version that is taken by itself and fails is tried again
   * with the next one, and only the log says so; one the writer asked for is theirs to know of:
   * the failure is the answer, with the system's reason.
   */
  async nameVersion(name: string): Promise<VersionEntry | null> {
    const open = this.open_
    if (!open || !open.session.historyEnabled()) return null
    try {
      return await open.history.snapshot('named', name)
    } catch (cause) {
      this.deps.log('version failed', cause)
      throw ioFailure(cause)
    }
  }

  async versions(limit?: number): Promise<{ enabled: boolean; versions: VersionEntry[] }> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    const enabled = open.session.historyEnabled()
    try {
      return { enabled, versions: await open.history.list(limit) }
    } catch (cause) {
      this.deps.log('listing versions failed', cause)
      return { enabled, versions: [] }
    }
  }

  /** What versions changed, each against the one it is given with. Empty where it cannot be told. */
  async versionChanges(
    versions: readonly { id: string; before: string | null }[],
  ): Promise<VersionChanges[]> {
    try {
      return await this.historyOf().changes(versions)
    } catch (cause) {
      this.deps.log('what the versions changed could not be read', cause)
      return []
    }
  }

  /** Those of some versions in which a file changed (see `ProjectHistory.versionsOf`). */
  versionsOf(
    path: string,
    ids: readonly string[],
    before: string | null,
  ): Promise<{ id: string; words: number }[]> {
    return this.historyOf().versionsOf(path, ids, before)
  }

  /**
   * The files that are not the same now as in a version, how many files are new since, and the
   * folders and files that could not be read and so are not in the comparison (`unread`).
   */
  async versionFiles(
    id: string,
  ): Promise<{ files: VersionFile[]; newSince: number; unread: string[] }> {
    const { files, newSince, unread } = await this.differences(this.historyOf(), id)
    return { files, newSince: newSince.length, unread: unread.map((u) => u.path).sort() }
  }

  /**
   * What is not the same now as in a version. While the project's own folder cannot be read there
   * is no telling, and the answer is the system's reason, as for any file that fails.
   */
  private async differences(
    history: ProjectHistory,
    id: string,
  ): ReturnType<ProjectHistory['differences']> {
    try {
      return await history.differences(id)
    } catch (cause) {
      if (!isFileError(cause)) throw cause
      this.deps.log('the project could not be compared with a version', cause)
      throw ioFailure(cause)
    }
  }

  /** A file in a version and as it is now: as text to compare, or only by size when it is not text. */
  async compareVersion(
    id: string,
    path: string,
  ): Promise<{
    version: string | null
    current: string | null
    binary: boolean
    versionSize: number | null
    currentSize: number | null
  }> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    // The path is the renderer's word: only a file of the project is read, also through a link.
    if (!isSafeRelativePath(path) || path === '')
      throw new IpcFailure('invalid_path', 'This path is not allowed')
    const version = await open.history.readBytes(id, path)
    const file = await realFileInside(open.root, path)
    const current = file === null ? null : await readFile(file).catch(() => null)
    const binary =
      (version !== null && isBinary(version)) || (current !== null && isBinary(current))
    const text = (bytes: Uint8Array | null): string | null =>
      bytes === null || binary ? null : new TextDecoder().decode(bytes)
    return {
      version: text(version),
      current: text(current),
      binary,
      versionSize: version?.length ?? null,
      currentSize: current?.length ?? null,
    }
  }

  /**
   * Brings a file back as it was in a version, a sheet or any other file. The state before is saved
   * as a version first, so the restore can be undone; the file is written the way every file is
   * (atomically, as bytes, so an image is not changed) and then found by the watcher like any
   * change from outside, so an open editor shows it.
   */
  async restoreVersion(id: string, path: string): Promise<ProjectSnapshot> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    const content = await open.history.readBytes(id, path)
    if (content === null) throw new IpcFailure('not_found', 'The version has no such file')
    const saved = await this.takeStateBefore(open)
    try {
      const fs = createRootedFs(open.root, this.deps.trashItem)
      await this.keepReplaced(open, fs, path, saved)
      await fs.writeBytesAtomic(path, content)
    } catch (cause) {
      throw ioFailure(cause)
    }
    await this.onDiskChange(open.session, [path])
    return this.snapshot()!
  }

  /**
   * Brings the whole project back to a version: every file that is not the same now. With
   * `removeNew` the files that did not exist then go to the system trash; without it nothing is
   * removed. The state before is saved as a version first.
   *
   * It stops at the first file that cannot be written or moved to the trash, and that is an answer
   * and not a failure: files are back by then, and the answer says how many are (`restored`,
   * `removed`), how many are not (`notRestored`, `notRemoved`) and the system's reason. A file
   * whose content the versions do not have (it may still be on its way from another computer)
   * stays as it is and counts as not brought back.
   */
  async restoreAllFromVersion(
    id: string,
    removeNew: boolean,
  ): Promise<{
    snapshot: ProjectSnapshot
    restored: number
    removed: number
    notRestored: number
    notRemoved: number
    reason: string | null
  }> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    // The state before first: that version reads every file, so what differs is then told from
    // what the files hold and not from what was known of them.
    const saved = await this.takeStateBefore(open)
    const { files, newSince, unread } = await this.differences(open.history, id)
    // Not on a guess: what cannot be read may differ too, and the project would be the version
    // only in part without a word of it.
    if (unread.length > 0) {
      const { cause } = unread[0]!
      throw ioFailure(cause)
    }
    const toRemove = removeNew ? newSince : []
    const fs = createRootedFs(open.root, this.deps.trashItem)
    const touched: string[] = []
    let restored = 0
    let removed = 0
    let reason: string | null = null
    try {
      for (const file of files) {
        const bytes = await open.history.readBytes(id, file.path)
        if (bytes === null) continue
        // Told to the session also when the write fails: the file may be in the trash by then.
        touched.push(file.path)
        await this.keepReplaced(open, fs, file.path, saved)
        await fs.writeBytesAtomic(file.path, bytes)
        restored += 1
      }
      for (const path of toRemove) {
        touched.push(path)
        await fs.trash(path)
        removed += 1
      }
    } catch (cause) {
      // Nothing is lost: what was replaced is in the version taken before, or in the trash.
      this.deps.log('bringing the project back to a version stopped partway', cause)
      reason = fileReason(cause) ?? UNKNOWN_FILE_REASON
    }
    if (touched.length > 0) await this.onDiskChange(open.session, touched)
    return {
      snapshot: this.snapshot()!,
      restored,
      removed,
      notRestored: files.length - restored,
      notRemoved: toRemove.length - removed,
      reason,
    }
  }

  /**
   * Replaces every match of a query in sheets that are not open in the editor. The project as it
   * is goes into a named version first, which is the way back; while versions are on and none can
   * be taken, nothing is replaced. (A named version is taken also when nothing changed since the
   * last one, so the name is always there to go back to.) The files are then found like any change
   * from outside, so a pane that shows one of them reads it again.
   */
  async replaceInSheets(
    paths: readonly string[],
    options: SearchOptions,
    replacement: string,
    versionName: string,
    /** Leave what is not a sheet's words (a function's name, a label, a key, an address). */
    wordsOnly = false,
  ): Promise<{
    snapshot: ProjectSnapshot
    replaced: number
    sheets: number
    failed: string[]
    versioned: boolean
    slow: boolean
    skipped: number
  }> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    const versioned = open.session.historyEnabled()
    if (versioned) {
      try {
        await open.history.snapshot('named', versionName)
      } catch (cause) {
        this.deps.log('version failed', cause)
        throw new IpcFailure('version_failed', String(cause))
      }
    }
    const { replaced, failed, slow, skipped } = unwrap(
      await open.session.replaceInSheets(paths, options, replacement, wordsOnly),
    )
    if (replaced.length > 0)
      await this.onDiskChange(
        open.session,
        replaced.map((sheet) => sheet.file),
      )
    return {
      snapshot: this.snapshot()!,
      replaced: replaced.reduce((sum, sheet) => sum + sheet.count, 0),
      sheets: replaced.length,
      failed,
      versioned,
      slow,
      skipped,
    }
  }

  /** Sorts a passage into a sheet, which is told as changed: it may be open beside its excerpt. */
  async sortPassage(
    ...given: Parameters<ProjectSession['sortPassage']>
  ): Promise<{ snapshot: ProjectSnapshot; at: number }> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    const { file, at } = unwrap(await open.session.sortPassage(...given))
    await this.onDiskChange(open.session, [file])
    return { snapshot: this.snapshot()!, at }
  }

  /**
   * Takes the state of the project as a version before files of it are written over (a restore,
   * the copy of a conflict), so that the step can be undone. False when none could be taken.
   */
  private takeStateBefore(open: NonNullable<ProjectHost['open_']>): Promise<boolean> {
    return open.history.snapshot('restore').then(
      () => true,
      (cause) => {
        this.deps.log('version failed', cause)
        return false
      },
    )
  }

  /**
   * Before the file at `path` is written over: what it holds must not be lost. It is in the
   * version just taken (`saved`), or else (none could be taken, or the file is too large or of a
   * kind the versions leave out) it goes to the system trash first.
   */
  private async keepReplaced(
    open: NonNullable<ProjectHost['open_']>,
    fs: FileSystem,
    path: string,
    saved: boolean,
  ): Promise<void> {
    const info = await stat(join(open.root, ...path.split('/'))).catch(() => null)
    if (!info?.isFile()) return
    if (!(saved && isVersioned(path) && info.size <= MAX_VERSIONED_BYTES)) await fs.trash(path)
  }

  async setHistoryEnabled(enabled: boolean): Promise<ProjectSnapshot> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    unwrap(await open.session.setHistoryEnabled(enabled))
    // Turning them on takes one at once; the timer checks the setting every time it runs.
    if (enabled) void this.takeVersion('auto')
    return this.snapshot()!
  }

  private async attachNow(root: string, session: ProjectSession): Promise<ProjectSnapshot> {
    await this.closeNow()
    const watcher = this.watch(root, session)
    const computer = {
      id: await this.deps.settings.computerId(),
      name: hostname().replace(/\.(local|lan|home|fritz\.box)$/i, ''),
    }
    const history =
      this.deps.history?.(root) ??
      new ProjectHistory(root, {
        log: this.deps.log,
        computer,
        onSetAside: (folder) => this.deps.emitVersionsSetAside?.({ folder: basename(folder) }),
      })
    const backup = new ProjectBackup({
      root,
      title: () => session.title(),
      config: () => this.deps.settings.backupConfig(root),
      save: (config) => this.deps.settings.setBackupConfig(root, config),
      trash: this.deps.trashItem,
      log: this.deps.log,
      computer,
    })
    this.open_ = {
      session,
      root,
      watcher,
      history,
      timer: null,
      returnTimer: null,
      firstTimers: [],
      closing: false,
      backup,
      backupTimer: null,
      backupRunning: false,
      backupJob: null,
      backupForced: false,
      backupAbort: null,
      backupError: null,
      backupErrorPath: null,
      backupElsewhere: 'null',
    }
    await this.convertOldQuotes(this.open_)
    this.startVersions(this.open_)
    void this.tellConflicts(root)
    this.startBackups(this.open_)
    this.syncExternalWatch()
    const snapshot = this.snapshot()!
    await this.noteRecent(root, snapshot)
    return snapshot
  }

  /**
   * Quotes of an earlier version (`#quote[…]` in the text) are written as quotation marks when a
   * project opens, where they print the same; the rest stay as they are, so no quote loses its marks.
   * A version of the project as it was is taken first, under a kind of its own. While versions are
   * on and none can be taken, nothing is written: the next opening tries again.
   */
  private async convertOldQuotes(open: NonNullable<ProjectHost['open_']>): Promise<void> {
    const result = await open.session.convertOldQuotes(async () => {
      if (!open.session.historyEnabled()) return true
      try {
        await open.history.snapshot('quotes')
        return true
      } catch (cause) {
        this.deps.log('version failed', cause)
        return false
      }
    })
    if (!result.ok) {
      this.deps.log('converting old quotes failed', result.error)
      return
    }
    const { converted, kept, failed, refused } = result.value
    if (refused) this.deps.log('old quotes left as they are: no version could be taken')
    if (converted.length > 0)
      this.deps.log(
        `old quotes written as quotation marks: ${converted.reduce((sum, sheet) => sum + sheet.count, 0)} in ${converted.length} sheets, ${kept} left as they are`,
      )
    for (const path of failed) this.deps.log(`old quotes could not be written in ${path}`)
  }

  /**
   * Versions while the project is open: one soon after opening (what was there is kept), then every
   * few minutes if something changed. Taking one does nothing when nothing did.
   */
  private startVersions(open: NonNullable<ProjectHost['open_']>): void {
    const take = (): void => {
      if (this.open_ === open) void this.takeVersion('auto')
    }
    open.timer = setInterval(take, this.deps.versionIntervalMs ?? AUTO_INTERVAL_MS)
    open.timer.unref?.()
    const first = setTimeout(take, this.deps.firstVersionDelayMs ?? 2000)
    first.unref?.()
    open.firstTimers.push(first)
  }

  // --- backup ----------------------------------------------------------------------

  /** A check every few minutes whether a backup is due: something changed, and the last is an hour old. */
  private startBackups(open: NonNullable<ProjectHost['open_']>): void {
    const tick = async (): Promise<void> => {
      const over = (): boolean => this.open_ !== open || open.closing
      if (over() || open.backupRunning) return
      // Another computer's note of its backup arrives with the synced folder, which tells no one.
      const elsewhere = JSON.stringify(await open.backup.elsewhere())
      if (over()) return
      if (elsewhere !== open.backupElsewhere) {
        open.backupElsewhere = elsewhere
        void this.emitBackup()
      }
      const config = this.deps.settings.backupConfig(open.root)
      if (!config) return
      // A project that cannot be read whole has no fingerprint. The backup that is due finds the
      // same, makes nothing, and says so in its status: the check must not end here unseen.
      const changed = await open.backup.fingerprint().then(
        (print) => print !== config.lastFingerprint,
        () => true,
      )
      if (over()) return
      if (backupDue(config.lastAt, Date.now(), changed)) await this.runBackup(false)
    }
    const check = (): void =>
      void tick().catch((cause) => this.deps.log('backup check failed', cause))
    open.backupTimer = setInterval(check, this.deps.backupCheckMs ?? 5 * 60 * 1000)
    open.backupTimer.unref?.()
    const first = setTimeout(check, this.deps.firstBackupDelayMs ?? 10_000)
    first.unref?.()
    open.firstTimers.push(first)
  }

  private async backupAtClose(open: NonNullable<ProjectHost['open_']>): Promise<void> {
    const config = this.deps.settings.backupConfig(open.root)
    if (!config || open.backupRunning) return
    try {
      if ((await open.backup.fingerprint()) === config.lastFingerprint) return
      await open.history.hold(() =>
        open.backup.run({ signal: AbortSignal.timeout(this.deps.backupCloseMs ?? 8000) }),
      )
    } catch (cause) {
      this.deps.log('backup at close failed', cause)
    }
  }

  /**
   * A backup that is running while the project closes: it gets as long as the one made at closing
   * and is stopped then, which removes the file it was writing. Left alone it would be cut off by
   * the quit, and its half-written file would stay in the backup folder. True when it was stopped.
   */
  private async settleBackup(open: NonNullable<ProjectHost['open_']>): Promise<boolean> {
    const job = open.backupJob
    if (!job) return false
    const limit = this.deps.backupCloseMs ?? 8000
    let stopped = false
    const stop = setTimeout(() => {
      stopped = true
      open.backupAbort?.abort()
    }, limit)
    // Told to stop, it has a moment to remove its file. A disk that does not answer at all must
    // not keep the project from closing: then the wait ends without it.
    let giveUp: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      job.catch(() => undefined),
      new Promise<void>((resolve) => {
        giveUp = setTimeout(resolve, limit + 2000)
      }),
    ])
    clearTimeout(stop)
    clearTimeout(giveUp)
    return stopped
  }

  /** The conflict copies in the project folder (see `conflictCopies.ts`). */
  async conflicts(): Promise<ConflictCopy[]> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    return findConflictCopies(open.root)
  }

  /** The copy at `path`, which must be one that is there now: no other file is read or moved. */
  private async conflictAt(root: string, path: string): Promise<ConflictCopy> {
    const copy = (await findConflictCopies(root)).find((c) => c.path === path)
    if (!copy) throw new IpcFailure('not_found', 'No such conflict copy')
    return copy
  }

  async compareConflict(path: string): ReturnType<typeof compareConflictCopy> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    const copy = await this.conflictAt(open.root, path)
    return compareConflictCopy(open.root, copy.path, copy.original)
  }

  /**
   * Decides a conflict. `original`: the file stays as it is, and the copy goes to the system trash.
   * `copy`: the copy's text becomes the file's. The state before is saved as a version first, so
   * the step can be undone; where the file's own text is in no version (none could be taken, or the
   * file is too large for the versions), it goes to the system trash before the copy takes its
   * place. `both`: the copy becomes a sheet of its own (or the sheet itself, when that is gone).
   * Nothing is deleted.
   */
  async resolveConflict(
    path: string,
    keep: 'original' | 'copy' | 'both',
  ): Promise<{ snapshot: ProjectSnapshot; conflicts: ConflictCopy[] }> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    const copy = await this.conflictAt(open.root, path)
    if (keep === 'both' && !copy.canKeepBoth)
      throw new IpcFailure('invalid_request', 'This copy cannot become a sheet')
    const saved = await this.takeStateBefore(open)
    const fs = createRootedFs(open.root, this.deps.trashItem)
    const touched = [copy.path, copy.original]
    try {
      if (keep === 'both') {
        let target = copy.original
        if (copy.originalExists) {
          const folder = copy.original.slice(0, copy.original.lastIndexOf('/'))
          const taken = new Set((await fs.readDir(folder)).map((entry) => entry.name))
          target = `${folder}/${newSheetName((name) => taken.has(name + SHEET_EXT))}${SHEET_EXT}`
          touched.push(target)
        }
        await fs.rename(copy.path, target)
      } else {
        if (keep === 'copy') {
          const bytes = await readFile(join(open.root, ...copy.path.split('/')))
          // The text that is replaced must not be lost: it is in the version just taken, or else
          // it goes to the trash.
          await this.keepReplaced(open, fs, copy.original, saved)
          await fs.writeBytesAtomic(copy.original, bytes)
        }
        await fs.trash(copy.path)
      }
    } catch (cause) {
      throw ioFailure(cause)
    }
    await this.onDiskChange(open.session, touched)
    return { snapshot: this.snapshot()!, conflicts: await this.conflicts() }
  }

  /**
   * Tells the window when the conflict copies are not the ones it was last told of. A look that a
   * later one has overtaken says nothing: what it found may be the state before.
   */
  private async tellConflicts(root: string): Promise<void> {
    if (!this.deps.emitConflicts) return
    const look = ++this.conflictLooks
    const conflicts = await findConflictCopies(root).catch(() => null)
    if (conflicts === null || this.open_?.root !== root || look !== this.conflictLooks) return
    const print = JSON.stringify(conflicts)
    if (print === this.lastConflicts) return
    this.lastConflicts = print
    this.deps.emitConflicts({ conflicts })
  }

  async backupStatus(): Promise<BackupStatusDto> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    const config = this.deps.settings.backupConfig(open.root)
    return {
      configured: config !== null,
      folder: config?.folder ?? null,
      reachable: config ? (await open.backup.folderProblem(config.folder)) === null : false,
      lastAt: config?.lastAt ?? null,
      lastFile: config?.lastFile ?? null,
      running: open.backupRunning,
      error: open.backupError,
      errorPath: open.backupErrorPath,
      elsewhere: await open.backup.elsewhere(),
    }
  }

  private async emitBackup(): Promise<void> {
    try {
      this.deps.emitBackup?.(await this.backupStatus())
    } catch {
      // The project closed meanwhile.
    }
  }

  /**
   * Makes a backup now. A failure is kept as the status's error, not thrown: the writer is not in
   * its way. A call made while one is running gets that one's result instead of starting another,
   * except a forced one while the running one is not: that one may end in "unchanged" and make
   * nothing, so the forced one is made after it.
   */
  runBackup(force: boolean): Promise<BackupOutcome['status']> {
    const open = this.open_
    // A project that is closing makes its last backup itself.
    if (!open || (open.closing && !open.backupJob))
      throw new IpcFailure('no_project', 'No project is open')
    const running = open.backupJob
    if (running && force && !open.backupForced) return running.then(() => this.runBackup(true))
    if (!running) {
      open.backupForced = force
      open.backupJob = this.backupJob(open, force).finally(() => (open.backupJob = null))
    }
    return open.backupJob!
  }

  private async backupJob(
    open: NonNullable<ProjectHost['open_']>,
    force: boolean,
  ): Promise<BackupOutcome['status']> {
    open.backupRunning = true
    open.backupError = null
    open.backupErrorPath = null
    const stop = new AbortController()
    open.backupAbort = stop
    await this.emitBackup()
    let status: BackupOutcome['status']
    try {
      // The store's files stay where they are while the backup copies them (no packing).
      const outcome = await open.history.hold(() => open.backup.run({ force, signal: stop.signal }))
      status = outcome.status
      if (status === 'unreachable' || status === 'no_project' || status === 'unreadable')
        open.backupError = status
      if (outcome.status === 'unreadable') open.backupErrorPath = outcome.path
    } catch (cause) {
      status = 'unreachable'
      if (stop.signal.aborted) this.deps.log('the backup was stopped: the project is closing')
      else {
        this.deps.log('backup failed', cause)
        open.backupError = cause instanceof Error ? cause.message : String(cause)
      }
    } finally {
      open.backupRunning = false
      open.backupAbort = null
    }
    await this.emitBackup()
    return status
  }

  /** Picks the backup folder, checks it, and makes the first backup there. */
  async chooseBackupFolder(
    dialogTitle: string,
  ): Promise<{ chosen: boolean; problem: 'missing' | 'inside' | 'unwritable' | null }> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    const folder = await this.deps.pickBackupFolder(dialogTitle)
    if (folder === null) return { chosen: false, problem: null }
    const problem = await open.backup.folderProblem(folder)
    if (problem) return { chosen: false, problem }
    await this.deps.settings.setBackupConfig(open.root, {
      folder,
      lastAt: null,
      lastFingerprint: null,
      lastFile: null,
    })
    // A backup that is running goes into the folder it started with: the first backup in the new
    // one is made after it, not handed back in its place.
    await open.backupJob
    if (this.open_ === open && !open.closing) await this.runBackup(true)
    return { chosen: true, problem: null }
  }

  /**
   * Unpacks a backup (a zip of a project) into a new folder inside `parent` and opens it as the
   * project. Nothing that exists is overwritten: the folder gets a new name if its own is taken, and
   * the files are unpacked into a hidden temporary folder first and moved into place when complete.
   * Every name in the archive is checked, so a hostile zip cannot write elsewhere.
   */
  async restoreFromZip(zipPath: string, parent: string): Promise<ProjectSnapshot> {
    const temp = join(parent, `.ezetta-restoring-${randomBytes(4).toString('hex')}`)
    try {
      const entries = await listZip(zipPath)
      // The folder with the project in it: beside it may be what a Mac's Finder adds when it packs
      // the archive again, or a note; they are not brought back.
      const found = folderHolding(entries, 'project.toml')
      // Unpacked first: an archive that is damaged or hostile is said to be no backup at all.
      await mkdir(temp, { recursive: true })
      await extractZip(zipPath, temp)
      if (found === null) throw new IpcFailure('not_a_project', 'The backup has no project in it')
      const top = found || basename(zipPath).replace(/\.zip$/i, '') || 'Projekt'
      const unpacked = found === '' ? temp : join(temp, found)
      if (found === '') await rm(join(temp, '__MACOSX'), { recursive: true, force: true })
      if (!(await stat(join(unpacked, 'project.toml')).catch(() => null)))
        throw new IpcFailure('not_a_project', 'The backup has no project in it')
      let target = join(parent, top)
      for (let n = 2; await stat(target).catch(() => null); n += 1)
        target = join(parent, `${top} (${n})`)
      await renameRetrying(unpacked, target)
      return await this.openPath(target)
    } catch (cause) {
      if (cause instanceof IpcFailure) throw cause
      // What is wrong with the archive is for the log: the writer is told that it is no backup.
      if (cause instanceof ZipError) {
        this.deps.log('a backup could not be unpacked', cause)
        throw new IpcFailure('not_a_backup', cause.message)
      }
      throw ioFailure(cause)
    } finally {
      // Only the temporary folder this made a moment ago.
      await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** Restores one of this project's backups: asks where to unpack it, then opens it. Null if cancelled. */
  async restoreBackupByName(name: string, folderTitle: string): Promise<ProjectSnapshot | null> {
    const zip = await this.backupPath(name)
    const parent = await this.deps.pickRestoreFolder(folderTitle)
    return parent === null ? null : this.restoreFromZip(zip, parent)
  }

  /** Restores a backup file the writer picks (the way back with no project open, on a new computer). Null if cancelled. */
  async restoreBackupFromFile(
    fileTitle: string,
    filterName: string,
    folderTitle: string,
  ): Promise<ProjectSnapshot | null> {
    const zip = await this.deps.pickBackupFile(fileTitle, filterName)
    if (zip === null) return null
    const parent = await this.deps.pickRestoreFolder(folderTitle)
    return parent === null ? null : this.restoreFromZip(zip, parent)
  }

  async disableBackup(): Promise<void> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    await this.deps.settings.setBackupConfig(open.root, null)
    open.backupError = null
    open.backupErrorPath = null
    await this.emitBackup()
  }

  async backups(): Promise<BackupFile[]> {
    const open = this.open_
    if (!open) throw new IpcFailure('no_project', 'No project is open')
    return open.backup.list()
  }

  /** The path of one of this project's backups, for showing it in the file manager. */
  async backupPath(name: string): Promise<string> {
    const found = (await this.backups()).find((file) => file.name === name)
    const folder = this.open_ && this.deps.settings.backupConfig(this.open_.root)?.folder
    if (!found || !folder) throw new IpcFailure('not_found', 'There is no such backup')
    return resolve(folder, found.name)
  }

  private watch(root: string, session: ProjectSession): ProjectWatcher {
    const watch = this.deps.watch ?? watchProject
    return watch(root, (paths) => void this.onDiskChange(session, paths), {
      onError: (cause) => {
        this.deps.log('watcher error', cause)
        void this.awaitReturn(session)
      },
    })
  }

  /**
   * A sheet could not be written: its folder may be gone. On Windows the watcher holds the
   * folder by a handle that moves with it and tells nothing of a rename, so the host looks
   * itself.
   */
  folderMayBeGone(): void {
    if (this.open_) void this.awaitReturn(this.open_.session)
  }

  /**
   * The project's folder can go while the project is open: a drive that is unplugged, a synced
   * folder that drops out for a moment, a folder renamed in the file manager. The watcher of a
   * folder that is gone tells nothing more, also not that the folder is there again. So while the
   * folder is gone, the host looks for it every two seconds; when it is back, it is watched anew
   * and read again, and the window is told, so the sheet that was open is saved again.
   *
   * Whoever finds the folder gone (a change on disk, an error of the watcher, a failed save) is
   * the only one that does: the project is read again here, so that the window says it.
   */
  private async awaitReturn(session: ProjectSession): Promise<void> {
    const open = this.open_
    if (!open || open.session !== session || open.closing || open.returnTimer) return
    if (await isFolder(open.root)) return
    if (this.open_ !== open || open.closing || open.returnTimer) return
    this.deps.log(`the project folder is gone: ${open.root}`)
    let looking = false
    open.returnTimer = setInterval(() => {
      if (looking) return
      looking = true
      void (async () => {
        try {
          if (this.open_ !== open || open.closing || !(await isFolder(open.root))) return
          if (open.returnTimer) clearInterval(open.returnTimer)
          open.returnTimer = null
          this.deps.log('the project folder is there again')
          const old = open.watcher
          open.watcher = this.watch(open.root, session)
          await old.close().catch((cause) => this.deps.log('watcher error', cause))
          if (this.open_ !== open || open.closing) return
          // Everything is read again: the manifest, the literature, every folder.
          await this.onDiskChange(session, null)
        } finally {
          looking = false
        }
      })()
    }, this.deps.returnCheckMs ?? 2000)
    open.returnTimer.unref()
    await this.onDiskChange(session, null)
  }

  private async onDiskChange(session: ProjectSession, paths: string[] | null): Promise<void> {
    try {
      const { snapshot, externallyChanged } = await session.refresh(paths)
      if (this.open_?.session !== session) return // a different project was opened meanwhile
      void this.awaitReturn(session)
      void this.tellConflicts(this.open_.root)
      this.syncExternalWatch() // the manifest may name another bibliography file
      const print = fingerprint(snapshot)
      if (print === this.lastSent && externallyChanged.length === 0) return
      this.lastSent = print
      this.deps.emitChanged({ snapshot, externallyChanged })
    } catch (cause) {
      this.deps.log('refresh after disk change failed', cause)
    }
  }
}

/** Whether a folder is there. */
const isFolder = (path: string): Promise<boolean> =>
  stat(path).then(
    (found) => found.isDirectory(),
    () => false,
  )

/** Snapshot identity without the revision counter. */
function fingerprint(snapshot: ProjectSnapshot): string {
  return JSON.stringify({ ...snapshot, revision: 0 })
}
