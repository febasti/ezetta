import { describe, expect, it } from 'vitest'
import { createProgram } from './program'
import type { Call } from './program'
import { createTree } from './tree'
import type { Readable } from './tree'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const RESULT = 0
const NAME = 1000
const NAME_2 = 2000
const LIST = 3000
const DATA = 4096
const ROOT = 3
const WRITE = 64n

const picture: Readable = {
  look: (path) =>
    path === '' ? { kind: 'dir' } : path === 'a.png' ? { kind: 'file', size: 3 } : null,
  list: () => [{ name: 'a.png', kind: 'file' }],
  read: () => encode('png'),
}
const broken: Readable = {
  look: () => ({ kind: 'file', size: 1 }),
  list: () => [],
  read: () => {
    throw new Error('EIO')
  },
}

/** A program that is played by the test: it makes the calls and looks at its memory. */
function play(act: (it: ReturnType<typeof hands>) => void) {
  const tree = createTree({
    files: { '/work/in.txt': encode('hello') },
    mounts: { '/project': picture, '/broken': broken },
  })
  const program = createProgram({
    tree,
    host: { encode, decode, now: () => 1500, elapsed: () => 2.5, random: (b) => void b.fill(7) },
    args: ['pandoc', 'ä'],
    env: { PWD: '/work' },
  })
  const memory = { buffer: new ArrayBuffer(65_536) }
  const hand = hands(program.imports, memory)
  const code = program.run({ memory, _start: () => act(hand) })
  return { code, tree, program }
}

function hands(
  imports: (names: readonly string[]) => Record<string, Call>,
  memory: { buffer: ArrayBuffer },
) {
  const call = (name: string, ...args: (number | bigint)[]): number =>
    (imports([name])[name] as (...args: (number | bigint)[]) => number)(...args)
  const view = (): DataView => new DataView(memory.buffer)
  const put = (at: number, text: string): [number, number] => {
    const bytes = encode(text)
    new Uint8Array(memory.buffer).set(bytes, at)
    return [at, bytes.length]
  }
  const piece = (at: number, length: number): void => {
    view().setUint32(LIST, at, true)
    view().setUint32(LIST + 4, length, true)
  }
  return {
    call,
    view,
    put,
    memory,
    text: (at: number, length: number) => decode(new Uint8Array(memory.buffer, at, length)),
    open(path: string, how = 0, rights = 0n, flags = 0): { error: number; fd: number } {
      const error = call('path_open', ROOT, 0, ...put(NAME, path), how, rights, 0n, flags, RESULT)
      return { error, fd: view().getUint32(RESULT, true) }
    },
    write(fd: number, text: string): number {
      piece(...put(DATA, text))
      return call('fd_write', fd, LIST, 1, RESULT)
    },
    read(fd: number, length = 100): string {
      piece(DATA, length)
      call('fd_read', fd, LIST, 1, RESULT)
      return decode(new Uint8Array(memory.buffer, DATA, view().getUint32(RESULT, true)))
    },
    path: (name: string, path: string, ...rest: number[]) =>
      call(name, ROOT, ...put(NAME, path), ...rest),
  }
}

