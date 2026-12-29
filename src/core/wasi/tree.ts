/**
 * The files a WebAssembly program sees: a tree of its own, with "/" as its root and on every system
 * the same paths. What the app gives it and what it writes are in memory. Folders and files of the
 * computer hang in it at places the app chose (`mounts`) and can only be read, through a port that
 * has no way to write. So no path of the computer reaches the program, and nothing it does reaches
 * the disk.
 */

/** A folder of the computer, or a single file, that can be looked at and read. */
export interface Readable {
  /** `path` is relative to it, with "/"; "" is the folder or the file itself. Null: not there. */
  look(path: string): Look | null
  list(path: string): { name: string; kind: Kind }[]
  read(path: string): Uint8Array
}

export type Kind = 'file' | 'dir'
export type Look = { kind: 'file'; size: number } | { kind: 'dir' }

/** What a file holds while it is in memory. `bytes` may be longer than what is in it. */
export interface Content {
  bytes: Uint8Array
  size: number
  /** `given` by the app, `disk`: read from the computer, `written` by the program. */
  origin: 'given' | 'disk' | 'written'
}

/** Why something was not done; the program is told with a number of its own. */
export type Refusal =
  'exists' | 'not-there' | 'is-folder' | 'no-folder' | 'not-empty' | 'read-only' | 'not-into-itself'

/** How many of the paths that were not there are kept. */
const MOST_MISSED = 1000

/** The path `path` leads to from `base`, without "." and ".."; the root has nothing above it. */
export function pathFrom(base: string, path: string): string {
  const parts: string[] = []
  for (const part of (path.startsWith('/') ? path : `${base}/${path}`).split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '' && part !== '.') parts.push(part)
  }
  return `/${parts.join('/')}`
}

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/'
const below = (path: string): string => (path === '/' ? '/' : `${path}/`)

export interface Tree {
  look(path: string): Look | null
  list(path: string): { name: string; kind: Kind }[]
  /** What the file holds. One in memory is the file itself, one of the computer a copy. */
  open(path: string): Content | Refusal
  /** A new, empty file, also in the place of one that is there. */
  create(path: string): Content | Refusal
  makeFolder(path: string): Refusal | null
  remove(path: string, kind: Kind): Refusal | null
  rename(from: string, to: string): Refusal | null
  /** A number that stays the same for a path, and that no other path has. */
  number(path: string): bigint
  /** The files the program wrote, by path. */
  written(): Map<string, Uint8Array>
  /** The paths it asked for that were not there, in the order it asked. */
  missed(): string[]
}

