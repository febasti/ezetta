import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  truncate,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import git from 'isomorphic-git'
import { ProjectHistory } from './history'

const onWindows = process.platform === 'win32'

let root: string
let clock: number
const write = async (path: string, content: string): Promise<void> => {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), content)
}
const history = () => new ProjectHistory(root, { now: () => (clock += 60_000) })

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wm-history-'))
  clock = Date.UTC(2026, 9, 12, 10, 0, 0)
  await write('project.toml', '[project]\nversion = 1\n')
  await write('content/a/eins.typ', '= Eins\n\nText.\n')
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('ProjectHistory', () => {
  it('takes a first version of the project, and none while nothing changes', async () => {
    const h = history()
    const first = await h.snapshot('auto')
    expect(first).toMatchObject({ kind: 'auto', name: null })
    expect(await h.snapshot('auto')).toBeNull()
    expect(await h.list()).toHaveLength(1)
  })

  it('tells what each version changed against the one before: the sheets, their words, other files', async () => {
    const h = history()
    await h.snapshot('auto')
    await write('content/a/eins.typ', '= Eins\n\nText und noch zwei.\n')
    await write('content/b/zwei.typ', '= Zwei\n\nNeu hier.\n')
    await write('library.bib', '@book{a}\n')
    await h.snapshot('auto')
    await rm(join(root, 'content/b/zwei.typ'))
    await h.snapshot('auto')
    await h.snapshot('named', 'Gleicher Stand')
    const ids = (await h.list()).map((v) => v.id)
    const changes = await h.changes(ids.map((id, i) => ({ id, before: ids[i + 1] ?? null })))
    expect(changes.map((c) => ({ ...c, id: ids.indexOf(c.id) }))).toEqual([
      { id: 0, sheets: [], others: 0, first: false },
      {
        id: 1,
        sheets: [{ path: 'content/b/zwei.typ', sheet: 'b/zwei.typ', title: 'Zwei', words: -3 }],
        others: 0,
        first: false,
      },
      {
        id: 2,
        sheets: [
          { path: 'content/a/eins.typ', sheet: 'a/eins.typ', title: 'Eins', words: 3 },
          { path: 'content/b/zwei.typ', sheet: 'b/zwei.typ', title: 'Zwei', words: 3 },
        ],
        others: 1,
        first: false,
      },
      { id: 3, sheets: [], others: 0, first: true },
    ])
  })

  it('takes a sheet moved to another group for the same sheet, and leaves out what it cannot read', async () => {
    const h = history()
    await h.snapshot('auto')
    await mkdir(join(root, 'content/b'))
    await rename(join(root, 'content/a/eins.typ'), join(root, 'content/b/eins.typ'))
    await h.snapshot('auto')
    const [now, before] = (await h.list()).map((v) => v.id) as [string, string]
    const missing = '0123456789012345678901234567890123456789'
    const changes = await h.changes([
      { id: now, before },
      { id: now, before: missing },
    ])
    expect(changes).toEqual([
      {
        id: now,
        sheets: [{ path: 'content/b/eins.typ', sheet: 'b/eins.typ', title: 'Eins', words: 0 }],
        others: 0,
        first: false,
      },
    ])
  })

  it('lists the versions in which one sheet changed, with its words more or less', async () => {
    const h = history()
    await h.snapshot('auto')
    await write('content/a/zwei.typ', '= Zwei\n')
    await h.snapshot('auto')
    await write('content/a/eins.typ', '= Eins\n\nEin langer Text.\n')
    await h.snapshot('auto')
    const ids = (await h.list()).map((v) => v.id)
    expect(await h.versionsOf('content/a/eins.typ', ids, null)).toEqual([
      { id: ids[0], words: 2 },
      { id: ids[2], words: 2 },
    ])
    expect(await h.versionsOf('content/a/zwei.typ', ids, null)).toEqual([{ id: ids[1], words: 1 }])
    expect(await h.versionsOf('content/a', ids, null)).toEqual([])
    // Piece by piece: the last of a piece is compared with the version after it.
    expect(await h.versionsOf('content/a/eins.typ', ids.slice(0, 2), ids[2]!)).toEqual([
      { id: ids[0], words: 2 },
    ])
    expect(await h.versionsOf('content/a/eins.typ', ids.slice(2), null)).toEqual([
      { id: ids[2], words: 2 },
    ])
  })

  it('keeps a named version even when nothing changed, and not a named one in an empty project', async () => {
    const h = history()
    await h.snapshot('auto')
    expect(await h.snapshot('named', 'Gleicher Stand')).toMatchObject({ kind: 'named' })
    expect((await h.list()).map((v) => v.kind)).toEqual(['named', 'auto'])
    await rm(root, { recursive: true, force: true })
    await mkdir(root, { recursive: true })
    expect(await history().snapshot('named', 'Leer')).toBeNull()
  })

  it('sees a change that keeps the size of the file, even right after the last version', async () => {
    const h = history()
    await write('content/a/eins.typ', '= Alt\n\nAlter Text.\n')
    const first = await h.snapshot('auto')
    // Same size, same second: the stat cache of git would call the file unchanged.
    await write('content/a/eins.typ', '= Neu\n\nNeuer Text.\n')
    const second = await h.snapshot('auto')
    expect(second).not.toBeNull()
    expect(await h.read(first!.id, 'content/a/eins.typ')).toBe('= Alt\n\nAlter Text.\n')
    expect(await h.read(second!.id, 'content/a/eins.typ')).toBe('= Neu\n\nNeuer Text.\n')
  })

  it('keeps its store in a hidden folder and leaves the project folder alone', async () => {
    await history().snapshot('auto')
    expect((await readdir(root)).sort()).toEqual(['.ezetta', 'content', 'project.toml'])
    expect(await readdir(join(root, '.ezetta'))).toEqual(['history.git'])
  })

  it('lists versions newest first, with their kind and name', async () => {
    const h = history()
    await h.snapshot('auto')
    await write('content/a/eins.typ', '= Eins\n\nMehr Text.\n')
    await h.snapshot('named', 'Abgabe an Betreuer')
    await write('content/a/eins.typ', '= Eins\n\nNoch mehr Text.\n')
    await h.snapshot('export')
    const list = await h.list()
    expect(list.map((v) => [v.kind, v.name])).toEqual([
      ['export', null],
      ['named', 'Abgabe an Betreuer'],
      ['auto', null],
    ])
    expect(list[0]!.time).toBeGreaterThan(list[2]!.time)
  })

  it('lists the files that are not the same now as in a version, and those that are new since', async () => {
    const h = history()
    await write('content/a/zwei.typ', '= Zwei\n')
    await write('assets/bild.png', 'PNG\u0000\u0001')
    const first = await h.snapshot('auto')
    // Nothing changed since: nothing differs.
    expect(await h.differences(first!.id)).toEqual({ files: [], newSince: [], unread: [] })
    await write('content/a/eins.typ', '= Eins\n\nGeändert.\n')
    await rm(join(root, 'content/a/zwei.typ'))
    await write('content/a/drei.typ', '= Drei\n') // new since
    await write('project.toml', '[project]\nversion = 2\n') // not a sheet
    await rm(join(root, 'assets/bild.png'))
    const { files, newSince } = await h.differences(first!.id)
    expect(files).toEqual([
      { path: 'assets/bild.png', sheet: null, change: 'deleted', title: '', binary: true },
      {
        path: 'content/a/eins.typ',
        sheet: 'a/eins.typ',
        change: 'modified',
        title: 'Eins',
        binary: false,
      },
      {
        path: 'content/a/zwei.typ',
        sheet: 'a/zwei.typ',
        change: 'deleted',
        title: 'Zwei',
        binary: false,
      },
      { path: 'project.toml', sheet: null, change: 'modified', title: '', binary: false },
    ])
    expect(newSince).toEqual(['content/a/drei.typ'])
    // A later version has all of it; compared with now it differs in nothing.
    const second = await h.snapshot('auto')
    expect(await h.differences(second!.id)).toEqual({ files: [], newSince: [], unread: [] })
  })

  it('keeps the files of the material too, and names its sheets by their place in the tree', async () => {
    const h = history()
    await write('material/Recherche/notiz.typ', '= Notiz\n\nAlt.\n')
    const first = await h.snapshot('auto')
    expect(await h.read(first!.id, 'material/Recherche/notiz.typ')).toBe('= Notiz\n\nAlt.\n')
    await write('material/Recherche/notiz.typ', '= Notiz\n\nNeu.\n')
    await rm(join(root, 'content/a/eins.typ'))
    await write('material/Recherche/neu.typ', '= Neu\n')
    const { files, newSince } = await h.differences(first!.id)
    expect(files).toEqual([
      {
        path: 'content/a/eins.typ',
        sheet: 'a/eins.typ',
        change: 'deleted',
        title: 'Eins',
        binary: false,
      },
      {
        path: 'material/Recherche/notiz.typ',
        sheet: ':material/Recherche/notiz.typ',
        change: 'modified',
        title: 'Notiz',
        binary: false,
      },
    ])
    expect(newSince).toEqual(['material/Recherche/neu.typ'])
  })

  it('gives the bytes of a file, an image included, unchanged', async () => {
    const h = history()
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 128, 7])
    await mkdir(join(root, 'assets'), { recursive: true })
    await writeFile(join(root, 'assets/bild.png'), bytes)
    const first = await h.snapshot('auto')
    expect(Buffer.from((await h.readBytes(first!.id, 'assets/bild.png'))!).equals(bytes)).toBe(true)
    expect(await h.readBytes(first!.id, 'assets/nein.png')).toBeNull()
  })

  it('reads a file as it was in a version, and null where it was not there', async () => {
    const h = history()
    const first = await h.snapshot('auto')
    await write('content/a/eins.typ', '= Eins\n\nNeu.\n')
    await h.snapshot('auto')
    expect(await h.read(first!.id, 'content/a/eins.typ')).toBe('= Eins\n\nText.\n')
    expect(await h.read(first!.id, 'content/a/gibt-es-nicht.typ')).toBeNull()
  })

  it('leaves out the build folder, hidden files and files that are too large', async () => {
    await write('_build/out.pdf', 'pdf')
    await write('.hidden/x.typ', 'x')
    await write('assets/gross.bin', 'x'.repeat(10))
    const h = history()
    const first = await h.snapshot('auto')
    expect(await h.read(first!.id, 'assets/gross.bin')).toBe('x'.repeat(10))
    expect(await h.read(first!.id, '_build/out.pdf')).toBeNull()
    expect(await h.read(first!.id, '.hidden/x.typ')).toBeNull()
  })

  it('finds its versions again in a new instance (they are on disk)', async () => {
    await history().snapshot('named', 'Stand 1')
    const again = history()
    expect((await again.list()).map((v) => v.name)).toEqual(['Stand 1'])
    expect(await again.snapshot('auto')).toBeNull()
  })

  it('queues calls made at once: one version is taken, the second finds nothing to take', async () => {
    const h = history()
    const [first, second, list] = await Promise.all([
      h.snapshot('auto'),
      h.snapshot('auto'),
      h.list(),
    ])
    expect(first).not.toBeNull()
    expect(second).toBeNull()
    expect(list).toHaveLength(1)
  })

  it('takes no version while a backup holds the store, and takes it when the backup is done', async () => {
    const h = history()
    await h.snapshot('auto')
    const ref = () =>
      readFile(join(root, '.ezetta', 'history.git', 'refs', 'heads', 'computer-local'), 'utf8')
    const newest = await h.list()
    await write('content/a.typ', 'Geändert.')
    let pending: Promise<unknown> = Promise.resolve()
    let taken = false
    const during = await h.hold(async () => {
      const before = await ref()
      pending = h.snapshot('auto').then((version) => (taken = version !== null))
      // What a backup reads meanwhile, after the version had all the time it needs.
      await new Promise((resolve) => setTimeout(resolve, 200))
      // The store can be read meanwhile: the versions are listed as they were.
      expect(await h.list()).toEqual(newest)
      return { before, after: await ref(), taken }
    })
    expect(during.taken).toBe(false)
    expect(during.after).toBe(during.before)
    await pending
    expect(taken).toBe(true)
    expect(await h.list()).toHaveLength(2)
  })
})

