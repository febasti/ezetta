import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsStore } from './settings'

const onWindows = process.platform === 'win32'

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
    expect(store.zoteroOn()).toBe(false)
    expect(await readdir(dir)).toEqual([])
  })

  it('keeps how far a recent project is, and what is known stays when only its title is told', async () => {
    const store = await loaded()
    await store.addRecent({ path: '/a', title: 'A', at: 7, words: 1200, goal: null, icon: 'flask' })
    await store.addRecent({ path: '/b', title: 'B' })
    await store.addRecent({ path: '/a', title: 'Anders' })
    expect((await loaded()).recentProjects()).toEqual([
      { path: '/a', title: 'Anders', at: 7, words: 1200, goal: null, icon: 'flask' },
      { path: '/b', title: 'B' },
    ])
    // Edited by hand: what is no number or no name is left out.
    await writeFile(
      file(),
      JSON.stringify({
        recent: [
          { path: '/a', title: 'A', at: 'gestern', words: -3, goal: {}, icon: 7, color: [] },
        ],
      }),
    )
    expect((await loaded()).recentProjects()).toEqual([{ path: '/a', title: 'A' }])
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

  it('keeps that the marks from Zotero are shown', async () => {
    await (await loaded()).setZoteroOn(true)
    expect((await loaded()).zoteroOn()).toBe(true)
    await writeFile(file(), JSON.stringify({ zotero: 'yes' }))
    expect((await loaded()).zoteroOn()).toBe(false)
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

  // A test of permissions, which Windows does not have this way.
  it.skipIf(onWindows)('writes nothing over a file that is there and cannot be read', async () => {
    const kept = '{"words": ["Schorn"], "backups": {"/a": {"folder": "/b"}}}'
    await writeFile(file(), kept)
    await chmod(file(), 0o000)
    const log = vi.fn()
    try {
      const store = await loaded(log)
      expect(store.personalWords()).toEqual([])
      expect(log).toHaveBeenCalledTimes(1)
      await store.addPersonalWord('neu')
      await store.addRecent({ path: '/p', title: 'P' })
    } finally {
      await chmod(file(), 0o644)
    }
    expect(await readFile(file(), 'utf8')).toBe(kept)
    expect(await readdir(dir)).toEqual(['settings.json'])
    // The next start reads it as always.
    expect((await loaded()).personalWords()).toEqual(['Schorn'])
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

describe('where a project was left', () => {
  it('is kept by the project folder for the next start, and unknown for any other', async () => {
    const store = await loaded()
    expect(store.projectPlace('/Projekte/Diss')).toBeNull()
    await store.setProjectPlace('/Projekte/Diss', {
      group: 'methoden',
      sheet: 'methoden/design.typ',
      caret: 42,
    })
    await store.setProjectPlace('/Projekte/Buch', { group: '', sheet: null, caret: null })
    const again = await loaded()
    expect(again.projectPlace('/Projekte/Diss')).toEqual({
      group: 'methoden',
      sheet: 'methoden/design.typ',
      caret: 42,
    })
    expect(again.projectPlace('/Projekte/Buch')).toEqual({ group: '', sheet: null, caret: null })
    expect(again.projectPlace('/Projekte/Anderes')).toBeNull()
  })

  it('keeps how a project is exported through Pandoc, and reads only what is a choice', async () => {
    const choice = {
      marks: 'omit' as const,
      comments: false,
      numberHeadings: false,
      look: '/x/Institut.docx',
    }
    const store = await loaded()
    await store.setPandocKept('/p', { format: 'docx', choices: { docx: choice } })
    expect((await loaded()).pandocKept('/p')).toEqual({ format: 'docx', choices: { docx: choice } })

    await writeFile(
      file(),
      JSON.stringify({
        pandoc: {
          '/a': { format: 'html', choices: { html: { marks: 'yes', look: 7 }, epub: 'all' } },
          // As versions up to 0.18 wrote it: highlights shown, or not.
          '/alt': { format: 'docx', choices: { docx: { marks: true }, html: { marks: false } } },
          '/b': { choices: {} },
          '/c': 'docx',
        },
      }),
    )
    const read = await loaded()
    expect(read.pandocKept('/a')).toEqual({
      format: 'html',
      choices: { html: { marks: 'hide', comments: false, numberHeadings: true, look: null } },
    })
    expect(read.pandocKept('/alt')?.choices).toMatchObject({
      docx: { marks: 'show' },
      html: { marks: 'hide' },
    })
    expect(read.pandocKept('/b')).toBeNull()
    expect(read.pandocKept('/c')).toBeNull()
  })

  it('keeps which collection from Zotero a group shows, by project', async () => {
    const store = await loaded()
    await store.setZoteroCollection('/p', 'kapitel-1', 'SAMM0001')
    await store.setZoteroCollection('/p', 'kapitel-2', 'SAMM0002')
    await store.setZoteroCollection('/p', '', 'none')
    await store.setZoteroCollection('/q', 'kapitel-1', 'SAMM0003')
    await store.setZoteroCollection('/p', 'kapitel-2', null)
    const again = await loaded()
    expect(again.zoteroCollections('/p')).toEqual({ 'kapitel-1': 'SAMM0001', '': 'none' })
    expect(again.zoteroCollections('/q')).toEqual({ 'kapitel-1': 'SAMM0003' })
    expect(again.zoteroCollections('/r')).toEqual({})

    await writeFile(
      file(),
      JSON.stringify({
        zoteroCollections: { '/a': { x: 'nichts', y: 7, z: 'SAMM0004' }, '/b': 'SAMM0005' },
      }),
    )
    const read = await loaded()
    expect(read.zoteroCollections('/a')).toEqual({ z: 'SAMM0004' })
    expect(read.zoteroCollections('/b')).toEqual({})
    // What a group showed first before is what it shows.
    await writeFile(file(), JSON.stringify({ zoteroFirst: { '/a': { x: 'SAMM0006' } } }))
    expect((await loaded()).zoteroCollections('/a')).toEqual({ x: 'SAMM0006' })
  })

  it('keeps the places of the projects left last, and reads only what is a place', async () => {
    const store = await loaded()
    for (let n = 0; n < 32; n += 1)
      await store.setProjectPlace(`/p/${n}`, { group: '', sheet: 'a.typ', caret: n })
    // Left again: it is the newest, and stays when others give way.
    await store.setProjectPlace('/p/2', { group: '', sheet: 'a.typ', caret: 2 })
    await store.setProjectPlace('/p/32', { group: '', sheet: 'a.typ', caret: 32 })
    expect(store.projectPlace('/p/0')).toBeNull()
    expect(store.projectPlace('/p/3')).toBeNull()
    expect(store.projectPlace('/p/2')).not.toBeNull()
    expect(store.projectPlace('/p/32')).not.toBeNull()

    await writeFile(
      file(),
      JSON.stringify({
        places: {
          '/a': { group: 'x', sheet: 7, caret: -1 },
          '/b': { sheet: 'a.typ' },
          '/c': 'here',
        },
      }),
    )
    const read = await loaded()
    expect(read.projectPlace('/a')).toEqual({ group: 'x', sheet: null, caret: null })
    expect(read.projectPlace('/b')).toBeNull()
    expect(read.projectPlace('/c')).toBeNull()
  })
})

describe('what the window keeps', () => {
  it('is nothing at first, and a change of nothing writes no file', async () => {
    const store = await loaded()
    expect(store.viewSettings()).toEqual({})
    expect(await store.setViewSettings({})).toBe(true)
    expect(await store.setViewSettings({ 'ui.gone': null })).toBe(true)
    expect(await readdir(dir)).toEqual([])
    // A file from before the window kept anything here says nothing of it.
    await writeFile(file(), JSON.stringify({ words: ['gut'] }))
    expect((await loaded()).viewSettings()).toEqual({})
  })

  it('keeps values by name, changes some and takes some out', async () => {
    const store = await loaded()
    await store.setViewSettings({
      locale: 'de',
      'font-size': 17,
      'ui.groupsVisible': false,
      keybindings: { 'editor-strong': { key: 'j', alt: true }, 'editor-emph': null },
    })
    await store.setViewSettings({ 'font-size': 19, 'ui.groupsVisible': null, 'ui.gone': null })
    const again = await loaded()
    expect(again.viewSettings()).toEqual({
      locale: 'de',
      'font-size': 19,
      keybindings: { 'editor-strong': { key: 'j', alt: true }, 'editor-emph': null },
    })
    // Beside the other settings, in the one file.
    expect(JSON.parse(await readFile(file(), 'utf8'))).toMatchObject({
      words: [],
      view: { locale: 'de', 'font-size': 19 },
    })
  })

  it('writes the file only when a value is another', async () => {
    const store = await loaded()
    await store.setViewSettings({ locale: 'de', keybindings: { a: { key: 'j' } } })
    await writeFile(file(), 'marked')
    await store.setViewSettings({ locale: 'de' })
    await store.setViewSettings({ keybindings: { a: { key: 'j' } }, 'ui.gone': null })
    await store.setViewSettings({})
    expect(await readFile(file(), 'utf8')).toBe('marked')
    await store.setViewSettings({ locale: 'en' })
    expect(JSON.parse(await readFile(file(), 'utf8'))).toMatchObject({ view: { locale: 'en' } })
  })

  it('holds a value under any name, also one that every object has', async () => {
    const store = await loaded()
    await store.setViewSettings({ constructor: 'c', toString: 't' })
    const again = await loaded()
    expect(again.viewSettings()).toEqual({ constructor: 'c', toString: 't' })
    await again.setViewSettings({ constructor: null, valueOf: null })
    expect((await loaded()).viewSettings()).toEqual({ toString: 't' })
  })

  it('takes no change that would make the list more than the file keeps', async () => {
    const store = await loaded()
    expect(await store.setViewSettings({ locale: 'de' })).toBe(true)
    // Each change is small enough; together they would not be.
    for (let round = 0; round < 3; round += 1) {
      const more = Object.fromEntries(
        Array.from({ length: 120 }, (_, i) => [`ui.k${round}x${i}`, i]),
      )
      expect(await store.setViewSettings(more)).toBe(round < 2)
    }
    const kept = (await loaded()).viewSettings()!
    expect(Object.keys(kept)).toHaveLength(241)
    // Taking values out is still a change it takes.
    expect(await store.setViewSettings({ 'ui.k0x0': null, locale: 'en' })).toBe(true)
    expect((await loaded()).viewSettings()).toMatchObject({ locale: 'en' })
  })

  it('reads a list that is no list as none', async () => {
    for (const view of ['text', 7, ['a'], null]) {
      await writeFile(file(), JSON.stringify({ words: ['gut'], view }))
      const store = await loaded()
      expect(store.viewSettings()).toEqual({})
      expect(store.personalWords()).toEqual(['gut'])
    }
  })
})

describe('what a later version of the app wrote into the file', () => {
  it('is kept as it is when this version saves', async () => {
    await writeFile(
      file(),
      JSON.stringify({
        words: ['gut'],
        theme: 'dark',
        sync: { server: 'https://example.org', every: 5 },
        welcomed: true,
        view: { locale: 'de', 'ui.newThing': { a: 1 } },
      }),
    )
    const store = await loaded()
    await store.addPersonalWord('neu')
    await store.setViewSettings({ 'font-size': 17 })
    await store.setAppTheme('light')
    expect(JSON.parse(await readFile(file(), 'utf8'))).toMatchObject({
      words: ['gut', 'neu'],
      theme: 'light',
      sync: { server: 'https://example.org', every: 5 },
      welcomed: true,
      view: { locale: 'de', 'ui.newThing': { a: 1 }, 'font-size': 17 },
    })
    // A name of its own is this version's, whatever the file had there before.
    expect((await loaded()).personalWords()).toEqual(['gut', 'neu'])
  })

  it('is kept inside a backup entry and the window too', async () => {
    await writeFile(
      file(),
      JSON.stringify({
        backups: {
          '/Projekte/Diss': { folder: '/Volumes/Stick', lastAt: 1, keepYears: 5 },
          '/Projekte/Buch': { folder: '/Volumes/Stick', lastAt: 2, verified: true },
        },
        window: { x: 1, y: 2, width: 900, height: 700, maximized: false, display: 'b' },
      }),
    )
    const store = await loaded()
    // This version knows only its own fields.
    expect(store.backupConfig('/Projekte/Diss')).not.toHaveProperty('keepYears')
    expect(store.windowState()).not.toHaveProperty('display')
    await store.addPersonalWord('Dasein')
    // A backup made into the same folder keeps them, a new folder or no backup leaves them behind.
    await store.setBackupConfig('/Projekte/Diss', {
      folder: '/Volumes/Stick',
      lastAt: 3,
      lastFingerprint: 'f',
      lastFile: 'Diss.zip',
    })
    await store.setBackupConfig('/Projekte/Buch', {
      folder: '/Volumes/Platte',
      lastAt: null,
      lastFingerprint: null,
      lastFile: null,
    })
    await store.setWindowState({ x: 5, y: 6, width: 1000, height: 800, maximized: true })
    const saved = JSON.parse(await readFile(file(), 'utf8')) as {
      backups: Record<string, Record<string, unknown>>
      window: Record<string, unknown>
    }
    expect(saved.backups['/Projekte/Diss']).toEqual({
      folder: '/Volumes/Stick',
      lastAt: 3,
      lastFingerprint: 'f',
      lastFile: 'Diss.zip',
      keepYears: 5,
    })
    expect(saved.backups['/Projekte/Buch']).not.toHaveProperty('verified')
    expect(saved.window).toEqual({
      x: 5,
      y: 6,
      width: 1000,
      height: 800,
      maximized: true,
      display: 'b',
    })
    await store.setBackupConfig('/Projekte/Diss', null)
    await store.setBackupConfig('/Projekte/Diss', {
      folder: '/Volumes/Stick',
      lastAt: null,
      lastFingerprint: null,
      lastFile: null,
    })
    const again = JSON.parse(await readFile(file(), 'utf8')) as typeof saved
    expect(again.backups['/Projekte/Diss']).not.toHaveProperty('keepYears')
  })

  it('is forgotten with a file that is set aside', async () => {
    await writeFile(file(), JSON.stringify({ sync: { every: 5 }, view: { locale: 'de' } }))
    const store = await loaded()
    await writeFile(file(), '{"sync": {"every": 5')
    await store.load()
    await store.addPersonalWord('neu')
    const written = JSON.parse(await readFile(file(), 'utf8')) as Record<string, unknown>
    expect(written).not.toHaveProperty('sync')
    expect(written['view']).toEqual({})
  })
})
