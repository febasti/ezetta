import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import type { BigIntStats, Dirent } from 'node:fs'
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import { dirname, join } from 'node:path'
import { isCompressedAlready } from './zip'
import git from 'isomorphic-git'
import type { TreeEntry } from 'isomorphic-git'
import {
  HISTORY_DIR,
  MAX_VERSIONED_BYTES,
  decodeMessage,
  encodeMessage,
  isBinary,
  isVersioned,
  sheetOfPath,
  sheetTitle,
} from '@core/history/versions'
import type { VersionComputer, VersionKind } from '@core/history/versions'
import { countWords } from '@core/typst/text'
import { SeenFiles, stampOf } from '@core/history/seen'
import type { TrialFile } from '@core/history/seen'
import { PACK_AFTER, PACK_MAX_OBJECT, looseIds, mergePacks, packLoose, packNames } from './packs'
import { renameRetrying } from './rootedFs'

export interface VersionEntry {
  /** The commit id. */
  id: string
  /** When it was taken, in milliseconds. */
  time: number
  kind: VersionKind
  name: string | null
  /** The name of the computer it was taken on, when that is not this one. */
  computer: string | null
}

export interface VersionFile {
  /** The path in the project, such as `content/methoden/s-k4x9tm.typ`. */
  path: string
  /** The sheet's path inside `content/`, or null for any other file. */
  sheet: string | null
  /** `modified`: the file is not the same now. `deleted`: it is gone. */
  change: 'modified' | 'deleted'
  /** A sheet's first line in the version (empty for other files). */
  title: string
  /** Not text that can be compared word by word: an image, or a file too large for that. */
  binary: boolean
}

/** A sheet that is not the same in a version as in the version before it. */
export interface ChangedSheet {
  /** Its path in the project, as in `VersionFile`. */
  path: string
  sheet: string
  /** Its first line (in the version before, for one that is gone). */
  title: string
  /** How many words it has more than in the version before; less than none for words taken out. */
  words: number
}

/** What a version changed against the one before it. */
export interface VersionChanges {
  id: string
  sheets: ChangedSheet[]
  /** Files other than sheets that changed: the manifest, the literature, pictures. */
  others: number
  /** There is no version before it: it holds all of the project, which is no change. */
  first: boolean
}

/** One folder of a version, as the store has it. */
type Folder = ReadonlyMap<string, { oid: string; folder: boolean }>

/** How much of the store is kept in memory for telling versions apart: folders and sheets read. */
const KEPT_FOLDERS = 4000
const KEPT_SHEETS = 4000

const AUTHOR = { name: 'Ezetta', email: 'versions@ezetta.invalid' }

/** What a store has no object for (yet). */
const isMissing = (cause: unknown): boolean =>
  (cause as { code?: unknown } | null)?.code === 'NotFoundError'

