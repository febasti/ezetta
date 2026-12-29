import { describe, expect, it } from 'vitest'
import { createTree, pathFrom } from './tree'
import type { Readable } from './tree'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)

/** A folder of the computer, by the paths of its files. */
function fakeFolder(files: Record<string, string>): Readable & { reads: string[] } {
  const reads: string[] = []
  const folder = (path: string): boolean =>
    path === '' || Object.keys(files).some((name) => name.startsWith(`${path}/`))
  return {
    reads,
    look: (path) =>
      path in files
        ? { kind: 'file', size: text(files[path]!).length }
        : folder(path)
          ? { kind: 'dir' }
          : null,
    list: (path) => {
      const start = path === '' ? '' : `${path}/`
      const names = Object.keys(files)
        .filter((name) => name.startsWith(start))
        .map((name) => name.slice(start.length).split('/'))
      return [...new Set(names.map(([first]) => first!))].map((name) => ({
        name,
        kind: names.some((parts) => parts[0] === name && parts.length > 1) ? 'dir' : 'file',
      }))
    },
    read: (path) => {
      reads.push(path)
      return text(files[path]!)
    },
  }
}

describe('a path', () => {
  it.each([
    ['/work', 'a.tex', '/work/a.tex'],
    ['/work', './b/../a.tex', '/work/a.tex'],
    ['/work', '/project/x', '/project/x'],
    ['/work', '../../../etc/passwd', '/etc/passwd'],
    ['/', '..', '/'],
    ['/', '', '/'],
  ])('%s and %s lead to %s', (base, path, full) => expect(pathFrom(base, path)).toBe(full))
})

describe('the tree', () => {
  const tree = (project: Record<string, string> = { 'assets/a.png': 'png' }) => {
    const folder = fakeFolder(project)
    return {
      folder,
      files: createTree({
        files: { '/work/in.json': text('{}') },
        mounts: { '/project': folder, '/up/doc': fakeFolder({ 'main.tex': 'x' }) },
      }),
    }
  }

  it('shows what the app gave and what hangs in it', () => {
    const { files } = tree()
    expect(files.look('/work/in.json')).toEqual({ kind: 'file', size: 2 })
    expect(files.look('/project/assets')).toEqual({ kind: 'dir' })
    expect(files.look('/project/assets/a.png')).toEqual({ kind: 'file', size: 3 })
    expect(files.list('/')).toEqual([
      { name: 'project', kind: 'dir' },
      { name: 'up', kind: 'dir' },
      { name: 'work', kind: 'dir' },
    ])
    expect(files.list('/up')).toEqual([{ name: 'doc', kind: 'dir' }])
    expect(files.list('/project/assets')).toEqual([{ name: 'a.png', kind: 'file' }])
  })

  it('reads a file of the computer only when it is opened', () => {
    const { files, folder } = tree()
    files.look('/project/assets/a.png')
    expect(folder.reads).toEqual([])
    expect(files.open('/project/assets/a.png')).toMatchObject({ origin: 'disk', size: 3 })
    expect(folder.reads).toEqual(['assets/a.png'])
  })

  it('changes nothing in a folder of the computer', () => {
    const { files } = tree()
    expect(files.create('/project/new.txt')).toBe('read-only')
    expect(files.create('/project/assets/a.png')).toBe('read-only')
    expect(files.makeFolder('/project/new')).toBe('read-only')
    expect(files.remove('/project/assets/a.png', 'file')).toBe('read-only')
    expect(files.rename('/project/assets/a.png', '/work/a.png')).toBe('read-only')
    expect(files.rename('/work/in.json', '/project/in.json')).toBe('read-only')
    expect(files.rename('/up', '/down')).toBe('read-only')
    expect(files.written().size).toBe(0)
  })

  it('gives back what was written, and not what it was given', () => {
    const { files } = tree()
    expect(files.create('/work/none/a')).toBe('not-there')
    expect(files.create('/work/in.json/a')).toBe('no-folder')
    const made = files.create('/work/out')
    if (typeof made === 'string') throw new Error(made)
    made.bytes = text('abc...')
    made.size = 3
    expect([...files.written()]).toEqual([['/work/out', text('abc')]])
    expect(files.remove('/work/out', 'file')).toBeNull()
    expect(files.written().size).toBe(0)
  })

  it('moves a folder with what is in it', () => {
    const { files } = tree()
    expect(files.makeFolder('/work/a')).toBeNull()
    expect(files.makeFolder('/work/a')).toBe('exists')
    files.create('/work/a/x')
    expect(files.remove('/work/a', 'dir')).toBe('not-empty')
    expect(files.rename('/work/a', '/work/a/b')).toBe('not-into-itself')
    expect(files.rename('/work/a', '/work/b')).toBeNull()
    expect([...files.written().keys()]).toEqual(['/work/b/x'])
    expect(files.look('/work/a')).toBeNull()
    expect(files.rename('/work/b/x', '/work/b')).toBe('is-folder')
  })

  it('remembers what was looked for and was not there', () => {
    const { files } = tree()
    files.look('/up/shared/preamble.tex')
    files.look('/work/later')
    files.create('/work/later')
    expect(files.missed()).toEqual(['/up/shared/preamble.tex'])
  })

  it('takes a single file, also one inside a folder that hangs in it', () => {
    const files = createTree({
      mounts: {
        '/up/doc': fakeFolder({ 'main.tex': 'x' }),
        '/up/shared/preamble.tex': { ...fakeFolder({ '': 'outside' }) },
      },
    })
    expect(files.look('/up/shared/preamble.tex')).toEqual({ kind: 'file', size: 7 })
    expect(files.list('/up/shared')).toEqual([{ name: 'preamble.tex', kind: 'file' }])
    expect(files.look('/up/shared/other.tex')).toBeNull()
  })
})
