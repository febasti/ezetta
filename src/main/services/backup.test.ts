import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { backupFileName } from '@core/history/backup'
import { ProjectBackup } from './backup'
import type { BackupConfig } from './settings'

let base: string
let root: string
let folder: string
let config: BackupConfig | null
let clock: number
const trashed: string[] = []

const write = async (path: string, content: string): Promise<void> => {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), content)
}
/** The project's title; a test renames the project by changing it. */
let title = 'Dissertation'
const backup = () =>
  new ProjectBackup({
    root,
    title: () => title,
    config: () => config,
    save: async (c) => void (config = c),
    trash: async (p) => {
      trashed.push(p)
      await rm(p)
    },
    now: () => clock,
  })

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'wm-backup-'))
  root = join(base, 'Dissertation')
  folder = join(base, 'Sicherung')
  await mkdir(folder, { recursive: true })
  await write('project.toml', '[project]\nversion = 1\n')
  await write('content/a/eins.typ', '= Eins\n')
  await write('_build/out.pdf', 'pdf')
  await write('.ezetta/history.git/HEAD', 'ref: refs/heads/main\n')
  config = { folder, lastAt: null, lastFingerprint: null, lastFile: null }
  clock = new Date(2026, 9, 12, 14, 30).getTime()
  trashed.length = 0
  title = 'Dissertation'
})
afterEach(() => rm(base, { recursive: true, force: true }))

describe('ProjectBackup', () => {
  it('makes a zip named with the title and the time, and remembers it', async () => {
    const result = await backup().run()
    expect(result).toEqual({ status: 'done', file: 'Dissertation 2026-10-12 14.30.zip' })
    expect(await readdir(folder)).toEqual(['Dissertation 2026-10-12 14.30.zip'])
    expect(config).toMatchObject({ lastAt: clock, lastFile: 'Dissertation 2026-10-12 14.30.zip' })
    expect(config!.lastFingerprint).toMatch(/^[0-9a-f]{40}$/)
  })

  it('makes nothing while the project is unchanged, unless asked to', async () => {
    const b = backup()
    await b.run()
    clock += 3_600_000
    expect(await b.run()).toEqual({ status: 'unchanged' })
    expect(await b.run({ force: true })).toMatchObject({ status: 'done' })
    expect(await readdir(folder)).toHaveLength(2)
  })

  it('makes another when a file changes', async () => {
    const b = backup()
    await b.run()
    clock += 3_600_000
    await write('content/a/eins.typ', '= Eins\n\nMehr.\n')
    const later = new Date(Date.now() + 5000)
    await utimes(join(root, 'content/a/eins.typ'), later, later)
    expect(await b.run()).toMatchObject({ status: 'done' })
  })

  it('says so when there is no folder or it is not reachable', async () => {
    config = null
    expect(await backup().run()).toEqual({ status: 'no_folder' })
    config = { folder: join(base, 'nicht-da'), lastAt: null, lastFingerprint: null, lastFile: null }
    expect(await backup().run()).toEqual({ status: 'unreachable' })
    expect(await readdir(base)).not.toContain('nicht-da')
  })

  it('refuses a folder inside the project, and one that does not exist', async () => {
    const b = backup()
    expect(await b.folderProblem(join(root, 'content'))).toBe('inside')
    expect(await b.folderProblem(root)).toBe('inside')
    expect(await b.folderProblem(join(base, 'nein'))).toBe('missing')
    expect(await b.folderProblem(folder)).toBeNull()
  })

  it('leaves no temporary file behind when it fails', async () => {
    const b = backup()
    const signal = AbortSignal.abort()
    await expect(b.run({ force: true, signal })).rejects.toBeDefined()
    expect(await readdir(folder)).toEqual([])
  })

  it('removes what a backup left half-written long ago, and nothing else', async () => {
    const left = '.Dissertation 2026-10-11 09.00.zip.tmp'
    const beingWritten = '.Dissertation 2026-10-12 14.20 (Laptop).zip.tmp'
    const ofAnother = '.Roman 2026-10-01 09.00.zip.tmp'
    const notOurs = '.notizen.tmp'
    const hoursAgo: [string, number][] = [
      [left, 5],
      [beingWritten, 0.2],
      [ofAnother, 50],
      [notOurs, 50],
    ]
    for (const [name, hours] of hoursAgo) {
      const when = new Date(clock - hours * 3_600_000)
      await writeFile(join(folder, name), 'half')
      await utimes(join(folder, name), when, when)
    }
    await backup().run()
    expect((await readdir(folder)).sort()).toEqual(
      [beingWritten, ofAnother, notOurs, 'Dissertation 2026-10-12 14.30.zip'].sort(),
    )
  })

  it('still finds its backups after the project was renamed, and thins them out with the new ones', async () => {
    const b = backup()
    await b.run()
    title = 'Dissertation, zweite Fassung'
    clock += 3_600_000
    await write('content/a/eins.typ', '= Eins\n\nNeu.\n')
    expect(await b.run()).toEqual({
      status: 'done',
      file: 'Dissertation, zweite Fassung 2026-10-12 15.30.zip',
    })
    expect(config!.titles).toEqual(['Dissertation, zweite Fassung', 'Dissertation'])
    expect((await b.list()).map((f) => f.name)).toEqual([
      'Dissertation, zweite Fassung 2026-10-12 15.30.zip',
      'Dissertation 2026-10-12 14.30.zip',
    ])
    // Another project's backup in the same folder is still none of its own.
    await writeFile(join(folder, 'Roman 2026-10-12 14.00.zip'), 'x')
    expect(await b.list()).toHaveLength(2)
    // Three years on, the backup under the old title is as old as any other and goes to the trash.
    clock += 3 * 365 * 86_400_000
    await write('content/a/eins.typ', '= Eins\n\nSpäter.\n')
    for (let i = 0; i < 12; i += 1) {
      clock += 86_400_000
      await write('content/a/eins.typ', `= Eins\n\nTag ${i}.\n`)
      await b.run()
    }
    expect(trashed).toContain(join(folder, 'Dissertation 2026-10-12 14.30.zip'))
    expect(trashed.some((path) => path.includes('Roman'))).toBe(false)
  })

  it('lists its own backups newest first, and nothing else', async () => {
    const b = backup()
    await b.run()
    clock += 3_600_000
    await b.run({ force: true })
    await writeFile(join(folder, 'Andere 2026-10-12 14.30.zip'), 'x')
    await writeFile(join(folder, 'notizen.txt'), 'x')
    const list = await b.list()
    expect(list.map((f) => f.name)).toEqual([
      'Dissertation 2026-10-12 15.30.zip',
      'Dissertation 2026-10-12 14.30.zip',
    ])
    expect(list[0]!.size).toBeGreaterThan(0)
  })

  it('thins out old backups to the trash, and touches only its own files', async () => {
    // Fifteen backups on one day: the newest ten stay, and the newest of the day is among them.
    for (let i = 0; i < 15; i += 1)
      await writeFile(
        join(folder, backupFileName('Dissertation', new Date(2026, 9, 12, 6, i * 2).getTime())),
        'x',
      )
    await writeFile(join(folder, 'Andere 2026-10-12 06.00.zip'), 'x')
    await writeFile(join(folder, 'foto.jpg'), 'x')
    await backup().run({ force: true })
    expect(trashed).toHaveLength(6) // 15 old + 1 new = 16, ten kept
    const left = await readdir(folder)
    expect(left).toContain('Andere 2026-10-12 06.00.zip')
    expect(left).toContain('foto.jpg')
    expect(left.filter((n) => n.startsWith('Dissertation '))).toHaveLength(10)
  })
})