/** An error of the file system (no permission, a drive that is gone), not of the store. */
export const isFileError = (cause: unknown): boolean => {
  const code = (cause as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^E[A-Z]+$/.test(code)
}

/**
 * What a look at a file or folder of the project gives, or null for one that is no longer there:
 * it was removed while the project was read. One that is there and cannot be read (no permission,
 * a disk that fails, a file another program holds) is not the same thing, and is raised: left out
 * of a version, it would stand in it as deleted.
 */
const unlessGone = <T>(look: Promise<T>): Promise<T | null> =>
  look.catch((cause: unknown) => {
    const code = (cause as { code?: unknown } | null)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw cause
  })

/** What a computer wrote into a store and may tidy up: its loose objects and its packs. */
interface Own {
  loose: string[]
  packs: string[]
  /**
   * This computer's newest version, noted a second time. Git's own note of it (the ref) is a file
   * written in place, which a crash of the computer can leave empty; this list is written under
   * another name and renamed.
   */
  tip?: string
}

const OBJECT_ID = /^[0-9a-f]{40}$/

type Tree = { files: Map<string, string>; trees: Map<string, string> }

/** A file of the project, and what the file system said of it when its folder was read. */
/** A folder or a file of the project that is there and cannot be read, with the system's error. */
export interface Unread {
  /** Its path in the project; empty for the project's own folder. */
  path: string
  cause: unknown
}

/** Whether a path is one that could not be read, or lies in a folder that could not. */
const amongUnread = (unread: readonly Unread[], path: string): boolean =>
  unread.some((u) => u.path === '' || path === u.path || path.startsWith(`${u.path}/`))

interface ProjectFile {
  path: string
  stamp: string
}

/** The date the file of the file system's trial is given, and how long the file is. */
const TRIAL_DATE = new Date(Date.UTC(2020, 0, 1))
const TRIAL_BYTES = 16

const decoder = new TextDecoder('utf-8')
const deflate = promisify(zlib.deflate)

/**
 * The versions of one project: git, through `isomorphic-git`, so nothing has to be
 * installed, in a hidden folder inside the project (`.ezetta/history.git`) that tracks the
 * project folder. A `.git` the writer has of their own is not touched. Nothing here writes to the
 * project's files: restoring is the host's job. Calls are queued, so two never work on the store at
 * once.
 *
 * The project may lie in a folder that is synced between computers, and the store with it. So
 * each computer keeps its own line of versions (the branch `computer-<id>`) and changes or removes
 * no file of the store that another computer wrote: the files of two computers never collide, and
 * the versions of all of them are listed together. An object that is not there may be on its way,
 * so a missing object is never taken for damage. A store from before that has one branch, `main`,
 * which is read and no longer written.
 */
/** What a version that found the store held answers, to wait and try again. */
const HELD = Symbol('held')

export class ProjectHistory {
  private readonly gitdir: string
  private queue: Promise<unknown> = Promise.resolve()
  private ready = false
  /**
   * What `isomorphic-git` keeps between calls: the packs it has read. Without it each call would
   * read every pack again. Replaced when the packs change.
   */
  private cache: object = {}
  /** While above zero, nothing in the store is removed or added (a backup is reading it). */
  private holds = 0
  /** Settled when nothing holds the store; a version waits for it. */
  private free: Promise<void> = Promise.resolve()
  private release: () => void = () => undefined
  private readonly computer: VersionComputer
  /** This computer's line of versions. */
  private readonly ref: string
  private own: Own = { loose: [], packs: [] }
  /** The files this computer need not read again for a version (see `seen.ts`). */
  private seen = new SeenFiles()
  /** What telling versions apart has read, by object id: an object never changes. */
  private readonly tops = new Map<string, string>()
  private readonly folders = new Map<string, Folder>()
  private readonly sheets = new Map<string, { title: string; words: number }>()
  /** What could not be read, as the log was told of it: each once. */
  private readonly unreadSaid = new Set<string>()
  /** The trial of the file system failed in this run, and the log says so. */
  private trialFailed = false

  constructor(
    private readonly root: string,
    private readonly options: {
      now?: () => number
      log?: (message: string, cause?: unknown) => void
      /** When loose objects are packed and packs merged (see `packs.ts`); for tests. */
      packAfter?: number
      mergeAfter?: number
      /** A store that could not be read was set aside as `folder`, and a new one begun. */
      onSetAside?: (folder: string) => void
      /** The computer the app runs on. Its id names its line of versions. */
      computer?: VersionComputer
    } = {},
  ) {
    this.gitdir = join(root, ...HISTORY_DIR.split('/'))
    const id = (options.computer?.id ?? 'local').toLowerCase().replace(/[^0-9a-z]+/g, '') || 'local'
    this.computer = { id, name: options.computer?.name ?? '' }
    this.ref = `refs/heads/computer-${id}`
  }

  private base(): { fs: typeof fs; dir: string; gitdir: string; cache: object } {
    return { fs, dir: this.root, gitdir: this.gitdir, cache: this.cache }
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async init(): Promise<void> {
    if (this.ready) return
    await git.init({ ...this.base(), defaultBranch: 'main' })
    // HEAD is written once and names no line that is written to. One that a crash left empty is
    // written again, so that git reads the store.
    const head = join(this.gitdir, 'HEAD')
    const names = await readFile(head, 'utf8').catch(() => '')
    if (!names.startsWith('ref: ')) await writeFile(head, 'ref: refs/heads/main\n')
    this.own = await this.readOwn()
    this.seen = SeenFiles.parse(await readFile(this.seenFile(), 'utf8').catch(() => null))
    this.ready = true
  }

  /**
   * In the store, so that it goes where the project goes, and under this computer's name: what a
   * file system says of a file is true on one computer only.
   */
  private seenFile(): string {
    return join(this.gitdir, 'seen', `${this.computer.id}.json`)
  }

  /**
   * Makes the folder of this list and of the file system's trial, inside the store. False when
   * the store is not there: a project that was moved away or deleted while it was open is not
   * made again, folder by folder, by a list of what was read in it.
   */
  private async seenFolder(): Promise<boolean> {
    try {
      await mkdir(join(this.gitdir, 'seen'))
      return true
    } catch (cause) {
      return (cause as NodeJS.ErrnoException).code === 'EEXIST'
    }
  }

  /**
   * Does the step of the file system's trial that is due, if one is (`SeenFiles.trialStep`): the
   * trial's file is written, or written in place with other bytes of the same length, and given
   * the same date as before. A step that fails leaves the trial open, and no file is taken as
   * unchanged while it is.
   */
  private async tryFileSystem(time: number): Promise<void> {
    const file = join(this.gitdir, 'seen', `${this.computer.id}.trial`)
    const look = (): Promise<TrialFile | null> =>
      stat(file, { bigint: true }).then(
        (facts) => ({ ino: String(facts.ino), stamp: stampOf(facts) }),
        () => null,
      )
    const step = this.seen.trialStep(await look(), time)
    if (step === null) return
    if (step === 'begin' && !(await this.seenFolder())) return
    try {
      const bytes = randomBytes(TRIAL_BYTES)
      if (step === 'begin') {
        await writeFile(file, bytes)
      } else {
        // In place, and no shorter for a moment: the file keeps its place on the disk.
        const handle = await open(file, 'r+')
        try {
          await handle.write(bytes, 0, bytes.length, 0)
        } finally {
          await handle.close()
        }
      }
      await utimes(file, TRIAL_DATE, TRIAL_DATE)
      const after = await look()
      if (after === null) throw new Error('the file of the trial is gone')
      if (step === 'begin') this.seen.trialBegun(after, time)
      else this.seen.trialFinished(after)
    } catch (cause) {
      if (!this.trialFailed)
        this.options.log?.('the file system could not be tried: every file is read', cause)
      this.trialFailed = true
    }
  }

  /** A list that is lost costs time once: every file is read again. */
  private async writeSeen(): Promise<void> {
    if (!this.seen.changed || !(await this.seenFolder())) return
    try {
      const file = this.seenFile()
      const temp = `${file}.${process.pid}.tmp`
      await writeFile(temp, this.seen.serialize())
      await renameRetrying(temp, file)
      this.seen.saved()
    } catch (cause) {
      this.options.log?.('the list of the files that were read could not be written', cause)
    }
  }

  private ownFile(): string {
    return join(this.gitdir, 'computers', `${this.computer.id}.json`)
  }

  /**
   * What this computer wrote into the store. A store that no computer has such a list for is
   * from before the lists: all of it is taken as this computer's, so that it is packed as before.
   */
  private async readOwn(): Promise<Own> {
    const strings = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
    try {
      const data: unknown = JSON.parse(await readFile(this.ownFile(), 'utf8'))
      const tip = (data as { tip?: unknown }).tip
      return {
        loose: strings((data as { loose?: unknown }).loose),
        packs: strings((data as { packs?: unknown }).packs),
        ...(typeof tip === 'string' && OBJECT_ID.test(tip) ? { tip } : {}),
      }
    } catch {
      const known = await readdir(dirname(this.ownFile())).catch(() => null)
      if (known !== null) return { loose: [], packs: [] }
      return { loose: await looseIds(this.gitdir), packs: await packNames(this.gitdir) }
    }
  }

  /** A list that is lost costs nothing but tidiness: its objects stay loose. */
  private async writeOwn(): Promise<void> {
    try {
      const file = this.ownFile()
      await mkdir(dirname(file), { recursive: true })
      const temp = `${file}.${process.pid}.tmp`
      this.own.loose = [...new Set(this.own.loose)]
      await writeFile(temp, JSON.stringify({ name: this.computer.name, ...this.own }))
      await renameRetrying(temp, file)
    } catch (cause) {
      this.options.log?.("the list of this computer's objects could not be written", cause)
    }
  }

  /** The newest version of a line, or null when the line has none. */
  private tipOf(ref: string): Promise<string | null> {
    return git.resolveRef({ ...this.base(), ref }).then(
      (oid) => oid,
      () => null,
    )
  }

  /** The file of an object that is not in a pack. */
  private looseFile(oid: string): string {
    return join(this.gitdir, 'objects', oid.slice(0, 2), oid.slice(2))
  }

  /** True for an object whose file is there and empty: what a crash or a failed write leaves. */
  private emptyObject(oid: string): Promise<boolean> {
    return stat(this.looseFile(oid)).then(
      (info) => info.size === 0,
      () => false,
    )
  }

  /**
   * This computer's newest version. Where git's note of it is lost (the file is gone or empty, or
   * names a version whose own file a crash left empty), the note kept in this computer's list says
   * which it was: the versions before it stay in the line, and the next one follows them.
   */
  private async ownTip(): Promise<string | null> {
    const tip = await this.tipOf(this.ref)
    const kept = this.own.tip
    if (kept === undefined || kept === tip) return tip
    if (tip !== null && !(await this.emptyObject(tip))) return tip
    // Only a version that is there: a store that is gone altogether has none to go on from.
    const there = await git.readCommit({ ...this.base(), oid: kept }).then(
      () => true,
      () => false,
    )
    if (!there) return tip
    this.options.log?.(
      "the note of this computer's newest version was lost; the versions go on from the one before",
    )
    return kept
  }

  /** The newest versions of the other lines (other computers, and `main` from before), newest first. */
  private async otherTips(): Promise<string[]> {
    const tips: { oid: string; time: number }[] = []
    for (const branch of await git.listBranches(this.base()).catch(() => [] as string[])) {
      const ref = `refs/heads/${branch}`
      if (ref === this.ref) continue
      const oid = await this.tipOf(ref)
      if (oid === null) continue
      const commit = await git.readCommit({ ...this.base(), oid }).catch(() => null)
      if (commit) tips.push({ oid, time: commit.commit.committer.timestamp })
    }
    return tips.sort((a, b) => b.time - a.time).map((tip) => tip.oid)
  }

  /**
   * Takes a version of the project as it is on disk now. Returns null when nothing changed since
   * the last one (a version is never taken for nothing).
   *
   * Text is compared by its content, not by the stat cache of an index: git's cache cannot tell two
   * edits of the same size within one second apart, and an edit lost from the versions is worse
   * than the cost of reading a few small files. A file that is not text (a picture) is read again
   * only when its size, its dates or its place on the disk changed, and now and then all the same
   * (`seen.ts` says when that can be trusted). The version before a restore reads every file:
   * what is about to be written over is in it, whatever is known of the files. The tree is written
   * directly.
   *
   * A folder or a file of the project that is there and cannot be read stays as the newest version
   * has it (`keepUnread`); the version before a restore fails instead.
   */
  async snapshot(kind: VersionKind, name: string | null = null): Promise<VersionEntry | null> {
    // While a backup reads the store, a version waits: taken meanwhile, the backup could hold the
    // note of the newest version but not the version, and would show no version at all.
    for (;;) {
      // Not waiting while nothing holds the store keeps the order in which calls are made.
      if (this.holds > 0) await this.free
      const taken = await this.serial(async () => {
        if (this.holds > 0) return HELD
        try {
          return await this.take(kind, name)
        } catch (cause) {
          // A store that can no longer be read would refuse every version from now on, unseen. It
          // is set aside, and versions go on in a new one.
          if (!(await this.setAsideIfDamaged())) throw cause
          return this.take(kind, name)
        }
      })
      if (taken !== HELD) return taken
    }
  }

  /**
   * Whether this computer's newest version is there and cannot be read. A crash of the computer
   * can leave files of the store empty, since they are not flushed to disk one by one. A store
   * that cannot be reached at all (no permission, a drive that is gone) is not damaged, and
   * neither is one that lacks an object: in a synced folder it may still arrive.
   */
  private async damaged(): Promise<boolean> {
    this.cache = {}
    try {
      const tip = await this.ownTip()
      if (tip !== null) await this.treeOf(tip)
      return false
    } catch (cause) {
      return !isFileError(cause) && !isMissing(cause)
    }
  }

  /**
   * Moves a store that cannot be read out of the way (`history-damaged-<when>.git` beside it,
   * never deleted: what is left in it may still be read with git), so that the next version starts
   * a new one. False when the store is sound, or is being read by a backup, or cannot be moved.
   */
  private async setAsideIfDamaged(): Promise<boolean> {
    if (this.holds > 0 || !(await this.damaged())) return false
    const when = new Date(this.options.now?.() ?? Date.now())
      .toISOString()
      .slice(0, 19)
      .replace(/[-:]/g, '')
      .replace('T', '-')
    const aside = join(dirname(this.gitdir), `history-damaged-${when}.git`)
    try {
      await rename(this.gitdir, aside)
    } catch (cause) {
      this.options.log?.('the damaged versions could not be set aside', cause)
      return false
    }
    this.ready = false
    this.cache = {}
    this.options.log?.(`the versions could not be read and were set aside: ${aside}`)
    this.options.onSetAside?.(aside)
    return true
  }

  private async take(kind: VersionKind, name: string | null): Promise<VersionEntry | null> {
    await this.init()
    const { parent, base } = await this.startingPoint()
    const { files: head, trees } = base
    const unread: Unread[] = []
    const listed = await this.projectFiles(unread)
    // The time of this version, taken after the folders were read and before any file is: no
    // stamp of this round was seen later, and no file of it is read earlier (`SETTLE_MS`).
    const time = this.options.now?.() ?? Date.now()
    await this.tryFileSystem(time)
    const full = kind === 'restore' || this.seen.fullDue(time)
    const files = new Map<string, string>() // path -> blob id
    const dirty = new Set<string>() // the folders with a change somewhere inside
    const touch = (path: string): void => {
      const parts = path.split('/')
      for (let i = 0; i < parts.length; i += 1) dirty.add(parts.slice(0, i).join('/'))
    }
    let changed = 0
    for (const file of listed) {
      const { path } = file
      // What the newest version holds of a file is in the store. Anything else has to be read.
      let oid = full ? null : this.seen.known(path, file.stamp)
      if (oid === null || head.get(path) !== oid) {
        let read: Awaited<ReturnType<ProjectHistory['readNow']>>
        try {
          read = await this.readNow(file, time)
        } catch (cause) {
          if (!isFileError(cause)) throw cause
          unread.push({ path, cause })
          continue
        }
        if (read === null) continue // gone while we looked
        oid = read.oid
        if (head.get(path) !== oid) {
          await this.writeBlob(oid, read.bytes, path)
          changed += 1
          touch(path)
        }
      }
      files.set(path, oid)
    }
    this.keepUnread(kind, unread, head, files)
    this.seen.keep(files)
    if (full) this.seen.fullDone(time)
    await this.writeSeen()
    for (const path of head.keys())
      if (!files.has(path)) {
        changed += 1
        touch(path)
      }
    // A version the writer names is kept even when nothing changed since the last one: the name is
    // the point. So is the one before the quotes were written anew: it is the way back to find.
    if (changed === 0 && ((kind !== 'named' && kind !== 'quotes') || head.size === 0)) return null
    if (files.size === 0) return null
    const tree = await this.writeTree(files, (dir) => (dirty.has(dir) ? undefined : trees.get(dir)))
    const id = await git.commit({
      ...this.base(),
      ref: this.ref,
      parent: parent === null ? [] : [parent],
      tree,
      message: encodeMessage(kind, name, this.computer),
      author: { ...AUTHOR, timestamp: Math.floor(time / 1000) },
    })
    this.own.loose.push(id)
    this.own.tip = id
    await this.tidy()
    await this.writeOwn()
    return {
      id,
      time: Math.floor(time / 1000) * 1000,
      kind,
      name: name?.trim() || null,
      computer: null,
    }
  }

  /**
   * What the next version follows and is compared with: this computer's newest version. Its first
   * version follows the newest one that can be read of another line (the versions from before the
   * lines, or another computer's), so that it does not write the whole project again.
   *
   * When this computer's newest version lacks an object (another computer packed it, and the pack
   * has not arrived), the next one still follows it but is compared with nothing: everything is
   * written, which costs time once and loses nothing.
   */
  private async startingPoint(): Promise<{ parent: string | null; base: Tree }> {
    const empty: Tree = { files: new Map(), trees: new Map() }
    const tip = await this.ownTip()
    if (tip !== null) {
      try {
        return { parent: tip, base: await this.treeOf(tip) }
      } catch (cause) {
        if (!isMissing(cause)) throw cause
        this.cache = {}
        this.options.log?.('the newest version lacks an object: the next one is written whole')
        return { parent: tip, base: empty }
      }
    }
    for (const other of await this.otherTips()) {
      const base = await this.treeOf(other).catch(() => null)
      if (base) return { parent: other, base }
      this.cache = {}
    }
    return { parent: null, base: empty }
  }

  /**
   * Writes a file as a loose git object. `isomorphic-git` would do this in JavaScript, which took
   * 6 seconds for 300 MB of images and held the process while it did; the native zlib runs off the
   * main thread, and a file that is compressed already (an image) is stored without compressing it
   * again, which makes it almost free. Git reads the object like any other.
   */
  private async writeBlob(oid: string, bytes: Uint8Array, path: string): Promise<void> {
    const file = this.looseFile(oid)
    // An empty file is not the object (a crash of the computer can leave one): it is written again.
    if (
      await stat(file).then(
        (info) => info.size > 0,
        () => false,
      )
    )
      return
    const raw = Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])
    const packed = await deflate(raw, { level: isCompressedAlready(path) ? 0 : 6 })
    // Only what is small enough for a pack is listed as this computer's to tidy up.
    if (packed.length <= PACK_MAX_OBJECT) this.own.loose.push(oid)
    // Written under a temporary name and renamed, so a half-written object is never read, but not
    // flushed to disk: git does not either, and a flush for each of hundreds of small files is slow.
    await mkdir(dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    await writeFile(temp, packed)
    await renameRetrying(temp, file)
  }

  /**
   * Moves this computer's loose objects into a pack once there are enough, and merges its packs
   * once there are many (see `packs.ts`). Not while something holds the store. A failure is logged
   * and changes nothing: the objects stay where they were.
   */
  private async tidy(): Promise<void> {
    if (this.holds > 0) return
    try {
      const after = this.options.packAfter ?? PACK_AFTER
      if (this.own.loose.length >= after) {
        const pack = await packLoose(this.gitdir, after, new Set(this.own.loose))
        if (pack !== null) {
          this.own.packs.push(pack)
          this.cache = {}
        }
        // What was packed is gone from the list, and so is what was not there any more.
        const there = new Set(await looseIds(this.gitdir))
        this.own.loose = [...new Set(this.own.loose)].filter((oid) => there.has(oid))
      }
      const merged = await mergePacks(this.gitdir, this.options.mergeAfter, new Set(this.own.packs))
      if (merged) {
        const gone = new Set(merged.removed)
        this.own.packs = [...this.own.packs.filter((name) => !gone.has(name)), merged.name]
        this.cache = {}
      }
    } catch (cause) {
      this.cache = {}
      this.options.log?.('packing the versions failed', cause)
    }
  }

  /**
   * Keeps the store as it is while `work` runs (a backup copying it): no packing removes a file,
   * and a version waits until it is done. Waits for a version or a packing that is already running.
   */
  async hold<T>(work: () => Promise<T>): Promise<T> {
    if (this.holds === 0) this.free = new Promise((resolve) => (this.release = resolve))
    this.holds += 1
    try {
      await this.serial(async () => undefined)
      return await work()
    } finally {
      this.holds -= 1
      if (this.holds === 0) this.release()
    }
  }

  /**
   * What is there and cannot be read (no permission, a file another program holds, a disk that
   * fails) stays in a version as the newest one has it: left out, it would stand there as deleted,
   * and refusing the version would end all versions, unseen, for as long as one file is held. Only
   * the version before a restore is refused: it has to hold what is about to be written over.
   */
  private keepUnread(
    kind: VersionKind,
    unread: readonly Unread[],
    head: ReadonlyMap<string, string>,
    files: Map<string, string>,
  ): void {
    if (unread.length === 0) return
    if (kind === 'restore') throw unread[0]!.cause
    for (const { path, cause } of unread) {
      if (this.unreadSaid.has(path)) continue
      this.unreadSaid.add(path)
      this.options.log?.(
        `not to be read, so the versions keep it as it was: ${path === '' ? 'the project folder' : path}`,
        cause,
      )
    }
    for (const [path, oid] of head)
      if (!files.has(path) && amongUnread(unread, path)) files.set(path, oid)
  }

  /**
   * Reads a file of the project and takes note of what it holds. `at` is a time between the moment
   * its stamp was taken and this reading. Null when the file is gone; one that is there and cannot
   * be read is an error.
   */
  private async readNow(
    file: ProjectFile,
    at: number,
  ): Promise<{ oid: string; bytes: Buffer } | null> {
    const place = join(this.root, ...file.path.split('/'))
    const bytes = await unlessGone(readFile(place))
    if (bytes === null) return null
    const { oid } = await git.hashBlob({ object: bytes })
    const binary = isBinary(bytes)
    // Only a file that is not text is ever taken as unchanged, so only it is looked at again: was
    // it written while it was read?
    const after = binary ? await stat(place, { bigint: true }).then(stampOf, () => '') : file.stamp
    if (!this.seen.read(file.path, { before: file.stamp, after, oid, binary }, at))
      this.options.log?.(
        `a file changed and neither its size nor its dates did, so every file is read for every version from now on: ${file.path}`,
      )
    return { oid, bytes }
  }

  /**
   * The project's files that belong in the versions, by walking the folder. A folder that went
   * while the walk ran reads as empty. One that is there and cannot be read (and a file that
   * cannot be looked at) is not the same thing: its files are there, and nothing may say they are
   * gone. It is noted in `unread`.
   */
  private async projectFiles(unread: Unread[], dir = ''): Promise<ProjectFile[]> {
    const out: ProjectFile[] = []
    const miss = (path: string, cause: unknown): void => void unread.push({ path, cause })
    let entries: Dirent[] = []
    try {
      entries =
        (await unlessGone(
          readdir(join(this.root, ...(dir ? dir.split('/') : [])), { withFileTypes: true }),
        )) ?? []
    } catch (cause) {
      miss(dir, cause)
    }
    for (const entry of entries) {
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (!isVersioned(path)) continue
      if (entry.isDirectory()) out.push(...(await this.projectFiles(unread, path)))
      else if (entry.isFile()) {
        let facts: BigIntStats | null = null
        try {
          facts = await unlessGone(stat(join(this.root, ...path.split('/')), { bigint: true }))
        } catch (cause) {
          miss(path, cause)
        }
        if (facts === null) continue // gone while we looked, or not to be looked at
        if (facts.size > BigInt(MAX_VERSIONED_BYTES))
          this.options.log?.(`not versioned, too large: ${path}`)
        else out.push({ path, stamp: stampOf(facts) })
      }
    }
    return out
  }

  /**
   * A version's files as path -> blob id, and its folders as path -> tree id (the top one as '').
   */
  private async treeOf(id: string): Promise<Tree> {
    const files = new Map<string, string>()
    const trees = new Map<string, string>()
    await git.walk({
      ...this.base(),
      trees: [git.TREE({ ref: id })],
      map: async (filepath, [entry]) => {
        const type = await entry?.type()
        if (type === 'blob') files.set(filepath, (await entry!.oid())!)
        else if (type === 'tree') trees.set(filepath === '.' ? '' : filepath, (await entry!.oid())!)
        return undefined
      },
    })
    return { files, trees }
  }

  /**
   * Writes the folders of a set of files as git trees, from the bottom up, and returns the top one.
   * A folder in which nothing changed keeps the tree it has in the newest version (`unchanged`
   * gives it), which is not written again: once packed, `isomorphic-git` would write it loose.
   */
  private async writeTree(
    files: Map<string, string>,
    unchanged: (dir: string) => string | undefined,
  ): Promise<string> {
    interface Dir {
      files: Map<string, string>
      dirs: Map<string, Dir>
    }
    const root: Dir = { files: new Map(), dirs: new Map() }
    for (const [path, oid] of files) {
      const parts = path.split('/')
      let dir = root
      for (const part of parts.slice(0, -1)) {
        let next = dir.dirs.get(part)
        if (!next) dir.dirs.set(part, (next = { files: new Map(), dirs: new Map() }))
        dir = next
      }
      dir.files.set(parts[parts.length - 1]!, oid)
    }
    const write = async (dir: Dir, at: string): Promise<string> => {
      const kept = unchanged(at)
      if (kept) return kept
      const tree: TreeEntry[] = []
      for (const [path, oid] of dir.files) tree.push({ mode: '100644', path, oid, type: 'blob' })
      for (const [path, sub] of dir.dirs)
        tree.push({
          mode: '040000',
          path,
          oid: await write(sub, at ? `${at}/${path}` : path),
          type: 'tree',
        })
      let oid = await git.writeTree({ ...this.base(), tree })
      // `isomorphic-git` leaves a file alone that is there. An empty one is not the object (a crash
      // of the computer, or a write that failed, can leave one): it goes, and the tree is written.
      if (await this.emptyObject(oid)) {
        await rm(this.looseFile(oid), { force: true })
        oid = await git.writeTree({ ...this.base(), tree })
      }
      this.own.loose.push(oid)
      return oid
    }
    return write(root, '')
  }

  /**
   * The newest versions first, of every computer's line together: all of them, or the newest
   * `limit`. A version that cannot be read (its object has not arrived from the other computer, or
   * is lost) is left out, with those that only it leads to.
   */
  list(limit?: number): Promise<VersionEntry[]> {
    return this.serial(async () => {
      await this.init()
      const next: string[] = []
      for (const branch of await git.listBranches(this.base()).catch(() => [] as string[])) {
        const tip = await this.tipOf(`refs/heads/${branch}`)
        if (tip !== null) next.push(tip)
      }
      // This computer's line also where git's note of its newest version is lost.
      const mine = await this.ownTip()
      if (mine !== null) next.push(mine)
      const seen = new Set<string>()
      const versions: VersionEntry[] = []
      while (next.length > 0) {
        const oid = next.pop()!
        if (seen.has(oid)) continue
        seen.add(oid)
        const entry = await git.readCommit({ ...this.base(), oid }).catch(() => null)
        if (!entry) continue
        this.tops.set(oid, entry.commit.tree)
        const { kind, name, computer } = decodeMessage(entry.commit.message)
        versions.push({
          id: oid,
          time: entry.commit.committer.timestamp * 1000,
          kind,
          name,
          computer:
            computer && computer.id !== this.computer.id ? computer.name || computer.id : null,
        })
        next.push(...entry.commit.parent)
      }
      // Stable: of two versions of the same second, the later one of a line stays first.
      versions.sort((a, b) => b.time - a.time)
      return limit === undefined ? versions : versions.slice(0, limit)
    })
  }

  /** One folder of a version. */
  private async folder(oid: string): Promise<Folder> {
    const known = this.folders.get(oid)
    if (known) return known
    const { tree } = await git.readTree({ ...this.base(), oid })
    const folder: Folder = new Map(
      tree
        .filter((entry) => entry.type !== 'commit')
        .map((entry) => [entry.path, { oid: entry.oid, folder: entry.type === 'tree' }]),
    )
    if (this.folders.size >= KEPT_FOLDERS) this.folders.clear()
    this.folders.set(oid, folder)
    return folder
  }

  /** A sheet's first line and its words, as it was. */
  private async sheetFacts(oid: string): Promise<{ title: string; words: number }> {
    const known = this.sheets.get(oid)
    if (known) return known
    const text = decoder.decode((await git.readBlob({ ...this.base(), oid })).blob)
    const facts = { title: sheetTitle(text), words: countWords(text) }
    if (this.sheets.size >= KEPT_SHEETS) this.sheets.clear()
    this.sheets.set(oid, facts)
    return facts
  }

  /**
   * The files that differ between two folders, each with its ids before and after. A folder that is
   * the same in both has the same id and is not looked into, so the work is that of what changed.
   */
  private async between(
    before: string | null,
    after: string | null,
    dir = '',
  ): Promise<{ path: string; before: string | null; after: string | null }[]> {
    if (before === after) return []
    const [old, now] = [
      before === null ? null : await this.folder(before),
      after === null ? null : await this.folder(after),
    ]
    const out: { path: string; before: string | null; after: string | null }[] = []
    for (const name of new Set([...(old?.keys() ?? []), ...(now?.keys() ?? [])])) {
      const [a, b] = [old?.get(name), now?.get(name)]
      if (a?.oid === b?.oid) continue
      const path = dir ? `${dir}/${name}` : name
      const [fileA, fileB] = [a && !a.folder ? a.oid : null, b && !b.folder ? b.oid : null]
      if (fileA !== null || fileB !== null) out.push({ path, before: fileA, after: fileB })
      const [dirA, dirB] = [a?.folder ? a.oid : null, b?.folder ? b.oid : null]
      if (dirA !== null || dirB !== null) out.push(...(await this.between(dirA, dirB, path)))
    }
    return out
  }

  /** The top folder of a version. */
  private async top(id: string): Promise<string> {
    const known = this.tops.get(id)
    if (known !== undefined) return known
    return (await git.readCommit({ ...this.base(), oid: id })).commit.tree
  }

  /**
   * What versions changed, each against the version it is given with (the one before it, which the
   * list names). One whose objects are not there (yet) is left out. Read one by one, so that a
   * version that is due does not wait for a long list.
   */
  async changes(
    pairs: readonly { id: string; before: string | null }[],
  ): Promise<VersionChanges[]> {
    const out: VersionChanges[] = []
    for (const { id, before } of pairs) {
      const changes = await this.serial(async (): Promise<VersionChanges | null> => {
        await this.init()
        if (before === null) return { id, sheets: [], others: 0, first: true }
        try {
          const files = await this.between(await this.top(before), await this.top(id))
          // A sheet that was moved is the same file at another place: not one gone and one new.
          const gone = new Set(files.filter((f) => f.after === null).map((f) => f.before))
          const moved = new Set(
            files.filter((f) => f.before === null && gone.has(f.after)).map((f) => f.after),
          )
          const sheets: ChangedSheet[] = []
          let others = 0
          for (const file of files) {
            const sheet = sheetOfPath(file.path)
            if (sheet === null) others += 1
            else if (!(file.after === null && moved.has(file.before))) {
              const was = file.before === null ? null : await this.sheetFacts(file.before)
              const is = file.after === null ? null : await this.sheetFacts(file.after)
              const words =
                file.after !== null && moved.has(file.after)
                  ? 0
                  : (is?.words ?? 0) - (was?.words ?? 0)
              sheets.push({ path: file.path, sheet, title: (is ?? was)?.title ?? '', words })
            }
          }
          return { id, sheets, others, first: false }
        } catch (cause) {
          if (!isMissing(cause)) throw cause
          return null
        }
      })
      if (changes) out.push(changes)
    }
    return out
  }

  /**
   * Those of some versions in which a file is not what it was in the version before, with its words
   * more or less. `ids` are versions that follow each other in the list, newest first, and `before`
   * is the one after the last of them (null where there is none): a year of versions is asked for
   * piece by piece. Only the folders on the way to the file are read.
   */
  versionsOf(
    path: string,
    ids: readonly string[],
    before: string | null,
  ): Promise<{ id: string; words: number }[]> {
    const parts = path.split('/')
    /** The file's id in a version; undefined when the version cannot be read (yet). */
    const idIn = async (id: string): Promise<string | null | undefined> => {
      try {
        let oid = await this.top(id)
        for (const [at, part] of parts.entries()) {
          const entry = (await this.folder(oid)).get(part)
          if (!entry || entry.folder !== at < parts.length - 1) return null
          oid = entry.oid
        }
        return oid
      } catch (cause) {
        if (!isMissing(cause)) throw cause
        return undefined
      }
    }
    const words = async (oid: string | null): Promise<number> =>
      oid === null ? 0 : (await this.sheetFacts(oid)).words
    return this.serial(async () => {
      await this.init()
      const out: { id: string; words: number }[] = []
      let was = before === null ? null : ((await idIn(before)) ?? null)
      for (const id of [...ids].reverse()) {
        const is = await idIn(id)
        if (is === undefined || is === was) continue
        out.push({ id, words: (await words(is)) - (await words(was)) })
        was = is
      }
      return out.reverse()
    })
  }

  /**
   * The files that are not the same now as in a version: those changed since (`modified`) and those
   * that are gone (`deleted`), sheets and other files alike (the manifest, the bibliography,
   * images). These are what a restore could bring back. `newSince` are the files there now that the
   * version did not have: a restore removes them only when asked to. A folder or a file of the
   * project that is there and cannot be read is left out of the comparison and named in `unread`:
   * nothing in it can be called changed or gone, and the rest can still be told. Only the
   * project's own folder fails it.
   */
  differences(id: string): Promise<{ files: VersionFile[]; newSince: string[]; unread: Unread[] }> {
    return this.serial(async () => {
      await this.init()
      const inVersion = new Map<string, string>()
      await git.walk({
        ...this.base(),
        trees: [git.TREE({ ref: id })],
        map: async (filepath, [entry]) => {
          if (filepath !== '.' && (await entry?.type()) === 'blob')
            inVersion.set(filepath, (await entry!.oid())!)
          return undefined
        },
      })
      const now = new Map<string, string>()
      const unread: Unread[] = []
      const listed = await this.projectFiles(unread)
      const whole = unread.find((u) => u.path === '')
      if (whole) throw whole.cause
      const time = this.options.now?.() ?? Date.now()
      for (const file of listed) {
        let oid: string | undefined = this.seen.known(file.path, file.stamp) ?? undefined
        if (oid === undefined)
          try {
            oid = (await this.readNow(file, time))?.oid
          } catch (cause) {
            if (!isFileError(cause)) throw cause
            unread.push({ path: file.path, cause })
            continue
          }
        if (oid !== undefined) now.set(file.path, oid)
      }
      const files: VersionFile[] = []
      for (const [path, oid] of inVersion) {
        const current = now.get(path)
        if (current === oid) continue
        if (current === undefined && amongUnread(unread, path)) continue
        const bytes = await this.bytes(id, path)
        files.push({
          path,
          sheet: sheetOfPath(path),
          change: current === undefined ? 'deleted' : 'modified',
          title:
            sheetOfPath(path) !== null ? sheetTitle(decoder.decode(bytes ?? new Uint8Array())) : '',
          binary: bytes !== null && isBinary(bytes),
        })
      }
      files.sort((a, b) => a.path.localeCompare(b.path))
      return {
        files,
        newSince: [...now.keys()].filter((path) => !inVersion.has(path)).sort(),
        unread,
      }
    })
  }

  /** What a file was like in a version, as bytes, or null when the version has no such file. */
  readBytes(id: string, path: string): Promise<Uint8Array | null> {
    return this.serial(async () => {
      await this.init()
      return this.bytes(id, path)
    })
  }

  /** The text of a file as it was in a version, or null when the version has no such file. */
  read(id: string, path: string): Promise<string | null> {
    return this.serial(async () => {
      await this.init()
      return this.blob(id, path)
    })
  }

  private async bytes(id: string, path: string): Promise<Uint8Array | null> {
    try {
      return (await git.readBlob({ ...this.base(), oid: id, filepath: path })).blob
    } catch (cause) {
      if ((cause as { code?: string })?.code === 'NotFoundError') return null
      throw cause
    }
  }

  private async blob(id: string, path: string): Promise<string | null> {
    const bytes = await this.bytes(id, path)
    return bytes === null ? null : decoder.decode(bytes)
  }
}
