import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createRootedFs,
  externalPathAllowed,
  isSameFile,
  renameRetrying,
  writeFileAtomic,
} from './rootedFs'

let base: string
let root: string
let outside: string
const trashItem = vi.fn(async () => undefined)

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'wm-fs-')))
  root = join(base, 'project')
  outside = join(base, 'outside')
  await mkdir(join(root, 'content'), { recursive: true })
  await mkdir(outside)
  await writeFile(join(outside, 'secret.txt'), 'secret')
  trashItem.mockClear()
})
afterEach(() => rm(base, { recursive: true, force: true }))

describe('writeFileAtomic', () => {
  it('creates and overwrites files and leaves no temporary files behind', async () => {
    const target = join(root, 'content', 'a.typ')
    await writeFileAtomic(target, 'eins')
    await writeFileAtomic(target, 'zwei äöü')
    expect(await readFile(target, 'utf8')).toBe('zwei äöü')
    expect(await readdir(join(root, 'content'))).toEqual(['a.typ'])
  })

  it('creates missing parent directories', async () => {
    await writeFileAtomic(join(root, '_build', 'main.typ'), 'x')
    expect(await readFile(join(root, '_build', 'main.typ'), 'utf8')).toBe('x')
  })

  it('keeps the old content and cleans up when the write cannot complete', async () => {
    const target = join(root, 'content', 'a.typ')
    await writeFileAtomic(target, 'alt')
    // A directory in the way makes the final rename fail after the temporary file was written.
    await mkdir(join(root, 'content', 'dir.typ'))
    await expect(writeFileAtomic(join(root, 'content', 'dir.typ'), 'neu')).rejects.toThrow()
    expect(await readFile(target, 'utf8')).toBe('alt')
    expect((await readdir(join(root, 'content'))).sort()).toEqual(['a.typ', 'dir.typ'])
  })

  // Permissions as Unix has them: Windows has only the read-only mark, and the administrator is not
  // held by them.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'keeps the permissions a file had, and does not write over one that is read-only',
    async () => {
      const own = join(root, 'content', 'privat.typ')
      await writeFileAtomic(own, 'geheim')
      await chmod(own, 0o600)
      await writeFileAtomic(own, 'geheim, mehr')
      expect(await readFile(own, 'utf8')).toBe('geheim, mehr')
      expect((await stat(own)).mode & 0o777).toBe(0o600)

      const locked = join(root, 'content', 'abgabe.typ')
      await writeFileAtomic(locked, 'eingereicht')
      await chmod(locked, 0o444)
      await expect(writeFileAtomic(locked, 'geändert')).rejects.toMatchObject({
        code: 'EACCES',
        syscall: 'open',
      })
      expect(await readFile(locked, 'utf8')).toBe('eingereicht')
      expect((await stat(locked)).mode & 0o777).toBe(0o444)
      expect((await readdir(join(root, 'content'))).sort()).toEqual(['abgabe.typ', 'privat.typ'])
    },
  )
})

