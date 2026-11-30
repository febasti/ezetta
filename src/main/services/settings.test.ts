import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsStore } from './settings'

let dir: string
const file = (): string => join(dir, 'settings.json')

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wm-settings-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

async function loaded(log?: (message: string, cause?: unknown) => void): Promise<SettingsStore> {
  const store = new SettingsStore(dir, log)
  await store.load()
  return store
}

describe('SettingsStore', () => {
  it('starts with the defaults when there is no file, and makes none until something is set', async () => {
    const store = await loaded()
    expect(store.recentProjects()).toEqual([])
    expect(store.personalWords()).toEqual([])
    expect(store.windowState()).toBeNull()
    expect(store.appTheme()).toBeNull()
    expect(store.reopensLastProject()).toBe(false)
    expect(await readdir(dir)).toEqual([])
  })

  it('keeps what is set for the next start', async () => {
    const store = await loaded()
    await store.addRecent({ path: '/a/Dissertation', title: 'Dissertation' })
    await store.addPersonalWord('Schorn')
    await store.addPersonalWord('  Ezetta ')
    await store.addPersonalWord('Schorn')
    await store.setBackupConfig('/a/Dissertation', {
      folder: '/b/Sicherung',
      lastAt: 5,
      lastFingerprint: 'f',
      lastFile: 'x.zip',
    })
    await store.setWindowState({ x: 1, y: 2, width: 900, height: 700, maximized: true })
    await store.setAppTheme('sepia')
    await store.setReopenLastProject(true)
    const id = await store.computerId()

    const again = await loaded()
    expect(again.recentProjects()).toEqual([{ path: '/a/Dissertation', title: 'Dissertation' }])
    expect(again.personalWords()).toEqual(['Ezetta', 'Schorn'])
    expect(again.backupConfig('/a/Dissertation')).toMatchObject({ folder: '/b/Sicherung' })
    expect(again.backupConfig('/a/Anderes')).toBeNull()
    expect(again.windowState()).toEqual({ x: 1, y: 2, width: 900, height: 700, maximized: true })
    expect(again.appTheme()).toBe('sepia')
    expect(again.reopensLastProject()).toBe(true)
    expect(await again.computerId()).toBe(id)
  })

  it('takes what it understands of a file and leaves the rest at its default', async () => {
    await writeFile(
      file(),
      JSON.stringify({
        words: ['gut', 7, null],
        recent: [{ path: '/a', title: 'A' }, { path: 3 }, null],
        backups: { '/a': { folder: '/b' }, '/c': { folder: 9 } },
        window: { x: 'links' },
        theme: 'neon',
        computer: 'NOT AN ID',
      }),
    )
    const store = await loaded()
    expect(store.personalWords()).toEqual(['gut'])
    expect(store.recentProjects()).toEqual([{ path: '/a', title: 'A' }])
    expect(store.backupConfig('/a')).toEqual({
      folder: '/b',
      lastAt: null,
      lastFingerprint: null,
      lastFile: null,
    })
    expect(store.backupConfig('/c')).toBeNull()
    expect(store.windowState()).toBeNull()
    expect(store.appTheme()).toBeNull()
    // Understood, so it stays the settings file.
    expect(await readdir(dir)).toEqual(['settings.json'])
  })

  it('sets a file aside that it cannot read, instead of writing over it', async () => {
    const damaged = '{"words": ["Schorn", "Ezetta"], "backups": {"/a": {"folder": "/b"'
    await mkdir(dir, { recursive: true })
    await writeFile(file(), damaged)
    const log = vi.fn()
    const store = await loaded(log)
    expect(store.personalWords()).toEqual([])
    expect(log).toHaveBeenCalledTimes(1)
    const aside = (await readdir(dir)).filter((name) => name.startsWith('settings-damaged-'))
    expect(aside).toHaveLength(1)
    expect(aside[0]).toMatch(/^settings-damaged-\d{8}-\d{6}\.json$/)
    // The next save starts a new file; what could not be read is still there, as it was.
    await store.addPersonalWord('neu')
    expect(JSON.parse(await readFile(file(), 'utf8'))).toMatchObject({ words: ['neu'] })
    expect(await readFile(join(dir, aside[0]!), 'utf8')).toBe(damaged)
  })

  it('does the same with a file that holds something else than settings, and keeps no empty one', async () => {
    await writeFile(file(), '[1, 2, 3]')
    await loaded()
    expect((await readdir(dir)).some((name) => name.startsWith('settings-damaged-'))).toBe(true)
    await rm(dir, { recursive: true })
    await mkdir(dir)
    await writeFile(file(), '')
    await loaded()
    expect(await readdir(dir)).toEqual(['settings.json'])
  })
})
