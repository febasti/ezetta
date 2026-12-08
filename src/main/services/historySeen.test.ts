import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import type * as FsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FULL_CHECK_MS, stampOf } from '@core/history/seen'
import { ProjectHistory } from './history'

// Every file the store reads is noted, to tell a file that was read from one that was taken as
// unchanged. And the disk can be made a lesser one: `oneDate` keeps one date for a file and no
// date of the change itself (FAT), `noDates` lets no date be set.
const disk = vi.hoisted(() => ({ reads: [] as string[], oneDate: false, noDates: false }))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof FsPromises>()
  const readFile = ((...args: Parameters<typeof actual.readFile>) => {
    disk.reads.push(String(args[0]))
    return actual.readFile(...args)
  }) as typeof actual.readFile
  const stat = (async (...args: Parameters<typeof actual.stat>) => {
    const facts = (await actual.stat(...args)) as { mtimeNs?: bigint; ctimeNs?: bigint }
    if (disk.oneDate && typeof facts.mtimeNs === 'bigint') facts.ctimeNs = facts.mtimeNs
    return facts
  }) as typeof actual.stat
  const utimes = ((...args: Parameters<typeof actual.utimes>) =>
    disk.noDates
      ? Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM' }))
      : actual.utimes(...args)) as typeof actual.utimes
  const mocked = { ...actual, readFile, stat, utimes }
  return { ...mocked, default: mocked }
})
const { reads } = disk

let root: string
let clock: number
let logged: string[]

const write = async (path: string, content: string | Buffer): Promise<void> => {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), content)
}
/** A picture as far as the versions care: bytes that are not text. All of them are as long. */
const picture = (n: number): Buffer => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, n, 255, 128, 7])
const FOTO = 'assets/foto.png'
const SHEET = 'content/a/eins.typ'
/** How often a file of the project was read. */
const readsOf = (path: string): number => reads.filter((file) => file === join(root, path)).length
/**
 * The clock of these tests moves by itself, and the disk's does not: its dates move in steps (a
 * few milliseconds on Linux, up to 16 on Windows), and two writes within one step look like one.
 * So a version waits a step before it looks at the disk, as it would in a day's work.
 */
const STEP_MS = 20
class PacedHistory extends ProjectHistory {
  override async snapshot(
    ...args: Parameters<ProjectHistory['snapshot']>
  ): ReturnType<ProjectHistory['snapshot']> {
    await new Promise((done) => setTimeout(done, STEP_MS))
    return super.snapshot(...args)
  }
}

/** A minute passes with every version (and every comparison with one). */
const history = (computer?: { id: string; name: string }): ProjectHistory =>
  new PacedHistory(root, {
    now: () => (clock += 60_000),
    log: (message) => logged.push(message),
    computer,
  })
const seenFile = (id = 'local'): string =>
  join(root, '.ezetta', 'history.git', 'seen', `${id}.json`)
interface SeenList {
  trusted: boolean
  /** The trial of the disk: the last entry says whether it shows a change. */
  trial: unknown[] | null
  files: unknown[][]
}
const seenList = async (id = 'local'): Promise<SeenList> =>
  JSON.parse(await readFile(seenFile(id), 'utf8')) as SeenList
const bytesIn = async (h: ProjectHistory, id: string, path = FOTO): Promise<Buffer> =>
  Buffer.from((await h.readBytes(id, path))!)