export function createTree(options: {
  files?: Readonly<Record<string, Uint8Array>>
  mounts?: Readonly<Record<string, Readable>>
}): Tree {
  const memory = new Map<string, Content | 'dir'>([['/', 'dir']])
  const mounts = Object.entries(options.mounts ?? {})
    .map(([path, source]) => ({ path: pathFrom('/', path), source }))
    // The innermost first: a file may hang in a folder that hangs in the tree itself.
    .sort((a, b) => b.path.length - a.path.length)
  const numbers = new Map<string, bigint>()
  const missed = new Set<string>()

  const makeWay = (path: string): void => {
    for (let way = parentOf(path); !memory.has(way); way = parentOf(way)) memory.set(way, 'dir')
  }
  for (const { path } of mounts) makeWay(path)
  for (const [name, bytes] of Object.entries(options.files ?? {})) {
    const path = pathFrom('/', name)
    makeWay(path)
    memory.set(path, { bytes, size: bytes.length, origin: 'given' })
  }

  const mounted = (path: string): { source: Readable; rest: string } | null => {
    for (const mount of mounts) {
      if (path === mount.path) return { source: mount.source, rest: '' }
      if (path.startsWith(below(mount.path)))
        return { source: mount.source, rest: path.slice(below(mount.path).length) }
    }
    return null
  }

  function peek(path: string): Look | null {
    const own = memory.get(path)
    if (own) return own === 'dir' ? { kind: 'dir' } : { kind: 'file', size: own.size }
    const disk = mounted(path)
    return disk ? disk.source.look(disk.rest) : null
  }

  /** Why nothing new can be at this place, or null. */
  function placeRefused(path: string): Refusal | null {
    if (!memory.has(path) && mounted(path)) return 'read-only'
    const parent = peek(parentOf(path))
    if (!parent) return 'not-there'
    return parent.kind === 'dir' ? null : 'no-folder'
  }

  function list(path: string): { name: string; kind: Kind }[] {
    const names = new Map<string, Kind>()
    const disk = mounted(path)
    if (disk) for (const entry of disk.source.list(disk.rest)) names.set(entry.name, entry.kind)
    const inside = (full: string): string | null => {
      if (full === path || !full.startsWith(below(path))) return null
      const name = full.slice(below(path).length)
      return name.includes('/') ? null : name
    }
    for (const mount of mounts) {
      const name = inside(mount.path)
      const there = name === null ? null : mount.source.look('')
      if (name !== null && there) names.set(name, there.kind)
    }
    for (const [full, entry] of memory) {
      const name = inside(full)
      if (name !== null) names.set(name, entry === 'dir' ? 'dir' : 'file')
    }
    return [...names].map(([name, kind]) => ({ name, kind }))
  }

  return {
    look(path) {
      const there = peek(path)
      if (!there && missed.size < MOST_MISSED) missed.add(path)
      return there
    },
    list,
    open(path) {
      const own = memory.get(path)
      if (own) return own === 'dir' ? 'is-folder' : own
      const disk = mounted(path)
      const there = disk?.source.look(disk.rest)
      if (!disk || !there) return 'not-there'
      if (there.kind === 'dir') return 'is-folder'
      const bytes = disk.source.read(disk.rest)
      return { bytes, size: bytes.length, origin: 'disk' }
    },
    create(path) {
      const refused = memory.get(path) === 'dir' ? 'is-folder' : placeRefused(path)
      if (refused) return refused
      const content: Content = { bytes: new Uint8Array(), size: 0, origin: 'written' }
      memory.set(path, content)
      return content
    },
    makeFolder(path) {
      if (peek(path)) return 'exists'
      const refused = placeRefused(path)
      if (!refused) memory.set(path, 'dir')
      return refused
    },
    remove(path, kind) {
      const own = memory.get(path)
      if (!own) return mounted(path) && peek(path) ? 'read-only' : 'not-there'
      if (kind === 'file') {
        if (own === 'dir') return 'is-folder'
      } else {
        if (own !== 'dir') return 'no-folder'
        if (path === '/' || list(path).length > 0) return 'not-empty'
      }
      memory.delete(path)
      return null
    },
    rename(from, to) {
      const own = memory.get(from)
      if (!own) return peek(from) ? 'read-only' : 'not-there'
      if (from === to) return null
      if (from === '/' || to.startsWith(below(from))) return 'not-into-itself'
      // What hangs in a folder stays where the app hung it.
      if (mounts.some((mount) => mount.path.startsWith(below(from)))) return 'read-only'
      const refused = placeRefused(to)
      if (refused) return refused
      const target = memory.get(to)
      if (target === 'dir' && own !== 'dir') return 'is-folder'
      if (target && target !== 'dir' && own === 'dir') return 'no-folder'
      if (target === 'dir' && list(to).length > 0) return 'not-empty'
      for (const [path, entry] of [...memory]) {
        if (path !== from && !path.startsWith(below(from))) continue
        memory.delete(path)
        memory.set(to + path.slice(from.length), entry)
      }
      return null
    },
    number(path) {
      const known = numbers.get(path)
      if (known !== undefined) return known
      const next = BigInt(numbers.size + 1)
      numbers.set(path, next)
      return next
    },
    written() {
      const files = new Map<string, Uint8Array>()
      for (const [path, entry] of memory)
        if (entry !== 'dir' && entry.origin === 'written')
          files.set(path, entry.bytes.subarray(0, entry.size))
      return files
    },
    missed: () => [...missed].filter((path) => !memory.has(path)),
  }
}
