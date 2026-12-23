import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_VERSIONED_BYTES } from '@core/history/versions'
import type { BackupStatusDto } from '@shared/backup'
import type { ProjectChangedDto } from '@shared/project'
import { ProjectHistory } from './history'
import { ProjectHost } from './projectHost'
import { SettingsStore } from './settings'

/** Permissions as Unix has them, which Windows does not have and the administrator is not held by. */
const noPermissions = process.platform === 'win32' || process.getuid?.() === 0

const fixture = resolve('tests/fixtures/sample-project')

let base: string
let projectDir: string
let onChange: ((paths: string[]) => void) | null
let onWatchError: ((error: unknown) => void) | undefined
const events: ProjectChangedDto[] = []
const trashed: string[] = []
let pickedOpen: string | null
let pickedNew: string | null
let pickedBib: string | null = null
let pickedBackup: string | null = null
let pickedZip: string | null = null
let pickedRestoreTo: string | null = null
const externalWatched: string[][] = []
/** Watchers set up and not yet closed. */
let liveWatchers = 0

const backupEvents: BackupStatusDto[] = []
/** The hosts a test made, to be closed when it ends. */
const hosts: ProjectHost[] = []
/** One store for the test, as the app has one for all projects (a host made later sees what an earlier one saved). */
let settings: SettingsStore

function makeHost(
  options: {
    versions?: boolean
    backups?: boolean
    /** The versions of the project, when a test needs its own (one that fails, say). */
    history?: (root: string) => ProjectHistory
    backupCloseMs?: number
    /** A trash of the test's own (one that fails, say). */
    trashItem?: (path: string) => Promise<void>
  } = {},
): ProjectHost {
  const host = new ProjectHost({
    ...(options.history ? { history: options.history } : {}),
    ...(options.backupCloseMs !== undefined ? { backupCloseMs: options.backupCloseMs } : {}),
    returnCheckMs: 20,
    backupCheckMs: options.backups ? 50 : 3_600_000,
    firstBackupDelayMs: options.backups ? 10 : 3_600_000,
    emitBackup: (status) => void backupEvents.push(status),
    // Versions are tested on their own below; elsewhere they stay out of the way.
    versionIntervalMs: options.versions ? 50 : 3_600_000,
    firstVersionDelayMs: options.versions ? 10 : 3_600_000,
    settings,
    trashItem: options.trashItem ?? (async (p) => void trashed.push(p)),
    pickFolderToOpen: async () => pickedOpen,
    pickNewProjectPath: async () => pickedNew,
    pickImageFile: async () => null,
    pickBibliographyFile: async () => pickedBib,
    pickBackupFolder: async () => pickedBackup,
    pickBackupFile: async () => pickedZip,
    pickRestoreFolder: async () => pickedRestoreTo,
    emitChanged: (payload) => void events.push(payload),
    log: vi.fn(),
    watch: (_root, cb, watching) => {
      onChange = cb
      onWatchError = watching?.onError
      liveWatchers += 1
      let closed = false
      return {
        setExternal: (paths) => void externalWatched.push([...paths]),
        close: async () => {
          if (!closed) liveWatchers -= 1
          closed = true
        },
      }
    },
  })
  hosts.push(host)
  return host
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'wm-host-')))
  projectDir = join(base, 'copy')
  await cp(fixture, projectDir, { recursive: true }) // never touch the fixture itself
  events.length = 0
  backupEvents.length = 0
  settings = new SettingsStore(join(base, 'userdata'))
  externalWatched.length = 0
  liveWatchers = 0
  pickedBib = null
  trashed.length = 0
  onChange = null
  onWatchError = undefined
  pickedOpen = projectDir
  pickedNew = join(base, 'Neues Projekt')
})
afterEach(async () => {
  // A host that is still open takes versions and backups by its timers: it is closed before its
  // folder goes, or one of them is written into a folder that is being removed.
  await Promise.all(hosts.splice(0).map((host) => host.close().catch(() => undefined)))
  await rm(base, { recursive: true, force: true })
})