describe('two computers that back the same project up', () => {
  // The project lies in a folder that is synced: both computers see the same files, and each has
  // its own settings (here: its own config).
  const configs: Record<string, BackupConfig | null> = {}
  const on = (id: string, name: string): ProjectBackup =>
    new ProjectBackup({
      root,
      title: () => 'Dissertation',
      config: () => configs[id] ?? null,
      save: async (c) => void (configs[id] = c),
      trash: async (p) => {
        trashed.push(p)
        await rm(p)
      },
      now: () => clock,
      computer: { id, name },
    })
  beforeEach(() => {
    for (const id of Object.keys(configs)) delete configs[id]
  })

  it('write two files into one folder in the same minute, each with its computer', async () => {
    configs['aaaa1111'] = { folder, lastAt: null, lastFingerprint: null, lastFile: null }
    configs['bbbb2222'] = { folder, lastAt: null, lastFingerprint: null, lastFile: null }
    const desk = on('aaaa1111', 'Schreibtisch')
    const laptop = on('bbbb2222', 'Laptop')
    expect(await desk.run()).toMatchObject({ status: 'done' })
    expect(await laptop.run()).toMatchObject({ status: 'done' })
    expect((await readdir(folder)).sort()).toEqual([
      'Dissertation 2026-10-12 14.30 (Laptop).zip',
      'Dissertation 2026-10-12 14.30 (Schreibtisch).zip',
    ])
    // Either computer lists both, and says where each was made.
    expect((await desk.list()).map((file) => file.computer).sort()).toEqual([
      'Laptop',
      'Schreibtisch',
    ])
  })

  it("a computer without a backup of its own learns of the other's", async () => {
    configs['aaaa1111'] = { folder, lastAt: null, lastFingerprint: null, lastFile: null }
    const desk = on('aaaa1111', 'Schreibtisch')
    const laptop = on('bbbb2222', 'Laptop')
    expect(await laptop.elsewhere()).toBeNull()
    await desk.run()
    expect(await laptop.elsewhere()).toEqual({ computer: 'Schreibtisch', at: clock })
    // A computer's own note is not another computer's backup.
    expect(await desk.elsewhere()).toBeNull()
    expect(await readdir(join(root, '.ezetta', 'backups'))).toEqual(['aaaa1111.json'])
  })

  it('the note is no change of the project and no part of a backup', async () => {
    configs['aaaa1111'] = { folder, lastAt: null, lastFingerprint: null, lastFile: null }
    const desk = on('aaaa1111', 'Schreibtisch')
    const before = await desk.fingerprint()
    await desk.run()
    expect(await desk.fingerprint()).toBe(before)
    clock += 2 * 60 * 60 * 1000
    expect(await desk.run()).toEqual({ status: 'unchanged' })
    // Another computer's note changes nothing either.
    await write('.ezetta/backups/bbbb2222.json', JSON.stringify({ computer: 'Laptop', at: clock }))
    expect(await desk.run()).toEqual({ status: 'unchanged' })
    expect(await desk.elsewhere()).toEqual({ computer: 'Laptop', at: clock })
  })

  it('reads the newest note, and none that is broken', async () => {
    const laptop = on('bbbb2222', 'Laptop')
    await write('.ezetta/backups/aaaa1111.json', JSON.stringify({ computer: 'Alt', at: 1000 }))
    await write('.ezetta/backups/cccc3333.json', JSON.stringify({ computer: 'Neu', at: 2000 }))
    await write('.ezetta/backups/dddd4444.json', '{"computer": "Halb')
    await write('.ezetta/backups/eeee5555.json', JSON.stringify({ computer: 7, at: 'gestern' }))
    expect(await laptop.elsewhere()).toEqual({ computer: 'Neu', at: 2000 })
  })
})