describe('a WebAssembly program', () => {
  it('gets its arguments and its environment', () => {
    play(({ call, view, text }) => {
      expect(call('args_sizes_get', 0, 4)).toBe(0)
      expect([view().getUint32(0, true), view().getUint32(4, true)]).toEqual([2, 10])
      call('args_get', 16, 100)
      expect(view().getUint32(20, true)).toBe(107)
      expect(text(100, 10)).toBe('pandoc\0ä\0')
      call('environ_get', 16, 100)
      expect(text(100, 10)).toBe('PWD=/work\0')
    })
  })

  it('reads a file of the project and writes one in memory', () => {
    const { tree } = play(({ open, read, write, call, view }) => {
      expect(read(open('/project/a.png').fd)).toBe('png')
      const { fd } = open('/work/out.txt', 1, WRITE)
      write(fd, 'one two')
      call('fd_seek', fd, 4n, 0, RESULT)
      write(fd, 'TWO')
      call('fd_filestat_get', fd, 64)
      expect(view().getBigUint64(64 + 32, true)).toBe(7n)
      expect(call('fd_close', fd)).toBe(0)
      expect(call('fd_close', fd)).toBe(8)
      expect(read(open('/work/out.txt').fd)).toBe('one TWO')
      const end = open('/work/out.txt', 0, WRITE, 1).fd
      write(end, '!')
    })
    expect([...tree.written()].map(([path, bytes]) => [path, decode(bytes)])).toEqual([
      ['/work/out.txt', 'one TWO!'],
    ])
  })

  it('refuses to write to the computer, and what is not there', () => {
    play(({ open, path, put, call }) => {
      expect(open('/project/a.png', 0, WRITE).error).toBe(69)
      expect(open('/project/a.png', 8).error).toBe(69)
      expect(open('/project/b.png', 1).error).toBe(69)
      expect(open('/project/../../etc/passwd').error).toBe(44)
      expect(open('/work/in.txt', 1 | 4).error).toBe(20)
      expect(open('/work/in.txt', 2).error).toBe(54)
      expect(path('path_unlink_file', '/project/a.png')).toBe(69)
      expect(path('path_create_directory', '/project/x')).toBe(69)
      expect(path('path_create_directory', '/work/x')).toBe(0)
      expect(path('path_unlink_file', '/work/x')).toBe(31)
      expect(path('path_remove_directory', '/work/x')).toBe(0)
      const to = put(NAME_2, '/work/moved.txt')
      expect(path('path_rename', '/work/in.txt', ROOT, ...to)).toBe(0)
      expect(open('/work/moved.txt').error).toBe(0)
      expect(call('fd_read', 99, LIST, 1, RESULT)).toBe(8)
    })
  })

  it('leaves what the app gave it as it is when it writes over it', () => {
    const given = encode('hello')
    const tree = createTree({ files: { '/work/in.txt': given } })
    const program = createProgram({
      tree,
      host: { encode, decode, now: () => 0, elapsed: () => 0, random: () => {} },
      args: [],
    })
    const memory = { buffer: new ArrayBuffer(65_536) }
    const { open, write } = hands(program.imports, memory)
    program.run({ memory, _start: () => write(open('/work/in.txt', 0, WRITE).fd, 'J') })
    expect(decode(given)).toBe('hello')
    expect(decode(tree.written().get('/work/in.txt')!)).toBe('Jello')
  })

  it('fills a gap with zeros, also where there was something before', () => {
    const { tree } = play(({ open, write, call }) => {
      const { fd } = open('/work/gap', 1, WRITE)
      write(fd, 'abcdef')
      call('fd_filestat_set_size', fd, 1n)
      call('fd_seek', fd, 3n, 0, RESULT)
      write(fd, 'x')
    })
    expect(decode(tree.written().get('/work/gap')!)).toBe('a\0\0x')
  })

  it('lists a folder in pieces', () => {
    play(({ open, call, view, text }) => {
      const { fd } = open('/project')
      call('fd_readdir', fd, DATA, 200, 0n, RESULT)
      // Two entries for the folder and the one above it, then the file.
      expect(view().getUint32(RESULT, true)).toBe(24 + 1 + 24 + 2 + 24 + 5)
      expect(text(DATA + 24 + 1 + 24 + 2 + 24, 5)).toBe('a.png')
      call('fd_readdir', fd, DATA, 26, 2n, RESULT)
      expect(view().getUint32(RESULT, true)).toBe(26)
      expect(text(DATA + 24, 2)).toBe('a.')
      call('fd_readdir', fd, DATA, 200, 3n, RESULT)
      expect(view().getUint32(RESULT, true)).toBe(0)
    })
  })

  it('reads addresses above two gigabytes, which come as negative numbers', () => {
    // Too large to make in a test: the address is only turned round here, and lies outside.
    play(({ call }) => expect(call('random_get', -8, 4)).toBe(0))
    play(({ call }) => expect(call('args_sizes_get', -8, -4)).toBe(48))
  })

  it('goes on with a memory that grew', () => {
    play(({ call, memory, text }) => {
      call('args_get', 16, 100)
      memory.buffer = new ArrayBuffer(131_072)
      call('args_get', 16, 100_000)
      expect(text(100_000, 6)).toBe('pandoc')
    })
  })

  it('answers every other call, and a disk that fails, with an error', () => {
    play(({ call, open }) => {
      expect(call('sock_open', 1, 2)).toBe(52)
      expect(call('toString')).toBe(52)
      expect(open('/broken/x').error).toBe(29)
    })
  })

  it('knows the time, never waits, and has numbers from the system', () => {
    play(({ call, view }) => {
      call('clock_time_get', 0, 0n, 0)
      call('clock_time_get', 1, 0n, 8)
      expect([view().getBigUint64(0, true), view().getBigUint64(8, true)]).toEqual([
        1_500_000_000n,
        2_500_000n,
      ])
      view().setBigUint64(200, 42n, true)
      call('poll_oneoff', 200, 300, 1, RESULT)
      expect(view().getBigUint64(300, true)).toBe(42n)
      call('random_get', 400, 4)
      expect(view().getUint8(403)).toBe(7)
      expect(view().getUint8(404)).toBe(0)
    })
  })

  it('ends with its code, and lets what broke it off through', () => {
    const { code, program } = play(({ call, write }) => {
      write(2, 'no')
      write(1, 'yes')
      call('proc_exit', 3)
      throw new Error('never here')
    })
    expect(code).toBe(3)
    expect([decode(program.stdout()), decode(program.stderr())]).toEqual(['yes', 'no'])
    expect(play(() => {}).code).toBe(0)
    expect(() =>
      play(() => {
        throw new Error('unreachable')
      }),
    ).toThrow('unreachable')
  })
})
