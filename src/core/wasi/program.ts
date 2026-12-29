/**
 * What a WebAssembly program asks its surroundings for: its arguments, files, the clock and random
 * numbers (WASI, preview 1). The files are a tree in memory (`tree.ts`), the rest comes through a
 * port. There is no network and no other program, and a call that fails is answered with an error:
 * only the program's own end leaves it.
 */
import { pathFrom } from './tree'
import type { Content, Kind, Refusal, Tree } from './tree'

/** What the program needs of the thread it runs in. */
export interface Host {
  encode(text: string): Uint8Array
  decode(bytes: Uint8Array): string
  /** The time of day, in milliseconds. */
  now(): number
  /** A clock that only goes forward, in milliseconds. */
  elapsed(): number
  random(bytes: Uint8Array): void
}

/** The parts of a started module that are used. */
export interface Instance {
  memory: { readonly buffer: ArrayBufferLike }
  _start(): void
}

/** A call: numbers and long numbers in, the number of an error out (0: none). */
export type Call = (...args: never[]) => number

export interface Program {
  /** The calls by name, one for each of `names`: one that is not known answers "not supported". */
  imports(names: readonly string[]): Record<string, Call>
  /** Runs it to its end. Gives its exit code, and throws what the program broke off with. */
  run(instance: Instance): number
  stdout(): Uint8Array
  stderr(): Uint8Array
}

/** The numbers WASI gives its errors. */
const OK = 0
const BAD_FILE = 8
const EXISTS = 20
const INVALID = 28
const FAILED = 29
const IS_FOLDER = 31
const NO_MEMORY = 48
const NOT_THERE = 44
const NOT_SUPPORTED = 52
const NO_FOLDER = 54
const NOT_EMPTY = 55
const READ_ONLY = 69
const NO_SEEK = 70

const ERRORS: Record<Refusal, number> = {
  exists: EXISTS,
  'not-there': NOT_THERE,
  'is-folder': IS_FOLDER,
  'no-folder': NO_FOLDER,
  'not-empty': NOT_EMPTY,
  'read-only': READ_ONLY,
  'not-into-itself': INVALID,
}

/** What `path_open` is asked for. */
const CREATE = 1
const FOLDER_ONLY = 2
const NEW_ONLY = 4
const EMPTY_IT = 8
const APPEND = 1
/** The right to write, in the rights a file is opened with. */
const MAY_WRITE = 64n
const ALL_RIGHTS = 0x1fffffffn

const KINDS: Record<Kind, number> = { dir: 3, file: 4 }
/** The folder everything is found from, open from the start. */
const ROOT = 3

interface OpenFile {
  kind: Kind
  path: string
  content: Content
  at: number
  append: boolean
  /** The program's input and outputs: read or written on, with no place to go back to. */
  stream: boolean
  /** The names in a folder, as they were when it was first asked. */
  names?: { name: string; kind: Kind }[]
}

class Ended extends Error {
  constructor(readonly code: number) {
    super(`ended with ${code}`)
  }
}