describe('ProjectHost', () => {
  it('opens a project through the dialog and remembers it as recent', async () => {
    const host = makeHost()
    const snapshot = await host.pickAndOpen('Öffnen')
    expect(snapshot?.title).toBe('Beispielprojekt')
    expect(snapshot?.totalSheets).toBe(1)
    expect(host.root).toBe(projectDir)
  })

  it('says that the folder is gone when the watcher fails first, and the failed save comes after', async () => {
    const host = makeHost()
    await host.openPath(projectDir)
    const away = join(base, 'away')
    await rename(projectDir, away)
    // What Windows can do with the folder of a watcher: an error, and no word of any file.
    onWatchError?.(Object.assign(new Error('EPERM: operation not permitted, watch')))
    await new Promise((done) => setTimeout(done, 60))
    host.folderMayBeGone()
    const gone = (): boolean =>
      events.at(-1)?.snapshot.warnings.some((w) => w.kind === 'manifest') ?? false
    await vi.waitFor(() => expect(gone()).toBe(true))
    await rename(away, projectDir)
    await vi.waitFor(() => expect(gone()).toBe(false))
  })

  it('reads the project again and watches it anew when its folder was gone and is back', async () => {
    const host = makeHost()
    await host.openPath(projectDir)
    const first = onChange
    // A drive unplugged, a synced folder that drops out: the watcher tells that the files went.
    const away = join(base, 'away')
    await rename(projectDir, away)
    onChange?.(['project.toml', 'content/einleitung/einleitung.typ'])
    await vi.waitFor(() =>
      expect(events.at(-1)?.snapshot.warnings.some((w) => w.kind === 'manifest')).toBe(true),
    )
    expect(events.at(-1)?.snapshot.totalSheets).toBe(0)
    // The old watcher tells nothing more. The host finds the folder by itself.
    await rename(away, projectDir)
    await vi.waitFor(() => {
      const snapshot = events.at(-1)?.snapshot
      expect(snapshot?.warnings.some((w) => w.kind === 'manifest')).toBe(false)
      expect(snapshot?.totalSheets).toBe(1)
    })
    await vi.waitFor(() => expect(liveWatchers).toBe(1))
    expect(onChange).not.toBe(first)
    await host.close()
    expect(liveWatchers).toBe(0)
  })

  it('finds a folder gone by a failed save, where the watcher tells nothing (Windows)', async () => {
    const host = makeHost()
    await host.openPath(projectDir)
    const away = join(base, 'away')
    await rename(projectDir, away)
    // No word of the watcher: the window only finds that its sheet could not be written.
    host.folderMayBeGone()
    await vi.waitFor(() =>
      expect(events.at(-1)?.snapshot.warnings.some((w) => w.kind === 'manifest')).toBe(true),
    )
    await rename(away, projectDir)
    await vi.waitFor(() => {
      const snapshot = events.at(-1)?.snapshot
      expect(snapshot?.warnings.some((w) => w.kind === 'manifest')).toBe(false)
      expect(snapshot?.totalSheets).toBe(1)
    })
    await host.close()
    expect(liveWatchers).toBe(0)
  })

  it('looks no further when a save failed and the folder is there', async () => {
    const host = makeHost()
    await host.openPath(projectDir)
    const before = events.length
    host.folderMayBeGone()
    await new Promise((done) => setTimeout(done, 100))
    expect(events.length).toBe(before)
    await host.close()
  })

  it('keeps one watcher when two projects are opened at once', async () => {
    const other = join(base, 'other')
    await cp(fixture, other, { recursive: true })
    const host = makeHost()
    await Promise.all([host.openPath(projectDir), host.openPath(other), host.openPath(projectDir)])
    expect(liveWatchers).toBe(1)
    expect(host.root).toBe(projectDir)
    await host.close()
    expect(liveWatchers).toBe(0)
  })

  it('returns null when the dialog is cancelled', async () => {
    pickedOpen = null
    pickedNew = null
    const host = makeHost()
    expect(await host.pickAndOpen('x')).toBeNull()
    expect(await host.pickAndCreate('de', 'x')).toBeNull()
    expect(host.root).toBeNull()
  })

  it('creates a project folder with the skeleton and the folder name as title', async () => {
    const host = makeHost()
    const snapshot = await host.pickAndCreate('de', 'Neu')
    expect(snapshot?.title).toBe('Neues Projekt')
    const manifest = await readFile(join(base, 'Neues Projekt', 'project.toml'), 'utf8')
    expect(manifest).toContain('title = "Neues Projekt"')
  })

  it('refuses a folder that is no project and a missing folder', async () => {
    const host = makeHost()
    await mkdir(join(base, 'empty'))
    await expect(host.openPath(join(base, 'empty'))).rejects.toMatchObject({
      code: 'not_a_project',
    })
    await expect(host.openPath(join(base, 'nope'))).rejects.toMatchObject({ code: 'not_found' })
  })

  it('forgets a recent project that is gone from its place, and keeps one whose place is gone too', async () => {
    const host = makeHost()
    // Deleted or moved: its folder is still there, the project is not.
    const deleted = join(base, 'Gelöscht')
    // On a drive that is not plugged in: nothing of its path is there.
    const unplugged = join(base, 'Stick', 'Dissertation')
    await settings.addRecent({ path: deleted, title: 'Gelöscht' })
    await settings.addRecent({ path: unplugged, title: 'Dissertation' })
    await expect(host.openPath(deleted)).rejects.toMatchObject({ code: 'not_found' })
    await expect(host.openPath(unplugged)).rejects.toMatchObject({ code: 'not_found' })
    expect(settings.recentProjects().map((project) => project.title)).toEqual(['Dissertation'])
    // Plugged in again, it opens from the list.
    await cp(fixture, unplugged, { recursive: true })
    expect((await host.openPath(unplugged)).title).toBe('Beispielprojekt')
  })

  // Permissions as Unix has them: Windows does not have them, and the administrator is not held by them.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'keeps a recent project that may not be looked at, and says why',
    async () => {
      const host = makeHost()
      const locked = join(base, 'Dokumente')
      const inside = join(locked, 'Dissertation')
      await cp(fixture, inside, { recursive: true })
      await settings.addRecent({ path: inside, title: 'Dissertation' })
      // Its folder can be listed by name, not entered: the project is there, out of reach.
      await chmod(locked, 0o600)
      try {
        await expect(host.openPath(inside)).rejects.toMatchObject({
          code: 'io',
          message: expect.stringContaining('EACCES') as unknown,
        })
        expect(settings.recentProjects().map((project) => project.path)).toEqual([inside])
      } finally {
        await chmod(locked, 0o755)
      }
      expect((await host.openPath(inside)).title).toBe('Beispielprojekt')
    },
  )

  it('keeps how far a project is when it closes, and gives the last lines of a recent one only', async () => {
    const host = makeHost()
    const snapshot = await host.openPath(projectDir)
    await host.close()
    const [recent] = settings.recentProjects()
    expect(recent).toMatchObject({ path: projectDir, words: snapshot.totalWords })
    expect(recent?.at).toBeGreaterThan(0)

    await writeFile(join(projectDir, 'content', 'neu.typ'), 'Davor.\n\nHier höre ich auf')
    const place = { group: '', sheet: 'neu.typ', caret: 25 }
    await settings.setProjectPlace(projectDir, place)
    expect(await host.leftAt(projectDir)).toEqual([{ kind: 'text', text: 'Hier höre ich auf' }])
    // A folder that is no recent project is not read, whatever the page asks for.
    const other = join(base, 'Fremd')
    await cp(projectDir, other, { recursive: true })
    await settings.setProjectPlace(other, place)
    expect(await host.leftAt(other)).toEqual([])
    // A sheet that is gone gives no lines, and no error.
    await settings.setProjectPlace(projectDir, { ...place, sheet: 'weg.typ' })
    expect(await host.leftAt(projectDir)).toEqual([])
  })

  it('requires an open project for session access', () => {
    expect(() => makeHost().session()).toThrowError(expect.objectContaining({ code: 'no_project' }))
  })

  it('pushes a change event for external edits but not for what it already reported', async () => {
    const host = makeHost()
    await host.openPath(projectDir)
    const session = host.session()
    await session.writeSheet('einleitung/einleitung.typ', 'Eigener Text.')
    host.snapshot() // as every handler does after a command
    onChange?.(['content/einleitung/einleitung.typ'])
    await vi.waitFor(() => expect(true).toBe(true))
    await new Promise((r) => setTimeout(r, 50))
    expect(events).toHaveLength(0)

    await writeFile(
      join(projectDir, 'content', 'einleitung', 'einleitung.typ'),
      'Fremder Text, länger jetzt.',
    )
    onChange?.(['content/einleitung/einleitung.typ'])
    await vi.waitFor(() => expect(events).toHaveLength(1))
    expect(events[0]!.externallyChanged).toEqual(['einleitung/einleitung.typ'])
    expect(events[0]!.snapshot.totalWords).toBe(4)
  })

  it('does not push events from a project that was closed or replaced', async () => {
    const host = makeHost()
    await host.openPath(projectDir)
    const stale = onChange!
    await host.close()
    await writeFile(join(projectDir, 'content', 'einleitung', 'neu.typ'), 'x')
    stale(['content/einleitung/neu.typ'])
    await new Promise((r) => setTimeout(r, 100))
    expect(events).toHaveLength(0)
  })

  it('deletes only to the trash through the session', async () => {
    const host = makeHost()
    await host.openPath(projectDir)
    await host.session().remove('einleitung/einleitung.typ')
    expect(trashed).toEqual([join(projectDir, 'content', 'einleitung', 'einleitung.typ')])
  })

  it('says where a sheet or a group is on disk, and nothing else', async () => {
    const host = makeHost()
    expect(() => host.itemPath('')).toThrow()
    await mkdir(join(projectDir, 'material', 'Notizen'), { recursive: true })
    await mkdir(join(projectDir, 'titelei'), { recursive: true })
    await writeFile(join(projectDir, 'titelei', 'abstract.typ'), 'Kurz.\n')
    await mkdir(join(projectDir, 'content', 'Kapitel'), { recursive: true })
    await writeFile(join(projectDir, 'content', 'Kapitel', 'eins.typ'), 'Text.\n')
    await host.openPath(projectDir)
    expect(host.itemPath('')).toBe(join(projectDir, 'content'))
    expect(host.itemPath('Kapitel')).toBe(join(projectDir, 'content', 'Kapitel'))
    expect(host.itemPath('Kapitel/eins.typ')).toBe(
      join(projectDir, 'content', 'Kapitel', 'eins.typ'),
    )
    expect(host.itemPath(':material/Notizen')).toBe(join(projectDir, 'material', 'Notizen'))
    expect(host.itemPath(':titelei/abstract.typ')).toBe(join(projectDir, 'titelei', 'abstract.typ'))
    for (const path of ['Kapitel/zwei.typ', '../project.toml', ':titelei/preface.typ', '/etc'])
      expect(() => host.itemPath(path), path).toThrow()
  })

  it('takes a bibliography file from outside the project where it is, and watches it', async () => {
    const host = makeHost()
    await host.pickAndOpen('Öffnen')
    const outside = join(base, 'zotero.bib')
    await writeFile(outside, '@book{smith2020, author={Smith, J}, title={T}, year={2020}}')
    pickedBib = outside
    const snapshot = await host.addBibliography('Wählen', 'BibTeX')
    expect(snapshot?.bibliographyFiles.map((file) => file.path)).toEqual(['library.bib', outside])
    expect(
      host
        .session()
        .library()
        .entries.map((e) => e.key),
    ).toEqual(['smith2020'])
    expect(externalWatched.at(-1)).toEqual([outside])
    // Nothing was copied into the project, and the file itself is untouched.
    expect(await readFile(outside, 'utf8')).toContain('smith2020')
    expect(await readFile(join(projectDir, 'project.toml'), 'utf8')).toContain(
      JSON.stringify(outside),
    )
    // Only a file of the project is shown in the file manager, at its place on disk.
    expect(host.bibliographyPath(outside)).toBe(outside)
    expect(host.bibliographyPath('library.bib')).toBe(join(projectDir, 'library.bib'))
    expect(() => host.bibliographyPath('/etc/passwd')).toThrow()

    // It moved: the writer points to it again, and the new place is watched.
    const moved = join(base, 'moved.bib')
    await writeFile(moved, '@book{smith2020, author={Smith, J}, title={T}, year={2020}}')
    pickedBib = moved
    const relinked = await host.relinkBibliography(outside, 'Wählen', 'BibTeX')
    expect(relinked?.bibliographyFiles.map((file) => file.path)).toEqual(['library.bib', moved])
    expect(externalWatched.at(-1)).toEqual([moved])

    // Taken out, it is no longer watched; the file itself stays.
    await host.removeBibliography(moved)
    expect(
      host
        .session()
        .snapshot()
        .bibliographyFiles.map((file) => file.path),
    ).toEqual(['library.bib'])
    expect(externalWatched.at(-1)).toEqual([])
    expect(await readFile(moved, 'utf8')).toContain('smith2020')
  })

  it('stores a bibliography file inside the project as a relative path, and watches nothing extra', async () => {
    const host = makeHost()
    await host.pickAndOpen('Öffnen')
    pickedBib = join(projectDir, 'refs.bib')
    await writeFile(pickedBib, '@book{a, title={T}}')
    const snapshot = await host.addBibliography('Wählen', 'BibTeX')
    expect(snapshot?.bibliographyFiles.map((file) => file.path)).toEqual([
      'library.bib',
      'refs.bib',
    ])
    expect(externalWatched.at(-1)).toEqual([])
  })

  it('does nothing when the dialog is cancelled, and refuses a file that is not BibTeX', async () => {
    const host = makeHost()
    await host.pickAndOpen('Öffnen')
    pickedBib = null
    expect(await host.addBibliography('Wählen', 'BibTeX')).toBeNull()
    pickedBib = join(base, 'notes.txt')
    await writeFile(pickedBib, 'x')
    await expect(host.addBibliography('Wählen', 'BibTeX')).rejects.toMatchObject({
      code: 'not_a_bibliography',
    })
  })
})