describe('createRootedFs', () => {
  it('reads, writes, lists, renames, and trashes inside the root', async () => {
    const fs = createRootedFs(root, trashItem)
    await fs.writeFileAtomic('content/g/a.typ', 'Text')
    expect(await fs.readFile('content/g/a.typ')).toBe('Text')
    expect(await fs.readDir('content')).toEqual([{ name: 'g', kind: 'dir' }])
    await fs.rename('content/g/a.typ', 'content/g/b.typ')
    expect(await fs.exists('content/g/a.typ')).toBe(false)
    await fs.trash('content/g/b.typ')
    expect(trashItem).toHaveBeenCalledWith(join(root, 'content', 'g', 'b.typ'))
  })

  it('writes nothing while the project folder itself is gone, and makes no folder in its place', async () => {
    const fs = createRootedFs(root, trashItem)
    await fs.writeFileAtomic('content/a.typ', 'Text')
    const away = join(base, 'away')
    await rename(root, away)
    await expect(fs.writeFileAtomic('content/a.typ', 'Mehr')).rejects.toMatchObject({
      code: 'ENOENT',
    })
    await expect(stat(root)).rejects.toMatchObject({ code: 'ENOENT' })
    // Back again, the folder is written as before.
    await rename(away, root)
    await fs.writeFileAtomic('content/a.typ', 'Mehr')
    expect(await readFile(join(root, 'content', 'a.typ'), 'utf8')).toBe('Mehr')
  })

  it('hides dotfiles and symbolic links from listings', async () => {
    const fs = createRootedFs(root, trashItem)
    await writeFile(join(root, 'content', '.DS_Store'), '')
    await writeFile(join(root, 'content', 'x.typ'), '')
    await symlink(outside, join(root, 'content', 'link'))
    expect(await fs.readDir('content')).toEqual([{ name: 'x.typ', kind: 'file' }])
  })

  it('rejects traversal and absolute paths', async () => {
    const fs = createRootedFs(root, trashItem)
    for (const path of [
      '../outside/secret.txt',
      'content/../../outside/secret.txt',
      '/etc/passwd',
      'a\\..\\b',
    ]) {
      await expect(fs.readFile(path), path).rejects.toThrow()
      await expect(fs.writeFileAtomic(path, 'x'), path).rejects.toThrow()
    }
    expect(await readFile(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
  })

  it('rejects a symbolic link that points out of the project', async () => {
    const fs = createRootedFs(root, trashItem)
    await symlink(outside, join(root, 'content', 'link'))
    await expect(fs.readFile('content/link/secret.txt')).rejects.toThrow(/leaves the project/)
    await expect(fs.writeFileAtomic('content/link/new.typ', 'x')).rejects.toThrow(
      /leaves the project/,
    )
    await expect(fs.readDir('content/link')).rejects.toThrow(/leaves the project/)
    expect(await readdir(outside)).toEqual(['secret.txt'])
  })

  it('tells two files apart whose numbers are too long for an ordinary number', () => {
    // As Windows numbers them: a count of reuses in the upper 16 bits, the place in the lower 48.
    const file = (place: bigint) => ({ ino: (300n << 48n) | place, dev: 5n })
    expect(Number(file(200_000n).ino)).toBe(Number(file(200_001n).ino))
    expect(isSameFile(file(200_000n), file(200_001n))).toBe(false)
    expect(isSameFile(file(200_000n), file(200_000n))).toBe(true)
    expect(isSameFile(file(200_000n), { ...file(200_000n), dev: 6n })).toBe(false)
  })

  it('refuses to rename over an existing different file, but allows a case-only rename', async () => {
    const fs = createRootedFs(root, trashItem)
    await fs.writeFileAtomic('content/a.typ', 'a')
    await fs.writeFileAtomic('content/b.typ', 'b')
    await expect(fs.rename('content/a.typ', 'content/b.typ')).rejects.toThrow(/EEXIST/)
    await fs.rename('content/a.typ', 'content/A.typ')
    expect(await readFile(join(root, 'content', 'A.typ'), 'utf8')).toBe('a')
    expect(await readFile(join(root, 'content', 'b.typ'), 'utf8')).toBe('b')
  })

  it('reads a bibliography file outside the project, and only that kind of file', async () => {
    const fs = createRootedFs(root, trashItem)
    const bib = join(outside, 'library.bib')
    await writeFile(bib, '@book{a, title={T}}')
    expect(await fs.readExternalText(bib)).toBe('@book{a, title={T}}')
    // Not a relative path, not another kind of file, not a missing file, not a folder.
    await expect(fs.readExternalText('library.bib')).rejects.toThrow()
    await expect(fs.readExternalText(join(outside, 'secret.txt'))).rejects.toThrow(
      /Not a bibliography/,
    )
    await expect(fs.readExternalText(join(outside, 'missing.bib'))).rejects.toThrow()
    await mkdir(join(outside, 'folder.bib'))
    await expect(fs.readExternalText(join(outside, 'folder.bib'))).rejects.toThrow()
  })
})

describe('paths on Windows', () => {
  it('refuses a colon in a path: a drive would lead out of the project, a stream is no file', async () => {
    const fs = createRootedFs(root, trashItem, 'win32')
    for (const path of [
      'C:/x.typ',
      'content/D:',
      'content/a.typ:zweites',
      'content/C:/Users/a.typ',
    ]) {
      await expect(fs.readFile(path), path).rejects.toThrow('not allowed')
      await expect(fs.writeFileAtomic(path, 'x'), path).rejects.toThrow('not allowed')
      await expect(fs.exists(path), path).rejects.toThrow('not allowed')
    }
    expect(await readdir(join(root, 'content'))).toEqual([])
  })

  it.skipIf(process.platform === 'win32')(
    'takes a colon for part of a name where the system does',
    async () => {
      const fs = createRootedFs(root, trashItem)
      await fs.writeFileAtomic('content/Teil 1: Anfang.typ', 'Text')
      expect(await fs.readFile('content/Teil 1: Anfang.typ')).toBe('Text')
    },
  )

  it('reads a literature file outside the project only from a drive, never from another computer', async () => {
    const onWindows = (path: string): boolean => externalPathAllowed(path, 'win32')
    expect(onWindows('C:\\Users\\a\\lit.bib')).toBe(true)
    expect(onWindows('z:/Zotero/lit.bibtex')).toBe(true)
    for (const path of [
      '\\\\server\\share\\lit.bib',
      '//server/share/lit.bib',
      '\\\\?\\UNC\\server\\share\\lit.bib',
      '\\\\.\\pipe\\lit.bib',
      '/lit.bib',
      'lit.bib',
      'C:lit.bib',
      'C:\\Users\\a\\lit.txt',
    ])
      expect(onWindows(path), path).toBe(false)
    // Elsewhere an absolute path is a path on this computer.
    expect(externalPathAllowed('/Users/a/Zotero/lit.bib', 'darwin')).toBe(true)
    // A file of CSL data is a literature file too.
    expect(externalPathAllowed('/Users/a/Zotero/lit.json', 'darwin')).toBe(true)
    expect(onWindows('C:\\Users\\a\\lit.json')).toBe(true)
    expect(onWindows('\\\\server\\share\\lit.json')).toBe(false)
    expect(externalPathAllowed('lit.bib', 'linux')).toBe(false)
    expect(externalPathAllowed('/Users/a/lit.txt', 'linux')).toBe(false)
    await expect(
      createRootedFs(root, trashItem, 'win32').readExternalText('//server/share/lit.bib'),
    ).rejects.toThrow('Not a bibliography file')
  })
})

describe('renameRetrying', () => {
  const busy = (code: string) => Object.assign(new Error(code), { code })
  const failing = (times: number, code = 'EPERM') => {
    let calls = 0
    const rename = vi.fn(async () => {
      calls += 1
      if (calls <= times) throw busy(code)
    })
    return rename
  }
  const wait = async () => undefined

  it('tries a busy file again on Windows', async () => {
    const rename = failing(3, 'EBUSY')
    await renameRetrying('a', 'b', { platform: 'win32', rename, wait })
    expect(rename).toHaveBeenCalledTimes(4)
  })
  it('gives up after a while and passes the error on', async () => {
    const rename = failing(100)
    await expect(renameRetrying('a', 'b', { platform: 'win32', rename, wait })).rejects.toThrow(
      'EPERM',
    )
    expect(rename.mock.calls.length).toBeLessThan(12)
  })
  it('leaves the file as it was while it stays busy, and writes it once it is free', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ezetta-busy-'))
    try {
      const file = join(dir, 'a.typ')
      await writeFile(file, 'before')
      const busy = { platform: 'win32' as const, rename: failing(100, 'EBUSY'), wait }
      await expect(writeFileAtomic(file, 'after', busy)).rejects.toThrow('EBUSY')
      expect(await readFile(file, 'utf8')).toBe('before')
      expect(await readdir(dir)).toEqual(['a.typ']) // and no temporary file is left behind
      await writeFileAtomic(file, 'after')
      expect(await readFile(file, 'utf8')).toBe('after')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
  it('does not retry other errors, nor on other systems', async () => {
    const missing = failing(1, 'ENOENT')
    await expect(
      renameRetrying('a', 'b', { platform: 'win32', rename: missing, wait }),
    ).rejects.toThrow('ENOENT')
    const mac = failing(1)
    await expect(
      renameRetrying('a', 'b', { platform: 'darwin', rename: mac, wait }),
    ).rejects.toThrow('EPERM')
    expect(missing).toHaveBeenCalledTimes(1)
    expect(mac).toHaveBeenCalledTimes(1)
  })
})