export function createProgram(options: {
  tree: Tree
  host: Host
  args: readonly string[]
  env?: Readonly<Record<string, string>>
}): Program {
  const { tree, host } = options
  let memory: Instance['memory'] | null = null
  let bytes = new Uint8Array()
  let view = new DataView(bytes.buffer)

  // The memory's buffer is another one after it grew. Addresses come as signed numbers, so all of
  // them are read as unsigned: a large document needs more than the first two gigabytes.
  const mem = (): Uint8Array => {
    if (memory && bytes.buffer !== memory.buffer) {
      bytes = new Uint8Array(memory.buffer as ArrayBuffer)
      view = new DataView(memory.buffer as ArrayBuffer)
    }
    return bytes
  }
  const u32 = (at: number): number => (mem(), view.getUint32(at >>> 0, true))
  const setU8 = (at: number, value: number): void => (mem(), view.setUint8(at >>> 0, value))
  const setU32 = (at: number, value: number): void => (mem(), view.setUint32(at >>> 0, value, true))
  const setU64 = (at: number, value: bigint): void => (
    mem(),
    view.setBigUint64(at >>> 0, value, true)
  )
  const part = (at: number, length: number): Uint8Array =>
    mem().subarray(at >>> 0, (at >>> 0) + (length >>> 0))
  const clear = (at: number, length: number): void => void part(at, length).fill(0)

  const nothing = (origin: Content['origin']): Content => ({
    bytes: new Uint8Array(),
    size: 0,
    origin,
  })
  const file = (path: string, kind: Kind, content: Content, stream = false): OpenFile => ({
    kind,
    path,
    content,
    at: 0,
    append: false,
    stream,
  })
  const out = nothing('written')
  const problems = nothing('written')
  const files: (OpenFile | undefined)[] = [
    file('/dev/stdin', 'file', nothing('given'), true),
    file('/dev/stdout', 'file', out, true),
    file('/dev/stderr', 'file', problems, true),
    file('/', 'dir', nothing('given')),
  ]

  const pathAt = (folder: number, at: number, length: number): string =>
    // A copy: a view of memory that can grow is not text to every engine.
    pathFrom(files[folder]?.path ?? '/', host.decode(part(at, length).slice()))
  const answer = (refusal: Refusal | null): number => (refusal ? ERRORS[refusal] : OK)

  /** The list of the program's arguments, or of its environment, each ended by a zero. */
  function strings(items: readonly string[]): { sizes: Call; get: Call } {
    const encoded = items.map((item) => host.encode(item))
    return {
      sizes: (count: number, size: number) => {
        setU32(count, encoded.length)
        setU32(
          size,
          encoded.reduce((sum, item) => sum + item.length + 1, 0),
        )
        return OK
      },
      get: (pointers: number, buffer: number) => {
        let at = buffer >>> 0
        encoded.forEach((item, i) => {
          setU32((pointers >>> 0) + i * 4, at)
          mem().set(item, at)
          setU8(at + item.length, 0)
          at += item.length + 1
        })
        return OK
      },
    }
  }

  function writeStat(at: number, path: string, kind: Kind, size: number): number {
    clear(at, 64)
    setU64((at >>> 0) + 8, tree.number(path))
    setU8((at >>> 0) + 16, KINDS[kind])
    setU64((at >>> 0) + 24, 1n)
    setU64((at >>> 0) + 32, BigInt(size))
    return OK
  }

  /** Makes room for `size` bytes, and more than that, so that a long file is not copied often. */
  function makeRoom(content: Content, size: number): void {
    // What the app gave stays as it gave it: the program goes on with a copy.
    if (size <= content.bytes.length && content.origin === 'written') return
    const room = new Uint8Array(Math.max(size, content.size * 2, 65_536))
    room.set(content.bytes.subarray(0, content.size))
    content.bytes = room
  }

  /** Goes through the pieces of memory a read or a write names. */
  function* pieces(list: number, count: number): Generator<[at: number, length: number]> {
    for (let i = 0; i < count; i++) {
      const at = (list >>> 0) + i * 8
      yield [u32(at), u32(at + 4)]
    }
  }

  const args = strings(options.args)
  const env = strings(Object.entries(options.env ?? {}).map(([name, value]) => `${name}=${value}`))

  const calls: Record<string, Call> = {
    args_get: args.get,
    args_sizes_get: args.sizes,
    environ_get: env.get,
    environ_sizes_get: env.sizes,

    clock_res_get: (_clock: number, result: number) => (setU64(result, 1000n), OK),
    clock_time_get: (clock: number, _precision: bigint, result: number) => {
      const ms = clock === 0 ? host.now() : host.elapsed()
      setU64(result, BigInt(Math.round(ms * 1000)) * 1000n)
      return OK
    },
    random_get: (at: number, length: number) => (host.random(part(at, length)), OK),
    // Nothing is ever waited for: every file is ready, and a sleep is over at once.
    poll_oneoff: (asked: number, events: number, count: number, result: number) => {
      for (let i = 0; i < count; i++) {
        const question = (asked >>> 0) + i * 48
        const event = (events >>> 0) + i * 32
        const [kind = 0] = part(question + 8, 1)
        const name = part(question, 8).slice()
        clear(event, 32)
        mem().set(name, event)
        setU8(event + 10, kind)
        setU64(event + 16, 1n)
      }
      setU32(result, count)
      return OK
    },
    proc_exit: (code: number) => {
      throw new Ended(code)
    },

    fd_close(fd: number) {
      if (!files[fd]) return BAD_FILE
      files[fd] = undefined
      return OK
    },
    fd_fdstat_get(fd: number, result: number) {
      const open = files[fd]
      if (!open) return BAD_FILE
      clear(result, 24)
      setU8(result, KINDS[open.kind])
      setU64((result >>> 0) + 8, ALL_RIGHTS)
      setU64((result >>> 0) + 16, ALL_RIGHTS)
      return OK
    },
    fd_fdstat_set_flags(fd: number, flags: number) {
      const open = files[fd]
      if (!open) return BAD_FILE
      open.append = (flags & APPEND) !== 0
      return OK
    },
    fd_filestat_get(fd: number, result: number) {
      const open = files[fd]
      return open ? writeStat(result, open.path, open.kind, open.content.size) : BAD_FILE
    },
    fd_filestat_set_size(fd: number, length: bigint) {
      const open = files[fd]
      if (!open || open.kind === 'dir') return BAD_FILE
      if (open.content.origin === 'disk') return READ_ONLY
      const size = Number(length)
      const { content } = open
      makeRoom(content, size)
      if (size > content.size) content.bytes.fill(0, content.size, size)
      content.size = size
      content.origin = 'written'
      return OK
    },
    fd_prestat_get(fd: number, result: number) {
      if (fd !== ROOT) return BAD_FILE
      setU32(result, 0)
      setU32((result >>> 0) + 4, 1)
      return OK
    },
    fd_prestat_dir_name(fd: number, at: number) {
      if (fd !== ROOT) return BAD_FILE
      mem().set(host.encode('/'), at >>> 0)
      return OK
    },
    fd_read(fd: number, list: number, count: number, result: number) {
      const open = files[fd]
      if (!open) return BAD_FILE
      if (open.kind === 'dir') return IS_FOLDER
      let total = 0
      for (const [at, length] of pieces(list, count)) {
        const read = Math.max(0, Math.min(length, open.content.size - open.at))
        if (read === 0) break
        mem().set(open.content.bytes.subarray(open.at, open.at + read), at)
        open.at += read
        total += read
      }
      setU32(result, total)
      return OK
    },
    fd_write(fd: number, list: number, count: number, result: number) {
      const open = files[fd]
      if (!open) return BAD_FILE
      if (open.kind === 'dir') return IS_FOLDER
      const { content } = open
      if (content.origin === 'disk') return READ_ONLY
      if (open.append) open.at = content.size
      let total = 0
      for (const [at, length] of pieces(list, count)) {
        const end = open.at + length
        makeRoom(content, end)
        content.origin = 'written'
        // A gap that was jumped over reads as zeros.
        if (open.at > content.size) content.bytes.fill(0, content.size, open.at)
        content.bytes.set(part(at, length), open.at)
        content.size = Math.max(content.size, end)
        open.at = end
        total += length
      }
      setU32(result, total)
      return OK
    },
    fd_seek(fd: number, offset: bigint, from: number, result: number) {
      const open = files[fd]
      if (!open) return BAD_FILE
      if (open.stream) return NO_SEEK
      const base = [0, open.at, open.content.size][from]
      const at = (base ?? NaN) + Number(offset)
      if (!(at >= 0)) return INVALID
      open.at = at
      setU64(result, BigInt(at))
      return OK
    },
    fd_renumber(from: number, to: number) {
      if (!files[from]) return BAD_FILE
      if (from === to) return OK
      files[to] = files[from]
      files[from] = undefined
      return OK
    },
    fd_readdir(fd: number, buffer: number, length: number, cookie: bigint, result: number) {
      const open = files[fd]
      if (!open) return BAD_FILE
      if (open.kind !== 'dir') return NO_FOLDER
      const names = (open.names ??= [
        { name: '.', kind: 'dir' },
        { name: '..', kind: 'dir' },
        ...tree.list(open.path),
      ])
      let used = 0
      // An entry that does not fit is cut: the program asks again from it with more room.
      for (let i = Number(cookie); i < names.length && used < length; i++) {
        const { name, kind } = names[i]!
        const text = host.encode(name)
        const entry = new Uint8Array(24 + text.length)
        const fields = new DataView(entry.buffer)
        fields.setBigUint64(0, BigInt(i + 1), true)
        fields.setBigUint64(8, tree.number(pathFrom(open.path, name)), true)
        fields.setUint32(16, text.length, true)
        fields.setUint8(20, KINDS[kind])
        entry.set(text, 24)
        const fits = Math.min(entry.length, length - used)
        mem().set(entry.subarray(0, fits), (buffer >>> 0) + used)
        used += fits
      }
      setU32(result, used)
      return OK
    },

    path_open(
      folder: number,
      _follow: number,
      name: number,
      length: number,
      how: number,
      rights: bigint,
      _inherited: bigint,
      flags: number,
      result: number,
    ) {
      if (!files[folder]) return BAD_FILE
      const path = pathAt(folder, name, length)
      const there = tree.look(path)
      if (there && how & CREATE && how & NEW_ONLY) return EXISTS
      if (!there && !(how & CREATE)) return NOT_THERE
      if (there?.kind === 'file' && how & FOLDER_ONLY) return NO_FOLDER
      let content: Content | Refusal
      if (there?.kind === 'dir') {
        if (how & (CREATE | EMPTY_IT)) return IS_FOLDER
        content = nothing('given')
      } else {
        content = !there || how & EMPTY_IT ? tree.create(path) : tree.open(path)
        if (typeof content === 'string') return ERRORS[content]
        if (content.origin === 'disk' && rights & MAY_WRITE) return READ_ONLY
      }
      let fd = ROOT + 1
      while (files[fd]) fd++
      files[fd] = {
        ...file(path, there?.kind ?? 'file', content),
        append: (flags & APPEND) !== 0,
      }
      setU32(result, fd)
      return OK
    },
    path_filestat_get(folder: number, _f: number, name: number, length: number, result: number) {
      const path = pathAt(folder, name, length)
      const there = tree.look(path)
      return there
        ? writeStat(result, path, there.kind, there.kind === 'file' ? there.size : 0)
        : NOT_THERE
    },
    // The times of files are not kept.
    path_filestat_set_times: () => OK,
    path_create_directory: (folder: number, name: number, length: number) =>
      answer(tree.makeFolder(pathAt(folder, name, length))),
    path_remove_directory: (folder: number, name: number, length: number) =>
      answer(tree.remove(pathAt(folder, name, length), 'dir')),
    path_unlink_file: (folder: number, name: number, length: number) =>
      answer(tree.remove(pathAt(folder, name, length), 'file')),
    path_rename: (
      folder: number,
      name: number,
      length: number,
      toFolder: number,
      toName: number,
      toLength: number,
    ) => answer(tree.rename(pathAt(folder, name, length), pathAt(toFolder, toName, toLength))),
    // The tree has no links.
    path_readlink: () => INVALID,
  }

  /** A call that breaks is an error for the program, not for the thread. */
  const guarded =
    (call: Call): Call =>
    (...values) => {
      try {
        return call(...values)
      } catch (cause) {
        if (cause instanceof Ended) throw cause
        // An array that cannot be made any longer.
        return cause instanceof RangeError ? NO_MEMORY : FAILED
      }
    }

  const held = (content: Content): Uint8Array => content.bytes.subarray(0, content.size)
  return {
    imports: (names) =>
      Object.fromEntries(
        names.map((name) => [
          name,
          Object.hasOwn(calls, name) ? guarded(calls[name]!) : () => NOT_SUPPORTED,
        ]),
      ),
    run(instance) {
      memory = instance.memory
      try {
        instance._start()
        return 0
      } catch (cause) {
        if (cause instanceof Ended) return cause.code
        throw cause
      }
    },
    stdout: () => held(out),
    stderr: () => held(problems),
  }
}