/** Two versions, a minute apart: after them the picture is taken as unchanged. */
const settled = async (computer?: { id: string; name: string }): Promise<ProjectHistory> => {
  const h = history(computer)
  await h.snapshot('auto')
  await h.snapshot('auto')
  return h
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ez-seen-'))
  clock = Date.UTC(2026, 11, 1, 10, 0, 0)
  logged = []
  reads.length = 0
  disk.oneDate = false
  disk.noDates = false
  await write('project.toml', '[project]\nversion = 1\n')
  await write(SHEET, '= Eins\n\nText.\n')
  await write(FOTO, picture(1))
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('the files a version does not read again', () => {
  it('runs on a disk that shows a change whose date was put back', async () => {
    // The tests below take this for granted of the folder for temporary files.
    await settled()
    expect((await seenList()).trial?.[3]).toBe(true)
    expect(logged).toEqual([])
  })

  it('reads a picture for two versions, and after that only when it was written', async () => {
    const h = history()
    const first = await h.snapshot('auto')
    expect(await h.snapshot('auto')).toBeNull()
    expect(readsOf(FOTO)).toBe(2)

    await write(SHEET, '= Eins\n\nMehr Text.\n')
    const third = await h.snapshot('auto')
    expect(await h.snapshot('auto')).toBeNull()
    expect(readsOf(FOTO)).toBe(2)
    // The version has the picture all the same.
    expect((await bytesIn(h, third!.id)).equals(picture(1))).toBe(true)

    // Other bytes of the same length.
    await write(FOTO, picture(2))
    const fifth = await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(3)
    expect((await bytesIn(h, fifth!.id)).equals(picture(2))).toBe(true)
    expect((await bytesIn(h, first!.id)).equals(picture(1))).toBe(true)
    // And it is read once more before it is taken as unchanged again.
    await h.snapshot('auto')
    await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(4)
    expect(logged).toEqual([])
  })

  it('reads the text for every version', async () => {
    const h = await settled()
    await h.snapshot('auto')
    await h.snapshot('auto')
    expect(readsOf(SHEET)).toBe(4)
    expect(readsOf('project.toml')).toBe(4)
    // A change that keeps the length of the sheet, right after a version.
    await write(SHEET, '= Zwei\n\nText.\n')
    const next = await h.snapshot('auto')
    expect(await h.read(next!.id, SHEET)).toBe('= Zwei\n\nText.\n')
  })

  it('takes a picture that was put back as it was in an older version', async () => {
    const h = await settled()
    await write(FOTO, picture(2))
    await h.snapshot('auto')
    await h.snapshot('auto')
    // The first bytes again: the store has them, and the newest version does not.
    await write(FOTO, picture(1))
    const back = await h.snapshot('auto')
    expect(back).not.toBeNull()
    expect((await bytesIn(h, back!.id)).equals(picture(1))).toBe(true)
  })

  it('writes a picture again that the store has lost, though the picture did not change', async () => {
    const h = await settled()
    // Objects that are not there (they may be on their way from another computer): the next
    // version is written whole, the picture included.
    const objects = join(root, '.ezetta', 'history.git', 'objects')
    for (const dir of await readdir(objects))
      if (dir.length === 2) await rm(join(objects, dir), { recursive: true })
    await write(SHEET, '= Eins\n\nMehr Text.\n')
    const next = await history().snapshot('auto')
    expect(readsOf(FOTO)).toBe(3)
    expect((await bytesIn(history(), next!.id)).equals(picture(1))).toBe(true)
    expect(await h.read(next!.id, SHEET)).toBe('= Eins\n\nMehr Text.\n')
  })

  it('knows the pictures when the app is started again, also one it read only once', async () => {
    await history().snapshot('auto')
    expect(readsOf(FOTO)).toBe(1)
    // Started again: the second reading, a minute after the first, is the one that counts.
    expect(await history().snapshot('auto')).toBeNull()
    expect(readsOf(FOTO)).toBe(2)
    expect(await history().snapshot('auto')).toBeNull()
    await write(SHEET, '= Eins\n\nMehr Text.\n')
    const next = await history().snapshot('auto')
    expect(readsOf(FOTO)).toBe(2)
    expect((await bytesIn(history(), next!.id)).equals(picture(1))).toBe(true)
  })

  it('reads every file for the version before a restore', async () => {
    const h = await settled()
    await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(2)
    await h.snapshot('restore')
    expect(readsOf(FOTO)).toBe(3)
    await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(3)
  })

  it('reads every file again after a week', async () => {
    const h = await settled()
    await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(2)
    clock += FULL_CHECK_MS
    await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(3)
    await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(3)
    expect(logged).toEqual([])
  })

  it('reads every file from then on when a picture changed and nothing said so', async () => {
    await settled()
    // What no file system should do: other bytes, and the list still has the picture's stamp.
    // Made here by writing the stamp of the new file into the list.
    await write(FOTO, picture(2))
    const list = await seenList()
    expect(list.files).toHaveLength(1)
    list.files[0]![1] = stampOf(await stat(join(root, FOTO), { bigint: true }))
    await writeFile(seenFile(), JSON.stringify(list))

    const h = history()
    expect(await h.snapshot('auto')).toBeNull() // the change is not seen
    expect(logged).toEqual([])
    // The reading of every file finds it: the version has the new bytes, and the log says so.
    clock += FULL_CHECK_MS
    const found = await h.snapshot('auto')
    expect((await bytesIn(h, found!.id)).equals(picture(2))).toBe(true)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain(FOTO)
    expect(await seenList()).toMatchObject({ trusted: false, files: [] })
    // No picture is taken as unchanged any more, in this run or the next.
    const before = readsOf(FOTO)
    await h.snapshot('auto')
    await h.snapshot('auto')
    await history().snapshot('auto')
    expect(readsOf(FOTO)).toBe(before + 3)
    expect(logged).toHaveLength(1)
  })

  it('reads every picture every time on a disk that keeps one date and no more', async () => {
    disk.oneDate = true
    const h = await settled()
    expect((await seenList()).trial?.[3]).toBe(false)
    await h.snapshot('auto')
    await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(4)
    // Also when the app is started again, and when a version is compared with now.
    const again = history()
    await again.snapshot('auto')
    await again.differences((await again.list())[0]!.id)
    expect(readsOf(FOTO)).toBe(6)
    // Nothing is wrong with such a disk: the log stays empty.
    expect(logged).toEqual([])
  })

  it('reads every picture every time while the disk cannot be tried, and says so once', async () => {
    disk.noDates = true
    const h = await settled()
    await h.snapshot('auto')
    await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(4)
    expect(logged).toHaveLength(1)
    // Once it can be, the trial takes its two versions. The picture was read often enough by
    // then, so the second of them takes it as unchanged already.
    disk.noDates = false
    await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(5)
    await h.snapshot('auto')
    await h.snapshot('auto')
    expect(readsOf(FOTO)).toBe(5)
    expect(logged).toHaveLength(1)
  })

  it('compares a version with now without reading the pictures, and still sees a changed one', async () => {
    const h = await settled()
    const version = (await h.list())[0]!
    expect(await h.differences(version.id)).toEqual({ files: [], newSince: [], unread: [] })
    expect(readsOf(FOTO)).toBe(2)
    await write(FOTO, picture(2))
    await write('assets/neu.png', picture(3))
    expect(await h.differences(version.id)).toEqual({
      files: [{ path: FOTO, sheet: null, change: 'modified', title: '', binary: true }],
      newSince: ['assets/neu.png'],
      unread: [],
    })
    expect(readsOf(FOTO)).toBe(3)
  })

  it('writes its list only when something is new to it', async () => {
    const h = await settled()
    const list = await seenList()
    expect(list.trusted).toBe(true)
    expect(list.files).toHaveLength(1)
    // The picture, its stamp and what it holds; no time, since its stamp is trusted.
    expect(list.files[0]).toHaveLength(3)
    expect(list.files[0]![0]).toBe(FOTO)
    const written = async (): Promise<string> => stampOf(await stat(seenFile(), { bigint: true }))
    const before = await written()
    await write(SHEET, '= Eins\n\nMehr Text.\n')
    expect(await h.snapshot('auto')).not.toBeNull()
    expect(await h.snapshot('auto')).toBeNull()
    expect(await written()).toBe(before)
    // A picture that is gone is taken out of it.
    await rm(join(root, FOTO))
    await h.snapshot('auto')
    expect((await seenList()).files).toEqual([])
  })

  it('does not make a project again that was moved away or deleted while it was open', async () => {
    const h = await settled()
    await rm(root, { recursive: true, force: true })
    // The version that is due finds nothing, and leaves nothing: no folder for its list or for
    // the trial of the file system, which would stand where the project was.
    expect(await h.snapshot('auto')).toBeNull()
    expect(await h.snapshot('auto')).toBeNull()
    await expect(readdir(root)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(logged).toEqual([])
  })

  it('keeps a list for each computer, since each sees the files its own way', async () => {
    await settled({ id: 'aaaa1111', name: 'Schreibtisch' })
    expect(readsOf(FOTO)).toBe(2)
    // The laptop has read nothing yet, whatever the desk knows.
    const laptop = await settled({ id: 'bbbb2222', name: 'Laptop' })
    expect(readsOf(FOTO)).toBe(4)
    await laptop.snapshot('auto')
    expect(readsOf(FOTO)).toBe(4)
    expect((await seenList('aaaa1111')).files).toHaveLength(1)
    expect((await seenList('bbbb2222')).files).toHaveLength(1)
  })

  it('reads everything after its list was lost or damaged, and nothing is missing', async () => {
    const h = await settled()
    await writeFile(seenFile(), '{"version":1,"trusted":true,"files":[')
    await write(FOTO, picture(2))
    const again = history()
    const next = await again.snapshot('auto')
    expect((await bytesIn(again, next!.id)).equals(picture(2))).toBe(true)
    expect((await bytesIn(h, (await h.list())[1]!.id)).equals(picture(1))).toBe(true)
    await again.snapshot('auto')
    expect((await seenList()).files).toHaveLength(1)
  })
})