// What a crash of the computer can leave behind: files of the store that are there but empty.
describe('a store that can no longer be read', () => {
  const store = (): string => join(root, '.ezetta', 'history.git')
  const emptyObjects = async (): Promise<void> => {
    const objects = join(store(), 'objects')
    for (const dir of await readdir(objects))
      if (dir.length === 2)
        for (const file of await readdir(join(objects, dir)))
          await truncate(join(objects, dir, file), 0)
  }
  const aside = async (): Promise<string[]> =>
    (await readdir(join(root, '.ezetta'))).filter((name) => name.startsWith('history-damaged-'))

  it('is set aside, never deleted, and the versions go on in a new one', async () => {
    await history().snapshot('named', 'Stand 1')
    await emptyObjects()
    await write('content/a/eins.typ', '= Eins\n\nMehr Text.\n')
    const told: string[] = []
    const h = new ProjectHistory(root, {
      now: () => (clock += 60_000),
      onSetAside: (folder) => told.push(folder),
    })
    const next = await h.snapshot('auto')
    expect(next).not.toBeNull()
    expect(await h.read(next!.id, 'content/a/eins.typ')).toContain('Mehr Text.')
    expect(await h.list()).toHaveLength(1)
    // The old store is beside the new one, whole, under a name that says what it is.
    const kept = await aside()
    expect(kept).toHaveLength(1)
    expect(told).toEqual([join(root, '.ezetta', kept[0]!)])
    expect(await readdir(join(root, '.ezetta', kept[0]!))).toContain('HEAD')
    // And the versions after it are taken as always.
    await write('content/a/eins.typ', '= Eins\n\nNoch mehr.\n')
    expect(await h.snapshot('auto')).not.toBeNull()
    expect(await h.list()).toHaveLength(2)
    expect(await aside()).toHaveLength(1)
  })

  it('goes on, and is not set aside, when HEAD is empty or objects are gone', async () => {
    await history().snapshot('auto')
    await truncate(join(store(), 'HEAD'), 0)
    await write('content/a/eins.typ', 'zwei\n')
    expect(await history().snapshot('auto')).not.toBeNull()
    expect(await readFile(join(store(), 'HEAD'), 'utf8')).toBe('ref: refs/heads/main\n')
    expect(await history().list()).toHaveLength(2)

    // Objects that are not there may be on their way from another computer: the next version is
    // written whole, and reads back.
    const objects = join(store(), 'objects')
    for (const dir of await readdir(objects))
      if (dir.length === 2) await rm(join(objects, dir), { recursive: true })
    await write('content/a/eins.typ', 'drei\n')
    const next = await history().snapshot('auto')
    expect(await history().read(next!.id, 'content/a/eins.typ')).toBe('drei\n')
    expect(await history().read(next!.id, 'project.toml')).toContain('version = 1')
    expect(await history().list()).toHaveLength(1)
    expect(await aside()).toEqual([])
  })

  // A store that cannot be written to: a test of permissions, which Windows does not have this way.
  it.skipIf(onWindows)(
    'a sound store is left alone when a version fails for another reason',
    async () => {
      const h = history()
      await h.snapshot('auto')
      const objects = join(store(), 'objects')
      const told: string[] = []
      const again = new ProjectHistory(root, {
        now: () => (clock += 60_000),
        onSetAside: (folder) => told.push(folder),
      })
      await write('content/a/eins.typ', 'zwei\n')
      await chmod(objects, 0o555)
      try {
        await expect(again.snapshot('auto')).rejects.toBeDefined()
      } finally {
        await chmod(objects, 0o755)
      }
      expect(told).toEqual([])
      expect(await aside()).toEqual([])
      expect(await again.snapshot('auto')).not.toBeNull()
      expect(await again.list()).toHaveLength(2)
    },
  )

  it('keeps its line of versions when the note of the newest one is emptied or gone', async () => {
    const h = history()
    await h.snapshot('named', 'Stand 1')
    await write('content/a/eins.typ', 'zwei\n')
    const second = await h.snapshot('auto')
    const ref = join(store(), 'refs', 'heads', 'computer-local')
    expect((await readFile(ref, 'utf8')).trim()).toBe(second!.id)
    for (const lose of [() => truncate(ref, 0), () => rm(ref)]) {
      await lose()
      // The versions are still listed, and the next one follows them.
      expect((await history().list()).map((version) => version.name)).toContain('Stand 1')
      await write(
        'content/a/eins.typ',
        `${await readFile(join(root, 'content/a/eins.typ'), 'utf8')}mehr\n`,
      )
      const next = await history().snapshot('auto')
      expect(next).not.toBeNull()
      const listed = await history().list()
      expect(listed[0]!.id).toBe(next!.id)
      expect(listed.map((version) => version.name)).toContain('Stand 1')
      expect((await readFile(ref, 'utf8')).trim()).toBe(next!.id)
    }
    expect(await history().list()).toHaveLength(4)
    expect(await aside()).toEqual([])
  })

  it('goes on from the version before when the newest one was left an empty file', async () => {
    const h = history()
    await h.snapshot('named', 'Stand 1')
    await write('content/a/eins.typ', 'zwei\n')
    const second = await h.snapshot('auto')
    // A crash while the third version was written: its file is empty, and git's note names it.
    const third = 'ab'.repeat(20)
    await mkdir(join(store(), 'objects', 'ab'), { recursive: true })
    await writeFile(join(store(), 'objects', 'ab', third.slice(2)), '')
    await writeFile(join(store(), 'refs', 'heads', 'computer-local'), `${third}\n`)
    await write('content/a/eins.typ', 'drei\n')
    const next = await history().snapshot('auto')
    expect(await history().read(next!.id, 'content/a/eins.typ')).toBe('drei\n')
    const listed = await history().list()
    expect(listed.map((version) => version.id)).toEqual([next!.id, second!.id, listed[2]!.id])
    expect(listed[2]!.name).toBe('Stand 1')
    expect(await aside()).toEqual([])
  })

  it('writes a folder again whose object a failed write left empty', async () => {
    const h = history()
    await h.snapshot('auto')
    // The tree of the folder as it will be with the new text, left empty before it was written.
    await write('content/a/eins.typ', 'zwei\n')
    const { oid: blob } = await git.hashBlob({ object: new TextEncoder().encode('zwei\n') })
    const tree = await git.writeTree({
      fs,
      dir: root,
      gitdir: join(root, 'probe.git'),
      tree: [{ mode: '100644', path: 'eins.typ', oid: blob, type: 'blob' }],
    })
    await rm(join(root, 'probe.git'), { recursive: true, force: true })
    await mkdir(join(store(), 'objects', tree.slice(0, 2)), { recursive: true })
    await writeFile(join(store(), 'objects', tree.slice(0, 2), tree.slice(2)), '')
    const next = await h.snapshot('auto')
    expect(await history().read(next!.id, 'content/a/eins.typ')).toBe('zwei\n')
    // And the version after it is taken as always: the store is sound.
    await write('content/a/eins.typ', 'drei\n')
    expect(await history().snapshot('auto')).not.toBeNull()
    expect(await aside()).toEqual([])
  })

  it('an empty object file is written again, not taken for the object', async () => {
    const h = history()
    await write('content/a/eins.typ', 'eins\n')
    await h.snapshot('auto')
    await write('content/a/eins.typ', 'zwei\n')
    await h.snapshot('auto')
    // The object of the first text is emptied; the newest version does not need it.
    const { oid } = await git.hashBlob({ object: new TextEncoder().encode('eins\n') })
    await truncate(join(store(), 'objects', oid.slice(0, 2), oid.slice(2)), 0)
    // The same text again: its object is needed, and the empty file must not stand in for it.
    await write('content/a/eins.typ', 'eins\n')
    const next = await h.snapshot('auto')
    expect(await history().read(next!.id, 'content/a/eins.typ')).toBe('eins\n')
    expect(await aside()).toEqual([])
  })
})

