import { execFile, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { extractZip, folderHolding, listZip, readZipEntry, safeEntryPath } from './unzip'
import { writeZip } from './zip'

const run = promisify(execFile)
let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wm-unzip-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const make = async (name: string, content: string | Buffer): Promise<string> => {
  const path = join(dir, 'src', name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
  return path
}

describe('safeEntryPath', () => {
  it('keeps ordinary relative names and refuses anything that could leave the folder', () => {
    expect(safeEntryPath('Projekt/content/a.typ')).toBe('Projekt/content/a.typ')
    expect(safeEntryPath('Projekt/')).toBe('Projekt/')
    for (const bad of ['', '/etc/passwd', '../x', 'a/../../x', 'a/./b', 'a\u0000b'])
      for (const platform of ['darwin', 'linux', 'win32'])
        expect(safeEntryPath(bad, platform)).toBeNull()
  })

  it('takes a backslash and a colon for parts of a name, except on Windows', () => {
    for (const name of ['P/a\\b.typ', 'A: Entwurf/project.toml', 'P/..\\..\\x']) {
      expect(safeEntryPath(name, 'darwin')).toBe(name)
      expect(safeEntryPath(name, 'linux')).toBe(name)
      expect(safeEntryPath(name, 'win32')).toBeNull()
    }
  })
})

describe('extractZip', () => {
  it('unpacks what writeZip wrote: names, contents, empty files, a large file', async () => {
    const big = Buffer.alloc(400_000, 'xyz')
    const zip = join(dir, 'a.zip')
    await writeZip(zip, [
      { name: 'P/project.toml', path: await make('1', '[project]\n'), mtime: Date.now() },
      { name: 'P/content/ä ö.typ', path: await make('2', '= Überschrift\n'), mtime: 0 },
      { name: 'P/leer.txt', path: await make('3', ''), mtime: 0 },
      { name: 'P/assets/gross.bin', path: await make('4', big), mtime: 0 },
    ])
    const out = join(dir, 'out')
    expect(await extractZip(zip, out)).toMatchObject({ files: 4 })
    expect(await readFile(join(out, 'P/project.toml'), 'utf8')).toBe('[project]\n')
    expect(await readFile(join(out, 'P/content/ä ö.typ'), 'utf8')).toBe('= Überschrift\n')
    expect((await readFile(join(out, 'P/leer.txt'))).length).toBe(0)
    expect((await readFile(join(out, 'P/assets/gross.bin'))).equals(big)).toBe(true)
    expect(folderHolding(await listZip(zip), 'project.toml')).toBe('P')
  })

  it.skipIf(!existsSync('/usr/bin/zip'))('unpacks an archive made by the zip program', async () => {
    await make('proj/a.typ', '= A\n')
    await make('proj/sub/b.txt', 'bbb')
    await run('/usr/bin/zip', ['-qr', join(dir, 'sys.zip'), 'proj'], { cwd: join(dir, 'src') })
    const out = join(dir, 'out')
    await extractZip(join(dir, 'sys.zip'), out)
    expect(await readFile(join(out, 'proj/a.typ'), 'utf8')).toBe('= A\n')
    expect(await readFile(join(out, 'proj/sub/b.txt'), 'utf8')).toBe('bbb')
  })

  it('refuses names that lead out of the folder, and writes nothing outside', async () => {
    const zip = join(dir, 'evil.zip')
    await writeZip(zip, [{ name: '../evil.txt', path: await make('e', 'x'), mtime: 0 }])
    const out = join(dir, 'out')
    await mkdir(out)
    await expect(extractZip(zip, out)).rejects.toThrow(/unsafe/)
    expect(await readdir(dir)).not.toContain('evil.txt')
    const abs = join(dir, 'abs.zip')
    await writeZip(abs, [{ name: '/tmp/wm-evil.txt', path: await make('f', 'x'), mtime: 0 }])
    await expect(extractZip(abs, out)).rejects.toThrow(/unsafe/)
  })

  it('notices damage: a changed byte, a truncated file, and something that is no zip', async () => {
    const zip = join(dir, 'a.zip')
    await writeZip(zip, [
      { name: 'P/a.txt', path: await make('a', 'Hallo Welt, das ist ein Test.'), mtime: 0 },
    ])
    const bytes = await readFile(zip)
    // A flipped byte in the data (the data starts behind the 30-byte header and the name).
    const damaged = Buffer.from(bytes)
    damaged[30 + 'P/a.txt'.length + 3]! ^= 0xff
    await writeFile(join(dir, 'damaged.zip'), damaged)
    await expect(extractZip(join(dir, 'damaged.zip'), join(dir, 'o1'))).rejects.toBeDefined()
    await writeFile(join(dir, 'cut.zip'), bytes.subarray(0, bytes.length - 30))
    await expect(extractZip(join(dir, 'cut.zip'), join(dir, 'o2'))).rejects.toThrow()
    await writeFile(join(dir, 'text.zip'), 'das ist kein zip')
    await expect(listZip(join(dir, 'text.zip'))).rejects.toThrow(/Not a zip/)
  })

  it('finds the one folder that holds a file, and says when there is none or more than one', async () => {
    const a = await make('x', 'x')
    const folder = async (name: string, names: string[]) => {
      const zip = join(dir, name)
      await writeZip(
        zip,
        names.map((entry) => ({ name: entry, path: a, mtime: 0 })),
      )
      return folderHolding(await listZip(zip), 'project.toml')
    }
    expect(await folder('one.zip', ['P/project.toml', 'P/b/c'])).toBe('P')
    // What a Mac's Finder adds, and a note beside the folder, do not count.
    expect(
      await folder('finder.zip', ['P/project.toml', '__MACOSX/P/._project.toml', 'LIESMICH.txt']),
    ).toBe('P')
    // The archive is the project itself.
    expect(await folder('flat.zip', ['project.toml', 'content/a.typ'])).toBe('')
    // A file of that name deeper down is no project's.
    expect(await folder('deep.zip', ['P/Q/project.toml'])).toBeNull()
    expect(await folder('two.zip', ['P/project.toml', 'Q/project.toml'])).toBeNull()
    expect(await folder('none.zip', ['a.txt'])).toBeNull()
  })
})

describe('readZipEntry', () => {
  it('reads one file into memory, and refuses one over the limit or damaged', async () => {
    const zip = join(dir, 'a.zip')
    const text = 'Hallo Welt, das ist ein Test. '.repeat(100)
    await writeZip(zip, [
      { name: 'P/a.txt', path: await make('a', text), mtime: 0 },
      { name: 'P/leer.txt', path: await make('leer', ''), mtime: 0 },
    ])
    const [a, empty] = await listZip(zip)
    expect((await readZipEntry(zip, a!, 1024 * 1024)).toString('utf8')).toBe(text)
    expect((await readZipEntry(zip, empty!, 0)).length).toBe(0)
    await expect(readZipEntry(zip, a!, text.length - 1)).rejects.toThrow(/too large/)
    // An entry that says it is smaller than it is.
    await expect(readZipEntry(zip, { ...a!, size: 10 }, 1024 * 1024)).rejects.toThrow(
      /larger than it says/,
    )
    const bytes = await readFile(zip)
    bytes[a!.offset + 30 + a!.name.length + 3]! ^= 0xff
    await writeFile(zip, bytes)
    await expect(readZipEntry(zip, a!, 1024 * 1024)).rejects.toThrow()
    expect(await readdir(dir)).toEqual(['a.zip', 'src'])
  })
})

describe('archives in the long form (Zip64)', () => {
  /**
   * Limits so low that a small archive is written the way one of more than 4 GB and 65,535 files
   * is: every size and place in eight bytes, and the long end record.
   */
  const LOW = { max32: 1000, max16: 2 }
  const big = Buffer.alloc(300_000, 'xyz')
  const python = process.platform !== 'win32' && spawnSync('python3', ['--version']).status === 0

  async function longArchive(): Promise<string> {
    const zip = join(dir, 'long.zip')
    await writeZip(
      zip,
      [
        { name: 'P/project.toml', path: await make('1', '[project]\n'), mtime: Date.now() },
        { name: 'P/content/ä ö.typ', path: await make('2', '= Überschrift\n'), mtime: 0 },
        { name: 'P/assets/bild.png', path: await make('3', big), mtime: 0, store: true },
        { name: 'P/assets/gross.bin', path: await make('4', big), mtime: 0 },
        { name: 'P/leer.txt', path: await make('5', ''), mtime: 0 },
      ],
      undefined,
      LOW,
    )
    return zip
  }

  it('are written where the short form ends, and read back whole', async () => {
    const zip = await longArchive()
    const data = await readFile(zip)
    // The long end record and its locator are there, and the short one says "see there".
    expect(data.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBe(true)
    expect(data.includes(Buffer.from([0x50, 0x4b, 0x06, 0x07]))).toBe(true)
    const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    expect(data.readUInt16LE(end + 10)).toBe(0xffff)
    expect(data.readUInt32LE(end + 16)).toBe(0xffffffff)

    expect((await listZip(zip)).map((entry) => [entry.name, entry.size])).toEqual([
      ['P/project.toml', 10],
      ['P/content/ä ö.typ', 15],
      ['P/assets/bild.png', 300_000],
      ['P/assets/gross.bin', 300_000],
      ['P/leer.txt', 0],
    ])
    const out = join(dir, 'out')
    expect(await extractZip(zip, out)).toMatchObject({ files: 5, bytes: 600_025 })
    expect(await readFile(join(out, 'P/project.toml'), 'utf8')).toBe('[project]\n')
    expect(await readFile(join(out, 'P/content/ä ö.typ'), 'utf8')).toBe('= Überschrift\n')
    expect((await readFile(join(out, 'P/assets/bild.png'))).equals(big)).toBe(true)
    expect((await readFile(join(out, 'P/assets/gross.bin'))).equals(big)).toBe(true)
    expect((await readFile(join(out, 'P/leer.txt'))).length).toBe(0)
  })

  it('are not written for an archive the short form holds', async () => {
    const zip = join(dir, 'short.zip')
    await writeZip(zip, [
      { name: 'P/a.typ', path: await make('1', '= A\n'), mtime: 0 },
      { name: 'P/b.png', path: await make('2', big), mtime: 0, store: true },
    ])
    const data = await readFile(zip)
    expect(data.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBe(false)
    expect(data.includes(Buffer.from([0x50, 0x4b, 0x06, 0x07]))).toBe(false)
    // No extra field anywhere, and the version of the format every reader knows.
    const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    let at = data.readUInt32LE(end + 16)
    for (let i = 0; i < data.readUInt16LE(end + 10); i += 1) {
      expect(data.readUInt16LE(at + 6)).toBe(20)
      expect(data.readUInt16LE(at + 30)).toBe(0)
      at += 46 + data.readUInt16LE(at + 28)
    }
  })

  it.skipIf(!existsSync('/usr/bin/unzip'))('are read by the unzip program', async () => {
    const { stdout } = await run('/usr/bin/unzip', ['-t', await longArchive()])
    expect(stdout).toContain('No errors detected')
    expect(stdout).toContain('P/assets/gross.bin')
  })

  it.skipIf(!python)('are read by Python', async () => {
    const script = [
      'import sys, zipfile',
      'z = zipfile.ZipFile(sys.argv[1])',
      'print("ok" if z.testzip() is None else "bad", len(z.namelist()), z.getinfo("P/assets/gross.bin").file_size)',
    ].join('\n')
    const { stdout } = await run('python3', ['-c', script, await longArchive()])
    expect(stdout.trim()).toBe('ok 5 300000')
  })

  it('are refused when the long end record is not where the short one says', async () => {
    const zip = await longArchive()
    const data = await readFile(zip)
    const locator = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]))
    data[locator] = 0
    await writeFile(zip, data)
    await expect(listZip(zip)).rejects.toThrow('damaged')
  })
})