describe('ProjectHost versions', () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  it('writes the quotes of an earlier version as quotation marks on opening, after a version', async () => {
    const sheet = join(projectDir, 'content', 'alt.typ')
    const old = 'Er sagte #quote[Hallo #quote[du]] und ging.\n'
    await writeFile(sheet, old)
    const host = makeHost({ versions: true })
    await host.pickAndOpen('x')
    expect(await readFile(sheet, 'utf8')).toBe(`Er sagte "Hallo 'du'" und ging.\n`)
    // The way back: a version of its own holds the text as it was.
    const version = (await host.versions()).versions.find((v) => v.kind === 'quotes')!
    expect((await host.compareVersion(version.id, 'content/alt.typ')).version).toBe(old)
    // Opened again, there is nothing left to write and no second such version.
    await host.close()
    await host.pickAndOpen('x')
    expect((await host.versions()).versions.filter((v) => v.kind === 'quotes')).toHaveLength(1)
  })

  it('leaves old quotes as they are while versions are on and none can be taken', async () => {
    const sheet = join(projectDir, 'content', 'alt.typ')
    await writeFile(sheet, '#quote[Hallo]\n')
    const failing = (root: string): ProjectHistory => {
      const history = new ProjectHistory(root)
      history.snapshot = () => Promise.reject(new Error('no space'))
      return history
    }
    const host = makeHost({ versions: true, history: failing })
    await host.pickAndOpen('x')
    expect(await readFile(sheet, 'utf8')).toBe('#quote[Hallo]\n')
  })

  it('takes a version soon after opening, and when the project is closed', async () => {
    const host = makeHost({ versions: true })
    await host.pickAndOpen('x')
    await wait(400)
    const first = await host.versions()
    expect(first.enabled).toBe(true)
    expect(first.versions).toHaveLength(1)
    // A change is kept by the timer, and nothing is taken while nothing changes.
    await writeFile(join(projectDir, 'content', 'neu.typ'), '= Neu\n')
    await wait(400)
    expect((await host.versions()).versions).toHaveLength(2)
    await wait(200)
    expect((await host.versions()).versions).toHaveLength(2)
    // Closing keeps the last state.
    await writeFile(join(projectDir, 'content', 'noch.typ'), '= Noch\n')
    const closing = host.close()
    await closing
    const again = makeHost()
    await again.pickAndOpen('x')
    expect((await again.versions()).versions).toHaveLength(3)
  })

  describe('conflict copies (the project lies in a synced folder)', () => {
    const SHEET = 'content/einleitung/einleitung.typ'
    const COPY = 'content/einleitung/einleitung.sync-conflict-20261128-130501-ABCDEFG.typ'
    const text = (path: string): Promise<string> => readFile(join(projectDir, path), 'utf8')
    const sheets = (host: ProjectHost): string[] =>
      JSON.stringify(host.snapshot()!.tree).match(/"path":"[^"]*\.typ"/g) ?? []

    it('lists a copy with the file it belongs to, and keeps it out of the sheets', async () => {
      await writeFile(join(projectDir, COPY), '= Einleitung\n\nVom anderen Computer.\n')
      await writeFile(join(projectDir, 'project (conflicted copy 2026-11-28).toml'), 'x = 1\n')
      const host = makeHost()
      await host.pickAndOpen('x')
      expect(sheets(host).some((sheet) => sheet.includes('sync-conflict'))).toBe(false)
      expect(await host.conflicts()).toMatchObject([
        { path: COPY, original: SHEET, sheet: 'einleitung/einleitung.typ', canKeepBoth: true },
        {
          path: 'project (conflicted copy 2026-11-28).toml',
          original: 'project.toml',
          sheet: null,
          originalExists: true,
          canKeepBoth: false,
        },
      ])
      expect(await host.compareConflict(COPY)).toMatchObject({
        original: await text(SHEET),
        copy: '= Einleitung\n\nVom anderen Computer.\n',
        binary: false,
      })
      // Only a conflict copy is read or moved through these calls.
      await expect(host.compareConflict(SHEET)).rejects.toMatchObject({ code: 'not_found' })
      await expect(
        host.resolveConflict('../x.sync-conflict-20261128-130501.typ', 'copy'),
      ).rejects.toMatchObject({ code: 'not_found' })
    })

    it('keeps the file: the copy goes to the trash', async () => {
      await writeFile(join(projectDir, COPY), 'Anders.\n')
      const host = makeHost()
      await host.pickAndOpen('x')
      const before = await text(SHEET)
      const { conflicts } = await host.resolveConflict(COPY, 'original')
      expect(await text(SHEET)).toBe(before)
      expect(trashed).toEqual([join(projectDir, COPY)])
      // The test's trash moves nothing, so the copy is still listed; the app's takes it away.
      expect(conflicts).toHaveLength(1)
    })

    it("takes the copy: its text becomes the file's, and the text before is in a version", async () => {
      await writeFile(join(projectDir, COPY), 'Vom anderen Computer.\n')
      const host = makeHost()
      await host.pickAndOpen('x')
      const before = await text(SHEET)
      await host.resolveConflict(COPY, 'copy')
      expect(await text(SHEET)).toBe('Vom anderen Computer.\n')
      expect(trashed).toEqual([join(projectDir, COPY)])
      const kept = (await host.versions()).versions.find((v) => v.kind === 'restore')!
      expect((await host.compareVersion(kept.id, SHEET)).version).toBe(before)
    })

    it("takes the copy of a file too large for the versions: the file's own bytes go to the trash", async () => {
      const big = 'assets/film.bin'
      const copy = 'assets/film.sync-conflict-20261128-130501-ABCDEFG.bin'
      await mkdir(join(projectDir, 'assets'), { recursive: true })
      await writeFile(join(projectDir, big), Buffer.alloc(MAX_VERSIONED_BYTES + 1, 7))
      await writeFile(join(projectDir, copy), 'vom anderen Computer')
      const host = makeHost()
      await host.pickAndOpen('x')
      await host.resolveConflict(copy, 'copy')
      expect(await text(big)).toBe('vom anderen Computer')
      // No version holds what was replaced, so it is not overwritten before it is in the trash.
      expect(trashed).toEqual([join(projectDir, big), join(projectDir, copy)])
    })

    it('keeps both: the copy becomes a sheet of its own in the same group', async () => {
      await writeFile(join(projectDir, COPY), 'Vom anderen Computer.\n')
      const host = makeHost()
      await host.pickAndOpen('x')
      const { conflicts, snapshot } = await host.resolveConflict(COPY, 'both')
      expect(conflicts).toEqual([])
      expect(trashed).toEqual([])
      const added =
        JSON.stringify(snapshot.tree).match(/"path":"einleitung\/s-[a-z0-9]{6}\.typ"/g) ?? []
      expect(added).toHaveLength(1)
      const path = `content/${/einleitung\/s-[a-z0-9]{6}\.typ/.exec(added[0]!)![0]}`
      expect(await text(path)).toBe('Vom anderen Computer.\n')
      // A file that is not among the sheets cannot become one.
      await writeFile(join(projectDir, 'project (conflicted copy 2026-11-28).toml'), 'x = 1\n')
      await expect(
        host.resolveConflict('project (conflicted copy 2026-11-28).toml', 'both'),
      ).rejects.toMatchObject({ code: 'invalid_request' })
    })

    it('a copy whose file is gone can be brought back as the file', async () => {
      const gone = 'content/einleitung/weg.sync-conflict-20261128-130501-ABCDEFG.typ'
      await writeFile(join(projectDir, gone), '= Weg\n\nNoch da.\n')
      const host = makeHost()
      await host.pickAndOpen('x')
      expect(await host.conflicts()).toMatchObject([
        { path: gone, originalExists: false, title: 'Weg' },
      ])
      await host.resolveConflict(gone, 'copy')
      expect(await text('content/einleitung/weg.typ')).toBe('= Weg\n\nNoch da.\n')
    })
  })

  it('brings a sheet back as it was, after saving the state it had', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    const path = 'content/neu.typ'
    await writeFile(join(projectDir, path), '= Alt\n\nAlter Text.\n')
    const saved = await host.takeVersion('named', 'Alter Stand')
    expect(saved).toMatchObject({ kind: 'named', name: 'Alter Stand' })
    await writeFile(join(projectDir, path), '= Neu\n\nNeuer Text.\n')
    const compare = await host.compareVersion(saved!.id, path)
    expect(compare).toMatchObject({
      version: '= Alt\n\nAlter Text.\n',
      current: '= Neu\n\nNeuer Text.\n',
      binary: false,
    })

    const snapshot = await host.restoreVersion(saved!.id, path)
    expect(await readFile(join(projectDir, path), 'utf8')).toBe('= Alt\n\nAlter Text.\n')
    expect(snapshot.title).toBe('Beispielprojekt')
    // The state before the restore is a version of its own, so the restore can be undone.
    const kinds = (await host.versions()).versions.map((v) => v.kind)
    expect(kinds).toContain('restore')
    const restoreVersion = (await host.versions()).versions.find((v) => v.kind === 'restore')!
    expect((await host.compareVersion(restoreVersion.id, path)).version).toBe(
      '= Neu\n\nNeuer Text.\n',
    )
  })

  it('replaces in sheets after saving the state they had as a named version', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    const one = 'content/eins.typ'
    const two = 'content/zwei.typ'
    await writeFile(join(projectDir, one), 'Das Haus und noch ein Haus.\n')
    await writeFile(join(projectDir, two), 'Kein Treffer.\n')
    await host.session().refresh()
    const query = { query: 'Haus', caseSensitive: true, wholeWord: false, regexp: false }
    const done = await host.replaceInSheets(
      ['eins.typ', 'zwei.typ'],
      query,
      'Hof',
      'Vor dem Ersetzen',
    )
    expect(done).toMatchObject({ replaced: 2, sheets: 1, failed: [], versioned: true })
    expect(await readFile(join(projectDir, one), 'utf8')).toBe('Das Hof und noch ein Hof.\n')
    expect(await readFile(join(projectDir, two), 'utf8')).toBe('Kein Treffer.\n')
    // The way back: the version holds the text as it was.
    const version = (await host.versions()).versions.find((v) => v.name === 'Vor dem Ersetzen')!
    expect(version.kind).toBe('named')
    expect((await host.compareVersion(version.id, one)).version).toBe(
      'Das Haus und noch ein Haus.\n',
    )
  })

  it('takes the named version before replacing even when nothing changed since the last one', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    await writeFile(join(projectDir, 'content/eins.typ'), 'Haus\n')
    await host.session().refresh()
    // The project as it is has a version already.
    expect(await host.takeVersion('auto')).not.toBeNull()
    const query = { query: 'Haus', caseSensitive: true, wholeWord: false, regexp: false }
    await host.replaceInSheets(['eins.typ'], query, 'Hof', 'Vor dem Ersetzen')
    const version = (await host.versions()).versions.find((v) => v.name === 'Vor dem Ersetzen')
    expect(version?.kind).toBe('named')
    expect((await host.compareVersion(version!.id, 'content/eins.typ')).version).toBe('Haus\n')
  })

  it('replaces without a version while versions are off, and says so', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    await host.setHistoryEnabled(false)
    await writeFile(join(projectDir, 'content/eins.typ'), 'Haus\n')
    await host.session().refresh()
    const query = { query: 'Haus', caseSensitive: true, wholeWord: false, regexp: false }
    const done = await host.replaceInSheets(['eins.typ'], query, 'Hof', 'Vor dem Ersetzen')
    expect(done).toMatchObject({ replaced: 1, sheets: 1, versioned: false })
    expect((await host.versions()).versions.some((v) => v.name === 'Vor dem Ersetzen')).toBe(false)
  })

  it('compares only files of the project, whatever path it is asked for', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    const saved = await host.takeVersion('named', 'X')
    await writeFile(join(base, 'geheim.txt'), 'nicht für die App')
    for (const path of ['../geheim.txt', 'content/../../geheim.txt', '/etc/hosts', ''])
      await expect(host.compareVersion(saved!.id, path), path).rejects.toMatchObject({
        code: 'invalid_path',
      })
    // A link in the project that leads out of it is not followed either.
    await symlink(join(base, 'geheim.txt'), join(projectDir, 'content', 'link.typ'))
    expect(await host.compareVersion(saved!.id, 'content/link.typ')).toMatchObject({
      version: null,
      current: null,
    })
  })

  it('says so when a version the writer names cannot be taken, and only logs one of its own', async () => {
    const failing = (root: string): ProjectHistory => {
      const history = new ProjectHistory(root)
      history.snapshot = () =>
        Promise.reject(
          Object.assign(new Error(`ENOSPC: no space left on device, write '${root}/x'`), {
            code: 'ENOSPC',
            syscall: 'write',
          }),
        )
      return history
    }
    const host = makeHost({ history: failing })
    await host.pickAndOpen('x')
    await expect(host.nameVersion('Abgabe')).rejects.toMatchObject({
      code: 'io',
      message: 'ENOSPC (write)',
    })
    expect(await host.takeVersion('auto')).toBeNull()
  })

  it('puts a file into the trash before a restore writes over it, when no version holds it', async () => {
    const path = 'content/neu.typ'
    const sheet = join(projectDir, path)
    // No version can be taken of the state before (the store cannot be written, say).
    const host = makeHost({
      history: (root) => {
        const history = new ProjectHistory(root)
        const take = history.snapshot.bind(history)
        history.snapshot = (kind, name) =>
          kind === 'restore' ? Promise.reject(new Error('no room')) : take(kind, name)
        return history
      },
    })
    await host.pickAndOpen('x')
    await writeFile(sheet, '= Alt\n')
    const saved = await host.takeVersion('named', 'Alt')
    await writeFile(sheet, '= Neu, in keiner Fassung\n')
    await host.restoreVersion(saved!.id, path)
    expect(await readFile(sheet, 'utf8')).toBe('= Alt\n')
    expect(trashed).toEqual([sheet])
    // The same for the whole project.
    trashed.length = 0
    await writeFile(sheet, '= Wieder neu\n')
    expect(await host.restoreAllFromVersion(saved!.id, false)).toMatchObject({ restored: 1 })
    expect(trashed).toEqual([sheet])
  })

  it('puts a file too large for the versions into the trash before a restore writes over it', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    const path = 'assets/bild.png'
    await mkdir(join(projectDir, 'assets'), { recursive: true })
    await writeFile(join(projectDir, path), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]))
    const saved = await host.takeVersion('named', 'Kleines Bild')
    await writeFile(join(projectDir, path), Buffer.alloc(MAX_VERSIONED_BYTES + 1, 7))
    await host.restoreVersion(saved!.id, path)
    expect((await readFile(join(projectDir, path))).length).toBe(5)
    expect(trashed).toEqual([join(projectDir, path)])
  })

  it('brings back a sheet that was deleted', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    const path = 'content/weg.typ'
    await writeFile(join(projectDir, path), '= Weg\n')
    const saved = await host.takeVersion('named', 'Mit Blatt')
    await rm(join(projectDir, path))
    await host.restoreVersion(saved!.id, path)
    expect(await readFile(join(projectDir, path), 'utf8')).toBe('= Weg\n')
  })

  it('refuses a restore of a file the version does not have', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    const saved = await host.takeVersion('named', 'X')
    await expect(host.restoreVersion(saved!.id, 'content/gibt-es-nicht.typ')).rejects.toMatchObject(
      {
        code: 'not_found',
      },
    )
  })

  it('brings back a file that is not a sheet, an image without a change to its bytes', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255, 254])
    await mkdir(join(projectDir, 'assets'), { recursive: true })
    await writeFile(join(projectDir, 'assets', 'bild.png'), image)
    const saved = await host.takeVersion('named', 'Mit Bild')
    await writeFile(join(projectDir, 'assets', 'bild.png'), Buffer.from([1, 2, 3]))
    const files = await host.versionFiles(saved!.id)
    expect(files.files.map((f) => [f.path, f.change, f.binary])).toContainEqual([
      'assets/bild.png',
      'modified',
      true,
    ])
    expect(await host.compareVersion(saved!.id, 'assets/bild.png')).toEqual({
      version: null,
      current: null,
      binary: true,
      versionSize: image.length,
      currentSize: 3,
    })
    await host.restoreVersion(saved!.id, 'assets/bild.png')
    expect((await readFile(join(projectDir, 'assets', 'bild.png'))).equals(image)).toBe(true)
  })

  it('brings the whole project back to a version, and removes what is new only when asked', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    await writeFile(join(projectDir, 'content', 'eins.typ'), '= Eins alt\n')
    await writeFile(join(projectDir, 'content', 'zwei.typ'), '= Zwei alt\n')
    const saved = await host.takeVersion('named', 'Stand 1')
    await writeFile(join(projectDir, 'content', 'eins.typ'), '= Eins neu\n')
    await rm(join(projectDir, 'content', 'zwei.typ'))
    await writeFile(join(projectDir, 'content', 'drei.typ'), '= Drei neu\n')
    const files = await host.versionFiles(saved!.id)
    expect(files.newSince).toBe(1)

    const kept = await host.restoreAllFromVersion(saved!.id, false)
    expect(kept).toMatchObject({ restored: 2, removed: 0 })
    expect(await readFile(join(projectDir, 'content', 'eins.typ'), 'utf8')).toBe('= Eins alt\n')
    expect(await readFile(join(projectDir, 'content', 'zwei.typ'), 'utf8')).toBe('= Zwei alt\n')
    // Nothing was removed: the sheet that is new since is still there.
    expect(await readFile(join(projectDir, 'content', 'drei.typ'), 'utf8')).toBe('= Drei neu\n')
    expect(trashed).toEqual([])

    const exact = await host.restoreAllFromVersion(saved!.id, true)
    expect(exact).toMatchObject({ restored: 0, removed: 1 })
    expect(trashed).toEqual([join(projectDir, 'content', 'drei.typ')])
    // The state before the first restore is a version, so it can be undone.
    expect((await host.versions()).versions.some((v) => v.kind === 'restore')).toBe(true)
  })

  it('says how far a restore of the whole project came when it stops at a file it cannot write', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    const content = join(projectDir, 'content')
    await mkdir(join(content, 'm'))
    await writeFile(join(content, 'a.typ'), '= A alt\n')
    await writeFile(join(content, 'm', 'x.typ'), '= X alt\n')
    await writeFile(join(content, 'z.typ'), '= Z alt\n')
    const saved = await host.takeVersion('named', 'Stand 1')
    await writeFile(join(content, 'a.typ'), '= A neu\n')
    await writeFile(join(content, 'z.typ'), '= Z neu\n')
    // Where the folder was there is a file now: the sheet in it cannot be written back.
    await rm(join(content, 'm'), { recursive: true })
    await writeFile(join(content, 'm'), 'kein Ordner')
    events.length = 0

    const stopped = await host.restoreAllFromVersion(saved!.id, true)
    expect(stopped).toMatchObject({ restored: 1, removed: 0, notRestored: 2, notRemoved: 1 })
    expect(stopped.reason).toMatch(/ENOTDIR|EEXIST|ENOENT/)
    // What was done is done, what was not is as it was, and the page hears of the change.
    expect(await readFile(join(content, 'a.typ'), 'utf8')).toBe('= A alt\n')
    expect(await readFile(join(content, 'z.typ'), 'utf8')).toBe('= Z neu\n')
    expect(await readFile(join(content, 'm'), 'utf8')).toBe('kein Ordner')
    expect(trashed).toEqual([])
    // The state before is a version, and the files now tell what is still to bring back.
    expect((await host.versions()).versions.some((v) => v.kind === 'restore')).toBe(true)
    expect((await host.versionFiles(saved!.id)).files.map((file) => file.path)).toEqual([
      'content/m/x.typ',
      'content/z.typ',
    ])

    // With the file out of the way the rest comes back.
    await rm(join(content, 'm'))
    const done = await host.restoreAllFromVersion(saved!.id, true)
    expect(done).toMatchObject({
      restored: 2,
      removed: 0,
      notRestored: 0,
      notRemoved: 0,
      reason: null,
    })
    expect(await readFile(join(content, 'm', 'x.typ'), 'utf8')).toBe('= X alt\n')
    expect(await readFile(join(content, 'z.typ'), 'utf8')).toBe('= Z alt\n')
  })

  it('says which new files are still there when the trash fails after everything was brought back', async () => {
    const host = makeHost({
      trashItem: (path) =>
        path.endsWith('zwei-neu.typ')
          ? Promise.reject(
              Object.assign(new Error(`EPERM: operation not permitted, trash '${path}'`), {
                code: 'EPERM',
              }),
            )
          : Promise.resolve(void trashed.push(path)),
    })
    await host.pickAndOpen('x')
    const content = join(projectDir, 'content')
    await writeFile(join(content, 'a.typ'), '= A alt\n')
    const saved = await host.takeVersion('named', 'Stand 1')
    await writeFile(join(content, 'a.typ'), '= A neu\n')
    await writeFile(join(content, 'eins-neu.typ'), '= Eins\n')
    await writeFile(join(content, 'zwei-neu.typ'), '= Zwei\n')
    await writeFile(join(content, 'zzz-neu.typ'), '= Drei\n')
    const stopped = await host.restoreAllFromVersion(saved!.id, true)
    expect(stopped).toMatchObject({ restored: 1, removed: 1, notRestored: 0, notRemoved: 2 })
    // The reason, not the system's message with the path.
    expect(stopped.reason).toBe('EPERM')
    expect(await readFile(join(content, 'a.typ'), 'utf8')).toBe('= A alt\n')
    expect(trashed).toEqual([join(content, 'eins-neu.typ')])
    expect(await readFile(join(content, 'zwei-neu.typ'), 'utf8')).toBe('= Zwei\n')
  })

  it.skipIf(noPermissions)(
    'goes on taking versions of a project with a folder it cannot read, and brings nothing back on a guess',
    async () => {
      const host = makeHost()
      await host.pickAndOpen('x')
      const content = join(projectDir, 'content')
      await mkdir(join(content, 'm'))
      await writeFile(join(content, 'm', 'x.typ'), '= X alt\n')
      const saved = await host.takeVersion('named', 'Stand 1')
      await writeFile(join(content, 'm', 'x.typ'), '= X neu\n')
      await writeFile(join(content, 'a.typ'), '= A neu\n')
      await chmod(join(content, 'm'), 0o000)
      let named: Awaited<ReturnType<typeof host.nameVersion>>
      try {
        // The version has what can be read, and the folder as the version before had it.
        named = await host.nameVersion('Abgabe')
        expect(named).toMatchObject({ kind: 'named' })
        // What differs is told of the rest, with the folder named, and the whole project is not
        // brought back on a guess.
        // (The sheet beside the folder is new since that version; the one in it is not listed.)
        expect(await host.versionFiles(saved!.id)).toEqual({
          files: [],
          newSince: 1,
          unread: ['content/m'],
        })
        await expect(host.restoreAllFromVersion(saved!.id, true)).rejects.toMatchObject({
          code: 'io',
          message: expect.stringContaining('EACCES'),
        })
      } finally {
        await chmod(join(content, 'm'), 0o755)
      }
      expect((await host.versions()).versions).toHaveLength(2)
      const inVersion = async (id: string, path: string): Promise<string | null> =>
        (await host.compareVersion(id, path)).version
      expect(await inVersion(named!.id, 'content/a.typ')).toBe('= A neu\n')
      expect(await inVersion(named!.id, 'content/m/x.typ')).toBe('= X alt\n')
      expect(await readFile(join(content, 'm', 'x.typ'), 'utf8')).toBe('= X neu\n')
      expect(await readFile(join(content, 'a.typ'), 'utf8')).toBe('= A neu\n')
      expect(trashed).toEqual([])
      // Readable again, the next version has the folder as it is.
      const next = await host.takeVersion('auto')
      expect(await inVersion(next!.id, 'content/m/x.typ')).toBe('= X neu\n')
    },
  )

  it('takes no versions while they are turned off, and keeps the setting in the project file', async () => {
    const host = makeHost({ versions: true })
    await host.pickAndOpen('x')
    const snapshot = await host.setHistoryEnabled(false)
    expect(snapshot.historyEnabled).toBe(false)
    expect(await readFile(join(projectDir, 'project.toml'), 'utf8')).toContain('enabled = false')
    await writeFile(join(projectDir, 'content', 'neu.typ'), '= Neu\n')
    expect(await host.takeVersion('auto')).toBeNull()
    expect(await host.takeVersion('named', 'Nein')).toBeNull()
    expect((await host.setHistoryEnabled(true)).historyEnabled).toBe(true)
    await wait(300)
    expect((await host.versions()).versions.length).toBeGreaterThan(0)
  })
})

