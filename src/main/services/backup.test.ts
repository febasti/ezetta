import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { backupFileName } from '@core/history/backup'
import { ProjectBackup, UnreadableError } from './backup'
import type { BackupConfig } from './settings'
import { extractZip } from './unzip'

/** Permissions as Unix has them, which Windows does not have and the administrator is not held by. */
const noPermissions = process.platform === 'win32' || process.getuid?.() === 0
const onWindows = process.platform === 'win32'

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

  it('leaves the settings as the writer changed them while it ran: off, or another folder', async () => {
    const other = join(base, 'Platte')
    await mkdir(other)
    // Changed right after the backup has read its settings, while the archive is being written.
    const changeTo = async (changed: BackupConfig | null) => {
      let read = false
      const b = new ProjectBackup({
        root,
        title: () => title,
        config: () => {
          if (!read) {
            read = true
            const before = config
            setImmediate(() => void (config = changed))
            return before
          }
          return config
        },
        save: async (c) => void (config = c),
        trash: async () => undefined,
        now: () => clock,
      })
      return b.run({ force: true })
    }
    expect(await changeTo(null)).toMatchObject({ status: 'done' })
    expect(config).toBeNull()
    clock += 3_600_000
    config = { folder, lastAt: null, lastFingerprint: null, lastFile: null }
    const chosen = { folder: other, lastAt: null, lastFingerprint: null, lastFile: null }
    expect(await changeTo(chosen)).toMatchObject({ status: 'done' })
    expect(config).toEqual(chosen)
    // Both backups are in the folder they were begun in.
    expect(await readdir(folder)).toHaveLength(2)
    expect(await readdir(other)).toEqual([])
  })

  it('leaves out a file that is being written under its hidden name', async () => {
    await write('content/a/.eins.typ.3f2a9c1b0d4e.tmp', '= Ei')
    await write('content/a/.notiz.typ', 'eine versteckte Datei des Schreibenden')
    await backup().run()
    const out = join(base, 'out')
    await extractZip(join(folder, (await readdir(folder))[0]!), out)
    const there = await readdir(join(out, 'Dissertation/content/a'))
    expect(there.sort()).toEqual(['.notiz.typ', 'eins.typ'])
  })

  it('says so when there is no folder or it is not reachable', async () => {
    config = null
    expect(await backup().run()).toEqual({ status: 'no_folder' })
    config = { folder: join(base, 'nicht-da'), lastAt: null, lastFingerprint: null, lastFile: null }
    expect(await backup().run()).toEqual({ status: 'unreachable' })
    expect(await readdir(base)).not.toContain('nicht-da')
  })

  it('makes no backup of a project whose folder is gone, and leaves nothing behind', async () => {
    const b = backup()
    expect(await b.run()).toMatchObject({ status: 'done' })
    const before = { ...config! }
    // The drive is unplugged, or the folder was moved: the project reads as no files at all.
    await rename(root, join(base, 'woanders'))
    clock += 60 * 60 * 1000
    expect(await b.run()).toEqual({ status: 'no_project' })
    expect(await b.run({ force: true })).toEqual({ status: 'no_project' })
    expect(await readdir(folder)).toHaveLength(1)
    expect(config).toEqual(before)
    expect(await readdir(base)).not.toContain('Dissertation')
    // A folder that is there without its project file is no project either.
    await mkdir(join(root, 'content'), { recursive: true })
    expect(await b.run({ force: true })).toEqual({ status: 'no_project' })
  })

  it.skipIf(noPermissions)(
    'makes no backup while a folder of the project cannot be read, and says which',
    async () => {
      await write('content/b/zwei.typ', '= Zwei\n')
      const b = backup()
      expect(await b.run()).toMatchObject({ status: 'done' })
      const before = { ...config! }
      const made = await readdir(folder)
      clock += 60 * 60 * 1000
      const locked = join(root, 'content', 'b')
      // Not to be listed, and then listed but not to be entered: either way its files are there.
      for (const mode of [0o000, 0o400]) {
        await chmod(locked, mode)
        try {
          const outcome = await b.run({ force: true })
          expect(outcome.status).toBe('unreadable')
          expect(outcome.status === 'unreadable' && outcome.path).toMatch(
            /^content\/b(\/zwei\.typ)?$/,
          )
          // Not a change to back up either: a backup that is not forced ends the same way.
          expect((await b.run()).status).toBe('unreadable')
          await expect(b.fingerprint()).rejects.toBeInstanceOf(UnreadableError)
        } finally {
          await chmod(locked, 0o755)
        }
      }
      // Nothing was written, nothing half-written is left, and what is known of the last backup stands.
      expect(await readdir(folder)).toEqual(made)
      expect(config).toEqual(before)
      // Readable again, the folder's files are in the backup.
      const done = await b.run({ force: true })
      if (done.status !== 'done') throw new Error(done.status)
      const out = join(base, 'entpackt')
      await extractZip(join(folder, done.file), out)
      expect(await readFile(join(out, 'Dissertation', 'content', 'b', 'zwei.typ'), 'utf8')).toBe(
        '= Zwei\n',
      )
    },
  )

  it.skipIf(noPermissions)(
    'takes a project whose own folder cannot be listed for one that cannot be read',
    async () => {
      const b = backup()
      // To be entered, so its project file is found, but not to be listed.
      await chmod(root, 0o100)
      try {
        expect(await b.run({ force: true })).toEqual({ status: 'no_project' })
      } finally {
        await chmod(root, 0o755)
      }
      expect(await readdir(folder)).toEqual([])
    },
  )

  it.skipIf(noPermissions)(
    'fails, and leaves no archive, when a file of the project cannot be read',
    async () => {
      const b = backup()
      const file = join(root, 'content', 'a', 'eins.typ')
      await chmod(file, 0o000)
      try {
        await expect(b.run({ force: true })).rejects.toMatchObject({ code: 'EACCES' })
      } finally {
        await chmod(file, 0o644)
      }
      expect(await readdir(folder)).toEqual([])
      expect(config!.lastAt).toBeNull()
    },
  )

  // Windows has no such names.
  it.skipIf(onWindows)(
    'writes a file with a backslash or a colon in its name so that it unpacks again',
    async () => {
      await write('assets/a\\b: c.png', 'bild')
      const done = await backup().run()
      if (done.status !== 'done') throw new Error(done.status)
      const out = join(base, 'entpackt')
      await extractZip(join(folder, done.file), out)
      expect(await readFile(join(out, 'Dissertation', 'assets', 'a\\b: c.png'), 'utf8')).toBe(
        'bild',
      )
    },
  )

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

  it('knows its backups on a disk that gives names back with accents apart from their letters', async () => {
    title = 'Über Bäume'
    // Fifteen backups as such a disk lists them ("u" and two dots for "ü").
    const listed = (minute: number): string =>
      backupFileName(title, new Date(2026, 9, 12, 6, minute).getTime()).normalize('NFD')
    for (let i = 0; i < 15; i += 1) await writeFile(join(folder, listed(i * 2)), 'x')
    const b = backup()
    const list = await b.list()
    expect(list).toHaveLength(15)
    // A file is named as the disk names it: that is the name it is found and removed by.
    expect(list[0]!.name).toBe(listed(28))
    // The half-written file of such a backup is swept, and the old ones are thinned out.
    const left = `.${listed(1)}.tmp`
    await writeFile(join(folder, left), 'x')
    const longAgo = new Date(clock - 2 * 60 * 60 * 1000)
    await utimes(join(folder, left), longAgo, longAgo)
    expect(await b.run({ force: true })).toMatchObject({ status: 'done' })
    expect(await readdir(folder)).not.toContain(left)
    expect(trashed).toHaveLength(6)
    expect(await b.list()).toHaveLength(10)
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
