import fs from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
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

const AUTHOR = { name: 'Ezetta', email: 'versions@ezetta.invalid' }

/** What a store has no object for (yet). */
const isMissing = (cause: unknown): boolean =>
  (cause as { code?: unknown } | null)?.code === 'NotFoundError'

/** An error of the file system (no permission, a drive that is gone), not of the store. */
const isFileError = (cause: unknown): boolean => {
  const code = (cause as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^E[A-Z]+$/.test(code)
}

/** What a computer wrote into a store and may tidy up: its loose objects and its packs. */
interface Own {
  loose: string[]
  packs: string[]
}

type Tree = { files: Map<string, string>; trees: Map<string, string> }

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
export class ProjectHistory {
  private readonly gitdir: string
  private queue: Promise<unknown> = Promise.resolve()
  private ready = false
  /**
   * What `isomorphic-git` keeps between calls: the packs it has read. Without it each call would
   * read every pack again. Replaced when the packs change.
   */
  private cache: object = {}
  /** While above zero, nothing in the store is removed (a backup is reading it). */
  private holds = 0
  private readonly computer: VersionComputer
  /** This computer's line of versions. */
  private readonly ref: string
  private own: Own = { loose: [], packs: [] }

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
    this.ready = true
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
      return {
        loose: strings((data as { loose?: unknown }).loose),
        packs: strings((data as { packs?: unknown }).packs),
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
   * The files are compared by their content, not by the stat cache of an index: git's cache cannot
   * tell two edits of the same size within one second apart, and an edit lost from the versions is
   * worse than the cost of reading a few small files. The tree is written directly.
   */
  snapshot(kind: VersionKind, name: string | null = null): Promise<VersionEntry | null> {
    return this.serial(async () => {
      try {
        return await this.take(kind, name)
      } catch (cause) {
        // A store that can no longer be read would refuse every version from now on, unseen. It
        // is set aside, and versions go on in a new one.
        if (!(await this.setAsideIfDamaged())) throw cause
        return this.take(kind, name)
      }
    })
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
      const tip = await this.tipOf(this.ref)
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
    const files = new Map<string, string>() // path -> blob id
    const dirty = new Set<string>() // the folders with a change somewhere inside
    const touch = (path: string): void => {
      const parts = path.split('/')
      for (let i = 0; i < parts.length; i += 1) dirty.add(parts.slice(0, i).join('/'))
    }
    let changed = 0
    for (const path of await this.projectFiles()) {
      const bytes = await readFile(join(this.root, ...path.split('/'))).catch(() => null)
      if (bytes === null) continue // gone while we looked
      const { oid } = await git.hashBlob({ object: bytes })
      files.set(path, oid)
      if (head.get(path) !== oid) {
        await this.writeBlob(oid, bytes, path)
        changed += 1
        touch(path)
      }
    }
    for (const path of head.keys())
      if (!files.has(path)) {
        changed += 1
        touch(path)
      }
    // A version the writer names is kept even when nothing changed since the last one: the name is the point.
    if (changed === 0 && (kind !== 'named' || head.size === 0)) return null
    if (files.size === 0) return null
    const tree = await this.writeTree(files, (dir) => (dirty.has(dir) ? undefined : trees.get(dir)))
    const time = this.options.now?.() ?? Date.now()
    const id = await git.commit({
      ...this.base(),
      ref: this.ref,
      parent: parent === null ? [] : [parent],
      tree,
      message: encodeMessage(kind, name, this.computer),
      author: { ...AUTHOR, timestamp: Math.floor(time / 1000) },
    })
    this.own.loose.push(id)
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
    const tip = await this.tipOf(this.ref)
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
    const file = join(this.gitdir, 'objects', oid.slice(0, 2), oid.slice(2))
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
   * Keeps the store's files where they are while `work` runs (a backup copying them): no packing
   * removes any. Waits for a packing that is already running.
   */
  async hold<T>(work: () => Promise<T>): Promise<T> {
    this.holds += 1
    try {
      await this.serial(async () => undefined)
      return await work()
    } finally {
      this.holds -= 1
    }
  }

  /** The paths of the project's files that belong in the versions, by walking the folder. */
  private async projectFiles(dir = ''): Promise<string[]> {
    const out: string[] = []
    const entries = await readdir(join(this.root, ...(dir ? dir.split('/') : [])), {
      withFileTypes: true,
    }).catch(() => [])
    for (const entry of entries) {
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (!isVersioned(path)) continue
      if (entry.isDirectory()) out.push(...(await this.projectFiles(path)))
      else if (entry.isFile()) {
        const size = await stat(join(this.root, ...path.split('/'))).then(
          (s) => s.size,
          () => 0,
        )
        if (size > MAX_VERSIONED_BYTES) this.options.log?.(`not versioned, too large: ${path}`)
        else out.push(path)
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
      const oid = await git.writeTree({ ...this.base(), tree })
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
      const seen = new Set<string>()
      const versions: VersionEntry[] = []
      while (next.length > 0) {
        const oid = next.pop()!
        if (seen.has(oid)) continue
        seen.add(oid)
        const entry = await git.readCommit({ ...this.base(), oid }).catch(() => null)
        if (!entry) continue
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

  /**
   * The files that are not the same now as in a version: those changed since (`modified`) and those
   * that are gone (`deleted`), sheets and other files alike (the manifest, the bibliography,
   * images). These are what a restore could bring back. `newSince` are the files there now that the
   * version did not have: a restore removes them only when asked to.
   */
  differences(id: string): Promise<{ files: VersionFile[]; newSince: string[] }> {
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
      for (const path of await this.projectFiles()) {
        const bytes = await readFile(join(this.root, ...path.split('/'))).catch(() => null)
        if (bytes !== null) now.set(path, (await git.hashBlob({ object: bytes })).oid)
      }
      const files: VersionFile[] = []
      for (const [path, oid] of inVersion) {
        const current = now.get(path)
        if (current === oid) continue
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
      return { files, newSince: [...now.keys()].filter((path) => !inVersion.has(path)).sort() }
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