describe('ProjectHost backup', () => {
  let folder: string
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  beforeEach(async () => {
    folder = join(base, 'Sicherung')
    await mkdir(folder)
  })

  it('is not set up until a folder is chosen, and says so', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    expect(await host.backupStatus()).toMatchObject({
      configured: false,
      folder: null,
      lastAt: null,
      running: false,
      error: null,
    })
  })

  it('makes the first backup when the folder is chosen, and reports its start and end', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    pickedBackup = folder
    expect(await host.chooseBackupFolder('Sicherung')).toEqual({ chosen: true, problem: null })
    const status = await host.backupStatus()
    expect(status).toMatchObject({ configured: true, folder, reachable: true, running: false })
    expect(status.lastFile).toMatch(
      /^Beispielprojekt \d{4}-\d{2}-\d{2} \d{2}\.\d{2} \([^()]+\)\.zip$/,
    )
    expect((await host.backups()).map((f) => f.name)).toEqual([status.lastFile])
    expect(backupEvents.map((e) => e.running)).toEqual([true, false])
    // The path of a backup is only given for one that is in the list.
    expect(await host.backupPath(status.lastFile!)).toBe(join(folder, status.lastFile!))
    await expect(host.backupPath('../../etc/passwd')).rejects.toMatchObject({ code: 'not_found' })
  })

  /**
   * A host whose backups run `then` once, right after a backup has read its settings: the writer
   * changes them while the archive is being written.
   */
  function hostChangingDuringBackup(): { host: ProjectHost; then: (work: () => void) => void } {
    let armed = false
    let action: (() => void) | null = null
    const read = settings.backupConfig.bind(settings)
    vi.spyOn(settings, 'backupConfig').mockImplementation((root) => {
      const config = read(root)
      if (armed && action) {
        armed = false
        setImmediate(action)
        action = null
      }
      return config
    })
    const host = makeHost({
      history: (root) => {
        const real = new ProjectHistory(root, { computer: { id: 'abcd', name: 'Mac' } })
        return Object.assign(Object.create(real) as ProjectHistory, {
          hold: <T>(work: () => Promise<T>): Promise<T> =>
            real.hold(() => {
              armed = true
              return work()
            }),
        })
      },
    })
    return { host, then: (work) => void (action = work) }
  }

  it('makes the first backup in a folder chosen while a backup runs, and keeps that folder', async () => {
    const { host, then } = hostChangingDuringBackup()
    await host.pickAndOpen('x')
    const other = join(base, 'Platte')
    await mkdir(other)
    const later: { chosen?: Promise<unknown> } = {}
    then(() => {
      pickedBackup = other
      later.chosen = host.chooseBackupFolder('x')
    })
    pickedBackup = folder
    await host.chooseBackupFolder('x')
    expect(await later.chosen).toEqual({ chosen: true, problem: null })
    const status = await host.backupStatus()
    expect(status.folder).toBe(other)
    expect(await readdir(folder)).toHaveLength(1)
    expect(await readdir(other)).toEqual([status.lastFile])
  })

  it('stays off when it is turned off while a backup runs', async () => {
    const { host, then } = hostChangingDuringBackup()
    await host.pickAndOpen('x')
    const later: { off?: Promise<void> } = {}
    then(() => void (later.off = host.disableBackup()))
    pickedBackup = folder
    await host.chooseBackupFolder('x')
    expect(later.off).toBeDefined()
    await later.off
    expect(await readdir(folder)).toHaveLength(1)
    expect(await host.backupStatus()).toMatchObject({ configured: false, folder: null })
  })

  it('makes a backup when asked while a check that finds nothing changed is running', async () => {
    // The check takes a moment (a larger project): long enough to ask for a backup meanwhile.
    const host = makeHost({
      history: (root) => {
        const real = new ProjectHistory(root, { computer: { id: 'abcd', name: 'Mac' } })
        return Object.assign(Object.create(real) as ProjectHistory, {
          hold: async <T>(work: () => Promise<T>): Promise<T> => {
            await wait(200)
            return real.hold(work)
          },
        })
      },
    })
    await host.pickAndOpen('x')
    pickedBackup = folder
    await host.chooseBackupFolder('x')
    const first = (await host.backupStatus()).lastAt!
    // As the timer checks: nothing changed, so nothing to make.
    const check = host.runBackup(false)
    await wait(50)
    // "Jetzt sichern" while it runs: made after it. (In the same minute it has the same name.)
    const now = host.runBackup(true)
    expect(await check).toBe('unchanged')
    expect(await now).toBe('done')
    expect((await host.backupStatus()).lastAt).toBeGreaterThan(first)
  })

  it('refuses a folder inside the project, and keeps no setting for it', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    pickedBackup = join(projectDir, 'content')
    expect(await host.chooseBackupFolder('x')).toEqual({ chosen: false, problem: 'inside' })
    expect((await host.backupStatus()).configured).toBe(false)
    pickedBackup = null
    expect(await host.chooseBackupFolder('x')).toEqual({ chosen: false, problem: null })
  })

  it('remembers the folder for the project, and stops when it is turned off', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    pickedBackup = folder
    await host.chooseBackupFolder('x')
    await host.close()
    const again = makeHost()
    await again.pickAndOpen('x')
    expect((await again.backupStatus()).folder).toBe(folder)
    await again.disableBackup()
    expect(await again.backupStatus()).toMatchObject({ configured: false, folder: null })
    expect(await again.backups()).toEqual([])
  })

  it('backs up when something changed, from the timer and when the project closes', async () => {
    const host = makeHost({ backups: true })
    await host.pickAndOpen('x')
    pickedBackup = folder
    await host.chooseBackupFolder('x')
    expect((await host.backups()).length).toBe(1)
    // Unchanged: the timer makes nothing, even though it runs.
    await wait(300)
    expect((await host.backups()).length).toBe(1)
    // Closing backs up a change at once, without waiting for the hour.
    await writeFile(join(projectDir, 'content', 'neu.typ'), '= Neu\n')
    await host.close()
    const again = makeHost()
    await again.pickAndOpen('x')
    expect((await again.backups()).length).toBeGreaterThanOrEqual(1)
    expect((await again.backupStatus()).lastAt).not.toBeNull()
  })

  it('stops a backup that is still running when the project closes, and leaves nothing half-written', async () => {
    const host = makeHost({ backupCloseMs: 0 })
    await host.pickAndOpen('x')
    pickedBackup = folder
    await host.chooseBackupFolder('x')
    const made = await readdir(folder)
    expect(made).toHaveLength(1)
    // Enough to copy that the backup is at work when the project closes.
    await mkdir(join(projectDir, 'assets'), { recursive: true })
    for (let i = 0; i < 40; i += 1)
      await writeFile(join(projectDir, 'assets', `bild-${i}.png`), Buffer.alloc(400_000, i))
    const running = host.runBackup(true)
    await host.close()
    expect(await running).toBe('unreachable')
    // Its hidden file is gone, and the backup made before is all there is.
    expect(await readdir(folder)).toEqual(made)
  })

  it('starts no backup once the project is closing, and makes the one at closing', async () => {
    await settings.setBackupConfig(projectDir, {
      folder,
      lastAt: null,
      lastFingerprint: null,
      lastFile: null,
    })
    // The last version takes a moment, and a backup longer (a larger project): the first check,
    // 10 ms after opening, comes while the project is closing, and its backup would outlast it.
    const host = makeHost({
      backups: true,
      versions: true,
      history: (root) => {
        const real = new ProjectHistory(root, { computer: { id: 'abcd', name: 'Mac' } })
        return Object.assign(Object.create(real) as ProjectHistory, {
          snapshot: async (kind: never, name?: string | null) => {
            await wait(300)
            return real.snapshot(kind, name ?? null)
          },
          hold: async <T>(work: () => Promise<T>): Promise<T> => {
            await wait(400)
            return real.hold(work)
          },
        })
      },
    })
    await host.pickAndOpen('x')
    await host.close()
    // The backup at closing is there when the closing is done, whole, and nothing follows it.
    const made = await readdir(folder)
    expect(made.filter((name) => name.endsWith('.zip'))).toHaveLength(1)
    expect(made.filter((name) => name.endsWith('.tmp'))).toEqual([])
    await wait(500)
    expect(await readdir(folder)).toEqual(made)
  })

  it('reports a folder that is not there (a drive that is unplugged) without failing', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    pickedBackup = folder
    await host.chooseBackupFolder('x')
    await rm(folder, { recursive: true })
    expect(await host.runBackup(true)).toBe('unreachable')
    expect(await host.backupStatus()).toMatchObject({
      configured: true,
      reachable: false,
      error: 'unreachable',
    })
  })

  it.skipIf(noPermissions)(
    'makes no backup while a folder of the project cannot be read, and names it in its status',
    async () => {
      const host = makeHost({ backups: true })
      await host.pickAndOpen('x')
      pickedBackup = folder
      await host.chooseBackupFolder('x')
      const made = await readdir(folder)
      expect(made).toHaveLength(1)
      const locked = join(projectDir, 'content')
      await chmod(locked, 0o000)
      try {
        expect(await host.runBackup(true)).toBe('unreadable')
        expect(await host.backupStatus()).toMatchObject({
          reachable: true,
          running: false,
          error: 'unreadable',
          errorPath: 'content',
        })
        // The backup that is due by the timer finds the same, and its status says so.
        await settings.setBackupConfig(projectDir, {
          ...settings.backupConfig(projectDir)!,
          lastAt: 0,
        })
        backupEvents.length = 0
        await wait(400)
        expect(
          backupEvents.filter((e) => !e.running).map((e) => [e.error, e.errorPath]),
        ).toContainEqual(['unreadable', 'content'])
      } finally {
        await chmod(locked, 0o755)
      }
      // No archive without the folder was written, and none is left half-written. (The check that
      // is due meanwhile may be trying the folder with a file of its own at this moment.)
      const trial = /^\.ezetta-\d+-\d+\.tmp$/
      expect((await readdir(folder)).filter((name) => !trial.test(name))).toEqual(made)
      expect(await host.runBackup(true)).toBe('done')
      expect(await host.backupStatus()).toMatchObject({ error: null, errorPath: null })
    },
  )

  it('restores a backup into a new folder and opens it, without touching the project it came from', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    pickedBackup = folder
    await host.chooseBackupFolder('x')
    const [file] = await host.backups()
    const parent = join(base, 'Neuer Rechner')
    await mkdir(parent)
    pickedRestoreTo = parent
    const snapshot = await host.restoreBackupByName(file!.name, 'Wohin?')
    expect(snapshot?.title).toBe('Beispielprojekt')
    // The folder has the name the project had, and is the open project now.
    expect(host.root).toBe(join(parent, 'copy'))
    expect(await readFile(join(parent, 'copy', 'project.toml'), 'utf8')).toContain(
      'Beispielprojekt',
    )
    expect((await readdir(parent)).filter((n) => n.startsWith('.'))).toEqual([]) // no temporary folder left
    // The original is as it was.
    expect(await readFile(join(projectDir, 'project.toml'), 'utf8')).toContain('Beispielprojekt')

    // A second restore does not overwrite the first: the folder is numbered.
    const again = await host.restoreFromZip(join(folder, file!.name), parent)
    expect(again.title).toBe('Beispielprojekt')
    expect(host.root).toBe(join(parent, 'copy (2)'))
    // Cancelled: nothing happens (the open project is now the restored one, which has no backups of its own).
    pickedRestoreTo = null
    await expect(host.restoreBackupByName(file!.name, 'Wohin?')).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  it('restores a backup file that is picked, with no project open', async () => {
    const host = makeHost()
    await host.pickAndOpen('x')
    pickedBackup = folder
    await host.chooseBackupFolder('x')
    const [file] = await host.backups()
    await host.close()
    const fresh = makeHost()
    const parent = join(base, 'Wiederhergestellt')
    await mkdir(parent)
    pickedZip = join(folder, file!.name)
    pickedRestoreTo = parent
    const snapshot = await fresh.restoreBackupFromFile('Datei', 'Zip', 'Wohin?')
    expect(snapshot?.title).toBe('Beispielprojekt')
    pickedZip = null
    expect(await fresh.restoreBackupFromFile('Datei', 'Zip', 'Wohin?')).toBeNull()
  })

  it('restores a backup packed again with something beside the project, and brings back the project only', async () => {
    const host = makeHost()
    const parent = join(base, 'Ziel')
    await mkdir(parent)
    const { writeZip } = await import('./zip')
    const note = join(base, 'notiz.txt')
    await writeFile(note, 'Sicherung vom Dezember')
    const files = async (dir: string, inside: string): Promise<string[]> =>
      (await readdir(join(dir, inside), { withFileTypes: true, recursive: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    // As a Mac's Finder packs a folder: what it adds beside it, and a note someone put in.
    const zip = join(base, 'neu gepackt.zip')
    await writeZip(zip, [
      ...(await files(base, 'copy')).map((path) => ({
        name: path.split(sep).join('/'),
        path: join(base, path),
        mtime: 0,
      })),
      { name: '__MACOSX/copy/._project.toml', path: note, mtime: 0 },
      { name: 'LIESMICH.txt', path: note, mtime: 0 },
    ])
    const snapshot = await host.restoreFromZip(zip, parent)
    expect(snapshot.title).toBe('Beispielprojekt')
    expect(await readdir(parent)).toEqual(['copy'])
    expect(await readdir(join(parent, 'copy'))).not.toContain('LIESMICH.txt')
    expect(await readdir(join(parent, 'copy'))).not.toContain('__MACOSX')
  })

  it('refuses a zip that is no project or that is hostile, and leaves nothing behind', async () => {
    const host = makeHost()
    const parent = join(base, 'Ziel')
    await mkdir(parent)
    const { writeZip } = await import('./zip')
    const note = join(base, 'notiz.txt')
    await writeFile(note, 'x')
    const noProject = join(base, 'kein-projekt.zip')
    await writeZip(noProject, [{ name: 'Ordner/notiz.txt', path: note, mtime: 0 }])
    await expect(host.restoreFromZip(noProject, parent)).rejects.toMatchObject({
      code: 'not_a_project',
    })
    const evil = join(base, 'boese.zip')
    await writeZip(evil, [{ name: '../boese.txt', path: note, mtime: 0 }])
    await expect(host.restoreFromZip(evil, parent)).rejects.toMatchObject({ code: 'not_a_backup' })
    expect(await readdir(parent)).toEqual([])
    expect(await readdir(base)).not.toContain('boese.txt')
    await writeFile(join(base, 'text.zip'), 'kein zip')
    await expect(host.restoreFromZip(join(base, 'text.zip'), parent)).rejects.toMatchObject({
      code: 'not_a_backup',
    })
  })
})