describe('a store that two computers share (the project lies in a synced folder)', () => {
  const store = (): string => join(root, '.ezetta', 'history.git')
  const on = (id: string, name: string, options: { packAfter?: number } = {}): ProjectHistory =>
    new ProjectHistory(root, {
      now: () => (clock += 60_000),
      computer: { id, name },
      ...options,
    })
  const looseObjects = async (): Promise<string[]> => {
    const out: string[] = []
    const objects = join(store(), 'objects')
    for (const dir of await readdir(objects))
      if (dir.length === 2)
        for (const file of await readdir(join(objects, dir))) out.push(dir + file)
    return out.sort()
  }

  it('each computer keeps its own line, and all versions are listed together', async () => {
    const desk = on('aaaa1111', 'Schreibtisch')
    const laptop = on('bbbb2222', 'Laptop')
    const first = await desk.snapshot('named', 'Am Schreibtisch')
    // The laptop got the same files: it has nothing to take.
    expect(await laptop.snapshot('auto')).toBeNull()
    await write('content/a/eins.typ', '= Eins\n\nUnterwegs.\n')
    const second = await laptop.snapshot('auto')
    await write('content/a/eins.typ', '= Eins\n\nWieder daheim.\n')
    const third = await desk.snapshot('auto')

    expect((await git.listBranches({ fs, gitdir: store() })).sort()).toEqual([
      'computer-aaaa1111',
      'computer-bbbb2222',
    ])
    expect(await desk.list()).toEqual([
      { ...third, computer: null },
      { ...second, computer: 'Laptop' },
      { ...first, computer: null },
    ])
    expect((await laptop.list()).map((v) => v.computer)).toEqual([
      'Schreibtisch',
      null,
      'Schreibtisch',
    ])
    expect(await desk.read(second!.id, 'content/a/eins.typ')).toContain('Unterwegs.')
  })

  it('both take a version before the folder is synced: neither is lost', async () => {
    const desk = on('aaaa1111', 'Schreibtisch')
    const laptop = on('bbbb2222', 'Laptop')
    await desk.snapshot('auto')
    await write('content/a/eins.typ', 'Laptop\n')
    await laptop.snapshot('auto')
    // What the desk wrote meanwhile, as if the laptop's file had not arrived there yet.
    await write('content/a/eins.typ', 'Schreibtisch\n')
    await desk.snapshot('auto')
    const all = await on('cccc3333', 'Dritter').list()
    expect(all).toHaveLength(3)
    const texts = await Promise.all(all.map((v) => desk.read(v.id, 'content/a/eins.typ')))
    expect(texts).toEqual(['Schreibtisch\n', 'Laptop\n', '= Eins\n\nText.\n'])
  })

  it('goes on from the versions of a store from before, and leaves its line as it is', async () => {
    const old = on('aaaa1111', '')
    const before = await old.snapshot('named', 'Von früher')
    await rename(
      join(store(), 'refs', 'heads', 'computer-aaaa1111'),
      join(store(), 'refs', 'heads', 'main'),
    )
    await rm(join(store(), 'computers'), { recursive: true })

    const now = on('bbbb2222', 'Laptop')
    expect(await now.snapshot('auto')).toBeNull()
    expect((await now.list()).map((v) => v.name)).toEqual(['Von früher'])
    const written = (await looseObjects()).length
    await write('content/a/eins.typ', 'neu\n')
    const next = await now.snapshot('auto')
    expect((await now.list()).map((v) => v.id)).toEqual([next!.id, before!.id])
    expect(await git.resolveRef({ fs, gitdir: store(), ref: 'refs/heads/main' })).toBe(before!.id)
    // Only the sheet, the trees of `content/a`, `content` and the top, and the version were
    // written, not the whole project again.
    expect((await looseObjects()).length - written).toBe(5)
  })

  it('a version of the other computer that has not arrived yet is not damage', async () => {
    const desk = on('aaaa1111', 'Schreibtisch')
    await desk.snapshot('auto')
    // The laptop's line arrived, its objects did not.
    await writeFile(join(store(), 'refs', 'heads', 'computer-bbbb2222'), `${'ab'.repeat(20)}\n`)
    const told: string[] = []
    const again = new ProjectHistory(root, {
      now: () => (clock += 60_000),
      computer: { id: 'aaaa1111', name: 'Schreibtisch' },
      onSetAside: (folder) => told.push(folder),
    })
    await write('content/a/eins.typ', 'weiter\n')
    expect(await again.snapshot('auto')).not.toBeNull()
    expect(await again.list()).toHaveLength(2)
    // And a computer that has no line yet starts one beside it.
    const third = on('cccc3333', 'Dritter')
    await write('content/a/eins.typ', 'noch weiter\n')
    expect(await third.snapshot('auto')).not.toBeNull()
    expect(await third.list()).toHaveLength(3)
    expect(told).toEqual([])
    expect((await readdir(join(root, '.ezetta'))).sort()).toEqual(['history.git'])
  })

  it('a computer packs what it wrote and leaves the objects of the other alone', async () => {
    const desk = on('aaaa1111', 'Schreibtisch')
    await desk.snapshot('auto')
    const theirs = await looseObjects()
    expect(theirs.length).toBeGreaterThan(0)
    const laptop = on('bbbb2222', 'Laptop', { packAfter: 1 })
    await write('content/a/eins.typ', 'Laptop\n')
    const mine = await laptop.snapshot('auto')
    // The laptop's objects went into a pack; the desk's are where the desk wrote them.
    expect(await looseObjects()).toEqual(theirs)
    expect(await desk.read(mine!.id, 'content/a/eins.typ')).toBe('Laptop\n')
    expect(await desk.list()).toHaveLength(2)
  })
})

// A folder or a file that is there and cannot be read is not one that was deleted.
describe('a project that cannot be read whole', () => {
  // Permissions as Unix has them, which the administrator is not held by.
  const noPermissions = process.platform === 'win32' || process.getuid?.() === 0
  const kept = async (): Promise<string[]> => (await readdir(join(root, '.ezetta'))).sort()

  it.skipIf(noPermissions)(
    'keeps a folder that cannot be read as the version before has it, and goes on with the rest',
    async () => {
      const h = history()
      await write('content/b/zwei.typ', '= Zwei\n')
      const first = await h.snapshot('auto')
      const folder = join(root, 'content', 'b')
      // Not to be listed, and then listed but not to be entered: either way its files are there.
      for (const [mode, text] of [
        [0o000, '= Eins\n\nMehr Text.\n'],
        [0o400, '= Eins\n\nNoch mehr Text.\n'],
      ] as const) {
        await write('content/a/eins.typ', text)
        await chmod(folder, mode)
        try {
          // The versions go on: what was written elsewhere is kept, and nothing is called deleted.
          const taken = await h.snapshot('auto')
          expect(taken).not.toBeNull()
          expect(await h.read(taken!.id, 'content/a/eins.typ')).toBe(text)
          expect(await h.read(taken!.id, 'content/b/zwei.typ')).toBe('= Zwei\n')
          // The version before a restore must hold all that is written over: it is refused.
          await expect(h.snapshot('restore')).rejects.toMatchObject({ code: 'EACCES' })
          // What differs is told of the rest, and the folder is named: nothing in it is called
          // changed or gone.
          const differs = await h.differences(first!.id)
          expect(differs.files.map((file) => [file.path, file.change])).toEqual([
            ['content/a/eins.typ', 'modified'],
          ])
          expect(differs.unread.map((u) => u.path)).toEqual([
            mode === 0o000 ? 'content/b' : 'content/b/zwei.typ',
          ])
          expect(differs.unread[0]!.cause).toMatchObject({ code: 'EACCES' })
        } finally {
          await chmod(folder, 0o755)
        }
      }
      expect(await h.list()).toHaveLength(3)
      // The store is sound, and stays where it is.
      expect(await kept()).toEqual(['history.git'])
      // Readable again, the next version has the folder's files as they are.
      await write('content/b/zwei.typ', '= Zwei\n\nNeu.\n')
      const next = await h.snapshot('auto')
      expect(await h.read(next!.id, 'content/b/zwei.typ')).toBe('= Zwei\n\nNeu.\n')
      expect(
        (await h.differences(first!.id)).files.map((file) => [file.path, file.change]),
      ).toEqual([
        ['content/a/eins.typ', 'modified'],
        ['content/b/zwei.typ', 'modified'],
      ])
    },
  )

  it.skipIf(noPermissions)(
    'keeps a file that cannot be read as the version before has it',
    async () => {
      const h = history()
      await write('content/b/zwei.typ', '= Zwei\n')
      await write('content/b/drei.typ', '= Drei\n')
      const first = await h.snapshot('auto')
      await write('content/a/eins.typ', '= Eins\n\nMehr Text.\n')
      const file = join(root, 'content', 'b', 'zwei.typ')
      await chmod(file, 0o000)
      try {
        const taken = await h.snapshot('named', 'Abgabe')
        expect(await h.read(taken!.id, 'content/a/eins.typ')).toBe('= Eins\n\nMehr Text.\n')
        expect(await h.read(taken!.id, 'content/b/zwei.typ')).toBe('= Zwei\n')
        expect(await h.read(taken!.id, 'content/b/drei.typ')).toBe('= Drei\n')
        // Nothing changed that can be read: no version, and no error either.
        expect(await h.snapshot('auto')).toBeNull()
        await expect(h.snapshot('restore')).rejects.toMatchObject({ code: 'EACCES' })
        const differs = await h.differences(first!.id)
        expect(differs.files.map((file) => file.path)).toEqual(['content/a/eins.typ'])
        expect(differs.unread.map((u) => u.path)).toEqual(['content/b/zwei.typ'])
      } finally {
        await chmod(file, 0o644)
      }
      expect(await h.list()).toHaveLength(2)
      expect(await kept()).toEqual(['history.git'])
    },
  )

  it.skipIf(noPermissions)(
    'leaves a file out that no version has yet and that cannot be read, until it can',
    async () => {
      const h = history()
      await write('content/a/eins.typ', '= Eins\n')
      await h.snapshot('auto')
      await write('content/a/eins.typ', '= Eins\n\nMehr.\n')
      await write('assets/neu.typ', 'neu\n')
      const file = join(root, 'assets', 'neu.typ')
      await chmod(file, 0o000)
      let taken: Awaited<ReturnType<typeof h.snapshot>>
      try {
        taken = await h.snapshot('auto')
      } finally {
        await chmod(file, 0o644)
      }
      expect(await h.read(taken!.id, 'assets/neu.typ')).toBeNull()
      const next = await h.snapshot('auto')
      expect(await h.read(next!.id, 'assets/neu.typ')).toBe('neu\n')
    },
  )

  it('still takes a folder that is gone for one that was deleted', async () => {
    const h = history()
    await write('content/b/zwei.typ', '= Zwei\n')
    const first = await h.snapshot('auto')
    await rm(join(root, 'content', 'b'), { recursive: true })
    const next = await h.snapshot('auto')
    expect(next).not.toBeNull()
    expect(await h.read(next!.id, 'content/b/zwei.typ')).toBeNull()
    expect((await h.differences(first!.id)).files.map((file) => [file.path, file.change])).toEqual([
      ['content/b/zwei.typ', 'deleted'],
    ])
  })
})
