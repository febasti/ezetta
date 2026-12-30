import { beforeEach, describe, expect, it } from 'vitest'
import { MemoryFs } from '../testing/memoryFs'
import { MATERIAL } from './paths'
import { exportOrder, findNode } from './tree'
import type { GroupNode, SheetNode } from './tree'
import { parseManifest } from './manifest'
import type { Manifest } from './manifest'
import { ProjectSession } from './session'
import { contentHash } from './contentHash'
import { inlineSearch, SLOW } from '../search/job'
import type { SearchOptions } from '../search/search'
import type { Outcome } from './session'
import { defaultProfile } from '../export/profile'
import { parseTemplate } from '../export/template'
import { convertDocument } from '../import/convert'
import type { Attr, Citation, Inline } from '../import/tree'

const MANIFEST = `[project]
version = 1
title = "Test"
language = "de"

[order]
"" = ["einleitung", "methoden", "notizen"]
"methoden" = ["design.typ", "daten", "auswertung.typ"]

[items."methoden/design.typ"]
status = "revised"
goal = 1200

[items."notizen/ideen.typ"]
export = false
`

function project(): MemoryFs {
  return new MemoryFs({
    'project.toml': MANIFEST,
    'library.bib': '',
    'content/einleitung/einleitung.typ': '= Einleitung\n\nEin kurzer Text.',
    'content/methoden/design.typ': 'Design der Studie hier.',
    'content/methoden/auswertung.typ': 'Auswertung.',
    'content/methoden/daten/interviews.typ': 'Interviews mit zwölf Personen.',
    'content/methoden/daten/dokumente.typ': 'Dokumente.',
    'content/notizen/ideen.typ': 'Idee eins.',
  })
}

async function open(fs: MemoryFs): Promise<ProjectSession> {
  const result = await ProjectSession.open(fs)
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}

/** The project file as it stands on the disk. */
function writtenManifest(fs: MemoryFs): Manifest {
  const read = parseManifest(fs.files.get('project.toml')!)
  if (!read.ok) throw new Error(JSON.stringify(read.error))
  return read.value.manifest
}

function expectOk<T>(result: Outcome<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`)
  return result.value
}

/** A bare template for the export tests. */
const TEMPLATE = (() => {
  const parsed = parseTemplate('[template]\nid = "monographie"')
  if (!parsed.ok) throw new Error(parsed.message)
  return { info: parsed.value, files: [{ path: 'lib.typ', content: '// lib' }] }
})()
const exportFiles = async (session: ProjectSession, write = true) =>
  expectOk(await session.prepareExport(defaultProfile('apa-7'), TEMPLATE, '// prelude', { write }))

const sheetPaths = (group: GroupNode): string[] =>
  group.children.flatMap((c) =>
    c.kind === 'group' ? sheetPaths(c) : c.kind === 'sheet' ? [c.path] : [],
  )

describe('open and create', () => {
  it('opens a project, with word counts and settings', async () => {
    const snap = (await open(project())).snapshot()
    expect(snap.title).toBe('Test')
    expect(snap.totalSheets).toBe(6)
    // The scrapsheet's two words are not the document's.
    expect(snap.totalWords).toBe(14)
    expect(findNode(snap.tree, 'methoden/design.typ')).toMatchObject({
      status: 'revised',
      goal: 1200,
      words: 4,
    })
    expect(findNode(snap.tree, 'notizen/ideen.typ')).toMatchObject({ export: false })
  })

  it('reports a folder without project.toml and a broken manifest without touching it', async () => {
    expect(await ProjectSession.open(new MemoryFs())).toMatchObject({
      ok: false,
      error: { code: 'not_a_project' },
    })
    const fs = new MemoryFs({ 'project.toml': '[project\n' })
    expect(await ProjectSession.open(fs)).toMatchObject({
      ok: false,
      error: { code: 'manifest_invalid' },
    })
    expect(fs.files.get('project.toml')).toBe('[project\n')
    expect(fs.writes).toBe(0)
  })

  it('creates the skeleton of a new project and refuses an existing one', async () => {
    const fs = new MemoryFs()
    const session = expectOk(await ProjectSession.create(fs, 'Neu', 'de'))
    // Its literature file is CSL data, a list without works, and the project file names it.
    expect([...fs.files.keys()].sort()).toEqual(['dictionary.txt', 'library.json', 'project.toml'])
    expect(fs.files.get('library.json')).toBe('[]\n')
    expect(fs.files.get('project.toml')).toContain('bibliography = "library.json"')
    expect(session.snapshot().bibliographyFiles).toEqual([
      { path: 'library.json', works: 0, shadowed: 0, missing: false },
    ])
    expect(session.library()).toEqual({ entries: [], problems: [] })
    expect(fs.dirs.has('content') && fs.dirs.has('assets')).toBe(true)
    expect(session.snapshot().tree.children).toEqual([])
    expect(await ProjectSession.create(fs, 'Nochmal')).toMatchObject({
      ok: false,
      error: { code: 'already_a_project' },
    })
  })
})

describe('reading and writing sheets', () => {
  it('reads and writes atomically, and updates word counts', async () => {
    const fs = project()
    const session = await open(fs)
    expect(expectOk(await session.readSheet('methoden/design.typ'))).toBe('Design der Studie hier.')
    const stats = expectOk(
      await session.writeSheet('methoden/design.typ', 'Neu geschrieben, jetzt fünf Wörter.'),
    )
    expect(stats.words).toBe(5)
    expect(fs.files.get('content/methoden/design.typ')).toBe('Neu geschrieben, jetzt fünf Wörter.')
    expect(findNode(session.snapshot().tree, 'methoden/design.typ')).toMatchObject({ words: 5 })
  })

  it('does not take the conflict copy of a sheet for a sheet', async () => {
    const fs = project()
    fs.files.set(
      'content/methoden/design.sync-conflict-20261128-130501-ABCDEFG.typ',
      'Design vom anderen Computer.',
    )
    const session = await open(fs)
    const before = session.snapshot().totalSheets
    expect(JSON.stringify(session.snapshot().tree)).not.toContain('sync-conflict')
    // It is not added to the order either, and stays on disk as it is.
    expect(fs.files.get('project.toml')).not.toContain('sync-conflict')
    fs.files.delete('content/methoden/design.sync-conflict-20261128-130501-ABCDEFG.typ')
    expect((await session.refresh(['content/methoden'])).snapshot.totalSheets).toBe(before)
  })

  it('reads several sheets in the order asked, leaving out invalid and missing ones', async () => {
    const session = await open(project())
    const result = expectOk(
      await session.readSheets([
        'methoden/design.typ',
        '../project.toml',
        'methoden',
        'nope.typ',
        'einleitung/einleitung.typ',
      ]),
    )
    expect(result.map((r) => r.path)).toEqual(['methoden/design.typ', 'einleitung/einleitung.typ'])
    expect(result[0]?.content).toBe('Design der Studie hier.')
  })

  it('refuses paths that escape or are not sheets', async () => {
    const session = await open(project())
    for (const path of [
      '../project.toml',
      '/etc/passwd',
      'methoden/../../x.typ',
      'methoden',
      'methoden/nope.typ',
      '',
      'a\\b.typ',
    ]) {
      expect(await session.readSheet(path), path).toMatchObject({ ok: false })
      expect(await session.writeSheet(path, 'x'), path).toMatchObject({ ok: false })
    }
  })

  it('refuses to write over a file that changed on disk since its text was read', async () => {
    const fs = project()
    const session = await open(fs)
    const read = expectOk(await session.readSheet('methoden/design.typ'))
    fs.put('content/methoden/design.typ', 'Von einem anderen Programm.')
    expect(
      await session.writeSheet('methoden/design.typ', 'Meins.', { base: contentHash(read) }),
    ).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(fs.files.get('content/methoden/design.typ')).toBe('Von einem anderen Programm.')
    expect(fs.trashed).toEqual([])
  })

  it('writes when the file on disk is still the text it was made from, or already the same', async () => {
    const fs = project()
    const session = await open(fs)
    const read = expectOk(await session.readSheet('methoden/design.typ'))
    const first = expectOk(
      await session.writeSheet('methoden/design.typ', 'Eins.', { base: contentHash(read) }),
    )
    expect(first.kept).toBeNull()
    // The same text on disk as the save brings is no conflict, whatever the base.
    fs.put('content/methoden/design.typ', 'Zwei.')
    expectOk(
      await session.writeSheet('methoden/design.typ', 'Zwei.', { base: contentHash('Eins.') }),
    )
    expect(fs.files.get('content/methoden/design.typ')).toBe('Zwei.')
  })

  it('overwrites a changed file only after putting its text into the trash as a copy', async () => {
    const fs = project()
    const session = await open(fs)
    const read = expectOk(await session.readSheet('methoden/design.typ'))
    fs.put('content/methoden/design.typ', 'Von einem anderen Programm.')
    const { kept } = expectOk(
      await session.writeSheet('methoden/design.typ', 'Meins.', {
        base: contentHash(read),
        overwrite: true,
      }),
    )
    expect(kept).toMatchObject({ trashed: true })
    expect(kept!.name).toMatch(/^design \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}\.typ$/)
    expect(fs.files.get('content/methoden/design.typ')).toBe('Meins.')
    expect(fs.trashedText.get(`content/methoden/${kept!.name}`)).toBe('Von einem anderen Programm.')
    expect(fs.files.has(`content/methoden/${kept!.name}`)).toBe(false)
  })

  it('leaves the copy next to the sheet when the trash cannot take it', async () => {
    const fs = project()
    const session = await open(fs)
    const read = expectOk(await session.readSheet('methoden/design.typ'))
    fs.put('content/methoden/design.typ', 'Fremd.')
    fs.failTrash = () => true
    const { kept } = expectOk(
      await session.writeSheet('methoden/design.typ', 'Meins.', {
        base: contentHash(read),
        overwrite: true,
      }),
    )
    expect(kept).toMatchObject({ trashed: false })
    expect(fs.files.get(`content/methoden/${kept!.name}`)).toBe('Fremd.')
    expect(fs.files.get('content/methoden/design.typ')).toBe('Meins.')
  })

  it('says when everything asked of it so far is done, for closing after a save', async () => {
    const fs = project()
    const session = await open(fs)
    const path = 'methoden/design.typ'
    const saving = session.writeSheet(path, 'Der letzte Satz.')
    expect(fs.files.get(`content/${path}`)).toBe('Design der Studie hier.')
    await session.idle()
    expect(fs.files.get(`content/${path}`)).toBe('Der letzte Satz.')
    expect((await saving).ok).toBe(true)
    // A save that fails does not keep the session from saying so.
    fs.failWrite = () => true
    void session.writeSheet(path, 'Nicht zu schreiben.')
    await expect(session.idle()).resolves.toBeUndefined()
  })

  it('reports a failed write as an error and keeps the old file', async () => {
    const fs = project()
    const session = await open(fs)
    fs.failWrite = (p) => p.endsWith('design.typ')
    expect(await session.writeSheet('methoden/design.typ', 'x')).toMatchObject({
      ok: false,
      error: { code: 'io' },
    })
    expect(fs.files.get('content/methoden/design.typ')).toBe('Design der Studie hier.')
  })
})

describe('structure operations', () => {
  let fs: MemoryFs
  let session: ProjectSession
  beforeEach(async () => {
    fs = project()
    session = await open(fs)
  })

  it('creates a sheet and a group, appended to the folder order and saved to the manifest', async () => {
    expect(expectOk(await session.createSheet('methoden', 'Neu'))).toEqual({
      path: 'methoden/Neu.typ',
    })
    expect(expectOk(await session.createGroup('', 'Anhang'))).toEqual({ path: 'Anhang' })
    expect(fs.files.has('content/methoden/Neu.typ')).toBe(true)
    expect(fs.dirs.has('content/Anhang')).toBe(true)
    const manifest = fs.files.get('project.toml')!
    expect(manifest).toContain('"Neu.typ"')
    const methoden = findNode(session.snapshot().tree, 'methoden') as GroupNode
    expect(methoden.children.at(-1)).toMatchObject({ kind: 'sheet', name: 'Neu' })
  })

  it('creates a sheet right behind another one of its folder, else at the end', async () => {
    const names = (): string[] =>
      (findNode(session.snapshot().tree, 'methoden') as GroupNode).children.map((c) => c.name)
    const first = names()[0]!
    expectOk(await session.createSheet('methoden', 'Danach', `methoden/${first}.typ`))
    expect(names().slice(0, 2)).toEqual([first, 'Danach'])
    // An item of another folder, or one that is not there, says nothing about the place.
    expectOk(await session.createSheet('methoden', 'Fremd', 'einleitung/einleitung.typ'))
    expect(names().at(-1)).toBe('Fremd')
    expectOk(await session.createSheet('methoden', 'Ohne', 'methoden/gibt-es-nicht.typ'))
    expect(names().at(-1)).toBe('Ohne')
  })

  it('rejects bad and clashing names without changing anything', async () => {
    const before = fs.files.get('project.toml')
    for (const name of ['', '  ', 'a/b', 'a:b', '.hidden', 'x'.repeat(200)]) {
      expect(await session.createSheet('methoden', name), name).toMatchObject({
        ok: false,
        error: { code: 'invalid_name' },
      })
    }
    expect(await session.createSheet('methoden', 'DESIGN')).toMatchObject({
      ok: false,
      error: { code: 'exists' },
    })
    expect(await session.createGroup('methoden', 'design')).toMatchObject({
      ok: false,
      error: { code: 'exists' },
    })
    expect(await session.createSheet('nope', 'x')).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    })
    expect(await session.createSheet('../x', 'x')).toMatchObject({
      ok: false,
      error: { code: 'invalid_path' },
    })
    expect(fs.files.get('project.toml')).toBe(before)
  })

  it('renames a sheet, keeping settings, position, and the file content', async () => {
    expect(expectOk(await session.rename('methoden/design.typ', 'Entwurf'))).toEqual({
      path: 'methoden/Entwurf.typ',
    })
    expect(fs.files.has('content/methoden/design.typ')).toBe(false)
    expect(fs.files.get('content/methoden/Entwurf.typ')).toBe('Design der Studie hier.')
    const methoden = findNode(session.snapshot().tree, 'methoden') as GroupNode
    expect(methoden.children[0]).toMatchObject({
      name: 'Entwurf',
      status: 'revised',
      goal: 1200,
      words: 4,
    })
  })

  it('renames a group and everything inside follows', async () => {
    expectOk(await session.rename('methoden', 'Verfahren'))
    const snap = session.snapshot()
    expect(sheetPaths(snap.tree)).toContain('Verfahren/daten/interviews.typ')
    expect(findNode(snap.tree, 'Verfahren/design.typ')).toMatchObject({ status: 'revised' })
    expect(snap.warnings.filter((w) => w.kind === 'missing')).toEqual([])
    expect(fs.files.get('project.toml')).not.toContain('methoden')
  })

  it('allows a case-only rename', async () => {
    expectOk(await session.rename('methoden/auswertung.typ', 'Auswertung'))
    expect(fs.files.has('content/methoden/Auswertung.typ')).toBe(true)
  })

  it('moves a sheet into another group at a position', async () => {
    expectOk(await session.move('methoden/design.typ', 'einleitung', 0))
    const einleitung = findNode(session.snapshot().tree, 'einleitung') as GroupNode
    expect(einleitung.children.map((c) => c.name)).toEqual(['design', 'einleitung'])
    expect(einleitung.children[0]).toMatchObject({ status: 'revised' })
    expect(fs.files.has('content/einleitung/design.typ')).toBe(true)
  })

  it('reorders without touching files', async () => {
    const writes = fs.writes
    expectOk(await session.move('methoden/auswertung.typ', 'methoden', 0))
    expect(
      (findNode(session.snapshot().tree, 'methoden') as GroupNode).children.map((c) => c.name),
    ).toEqual(['auswertung', 'design', 'daten'])
    expect(fs.writes).toBe(writes + 1) // the manifest only
  })

  it('keeps what the list shows of a sheet that is only reordered', async () => {
    const before = findNode(session.snapshot().tree, 'methoden/design.typ') as SheetNode
    expect(before.preview.length).toBeGreaterThan(0)
    expectOk(await session.move('methoden/design.typ', 'methoden', 2))
    const after = findNode(session.snapshot().tree, 'methoden/design.typ') as SheetNode
    expect(after.preview).toEqual(before.preview)
    expect(after.words).toBe(before.words)
  })

  it('keeps what the list shows of a sheet that moves to another group', async () => {
    const before = findNode(session.snapshot().tree, 'methoden/design.typ') as SheetNode
    expectOk(await session.move('methoden/design.typ', 'einleitung', 0))
    const after = findNode(session.snapshot().tree, 'einleitung/design.typ') as SheetNode
    expect(after.preview).toEqual(before.preview)
  })

  it('refuses to move a group into itself or onto a name clash', async () => {
    expect(await session.move('methoden', 'methoden/daten')).toMatchObject({
      ok: false,
      error: { code: 'invalid_move' },
    })
    expect(await session.move('methoden', 'methoden')).toMatchObject({
      ok: false,
      error: { code: 'invalid_move' },
    })
    fs.put('content/einleitung/design.typ', 'clash')
    await session.refresh(null)
    expect(await session.move('methoden/design.typ', 'einleitung')).toMatchObject({
      ok: false,
      error: { code: 'exists' },
    })
    expect(fs.files.get('content/methoden/design.typ')).toBe('Design der Studie hier.')
  })

  it('deletes to the trash only, and removes the entry and its settings', async () => {
    expectOk(await session.remove('methoden/design.typ'))
    expect(fs.trashed).toEqual(['content/methoden/design.typ'])
    expect(fs.files.has('content/methoden/design.typ')).toBe(false)
    expect(fs.files.get('project.toml')).not.toContain('design.typ')
    expectOk(await session.remove('methoden'))
    expect(fs.trashed).toContain('content/methoden')
    expect(sheetPaths(session.snapshot().tree)).toEqual([
      'einleitung/einleitung.typ',
      'notizen/ideen.typ',
    ])
  })

  it('sets status, goal, and the export flag, and omits defaults in the file', async () => {
    expectOk(await session.setItem('einleitung/einleitung.typ', { status: 'final', goal: 500 }))
    expectOk(await session.setItem('notizen/ideen.typ', { export: undefined }))
    const manifest = fs.files.get('project.toml')!
    expect(manifest).toContain('status = "final"')
    expect(manifest).not.toContain('export = false')
    expect(findNode(session.snapshot().tree, 'notizen/ideen.typ')).toMatchObject({ export: true })
  })

  it('gives the row of all sheets a look and a name, and nothing else', async () => {
    const all = { icon: 'book', color: 'teal', label: 'Manuskript' }
    expectOk(await session.setItem('', all))
    expect(session.snapshot().tree).toMatchObject({
      name: 'Manuskript',
      icon: 'book',
      color: 'teal',
    })
    expect(session.snapshot().title).not.toBe('Manuskript')
    expect(fs.files.get('project.toml')).toMatch(
      /\[items\.""\]\s+icon = "book"\s+color = "teal"\s+label = "Manuskript"/,
    )
    // It is read again, and no entry of the tree comes of it.
    const again = await ProjectSession.open(fs)
    if (!again.ok) throw new Error('not opened')
    expect(again.value.snapshot().tree).toMatchObject({ name: 'Manuskript', icon: 'book' })
    expect(again.value.snapshot().warnings).toEqual(session.snapshot().warnings)
    // Its goal is the project's, its folder is not renamed, and no other folder has a label.
    expect((await session.setItem('', { goal: 5 })).ok).toBe(false)
    expect((await session.setItem('', { export: false })).ok).toBe(false)
    expect((await session.setItem('notizen', { label: 'x' })).ok).toBe(false)
    expectOk(await session.setItem('', { icon: undefined, color: undefined, label: undefined }))
    expect(fs.files.get('project.toml')).not.toContain('items.""')
    expect(session.snapshot().tree).toMatchObject({ name: '', icon: null, color: null })
  })

  it('sets and resets a folder icon, and a folder keeps it when it is renamed', async () => {
    expectOk(await session.setItem('notizen', { icon: 'flask' }))
    expect(fs.files.get('project.toml')).toContain('icon = "flask"')
    expect(findNode(session.snapshot().tree, 'notizen')).toMatchObject({ icon: 'flask' })
    expectOk(await session.rename('notizen', 'ideen'))
    expect(findNode(session.snapshot().tree, 'ideen')).toMatchObject({ icon: 'flask' })
    expectOk(await session.setItem('ideen', { icon: undefined }))
    expect(fs.files.get('project.toml')).not.toContain('icon')
  })

  it('a failing manifest write leaves the in-memory state unchanged', async () => {
    fs.failWrite = (p) => p === 'project.toml'
    expect(await session.setItem('einleitung/einleitung.typ', { status: 'final' })).toMatchObject({
      ok: false,
      error: { code: 'io' },
    })
    expect(findNode(session.snapshot().tree, 'einleitung/einleitung.typ')).toMatchObject({
      status: 'draft',
    })
  })

  it('takes a group named like something every object has, and finds it again', async () => {
    const odd = ['constructor', 'toString', '__proto__']
    for (const name of odd) {
      expectOk(await session.createGroup('', name))
      expectOk(await session.createSheet(name, 'Blatt'))
    }
    const names = (s: ProjectSession): string[] => s.snapshot().tree.children.map((c) => c.name)
    expect(names(session).slice(-3)).toEqual(odd)
    // The project file holds them: a second opening shows every group with its sheet, in order.
    const again = await open(fs)
    expect(names(again).slice(-3)).toEqual(odd)
    for (const name of odd)
      expect(findNode(again.snapshot().tree, `${name}/Blatt.typ`)).toMatchObject({ kind: 'sheet' })
    expectOk(await again.setItem('constructor', { icon: 'book' }))
    expectOk(await again.rename('constructor', 'Kapitel'))
    expectOk(await again.remove('toString'))
    expect(names(again).slice(-2)).toEqual(['Kapitel', '__proto__'])
    expect(findNode(again.snapshot().tree, 'Kapitel')).toMatchObject({ icon: 'book' })
  })

  it('serializes overlapping commands', async () => {
    const results = await Promise.all([
      session.createSheet('', 'A'),
      session.createSheet('', 'B'),
      session.createSheet('', 'C'),
      session.createSheet('', 'a'),
    ])
    expect(results.map((r) => r.ok)).toEqual([true, true, true, false])
    expect(
      session
        .snapshot()
        .tree.children.slice(-3)
        .map((c) => c.name),
    ).toEqual(['A', 'B', 'C'])
  })
})

describe('project title', () => {
  it('renames the project in the manifest only, never on disk', async () => {
    const fs = project()
    const session = await open(fs)
    expectOk(await session.setProjectTitle('  Neuer Titel  '))
    expect(session.snapshot().title).toBe('Neuer Titel')
    expect(fs.files.get('project.toml')).toContain('title = "Neuer Titel"')
    expect(fs.files.has('content/einleitung/einleitung.typ')).toBe(true)
  })

  it('rejects empty, overlong, and multi-line titles', async () => {
    const session = await open(project())
    for (const title of ['', '   ', 'x'.repeat(201), 'a\nb']) {
      expect(await session.setProjectTitle(title), JSON.stringify(title)).toMatchObject({
        ok: false,
        error: { code: 'invalid_name' },
      })
    }
    expect(session.snapshot().title).toBe('Test')
  })

  it('takes a line separator pasted with a title for a space', async () => {
    const session = await open(project())
    expectOk(await session.setProjectTitle('Erster Teil\u2028Zweiter Teil\u2029'))
    expect(session.snapshot().title).toBe('Erster Teil Zweiter Teil')
  })
})

describe('word goals', () => {
  it('sets and takes away the project goal in [goals]', async () => {
    const fs = project()
    const session = await open(fs)
    expect(session.snapshot().goalWords).toBeNull()
    expectOk(await session.setProjectGoal(80000))
    expect(session.snapshot().goalWords).toBe(80000)
    expect(fs.files.get('project.toml')).toMatch(/\[goals\]\s+words = 80000/)
    expectOk(await session.setProjectGoal(null))
    expect(session.snapshot().goalWords).toBeNull()
    expect(fs.files.get('project.toml')).not.toContain('[goals]')
    for (const words of [0, -5, 1.5])
      expect(await session.setProjectGoal(words)).toMatchObject({ ok: false })
  })

  it('gives a group its goal, kept in its item and shown on its node', async () => {
    const fs = project()
    const session = await open(fs)
    expectOk(await session.setItem('methoden', { goal: 5000 }))
    expect(findNode(session.snapshot().tree, 'methoden')).toMatchObject({
      kind: 'group',
      goal: 5000,
    })
    expect(fs.files.get('project.toml')).toMatch(/\[items\.methoden\]\s+goal = 5000/)
    expect(findNode((await open(fs)).snapshot().tree, 'methoden')).toMatchObject({ goal: 5000 })
    expectOk(await session.setItem('methoden', { goal: undefined }))
    expect(findNode(session.snapshot().tree, 'methoden')).toMatchObject({ goal: null })
  })
})

describe('adding images', () => {
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
  const text = (s: string): Uint8Array => Uint8Array.from([...s].map((c) => c.charCodeAt(0)))

  it('stores an image in assets/ under a safe name and returns its path', async () => {
    const fs = project()
    const session = await open(fs)
    expect(expectOk(await session.addAsset('Mein Foto (1).JPG', PNG))).toEqual({
      path: 'assets/Mein-Foto-1.png',
    })
    expect(fs.bytes.get('assets/Mein-Foto-1.png')).toEqual(PNG)
  })

  it('never overwrites: the same name gets a number', async () => {
    const fs = project()
    const session = await open(fs)
    const first = expectOk(await session.addAsset('a.png', PNG))
    const second = expectOk(await session.addAsset('A.png', Uint8Array.from([...PNG, 9])))
    expect([first.path, second.path]).toEqual(['assets/a.png', 'assets/A-2.png'])
    expect(fs.bytes.get('assets/a.png')).toEqual(PNG)
  })

  it('refuses files that are not images by their content, whatever they are called', async () => {
    const fs = project()
    const session = await open(fs)
    expect(await session.addAsset('bild.png', text('Das ist Text.'))).toMatchObject({
      ok: false,
      error: { code: 'not_an_image' },
    })
    expect(await session.addAsset('x.png', new Uint8Array())).toMatchObject({
      ok: false,
      error: { code: 'not_an_image' },
    })
    expect(fs.bytes.size).toBe(0)
  })

  it('refuses huge files, and reports a failed write', async () => {
    const fs = project()
    const session = await open(fs)
    const huge = new Uint8Array(30 * 1024 * 1024 + 1)
    huge.set(PNG)
    expect(await session.addAsset('x.png', huge)).toMatchObject({
      ok: false,
      error: { code: 'too_large' },
    })
    fs.failWrite = (p) => p.startsWith('assets/')
    const failed = await session.addAsset('x.png', PNG)
    // The page is told the reason; the system's message, which names the path, is for the log.
    expect(failed).toMatchObject({ ok: false, error: { code: 'io', message: 'EIO (write)' } })
    expect(!failed.ok && (failed.error.cause as Error).message).toContain('assets/x.png')
  })

  it('sheets report their figure counts: the figures whose caption has words', async () => {
    const fs = project()
    fs.put(
      'content/methoden/design.typ',
      '#figure(image("assets/a.png"), caption: [x])\n\n#figure(image("assets/b.png"))\n\n#image("assets/c.png")',
    )
    const session = await open(fs)
    expect(findNode(session.snapshot().tree, 'methoden/design.typ')).toMatchObject({ figures: 1 })
  })
})

describe('the bibliography', () => {
  const BIB = '@book{smith2020, author = {Smith, John}, title = {Ein Buch}, year = {2020}}'

  it('is read when the project opens, and reread when its file changes', async () => {
    const fs = project()
    fs.files.set('library.bib', BIB)
    const session = await open(fs)
    expect(session.library().entries.map((e) => e.key)).toEqual(['smith2020'])
    const stamp = session.snapshot().bibliographyStamp
    expect(stamp).not.toBe('')

    // An unrelated change does not read it again, and a change to the file does.
    await session.refresh(['content/methoden/design.typ'])
    expect(session.snapshot().bibliographyStamp).toBe(stamp)
    fs.files.set('library.bib', `${BIB}\n@book{jones2019, title = {Zwei}}`)
    await session.refresh(['library.bib'])
    expect(session.library().entries.map((e) => e.key)).toEqual(['smith2020', 'jones2019'])
    expect(session.snapshot().bibliographyStamp).not.toBe(stamp)
  })

  it('can be a file outside the project: read where it is, never copied, handed to the export', async () => {
    const fs = project()
    fs.files.set('/home/me/zotero/library.bib', BIB)
    const session = await open(fs)
    // In the place of the project's own file: that one is taken out, the other one added.
    expectOk(await session.removeBibliography('library.bib'))
    expectOk(await session.addBibliography('/home/me/zotero/library.bib'))
    expect(session.snapshot().bibliographyFiles).toEqual([
      { path: '/home/me/zotero/library.bib', works: 1, shadowed: 0, missing: false },
    ])
    expect(session.library().entries.map((e) => e.key)).toEqual(['smith2020'])
    expect(session.externalBibliographies()).toEqual(['/home/me/zotero/library.bib'])
    // One file is written as a project always had it.
    expect(fs.files.get('project.toml')).toContain('bibliography = "/home/me/zotero/library.bib"')
    expect([...fs.files.keys()].filter((k) => k.endsWith('.bib')).sort()).toEqual([
      '/home/me/zotero/library.bib',
      'library.bib',
    ])

    // The program that writes the file changes it: the change is reported by its absolute path.
    fs.files.set('/home/me/zotero/library.bib', `${BIB}\n@book{jones2019, title = {Zwei}}`)
    await session.refresh(['/home/me/zotero/library.bib'])
    expect(session.library().entries).toHaveLength(2)

    // The compiler may only read inside the project, so the export gets a copy in _build: a clean
    // one, with the works that are cited.
    fs.files.set('content/einleitung/einleitung.typ', '= Einleitung\n\nWie @smith2020 zeigt.')
    const built = await exportFiles(session)
    expect(built.files.find((f) => f.path === '_build/main.typ')!.content).toContain(
      '#bibliography("/_build/bibliography.bib"',
    )
    expect(fs.files.get('_build/bibliography.bib')).toContain('smith2020')
    expect(fs.files.get('_build/bibliography.bib')).not.toContain('jones2019')
    // The writer's own file is not changed.
    expect(fs.files.get('/home/me/zotero/library.bib')).toContain('jones2019')
  })

  it('takes a file of CSL data as a literature file, and says what it cannot cite of it', async () => {
    const fs = project()
    fs.files.set(
      'refs/zotero.json',
      [
        '[',
        '  {"id": "arendt1960", "type": "book", "title": "Vita activa", "author": [{"family": "Arendt", "given": "Hannah"}], "issued": {"date-parts": [[1960]]}},',
        '  {"id": "http://zotero.org/users/1/items/XY", "type": "book", "title": "Ohne Schlüssel"}',
        ']',
      ].join('\n'),
    )
    fs.files.set('refs/config.json', '{"no": "list"}')
    fs.files.set(
      '/home/me/zotero/export.json',
      '[{"id": "weber1988", "type": "book", "title": "Wissenschaft als Beruf"}]',
    )
    const session = await open(fs)
    expectOk(await session.addBibliography('refs/zotero.json'))
    expectOk(await session.addBibliography('/home/me/zotero/export.json'))
    // A file that is no list of works is refused.
    expect(await session.addBibliography('refs/config.json')).toMatchObject({
      ok: false,
      error: { code: 'not_a_bibliography' },
    })
    const files = session.snapshot().bibliographyFiles
    expect(files.slice(1)).toEqual([
      { path: 'refs/zotero.json', works: 1, shadowed: 0, missing: false },
      { path: '/home/me/zotero/export.json', works: 1, shadowed: 0, missing: false },
    ])
    expect(session.externalBibliographies()).toEqual(['/home/me/zotero/export.json'])
    const arendt = session.library().entries.find((entry) => entry.key === 'arendt1960')
    expect(arendt).toMatchObject({
      type: 'book',
      year: '1960',
      title: 'Vita activa',
      authors: [{ family: 'Arendt', given: 'Hannah', literal: false }],
    })
    expect(session.library().problems).toEqual([
      {
        kind: 'bad_key',
        line: 3,
        key: 'http://zotero.org/users/1/items/XY',
        file: 'zotero.json',
      },
    ])
    // An export through Pandoc knows the works of both kinds of file, and hands them on as one
    // BibTeX file where the output keeps its citations for a later program.
    fs.files.set(
      'library.bib',
      '@book{smith2020, author = {Smith, Anna and others}, title = {Eine Studie}, year = {2020}}',
    )
    fs.files.set('content/methoden/design.typ', 'Zwei Belege @smith2020 @arendt1960.')
    await session.refresh(['library.bib', 'content/methoden/design.typ'])
    const sources = expectOk(await session.pandocSources())
    expect([...sources.works.keys()]).toEqual(expect.arrayContaining(['smith2020', 'arendt1960']))
    expect(sources.bibliography).toContain('{smith2020,')
    expect(sources.bibliography).toContain('{arendt1960,')
    // Without a citation style nothing is formatted.
    expect(sources.cited).toBeNull()
    // A project needs no BibTeX file: with the files of CSL data alone its works are all there.
    expectOk(await session.removeBibliography('library.bib'))
    expect(session.snapshot().bibliographyFiles.map((file) => file.path)).toEqual([
      'refs/zotero.json',
      '/home/me/zotero/export.json',
    ])
    expect(session.library().entries.map((entry) => entry.key)).toEqual(['arendt1960', 'weber1988'])
    // The file changes on the disk: its works are read again.
    fs.files.set('refs/zotero.json', '[{"id": "neu2026", "type": "book", "title": "Neu"}]')
    await session.refresh(['refs/zotero.json'])
    expect(session.library().entries.map((entry) => entry.key)).toContain('neu2026')
    expect(session.library().problems).toEqual([])
  })

  it('takes a file inside the project by its relative path, and refuses what is not BibTeX', async () => {
    const fs = project()
    fs.files.set('refs/mine.bib', BIB)
    fs.files.set('notes.txt', 'x')
    const session = await open(fs)
    expectOk(await session.addBibliography('refs/mine.bib'))
    expect(session.externalBibliographies()).toEqual([])
    expect(session.library().entries).toHaveLength(1)
    expect(await session.addBibliography('notes.txt')).toMatchObject({
      ok: false,
      error: { code: 'not_a_bibliography' },
    })
    expect(await session.addBibliography('missing.bib')).toMatchObject({ ok: false })
    expect(await session.addBibliography('../escape.bib')).toMatchObject({ ok: false })
    const paths = () => session.snapshot().bibliographyFiles.map((file) => file.path)
    expect(paths()).toEqual(['library.bib', 'refs/mine.bib'])
    // A file that is one of them already is not added twice.
    expectOk(await session.addBibliography('refs/mine.bib'))
    expect(paths()).toEqual(['library.bib', 'refs/mine.bib'])
  })

  it('reads several files in their order: a key two of them have is the work of the first', async () => {
    const fs = project()
    fs.files.set('library.bib', BIB)
    fs.files.set(
      'refs/more.bib',
      '@book{smith2020, author = {Other, A}, title = {Nicht dieses}, year = {1999}}\n' +
        '@book{jones2019, author = {Jones, B}, title = {Zwei}, year = {2019}}',
    )
    const session = await open(fs)
    expectOk(await session.addBibliography('refs/more.bib'))
    expect(session.snapshot().bibliographyFiles).toEqual([
      { path: 'library.bib', works: 1, shadowed: 0, missing: false },
      { path: 'refs/more.bib', works: 2, shadowed: 1, missing: false },
    ])
    const works = session.library().entries
    expect(works.map((e) => e.key)).toEqual(['smith2020', 'jones2019'])
    expect(works[0]!.year).not.toBe('1999')
    // The project file holds a list now, and reads back as one.
    expect(fs.files.get('project.toml')).toMatch(
      /bibliography = \[\s*"library\.bib",\s*"refs\/more\.bib"/,
    )
    expect((await open(fs)).snapshot().bibliographyFiles.map((f) => f.path)).toEqual([
      'library.bib',
      'refs/more.bib',
    ])

    // The compiler gets one file, each key once, from the file that comes first.
    fs.files.set(
      'content/einleitung/einleitung.typ',
      '= Einleitung\n\nWie @smith2020 und @jones2019 zeigen.',
    )
    await exportFiles(session)
    const copy = fs.files.get('_build/bibliography.bib')!
    expect(copy.match(/smith2020/g)).toHaveLength(1)
    expect(copy).toContain('jones2019')
    expect(copy).not.toContain('Nicht dieses')

    // A change to the second file is read, and a file that goes missing says so and holds nothing.
    fs.files.set('refs/more.bib', '@book{neu2024, title = {Drei}}')
    await session.refresh(['refs/more.bib'])
    expect(session.library().entries.map((e) => e.key)).toEqual(['smith2020', 'neu2024'])
    fs.files.delete('refs/more.bib')
    await session.refresh(['refs/more.bib'])
    expect(session.snapshot().bibliographyFiles[1]).toEqual({
      path: 'refs/more.bib',
      works: 0,
      shadowed: 0,
      missing: true,
    })
    expect(session.library().entries.map((e) => e.key)).toEqual(['smith2020'])

    // It is pointed to where it moved to, in its place in the order; or taken out.
    fs.files.set('refs/moved.bib', '@book{neu2024, title = {Drei}}')
    expectOk(await session.replaceBibliography('refs/more.bib', 'refs/moved.bib'))
    expect(session.snapshot().bibliographyFiles.map((f) => f.path)).toEqual([
      'library.bib',
      'refs/moved.bib',
    ])
    expect(await session.replaceBibliography('nowhere.bib', 'refs/moved.bib')).toMatchObject({
      ok: false,
    })
    expectOk(await session.removeBibliography('library.bib'))
    expectOk(await session.removeBibliography('refs/moved.bib'))
    expect(session.snapshot().bibliographyFiles).toEqual([])
    expect(session.library().entries).toEqual([])
    // No file at all is a list of none, not the default again.
    expect((await open(fs)).snapshot().bibliographyFiles).toEqual([])
    expect(await session.removeBibliography('library.bib')).toMatchObject({ ok: false })
  })

  it('puts the works of a file into its list, also those a file of the literature has too', async () => {
    const fs = project()
    // The whole library in one file, the sources once more in a second.
    fs.files.set(
      'library.bib',
      '@book{kant1781, author = {Kant, Immanuel}, title = {Kritik}, year = {1781}}\n' +
        '@book{hdt, editor = {Rosén, Haiim}, title = {Historiae}, year = {1987}}\n' +
        '@book{arendt1958, author = {Arendt, Hannah}, title = {The Human Condition}, year = {1958}}',
    )
    fs.files.set(
      'quellen.json',
      JSON.stringify([
        { id: 'hdt', type: 'book', title: 'Alt', issued: { 'date-parts': [[1900]] } },
        { id: 'protokoll', type: 'manuscript', title: 'Ratsprotokoll', archive: 'StadtAF' },
      ]),
    )
    fs.files.set('archiv.json', JSON.stringify([{ id: 'protokoll', type: 'manuscript' }]))
    const session = await open(fs)
    expectOk(await session.addBibliography('quellen.json'))
    expectOk(await session.addBibliography('archiv.json'))
    const lists = () =>
      Object.fromEntries(session.library().entries.map((entry) => [entry.key, entry.list]))
    // Before a file is in a list, all of them are the literature, and a key in two files counts.
    expect(session.snapshot().bibliographyFiles.map((f) => f.shadowed)).toEqual([0, 1, 1])
    expect(lists()).toEqual({
      kant1781: undefined,
      hdt: undefined,
      arendt1958: undefined,
      protokoll: undefined,
    })

    expectOk(await session.setBibliographyList('quellen.json', 'printed'))
    expectOk(await session.setBibliographyList('archiv.json', 'unprinted'))
    expect(lists()).toEqual({
      kant1781: undefined,
      hdt: 'printed',
      arendt1958: undefined,
      // In two lists, the upper file's.
      protokoll: 'printed',
    })
    // The data is still the upper file's.
    expect(session.library().entries.find((e) => e.key === 'hdt')!.year).toBe('1987')
    // A key in the literature and in a list is no key counted twice; one in two lists is.
    expect(
      session.snapshot().bibliographyFiles.map(({ path, shadowed, list }) => ({
        path,
        shadowed,
        list,
      })),
    ).toEqual([
      { path: 'library.bib', shadowed: 0, list: undefined },
      { path: 'quellen.json', shadowed: 0, list: 'printed' },
      { path: 'archiv.json', shadowed: 1, list: 'unprinted' },
    ])
    expect(fs.files.get('project.toml')).toContain(
      '[bibliography_lists]\n"archiv.json" = "unprinted"\n"quellen.json" = "printed"\n',
    )
    expect(
      (await open(fs)).snapshot().bibliographyFiles.map((f) => f.list ?? 'literature'),
    ).toEqual(['literature', 'printed', 'unprinted'])

    // A file put where another was takes its list; one taken out takes its list along.
    fs.files.set('quellen-neu.json', fs.files.get('quellen.json')!)
    expectOk(await session.replaceBibliography('quellen.json', 'quellen-neu.json'))
    expect(session.snapshot().bibliographyFiles[1]).toMatchObject({
      path: 'quellen-neu.json',
      list: 'printed',
    })
    expectOk(await session.removeBibliography('archiv.json'))
    expectOk(await session.addBibliography('archiv.json'))
    expect(session.snapshot().bibliographyFiles[2]!.list).toBeUndefined()
    expect(fs.files.get('project.toml')).not.toContain('archiv.json" =')

    // Back to the literature; and only a file of the project has a list.
    expectOk(await session.setBibliographyList('quellen-neu.json', null))
    expect(fs.files.get('project.toml')).not.toContain('bibliography_lists')
    expect(await session.setBibliographyList('fremd.json', 'sources')).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    })
  })

  it('changes the list of literature files from the list as it is when the change is saved', async () => {
    // Reading the project file takes a moment, as on any real disk.
    class SlowFs extends MemoryFs {
      override async readFile(path: string): Promise<string> {
        if (path === 'project.toml') await new Promise((resolve) => setTimeout(resolve, 20))
        return super.readFile(path)
      }
    }
    const fs = new SlowFs({ ...Object.fromEntries(project().files) })
    for (const name of ['a', 'b', 'c', 'z'])
      fs.files.set(`${name}.bib`, `@book{${name}, title = {${name}}}`)
    const session = await open(fs)
    const written = () => writtenManifest(fs).project.bibliography

    // Two files added at once: both stay.
    const added = await Promise.all([
      session.addBibliography('a.bib'),
      session.addBibliography('b.bib'),
    ])
    added.forEach(expectOk)
    expect(written()).toEqual(['library.bib', 'a.bib', 'b.bib'])

    // Another computer adds z.bib to the project file (a synced folder), and the writer adds c.bib
    // while the refresh is still reading it: the list keeps z.bib.
    const before = fs.files.get('project.toml')!
    fs.files.set('project.toml', before.replace('"b.bib"', '"b.bib", "z.bib"'))
    const [refreshed, adding] = await Promise.all([
      session.refresh(['project.toml']),
      session.addBibliography('c.bib'),
    ])
    void refreshed
    expectOk(adding)
    expect(written()).toEqual(['library.bib', 'a.bib', 'b.bib', 'z.bib', 'c.bib'])

    // Taking one out and pointing another elsewhere at once keeps both changes.
    const changed = await Promise.all([
      session.removeBibliography('a.bib'),
      session.replaceBibliography('b.bib', 'z.bib'),
    ])
    changed.forEach(expectOk)
    expect(written()).toEqual(['library.bib', 'z.bib', 'c.bib'])
  })

  it('is an empty library when the file is empty or missing', async () => {
    const fs = project()
    const session = await open(fs)
    expect(session.library().entries).toEqual([])
    expect(session.snapshot().bibliographyFiles).toEqual([
      { path: 'library.bib', works: 0, shadowed: 0, missing: false },
    ])
    fs.files.delete('library.bib')
    await session.refresh(['library.bib'])
    expect(session.library()).toEqual({ entries: [], problems: [] })
    // Gone is not the same as empty: the list says the file is missing.
    expect(session.snapshot().bibliographyFiles[0]!.missing).toBe(true)
  })

  it('reports what it could not read, and still loads the rest', async () => {
    const fs = project()
    fs.files.set('library.bib', `@book{a, title={x\n${BIB}`)
    const session = await open(fs)
    expect(session.library().problems.length).toBeGreaterThan(0)
  })
})

describe('the language of the text', () => {
  it('is saved, and the check follows it unless it has a language of its own', async () => {
    const fs = project()
    const session = await open(fs)
    const main = async () =>
      (await exportFiles(session, false)).files.find((f) => f.path === '_build/main.typ')!.content
    const proofing = () => session.snapshot().proofing.language
    expectOk(await session.setProofing({ language: 'de-AT' }))
    const stamp = session.snapshot().bibliographyStamp
    expect(await main()).toMatch(/lang: "de"/)

    expectOk(await session.setLanguage('en'))
    expect(session.snapshot().language).toBe('en')
    expect(fs.files.get('project.toml')).toContain('language = "en"')
    expect(await main()).toMatch(/lang: "en"/)
    // Austrian German was a variant of the German text.
    expect(proofing()).toBe('')
    // The works are read again: what they say is written in the text's language.
    expect(session.snapshot().bibliographyStamp).not.toBe(stamp)

    // A check in another language than the text's is the writer's own choice, and stays.
    expectOk(await session.setProofing({ language: 'de-CH' }))
    expectOk(await session.setLanguage('de'))
    expect(proofing()).toBe('de-CH')
  })
})

describe('quotation marks around block quotes', () => {
  it('is part of the snapshot, saved to the manifest, and given to the export', async () => {
    const fs = project()
    const session = await open(fs)
    expect(session.snapshot().quoteBlockMarks).toBe(false)
    expectOk(await session.setQuoteBlockMarks(true))
    expect(session.snapshot().quoteBlockMarks).toBe(true)
    expect(fs.files.get('project.toml')).toContain('block_marks = true')
    const main = (built: Awaited<ReturnType<typeof exportFiles>>) =>
      built.files.find((f) => f.path === '_build/main.typ')!.content
    expect(main(await exportFiles(session, false))).toContain('#set quote(quotes: true)')
    expectOk(await session.setQuoteBlockMarks(false))
    expect(fs.files.get('project.toml')).not.toContain('quotes')
    expect(main(await exportFiles(session, false))).not.toContain('#set quote')
  })
})

describe('footnote numbering setting', () => {
  it('is part of the snapshot and saved to the manifest', async () => {
    const fs = project()
    const session = await open(fs)
    expect(session.snapshot().footnoteRestart).toBe('continuous')
    expectOk(await session.setFootnoteRestart('chapter'))
    expect(session.snapshot().footnoteRestart).toBe('chapter')
    expect(fs.files.get('project.toml')).toContain('restart = "chapter"')
    expectOk(await session.setFootnoteRestart('continuous'))
    expect(fs.files.get('project.toml')).not.toContain('footnotes')
  })

  it('sheets report their footnote counts', async () => {
    const fs = project()
    fs.put('content/methoden/design.typ', 'A#footnote[x] B#footnote[y]\n\n= H\n\nC#footnote[z]')
    const session = await open(fs)
    expect(findNode(session.snapshot().tree, 'methoden/design.typ')).toMatchObject({
      footnotes: 3,
      footnotesAfterChapter: 1,
    })
  })
})

describe('external changes', () => {
  it('appends new files and keeps vanished ones as missing, never dropping entries', async () => {
    const fs = project()
    const session = await open(fs)
    fs.put('content/methoden/neu.typ', 'Neu von außen.')
    await fs.trash('content/methoden/design.typ')
    const { snapshot } = await session.refresh(null)
    const methoden = findNode(snapshot.tree, 'methoden') as GroupNode
    expect(methoden.children.map((c) => [c.kind, c.name])).toEqual([
      ['missing', 'design'],
      ['group', 'daten'],
      ['sheet', 'auswertung'],
      ['sheet', 'neu'],
    ])
    expect(snapshot.warnings).toContainEqual({ kind: 'missing', path: 'methoden/design.typ' })
    expect(snapshot.warnings).toContainEqual({ kind: 'unlisted', path: 'methoden/neu.typ' })
    // The manifest was not rewritten by reconciling.
    expect(fs.files.get('project.toml')).toBe(MANIFEST)
  })

  it('reports sheets that changed on disk behind the app, but not its own writes', async () => {
    const fs = project()
    const session = await open(fs)
    await session.writeSheet('methoden/design.typ', 'Eigene Änderung.')
    expect((await session.refresh(['content/methoden/design.typ'])).externallyChanged).toEqual([])
    fs.put('content/methoden/design.typ', 'Fremde Änderung.')
    const result = await session.refresh(['content/methoden/design.typ'])
    expect(result.externallyChanged).toEqual(['methoden/design.typ'])
    expect(findNode(result.snapshot.tree, 'methoden/design.typ')).toMatchObject({ words: 2 })
  })

  it('treats an external rename as a missing entry plus a new file, and relink repairs it', async () => {
    const fs = project()
    const session = await open(fs)
    await fs.rename('content/methoden/design.typ', 'content/methoden/entwurf.typ')
    const { snapshot } = await session.refresh(null)
    expect(snapshot.warnings).toContainEqual({ kind: 'missing', path: 'methoden/design.typ' })
    expect(snapshot.warnings).toContainEqual({ kind: 'unlisted', path: 'methoden/entwurf.typ' })
    expectOk(await session.relink('methoden/design.typ', 'methoden/entwurf.typ'))
    const after = session.snapshot()
    expect(after.warnings.filter((w) => w.kind === 'missing')).toEqual([])
    const methoden = findNode(after.tree, 'methoden') as GroupNode
    expect(methoden.children[0]).toMatchObject({ name: 'entwurf', status: 'revised', goal: 1200 })
  })

  it('keeps the order of a group whose folder is away for a while', async () => {
    const fs = project()
    fs.put(
      'project.toml',
      MANIFEST.replace(
        '\n[items."methoden/design.typ"]',
        '"methoden/daten" = ["interviews.typ", "dokumente.typ"]\n\n[items."methoden/design.typ"]',
      ),
    )
    const session = await open(fs)
    // The folder is not there (a synced folder that is not complete yet, a folder moved by accident).
    await fs.rename('content/methoden', 'elsewhere')
    await session.refresh(null)
    expect(findNode(session.snapshot().tree, 'methoden')).toMatchObject({ kind: 'missing' })
    // Something else in the project changes, and the project file is written.
    expectOk(await session.setItem('einleitung/einleitung.typ', { status: 'final' }))
    const written = writtenManifest(fs)
    expect(written.order['methoden']).toEqual(['design.typ', 'daten', 'auswertung.typ'])
    expect(written.order['methoden/daten']).toEqual(['interviews.typ', 'dokumente.typ'])
    // The folder is back, and its sheets stand as they stood.
    await fs.rename('elsewhere', 'content/methoden')
    const { snapshot } = await session.refresh(null)
    const paths = (path: string): string[] =>
      (findNode(snapshot.tree, path) as GroupNode).children.map((child) => child.path)
    expect(paths('methoden')).toEqual([
      'methoden/design.typ',
      'methoden/daten',
      'methoden/auswertung.typ',
    ])
    expect(paths('methoden/daten')).toEqual([
      'methoden/daten/interviews.typ',
      'methoden/daten/dokumente.typ',
    ])
    expect(findNode(snapshot.tree, 'methoden/design.typ')).toMatchObject({ status: 'revised' })
  })

  it('relinks a group that was renamed outside the app with the order of its sheets', async () => {
    const fs = project()
    const session = await open(fs)
    await fs.rename('content/methoden', 'content/methodik')
    await session.refresh(null)
    // A change in between writes the project file with the new folder in it.
    expectOk(await session.setItem('einleitung/einleitung.typ', { status: 'final' }))
    expectOk(await session.relink('methoden', 'methodik'))
    const after = session.snapshot()
    expect(after.warnings.filter((w) => w.kind === 'missing')).toEqual([])
    expect(after.tree.children.map((child) => child.path)).toEqual([
      'einleitung',
      'methodik',
      'notizen',
    ])
    const methodik = findNode(after.tree, 'methodik') as GroupNode
    expect(methodik.children.map((child) => child.path)).toEqual([
      'methodik/design.typ',
      'methodik/daten',
      'methodik/auswertung.typ',
    ])
    expect(methodik.children[0]).toMatchObject({ status: 'revised', goal: 1200 })
    expect(fs.files.get('project.toml')).not.toContain('methoden')
  })

  it('keeps order and settings of a group whose folder was respelled outside the app', async () => {
    const fs = project()
    const session = await open(fs)
    await fs.rename('content/methoden', 'content/Methoden')
    const { snapshot } = await session.refresh(null)
    expect(snapshot.warnings.filter((w) => w.kind === 'missing')).toEqual([])
    expect(snapshot.warnings).not.toContainEqual({ kind: 'unlisted', path: 'Methoden' })
    expect(snapshot.warnings).not.toContainEqual({ kind: 'unlisted', path: 'Methoden/design.typ' })
    const group = findNode(snapshot.tree, 'Methoden') as GroupNode
    expect(group.children.map((child) => child.path)).toEqual([
      'Methoden/design.typ',
      'Methoden/daten',
      'Methoden/auswertung.typ',
    ])
    expect(group.children[0]).toMatchObject({ status: 'revised', goal: 1200 })
    // The next change writes the project file in the disk's spelling.
    expectOk(await session.setItem('Methoden/auswertung.typ', { status: 'final' }))
    const written = writtenManifest(fs)
    expect(written.order['']).toEqual(['einleitung', 'Methoden', 'notizen'])
    expect(written.order['Methoden']).toEqual(['design.typ', 'daten', 'auswertung.typ'])
    expect(Object.keys(written.items).sort()).toEqual([
      'Methoden/auswertung.typ',
      'Methoden/design.typ',
      'notizen/ideen.typ',
    ])
  })

  it('refuses the empty path for a missing entry', async () => {
    const fs = project()
    const session = await open(fs)
    const before = fs.files.get('project.toml')
    expect(await session.removeMissing('')).toMatchObject({ ok: false })
    expect(await session.relink('', 'methoden')).toMatchObject({ ok: false })
    expect(fs.files.get('project.toml')).toBe(before)
  })

  it('removes a missing entry on request', async () => {
    const fs = project()
    const session = await open(fs)
    await fs.trash('content/methoden/design.typ')
    await session.refresh(null)
    expectOk(await session.removeMissing('methoden/design.typ'))
    expect(session.snapshot().warnings.filter((w) => w.kind === 'missing')).toEqual([])
    expect(fs.files.get('project.toml')).not.toContain('design.typ')
    expect(await session.removeMissing('methoden/auswertung.typ')).toMatchObject({ ok: false })
  })

  it('refuses to write while project.toml on disk is broken, and recovers when fixed', async () => {
    const fs = project()
    const session = await open(fs)
    fs.put('project.toml', '[project\n')
    const broken = await session.refresh(['project.toml'])
    expect(broken.snapshot.warnings.some((w) => w.kind === 'manifest')).toBe(true)
    expect(await session.createSheet('', 'X')).toMatchObject({
      ok: false,
      error: { code: 'manifest_invalid' },
    })
    expect(fs.files.get('project.toml')).toBe('[project\n')
    fs.put('project.toml', MANIFEST)
    await session.refresh(['project.toml'])
    expectOk(await session.createSheet('', 'X'))
  })

  it('picks up manifest edits made outside the app', async () => {
    const fs = project()
    const session = await open(fs)
    fs.put(
      'project.toml',
      MANIFEST.replace(
        '"einleitung", "methoden", "notizen"',
        '"notizen", "methoden", "einleitung"',
      ),
    )
    const { snapshot } = await session.refresh(['project.toml'])
    expect(snapshot.tree.children.map((c) => c.name)).toEqual(['notizen', 'methoden', 'einleitung'])
  })
})

describe('export', () => {
  it('writes the main file, the template, and the preprocessed sheets in export order', async () => {
    const fs = project()
    const session = await open(fs)
    const built = await exportFiles(session)
    const main = fs.files.get(built.main)!
    expect(main).toContain('#include "content/einleitung/einleitung.typ"')
    expect(main).not.toContain('notizen')
    expect(fs.files.get('_build/content/einleitung/einleitung.typ')).toBe(
      '= Einleitung\n\nEin kurzer Text.',
    )
    expect(fs.files.get('_build/template/lib.typ')).toBe('// lib')
    expect(fs.files.get('_build/prelude.typ')).toBe('// prelude')
  })

  it('leaves out the highlighted text, with what is counted and cited in it', async () => {
    const fs = project()
    fs.files.set(
      'library.bib',
      '@book{smith2020, author = {Smith, John}, title = {S}, year = {2020}}',
    )
    const sheet = 'content/methoden/design.typ'
    const text = 'Das bleibt ::und das\nnicht @smith2020 #footnote[/* offen */ x]:: stehen.'
    fs.files.set(sheet, text)
    const session = await open(fs)
    const exported = async (marks: 'hide' | 'omit') => {
      const built = expectOk(
        await session.prepareExport({ ...defaultProfile('apa-7'), marks }, TEMPLATE, '// prelude', {
          write: false,
        }),
      )
      const file = (path: string) => built.files.find((f) => f.path === path)?.content
      return { file, counts: built.counts }
    }
    const hidden = await exported('hide')
    expect(hidden.counts.comments).toBe(1)
    expect(hidden.file('_build/main.typ')).toContain('#bibliography(')
    const { file, counts } = await exported('omit')
    const copy = file('_build/content/methoden/design.typ')!
    expect(copy.replace(/\/\*[^]*?\*\//g, '').replace(/\s+/g, ' ')).toBe('Das bleibt stehen.')
    expect(copy.split('\n')).toHaveLength(2)
    expect(counts.comments).toBe(0)
    expect(file('_build/main.typ')).not.toContain('#bibliography(')
    // The sheet itself is as it was.
    expect(fs.files.get(sheet)).toBe(text)
  })

  it('declares a bibliography only where something is cited, and writes nothing on a dry run', async () => {
    const fs = project()
    fs.files.set(
      'library.bib',
      '@book{smith2020, author = {Smith, John}, title = {S}, year = {2020}}',
    )
    const session = await open(fs)
    const without = await exportFiles(session, false)
    expect(without.files.find((f) => f.path === '_build/main.typ')!.content).not.toContain(
      '#bibliography',
    )
    expect(fs.files.has('_build/main.typ')).toBe(false)
    fs.files.set('content/methoden/design.typ', 'Wie @smith2020 zeigt.')
    const withCitation = await exportFiles(session, false)
    expect(withCitation.files.find((f) => f.path === '_build/main.typ')!.content).toContain(
      '#bibliography("/_build/bibliography.bib"',
    )
    expect(fs.files.has('_build/bibliography.bib')).toBe(false)
  })

  it('prints a citation of a work the bibliography does not have as a placeholder, and reports it', async () => {
    const fs = project()
    fs.files.set(
      'library.bib',
      '@book{smith2020, author = {Smith, John}, title = {S}, year = {2020}}',
    )
    fs.files.set(
      'content/methoden/design.typ',
      'Wie @smith2020 und @fehlt2000[S. 4] zeigen.#footnote[Auch #cite(<weg1999>).]',
    )
    const session = await open(fs)
    const built = await exportFiles(session)
    const copy = fs.files.get('_build/content/methoden/design.typ')!
    expect(copy).toContain('@smith2020')
    expect(copy).toContain('#text(fill: rgb("#c9473b"))[\\[fehlt2000?\\]]')
    expect(copy).toContain('#footnote[Auch #text(fill: rgb("#c9473b"))[\\[weg1999?\\]].]')
    expect(built.unknownCitations.map((c) => c.key)).toEqual(['fehlt2000', 'weg1999'])
  })

  it('remembers the profile in project.toml and gives it back', async () => {
    const fs = project()
    const session = await open(fs)
    expect(session.exportProfile()).toMatchObject({ template: 'monographie', marks: 'hide' })
    expectOk(
      await session.saveExportProfile({
        ...defaultProfile('chicago-notes'),
        name: 'Manuskript',
        marks: 'show',
        comments: 'footnote',
        options: { line_height: '1.5', title_place: 'head' },
      }),
    )
    expect(fs.files.get('project.toml')).toContain('[[export]]')
    const again = await open(fs)
    expect(again.exportProfile()).toEqual({
      name: 'Manuskript',
      template: 'monographie',
      citationStyle: 'chicago-notes',
      marks: 'show',
      comments: 'footnote',
      options: { line_height: '1.5', title_place: 'head' },
    })
  })
})

describe('sheets are never hidden from the tree by type', () => {
  it('shows only .typ files and ignores others', async () => {
    const fs = project()
    fs.put('content/methoden/readme.md', 'not a sheet')
    const session = await open(fs)
    expect(sheetPaths(session.snapshot().tree)).not.toContain('methoden/readme.md')
    const sheet = findNode(session.snapshot().tree, 'methoden/design.typ') as SheetNode
    expect(sheet.kind).toBe('sheet')
  })
})

describe('proofing', () => {
  it('keeps the settings in the manifest, and reports them in the snapshot', async () => {
    const fs = project()
    const session = await open(fs)
    expect(session.snapshot().proofing).toEqual({
      language: '',
      level: 'default',
      disabledRules: [],
      disabledCategories: [],
    })
    expectOk(
      await session.setProofing({
        language: 'de-AT',
        level: 'picky',
        disabledRules: ['A', 'A', 'B'],
        disabledCategories: ['style'],
      }),
    )
    expect(session.snapshot().proofing).toEqual({
      language: 'de-AT',
      level: 'picky',
      disabledRules: ['A', 'B'],
      disabledCategories: ['style'],
    })
    expect(fs.files.get('project.toml')).toContain('disabled_categories')
    expectOk(await session.setProofing({ language: null }))
    expect(session.snapshot().proofing.language).toBe('')
  })

  it('adds words to the project dictionary once, one per line', async () => {
    const fs = project()
    const session = await open(fs)
    expectOk(await session.addDictionaryWord('Habitus'))
    expectOk(await session.addDictionaryWord('Habitus'))
    expectOk(await session.addDictionaryWord('Doxa'))
    expectOk(await session.addDictionaryWord('  '))
    expect(fs.files.get('dictionary.txt')).toBe('Habitus\nDoxa\n')
    expect(await session.readDictionary()).toBe('Habitus\nDoxa\n')
  })
})

describe('sheet names', () => {
  it('gives a new sheet a generated file name, and its first lines name it in the list', async () => {
    const fs = project()
    const session = await open(fs)
    const { path } = expectOk(await session.createSheet('methoden'))
    expect(path).toMatch(/^methoden\/s-[a-z0-9]{6}\.typ$/)
    expect(fs.files.get(`content/${path}`)).toBe('')
    expectOk(await session.writeSheet(path, '= Ergebnisse\n\nDie Zahlen zeigen es.\n'))
    const node = findNode(session.snapshot().tree, path) as SheetNode
    expect(node.title).toBe('Ergebnisse')
    expect(node.preview).toEqual([
      [1, 'Ergebnisse'],
      [0, 'Die Zahlen zeigen es.'],
    ])
  })

  it('never gives two sheets the same generated name', async () => {
    const session = await open(project())
    const paths = new Set<string>()
    for (let i = 0; i < 40; i += 1) paths.add(expectOk(await session.createSheet('')).path)
    expect(paths.size).toBe(40)
  })
})

describe('the material', () => {
  let fs: MemoryFs
  let session: ProjectSession
  beforeEach(async () => {
    fs = project()
    session = await open(fs)
  })

  it('does not exist before the first folder in it, and then stands beside the document', async () => {
    expect(findNode(session.snapshot().tree, MATERIAL)).toBeNull()
    expectOk(await session.createGroup(MATERIAL, 'Recherche'))
    expectOk(await session.createGroup(MATERIAL, 'Interviews'))
    const material = findNode(session.snapshot().tree, MATERIAL) as GroupNode
    expect(material.children.map((c) => c.path)).toEqual([
      `${MATERIAL}/Recherche`,
      `${MATERIAL}/Interviews`,
    ])
    // It is never in the export and counts for nothing in the document.
    expect(material.inExport).toBe(false)
    expect(session.snapshot().totalSheets).toBe(6)
  })

  it('takes a folder with its sheets and settings, and gives it back to the document', async () => {
    expectOk(await session.setItem('methoden/design.typ', { status: 'final' }))
    expectOk(await session.move('methoden', MATERIAL))
    const tree = session.snapshot().tree
    expect(findNode(tree, `${MATERIAL}/methoden/design.typ`)).toMatchObject({
      status: 'final',
      inExport: false,
      words: 4,
    })
    expect(findNode(tree, 'methoden')).toBeNull()
    expect(fs.files.has('material/methoden/design.typ')).toBe(true)
    expect(exportOrder(tree).map((s) => s.path)).toEqual(['einleitung/einleitung.typ'])
    // And back, into the document, with the settings.
    expectOk(await session.move(`${MATERIAL}/methoden`, ''))
    expect(findNode(session.snapshot().tree, 'methoden/design.typ')).toMatchObject({
      status: 'final',
      inExport: true,
    })
    expect(fs.files.has('content/methoden/design.typ')).toBe(true)
  })

  it('holds folders only, and the material itself cannot be moved, renamed or removed', async () => {
    expect(await session.move('einleitung/einleitung.typ', MATERIAL)).toMatchObject({
      ok: false,
      error: { code: 'invalid_move' },
    })
    expect(await session.createSheet(MATERIAL)).toMatchObject({ ok: false })
    expectOk(await session.createGroup(MATERIAL, 'Recherche'))
    expect(await session.move(MATERIAL, 'methoden')).toMatchObject({ ok: false })
    expect(await session.rename(MATERIAL, 'x')).toMatchObject({ ok: false })
    expect(await session.remove(MATERIAL)).toMatchObject({ ok: false })
    // Sheets can be made in a folder of the material, and folders nest in it.
    const inner = expectOk(await session.createGroup(`${MATERIAL}/Recherche`, 'Quellen'))
    expectOk(await session.createSheet(inner.path))
    expect(sheetPaths(findNode(session.snapshot().tree, MATERIAL) as GroupNode)).toHaveLength(1)
  })

  it('keeps the order of its folders, and refuses a name that is taken', async () => {
    expectOk(await session.createGroup(MATERIAL, 'A'))
    expectOk(await session.createGroup(MATERIAL, 'B'))
    expectOk(await session.move(`${MATERIAL}/B`, MATERIAL, 0))
    const names = () =>
      (findNode(session.snapshot().tree, MATERIAL) as GroupNode).children.map((c) => c.name)
    expect(names()).toEqual(['B', 'A'])
    expect(await session.createGroup(MATERIAL, 'a')).toMatchObject({
      ok: false,
      error: { code: 'exists' },
    })
    // A folder of the document with the name of one in the material cannot move in.
    expectOk(await session.createGroup('', 'A'))
    expect(await session.move('A', MATERIAL)).toMatchObject({
      ok: false,
      error: { code: 'exists' },
    })
  })

  it('moves a folder that was marked "not in the export" into the material when the project is opened', async () => {
    const old = project()
    old.files.set(
      'project.toml',
      MANIFEST.replace('[items."notizen/ideen.typ"]', '[items."notizen"]'),
    )
    const fresh = await open(old)
    const tree = fresh.snapshot().tree
    expect(findNode(tree, 'notizen')).toBeNull()
    expect(findNode(tree, `${MATERIAL}/notizen/ideen.typ`)).toMatchObject({ inExport: false })
    expect(old.files.has('material/notizen/ideen.typ')).toBe(true)
    // The mark is gone, so it is not done again, and the folder is where the manifest says.
    const manifest = old.files.get('project.toml')!
    expect(manifest).not.toContain('export = false')
    expect(manifest).toContain(MATERIAL)
  })
})

describe('the Titelei', () => {
  it('starts with empty slots and the fields of the page', async () => {
    const { titelei } = (await open(project())).snapshot()
    expect(titelei).toMatchObject({ subtitle: '', authors: [], date: '', version: '' })
    expect(titelei.slots).toEqual({
      abstract: null,
      dedication: null,
      preface: null,
      acknowledgements: null,
    })
  })

  it('keeps the fields in project.toml, checked', async () => {
    const fs = project()
    const session = await open(fs)
    expectOk(
      await session.setTitelei({
        subtitle: ' Studien ',
        authors: [{ name: 'Felix Schorn', affiliation: 'Universität Hamburg' }],
        date: '2026-10-31',
        version: '1.0',
      }),
    )
    expect(session.snapshot().titelei).toMatchObject({
      subtitle: 'Studien',
      date: '2026-10-31',
      version: '1.0',
    })
    expect((await open(fs)).snapshot().titelei.authors).toEqual([
      { name: 'Felix Schorn', affiliation: 'Universität Hamburg' },
    ])
    for (const bad of [{ date: 'gestern' }, { subtitle: 'x'.repeat(301) }, { version: 'a\u0001' }])
      expect((await session.setTitelei(bad)).ok).toBe(false)
    expect(
      (await session.setTitelei({ authors: Array(31).fill({ name: 'A', affiliation: '' }) })).ok,
    ).toBe(false)
  })

  it('keeps the lines above the title and at the foot, and the picture; the export leaves out a picture that is gone', async () => {
    const fs = project()
    const session = await open(fs)
    expectOk(
      await session.setTitelei({
        head: ' Universität Hamburg \n Institut für Proben\n',
        foot: 'Dissertation',
        image: 'assets/siegel.png',
      }),
    )
    expect((await open(fs)).snapshot().titelei).toMatchObject({
      head: 'Universität Hamburg\nInstitut für Proben',
      foot: 'Dissertation',
      image: 'assets/siegel.png',
    })
    for (const bad of [
      { head: Array(9).fill('Zeile').join('\n') },
      { foot: 'x'.repeat(301) },
      { image: '../bild.png' },
      { image: 'assets/notiz.txt' },
    ])
      expect((await session.setTitelei(bad)).ok).toBe(false)
    const main = async (): Promise<string> =>
      (await exportFiles(session)).files.find((f) => f.path === '_build/main.typ')?.content ?? ''
    // The file is not in the project: the title page is printed without it.
    expect(await main()).toContain('head: ("Universität Hamburg", "Institut für Proben",)')
    expect(await main()).toContain('foot: ("Dissertation",)')
    expect(await main()).not.toContain('image: ')
    fs.put('assets/siegel.png', 'png')
    expect(await main()).toContain('image: "/assets/siegel.png"')
    // Emptied, the fields are gone from the file.
    expectOk(await session.setTitelei({ head: '', foot: '', image: '' }))
    expect(fs.files.get('project.toml')).not.toMatch(/head|foot|image/)
  })

  it('gives the form an author no longer than it takes, and keeps the whole one in the file', async () => {
    const fs = project()
    // Written by hand or by another program: longer than the form takes (300 characters).
    const long = `Institut für ${'Geschichte und '.repeat(25)}Theorie`
    const name = `Anna ${'🜁'.repeat(200)}`
    fs.files.set(
      'project.toml',
      `${MANIFEST}\n[titelei]\nauthors = [\n  { name = "${name}", affiliation = "${long}" },\n]\n`,
    )
    const session = await open(fs)
    const [shown] = session.snapshot().titelei.authors
    expect(shown!.affiliation.length).toBeLessThanOrEqual(300)
    expect(long.startsWith(shown!.affiliation)).toBe(true)
    // Not cut between the halves of a character.
    expect(shown!.name.length).toBeLessThanOrEqual(300)
    expect(shown!.name).not.toMatch(/[\uD800-\uDBFF]$/)
    expect(name.startsWith(shown!.name)).toBe(true)
    const authors = (): { name: string; affiliation: string }[] => {
      const read = parseManifest(fs.files.get('project.toml')!)
      if (!read.ok) throw new Error('the project file is not read')
      return read.value.manifest.titelei.authors.map(({ name, affiliation }) => ({
        name,
        affiliation,
      }))
    }
    // Another author added in the form: the first comes back as the form had it, and stays whole.
    expectOk(await session.setTitelei({ authors: [shown!, { name: 'Ben', affiliation: 'Kiel' }] }))
    expect(authors()).toEqual([
      { name, affiliation: long },
      { name: 'Ben', affiliation: 'Kiel' },
    ])
    // Changed in the form, it is what the form says.
    expectOk(await session.setTitelei({ authors: [{ ...shown!, affiliation: 'Kiel' }] }))
    expect(authors()).toEqual([{ name, affiliation: 'Kiel' }])
  })

  it('keeps what the file holds of an author beyond the form, through the form', async () => {
    const fs = project()
    fs.files.set(
      'project.toml',
      `${MANIFEST}\n[titelei]\nauthors = [\n  { name = "A", affiliation = "X", orcid = "1" },\n  { name = "B", affiliation = "Y", orcid = "2" },\n]\n`,
    )
    const session = await open(fs)
    // The form sees name and affiliation only.
    expect(session.snapshot().titelei.authors).toEqual([
      { name: 'A', affiliation: 'X' },
      { name: 'B', affiliation: 'Y' },
    ])
    const orcids = (): string[] => {
      const read = parseManifest(fs.files.get('project.toml')!)
      if (!read.ok) throw new Error('the project file is not read')
      return read.value.manifest.titelei.authors.flatMap((author) =>
        author.extra ? [`${author.name}:${String(author.extra['orcid'])}`] : [],
      )
    }
    // Put in another order, each keeps its own; a corrected name keeps what its place had.
    expectOk(
      await session.setTitelei({
        authors: [
          { name: 'B', affiliation: 'Y' },
          { name: 'A', affiliation: 'Z' },
        ],
      }),
    )
    expect(orcids()).toEqual(['B:2', 'A:1'])
    expectOk(
      await session.setTitelei({
        authors: [
          { name: 'Bea', affiliation: 'Y' },
          { name: 'A', affiliation: 'Z' },
        ],
      }),
    )
    expect(orcids()).toEqual(['Bea:2', 'A:1'])
    // A removed author takes theirs along, and a new one has none.
    expectOk(await session.setTitelei({ authors: [{ name: 'A', affiliation: 'Z' }] }))
    expect(orcids()).toEqual(['A:1'])
    expectOk(
      await session.setTitelei({
        authors: [
          { name: 'C', affiliation: '' },
          { name: 'A', affiliation: 'Z' },
        ],
      }),
    )
    expect(orcids()).toEqual(['A:1'])
  })

  it('says what is wrong with the project file by its kind, for the app to put into words', async () => {
    const fs = project()
    fs.files.set('project.toml', `${MANIFEST}\n[footnotes]\nrestart = "weekly"\n`)
    const session = await open(fs)
    expect(session.snapshot().warnings).toContainEqual({
      kind: 'manifest',
      problem: 'ignored',
      detail: 'footnotes.restart',
    })
    fs.files.set('project.toml', MANIFEST.replace('version = 1', 'version = 9'))
    await session.refresh(['project.toml'])
    expect(session.snapshot().warnings).toContainEqual({
      kind: 'manifest',
      problem: 'version',
      detail: '9',
    })
    // A change is refused with the version alone, and so is opening such a project.
    const refused = { ok: false, error: { code: 'manifest_version', message: '9' } }
    expect(await session.createSheet('', 'X')).toEqual(refused)
    expect(await ProjectSession.open(fs)).toEqual(refused)
    fs.files.set('project.toml', 'not [toml')
    await session.refresh(['project.toml'])
    expect(session.snapshot().warnings).toContainEqual(
      expect.objectContaining({ kind: 'manifest', problem: 'unreadable' }),
    )
  })

  it('makes the sheet of a slot once, outside the document', async () => {
    const fs = project()
    const session = await open(fs)
    const warningsBefore = session.snapshot().warnings
    const { path } = expectOk(await session.createSlotSheet('abstract'))
    expect(path).toBe(':titelei/abstract.typ')
    expect(fs.files.get('titelei/abstract.typ')).toBe('')
    expect((await session.createSlotSheet('abstract')).ok).toBe(false)
    const snap = session.snapshot()
    expect(snap.titelei.slots.abstract).toMatchObject({ path, status: 'draft', words: 0 })
    // Not a sheet of the document: no tree entry, no warning, no word.
    expect(sheetPaths(snap.tree)).not.toContain(path)
    expect(snap.totalSheets).toBe(6)
    expect(snap.warnings).toEqual(warningsBefore)
    // Written and read like any sheet, and counted for itself.
    expectOk(await session.writeSheet(path, 'Kurz gesagt, es geht um drei Dinge.'))
    expect(expectOk(await session.readSheet(path))).toContain('drei Dinge')
    expect(session.snapshot().titelei.slots.abstract?.words).toBe(7)
    expect(session.snapshot().totalWords).toBe(14)
    // It is there again when the project is opened.
    expect((await open(fs)).snapshot().titelei.slots.abstract?.words).toBe(7)
  })

  it('has no sheet outside its four slots', async () => {
    const session = await open(project())
    expect((await session.writeSheet(':titelei/other.typ', 'x')).ok).toBe(false)
    expect((await session.readSheet(':titelei/abstract.typ')).ok).toBe(false)
  })

  it('keeps the status of a slot sheet, and empties the slot by moving the sheet to the trash', async () => {
    const fs = project()
    const session = await open(fs)
    const { path } = expectOk(await session.createSlotSheet('preface'))
    expectOk(await session.setItem(path, { status: 'final' }))
    expect(session.snapshot().titelei.slots.preface?.status).toBe('final')
    expect((await open(fs)).snapshot().titelei.slots.preface?.status).toBe('final')
    expectOk(await session.remove(path))
    expect(session.snapshot().titelei.slots.preface).toBeNull()
    expect(fs.files.has('titelei/preface.typ')).toBe(false)
    expect(fs.files.get('project.toml')).not.toContain('titelei/preface')
    // The slot can be filled again.
    expectOk(await session.createSlotSheet('preface'))
    expect(session.snapshot().titelei.slots.preface?.status).toBe('draft')
  })

  it('finds a sheet put there by hand, and one that changed behind the app', async () => {
    const fs = project()
    fs.put('titelei/dedication.typ', 'Für Anna.')
    const session = await open(fs)
    expect(session.snapshot().titelei.slots.dedication?.words).toBe(2)
    fs.put('titelei/dedication.typ', 'Für Anna und Ben.')
    const { externallyChanged } = await session.refresh(['titelei/dedication.typ'])
    expect(externallyChanged).toEqual([':titelei/dedication.typ'])
    expect(session.snapshot().titelei.slots.dedication?.words).toBe(4)
  })

  it('goes into the export with the fields, and its citations count', async () => {
    const fs = project()
    fs.put(
      'library.bib',
      '@book{smith2020, author = {Smith, John}, title = {Ein Buch}, year = {2020}}',
    )
    const session = await open(fs)
    expectOk(await session.setTitelei({ authors: [{ name: 'A. Autor', affiliation: '' }] }))
    const { path } = expectOk(await session.createSlotSheet('abstract'))
    expectOk(await session.writeSheet(path, 'Siehe @smith2020 und @fehlt.'))
    const built = await exportFiles(session)
    const main = built.files.find((f) => f.path === '_build/main.typ')?.content ?? ''
    expect(main).toContain('authors: ((name: "A. Autor", affiliation: ""),)')
    expect(main).toContain('parts: (abstract: include "content/titelei/abstract.typ")')
    expect(main).not.toContain('content/:titelei')
    expect(built.unknownCitations).toEqual([{ sheet: path, line: 1, key: 'fehlt' }])
    expect(fs.files.get('_build/bibliography.bib')).toContain('smith2020')
  })
})

describe('excerpts', () => {
  const PASSAGE =
    '#quote(block: true, attribution: [@smith2020[S. 3]])[/*#marked red AAAAAAAA*/Das Wort steht hier./*#end*/]'
  const TEXT = `/*#excerpt smith2020*/\n\n= Notiz <sec-wort>\n\n${PASSAGE}\n\nEin Wort dazu.\n`
  const PATH = ':excerpts/smith2020.typ'
  const withExcerpt = async (): Promise<{ fs: MemoryFs; session: ProjectSession }> => {
    const fs = project()
    const session = await open(fs)
    expect(expectOk(await session.createExcerpt('smith2020', TEXT))).toEqual({ path: PATH })
    return { fs, session }
  }

  it('are sheets of their own, one for each work, outside the document', async () => {
    const fs = project()
    const session = await open(fs)
    const before = session.snapshot()
    expectOk(await session.createExcerpt('smith2020', TEXT))
    expect(fs.files.get('excerpts/smith2020.typ')).toBe(TEXT)
    const { excerpts, revision, ...rest } = session.snapshot()
    const stamp = expect.any(Number) as number
    expect(excerpts).toEqual([{ path: PATH, work: 'smith2020', passages: 1, words: 4, stamp }])
    expect(rest).toEqual({ ...before, excerpts: undefined, revision: undefined })
    expect(revision).toBeGreaterThan(before.revision)
    expect(fs.files.get('project.toml')).not.toContain('excerpt')
    expect(session.targetLabels()).not.toContain('sec-wort')
    // Asked for again, it is the one that is there, and its text is not touched.
    expect(expectOk(await session.createExcerpt('smith2020', 'neu'))).toEqual({ path: PATH })
    expect(expectOk(await session.readSheet(PATH))).toBe(TEXT)
    expect((await open(fs)).snapshot().excerpts).toEqual(excerpts)
  })

  it('are not in an export', async () => {
    const plain = project()
    const without = await exportFiles(await open(plain))
    const { session } = await withExcerpt()
    expect(await exportFiles(session)).toEqual(without)
  })

  it('are written like a sheet, found again after a change from outside, and go to the trash', async () => {
    const { fs, session } = await withExcerpt()
    const stamp = () => session.snapshot().excerpts[0]?.stamp
    const before = stamp()
    expectOk(await session.writeSheet(PATH, `${TEXT}\nMehr.`))
    expect(stamp()).not.toBe(before)
    expect(session.snapshot().excerpts[0]?.words).toBe(5)
    fs.put('excerpts/smith2020.typ', TEXT)
    const { externallyChanged } = await session.refresh(['excerpts/smith2020.typ'])
    expect(externallyChanged).toEqual([PATH])
    expect(session.fileOf(PATH)).toMatchObject({ ok: true, value: 'excerpts/smith2020.typ' })
    expectOk(await session.remove(PATH))
    expect(fs.trashed).toEqual(['excerpts/smith2020.typ'])
    expect(session.snapshot().excerpts).toEqual([])
    expect((await session.readSheet(PATH)).ok).toBe(false)
  })

  it('have small pictures beside them, which go to the trash with them', async () => {
    const { fs, session } = await withExcerpt()
    const jpeg = (last: number) => new Uint8Array([0xff, 0xd8, 0xff, last])
    const add = async (name: string, last: number, place: 'text' | 'excerpt' = 'excerpt') =>
      expectOk(await session.addPicture(place, name, jpeg(last))).path
    const first = await add('smith2020-3-AAAAAAAA.png', 1)
    expect(first).toBe('excerpts/pictures/smith2020-3-AAAAAAAA.jpg')
    // The same picture is there already; another under its name gets a number.
    expect(await add('smith2020-3-AAAAAAAA.png', 1)).toBe(first)
    const second = await add('smith2020-3-AAAAAAAA.png', 2)
    expect(second).toBe('excerpts/pictures/smith2020-3-AAAAAAAA-2.jpg')
    expect(await add('smith2020-3-AAAAAAAA.png', 2)).toBe(second)
    const third = await add('smith2020-4-BBBBBBBB.png', 3)
    const printed = await add('smith2020-3-AAAAAAAA.png', 1, 'text')
    expect(printed).toBe('assets/smith2020-3-AAAAAAAA.jpg')
    expect(await session.excerptPicture(first)).toEqual(jpeg(1))
    expect(await session.excerptPicture('assets/../project.toml')).toBeNull()
    expect(await session.excerptPicture('excerpts/pictures/../smith2020.typ')).toBeNull()

    const images = [first, second, third, printed].map((path) => `#image("/${path}")`).join('\n\n')
    expectOk(await session.writeSheet(PATH, `${TEXT}\n${images}\n`))
    expect(session.snapshot().excerpts).toHaveLength(1)
    // Another text of the project shows one of them: it stays.
    const sheet = expectOk(await session.createSheet(''))
    expectOk(await session.writeSheet(sheet.path, `#image("/${second}")\n`))
    expectOk(await session.remove(PATH))
    expect(fs.trashed).toEqual(['excerpts/smith2020.typ', first, third])
    expect(fs.bytes.has(second)).toBe(true)
    expect(fs.bytes.has(printed)).toBe(true)
  })

  it('cannot be moved, renamed, given a status, or reached outside their folder', async () => {
    const { session } = await withExcerpt()
    expect((await session.move(PATH, '', 0)).ok).toBe(false)
    expect((await session.rename(PATH, 'x')).ok).toBe(false)
    expect((await session.setItem(PATH, { status: 'final' })).ok).toBe(false)
    expect((await session.createSheet(':excerpts')).ok).toBe(false)
    expect((await session.createGroup(':excerpts', 'x')).ok).toBe(false)
    for (const path of [':excerpts/../project.typ', ':excerpts/none.typ', ':excerpts/'])
      expect((await session.readSheet(path)).ok).toBe(false)
  })

  it('keep the words of the source in a replacement', async () => {
    const { fs, session } = await withExcerpt()
    const options = { query: 'Wort', caseSensitive: false, wholeWord: false, regexp: false }
    const result = expectOk(await session.replaceInSheets([PATH], options, 'Satz'))
    expect(result).toMatchObject({ replaced: [{ path: PATH, count: 2 }], skipped: 1 })
    expect(fs.files.get('excerpts/smith2020.typ')).toBe(
      `/*#excerpt smith2020*/\n\n= Notiz <sec-Satz>\n\n${PASSAGE}\n\nEin Satz dazu.\n`,
    )
  })

  it('keep the quotes in them as they are when old ones are written anew', async () => {
    const { fs, session } = await withExcerpt()
    const own = `${TEXT}\n#quote[alt]\n`
    fs.put('excerpts/smith2020.typ', own)
    await session.refresh(null)
    expectOk(await session.convertOldQuotes(() => Promise.resolve(true)))
    expect(fs.files.get('excerpts/smith2020.typ')).toBe(own)
  })
})

describe('passages in the writer’s own sheets', () => {
  const PASSAGE =
    '#quote(block: true, attribution: [@smith2020[S. 1]])[/*#around*/Ganz am Rand./*#end*/ /*#marked blue AAAA1111*/Ein Wort/*#end*/ davon.]'
  const SHEET = 'methoden/design.typ'

  it('are sorted in under a heading, one of the sheet or a new one', async () => {
    const fs = project()
    const session = await open(fs)
    const { path } = expectOk(await session.createScrapsheet('methoden', ' Mein  Stoff '))
    expect(fs.files.get(`content/${path}`)).toBe('= Mein Stoff\n')
    const node = () =>
      session
        .snapshot()
        .tree.children.flatMap((one) => (one.kind === 'group' ? one.children : [one]))
        .find((one) => one.path === path)
    expect(node()).toMatchObject({ kind: 'sheet', export: false, title: 'Mein Stoff' })

    const { file, at } = expectOk(
      await session.sortPassage(path, PASSAGE, { heading: 'Der Aufbau' }),
    )
    expect(fs.files.get(file)).toBe(`= Mein Stoff\n\n== Der Aufbau\n\n${PASSAGE}\n`)
    expect(fs.files.get(file)!.slice(at)).toBe(`${PASSAGE}\n`)
    // The window is told by the look at the disk that follows.
    expect((await session.refresh([file])).externallyChanged).toEqual([path])
    // A source brought together there is not cited by that, and none of it is the writer's.
    expect(node()).toMatchObject({
      words: 4,
      citations: [],
      passages: [{ names: ['AAAA1111'], section: 'Der Aufbau', at }],
    })
    expectOk(await session.sortPassage(path, PASSAGE, null))
    expect(fs.files.get(file)).toBe(`= Mein Stoff\n\n${PASSAGE}\n\n== Der Aufbau\n`)
    await session.refresh([file])

    // As a part of the document it is a quotation.
    expectOk(await session.setItem(path, { export: undefined }))
    expect(node()).toMatchObject({ words: 6, citations: [['smith2020', expect.any(Number)]] })
  })

  it('take nothing but a passage, into nothing but a sheet', async () => {
    const fs = project()
    const session = await open(fs)
    const before = fs.files.get(`content/${SHEET}`)
    for (const [path, source, section] of [
      [SHEET, '#read("/etc/passwd")', null],
      [SHEET, PASSAGE, { title: 'Gibt es nicht', at: 0 }],
      ['../x.typ', PASSAGE, null],
      [':excerpts/x.typ', PASSAGE, null],
    ] as const)
      expect((await session.sortPassage(path, source, section)).ok, source).toBe(false)
    expect(fs.files.get(`content/${SHEET}`)).toBe(before)
    expect((await session.createScrapsheet('gibt/es/nicht', 'X')).ok).toBe(false)
  })

  it('stay as they are when words are replaced, and print as a quotation', async () => {
    const fs = project()
    fs.put(`content/${SHEET}`, `Ein Wort.\n${PASSAGE}\n`)
    const session = await open(fs)
    const query = { query: 'Wort', caseSensitive: false, wholeWord: false, regexp: false }
    const done = expectOk(await session.replaceInSheets([SHEET], query, 'Satz'))
    expect(done.replaced).toEqual([{ path: SHEET, file: `content/${SHEET}`, count: 1 }])
    expect(fs.files.get(`content/${SHEET}`)).toBe(`Ein Satz.\n${PASSAGE}\n`)
    await exportFiles(session)
    const printed = fs.files.get(`_build/content/${SHEET}`)!
    expect(printed).toContain('Ein Satz.\n#quote(block: true,')
    expect(printed).toContain('[Ein Wort]')
    expect(printed).not.toMatch(/Rand|davon/)
  })
})

describe('search across sheets', () => {
  const query = (text: string, rest: Partial<SearchOptions> = {}): SearchOptions => ({
    query: text,
    caseSensitive: false,
    wholeWord: false,
    regexp: false,
    ...rest,
  })
  const ALL = [
    'einleitung/einleitung.typ',
    'methoden/design.typ',
    'methoden/auswertung.typ',
    'methoden/daten/interviews.typ',
    'methoden/daten/dokumente.typ',
    'notizen/ideen.typ',
  ]

  it('lists the sheets with a match in the order asked, with their counts and lines', async () => {
    const fs = project()
    fs.files.set('content/methoden/design.typ', 'Design der Studie hier.\n\nNoch ein Design.')
    const session = await open(fs)
    const found = expectOk(await session.searchSheets(ALL, query('design')))
    expect(found.invalid).toBe(false)
    expect(found.sheets.map((s) => [s.path, s.count])).toEqual([['methoden/design.typ', 2]])
    expect(found.sheets[0]!.hits[1]).toMatchObject({
      before: 'Noch ein ',
      match: 'Design',
      after: '.',
    })
  })

  it('reads a sheet that is left out of the export, and skips what is not a sheet', async () => {
    const session = await open(project())
    const found = expectOk(
      await session.searchSheets(['../project.toml', 'gibt/es/nicht.typ', ...ALL], query('Idee')),
    )
    expect(found.sheets.map((s) => s.path)).toEqual(['notizen/ideen.typ'])
  })

  it('replaces in words only when asked to, and says how many matches it left', async () => {
    const fs = project()
    fs.files.set(
      'content/methoden/design.typ',
      '= Design <sec-design>\n\nDas Design, siehe @sec-design.\n',
    )
    const session = await open(fs)
    const done = expectOk(
      await session.replaceInSheets(['methoden/design.typ'], query('design'), 'Plan', true),
    )
    expect(done.replaced.map((r) => r.count)).toEqual([2])
    expect(done.skipped).toBe(2)
    expect(fs.files.get('content/methoden/design.typ')).toBe(
      '= Plan <sec-design>\n\nDas Plan, siehe @sec-design.\n',
    )
  })

  it('says that a regular expression is not valid', async () => {
    const session = await open(project())
    const found = expectOk(await session.searchSheets(ALL, query('(', { regexp: true })))
    expect(found).toEqual({ sheets: [], invalid: true, slow: false })
  })

  it('hands a regular expression to the engine with the time limit, and a plain query not', async () => {
    const session = await open(project())
    const kinds: string[] = []
    session.useSearch({
      run: (job) => {
        kinds.push(job.kind)
        return inlineSearch.run(job)
      },
    })
    expectOk(await session.searchSheets(ALL, query('Idee')))
    expectOk(await session.replaceInSheets(ALL, query('gibt es nicht'), 'x'))
    expect(kinds).toEqual([])
    const found = expectOk(await session.searchSheets(ALL, query('Ide+', { regexp: true })))
    expect(found.sheets.map((s) => s.path)).toEqual(['notizen/ideen.typ'])
    expectOk(await session.replaceInSheets(ALL, query('gibt es nich+t', { regexp: true }), 'x'))
    expect(kinds).toEqual(['sheets', 'replace'])
  })

  it('says that a search was stopped at its limit, and writes nothing then', async () => {
    const fs = project()
    const session = await open(fs)
    session.useSearch({ run: () => Promise.resolve(SLOW) })
    const before = new Map(fs.files)
    const found = expectOk(await session.searchSheets(ALL, query('(e+)+$', { regexp: true })))
    expect(found).toEqual({ sheets: [], invalid: false, slow: true })
    const done = expectOk(
      await session.replaceInSheets(ALL, query('(e+)+$', { regexp: true }), 'x'),
    )
    expect(done).toEqual({ replaced: [], failed: [], slow: true, skipped: 0 })
    expect(new Map(fs.files)).toEqual(before)
  })

  it('lets a sheet be saved while a search takes its time', async () => {
    const fs = project()
    const session = await open(fs)
    let answer: (slow: typeof SLOW) => void = () => {}
    session.useSearch({ run: () => new Promise((resolve) => (answer = resolve)) })
    const searching = session.searchSheets(ALL, query('(e+)+$', { regexp: true }))
    expectOk(await session.writeSheet('methoden/design.typ', 'Neu.'))
    expect(fs.files.get('content/methoden/design.typ')).toBe('Neu.')
    answer(SLOW)
    expect(expectOk(await searching).slow).toBe(true)
  })

  it('replaces in every sheet named and leaves the others as they are', async () => {
    const fs = project()
    const session = await open(fs)
    const done = expectOk(
      await session.replaceInSheets(
        ['methoden/design.typ', 'methoden/daten/interviews.typ', 'methoden/auswertung.typ'],
        query('(\\p{L}+)en\\b', { regexp: true }),
        '$1innen',
      ),
    )
    expect(done.failed).toEqual([])
    expect(done.replaced).toEqual([
      {
        path: 'methoden/daten/interviews.typ',
        file: 'content/methoden/daten/interviews.typ',
        count: 1,
      },
    ])
    expect(fs.files.get('content/methoden/daten/interviews.typ')).toBe(
      'Interviews mit zwölf Personinnen.',
    )
    expect(fs.files.get('content/methoden/design.typ')).toBe('Design der Studie hier.')
    // A sheet not named is not touched, though it has a match.
    expect(fs.files.get('content/methoden/daten/dokumente.typ')).toBe('Dokumente.')
  })

  it('leaves the new text to be found as a change on disk', async () => {
    const fs = project()
    const session = await open(fs)
    expectOk(await session.replaceInSheets(['methoden/design.typ'], query('Studie'), 'Arbeit'))
    const { externallyChanged } = await session.refresh(['content/methoden/design.typ'])
    expect(externallyChanged).toEqual(['methoden/design.typ'])
  })
})

describe('citation styles of the project’s own', () => {
  const STYLE =
    '<style xmlns="http://purl.org/net/xbiblio/csl" class="note" version="1.0"><info><title>Mein Stil</title></info><citation><layout/></citation></style>'

  it('takes a CSL file into the project’s folder of styles, once', async () => {
    const fs = project()
    const session = await open(fs)
    expect(await session.citationStyles()).toEqual([])
    const added = await session.addCitationStyle('Mein Stil.csl', STYLE)
    expect(added).toEqual({ ok: true, value: { id: 'styles/Mein-Stil.csl', label: 'Mein Stil' } })
    expect(fs.files.get('styles/Mein-Stil.csl')).toBe(STYLE)
    // The same style again is the one that is there; another of its name gets a name of its own.
    expect(await session.addCitationStyle('anders.csl', STYLE)).toEqual(added)
    const other = STYLE.replace('Mein Stil', 'Ein anderer')
    expect(await session.addCitationStyle('Mein Stil.csl', other)).toMatchObject({
      value: { id: 'styles/Mein-Stil-2.csl', label: 'Ein anderer' },
    })
    expect(await session.citationStyles()).toEqual([
      { id: 'styles/Mein-Stil-2.csl', label: 'Ein anderer' },
      { id: 'styles/Mein-Stil.csl', label: 'Mein Stil' },
    ])
    expect(await session.citationStyleText('styles/Mein-Stil.csl')).toBe(STYLE)
    expect(await session.citationStyleText('project.toml')).toBeNull()
  })

  it('refuses what is no style, and a style that only names another', async () => {
    const session = await open(project())
    expect(await session.addCitationStyle('a.csl', 'kein Stil')).toMatchObject({
      error: { code: 'not_a_citation_style' },
    })
    expect(
      await session.addCitationStyle(
        'b.csl',
        '<style xmlns="http://purl.org/net/xbiblio/csl"><info><link rel="independent-parent" href="x"/></info></style>',
      ),
    ).toMatchObject({ error: { code: 'dependent_citation_style' } })
    expect(await session.citationStyles()).toEqual([])
  })
})

describe('quotes of an earlier version', () => {
  const OLD = 'Er sagte #quote[Hallo #quote[du] dort] und ging.'

  it('writes them as quotation marks in every sheet, the Titelei’s and the material’s too', async () => {
    const fs = project()
    fs.files.set('content/methoden/design.typ', OLD)
    await fs.writeFileAtomic('titelei/abstract.typ', 'Kurz: #quote[Ja].')
    await fs.writeFileAtomic('material/alt/notiz.typ', "#quote[Notiz] und #quote['s Haus].")
    const session = await open(fs)
    let asked = 0
    const done = expectOk(
      await session.convertOldQuotes(() => {
        asked += 1
        return Promise.resolve(true)
      }),
    )
    expect(asked).toBe(1)
    expect(fs.files.get('content/methoden/design.typ')).toBe(`Er sagte "Hallo 'du' dort" und ging.`)
    expect(fs.files.get('titelei/abstract.typ')).toBe('Kurz: "Ja".')
    // The one that would not print the same stays as it was, with its marks.
    expect(fs.files.get('material/alt/notiz.typ')).toBe('"Notiz" und #quote[\'s Haus].')
    expect(done.converted.map((sheet) => [sheet.path, sheet.count]).sort()).toEqual(
      [
        [':titelei/abstract.typ', 1],
        [':material/alt/notiz.typ', 1],
        ['methoden/design.typ', 2],
      ].sort(),
    )
    expect(done).toMatchObject({ kept: 1, failed: [], refused: false })
  })

  it('nests a quote in a block quote with marks as the project prints it', async () => {
    const fs = project()
    fs.files.set('project.toml', fs.files.get('project.toml')! + '\n[quotes]\nblock_marks = true\n')
    fs.files.set('content/methoden/design.typ', '#quote(block: true)[x #quote[y] z]')
    expectOk(await (await open(fs)).convertOldQuotes(() => Promise.resolve(true)))
    expect(fs.files.get('content/methoden/design.typ')).toBe(`#quote(block: true)[x 'y' z]`)
  })

  it('writes nothing when the way back cannot be made, and does not ask without old quotes', async () => {
    const fs = project()
    fs.files.set('content/methoden/design.typ', OLD)
    const session = await open(fs)
    const done = expectOk(await session.convertOldQuotes(() => Promise.resolve(false)))
    expect(done).toMatchObject({ converted: [], refused: true })
    expect(fs.files.get('content/methoden/design.typ')).toBe(OLD)

    let asked = false
    const clean = await open(project())
    expectOk(
      await clean.convertOldQuotes(() => {
        asked = true
        return Promise.resolve(true)
      }),
    )
    expect(asked).toBe(false)
  })
})

describe('importing a document', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  const str = (c: string) => ({ t: 'Str' as const, c })
  const tree = (abstract: boolean) => ({
    meta: {
      subtitle: { t: 'MetaInlines' as const, c: [str('Untertitel')] },
      date: { t: 'MetaInlines' as const, c: [str('2026-03-01')] },
      ...(abstract
        ? { abstract: { t: 'MetaBlocks' as const, c: [{ t: 'Para' as const, c: [str('Kurz.')] }] } }
        : {}),
    },
    blocks: [
      { t: 'Header' as const, c: [1, ['', [], []], [str('Eins')]] as [number, Attr, Inline[]] },
      {
        t: 'Para' as const,
        c: [
          {
            t: 'Math' as const,
            c: [{ t: 'InlineMath' as const }, 'x^2'] as [{ t: 'InlineMath' }, string],
          },
          { t: 'Space' as const },
          {
            t: 'Cite' as const,
            c: [
              ['kant', 'weber', 'fehlt'].map((citationId) => ({
                citationId,
                citationPrefix: [],
                citationSuffix: [],
                citationMode: { t: 'NormalCitation' as const },
                citationNoteNum: 0,
                citationHash: 0,
              })),
              [],
            ] as [Citation[], Inline[]],
          },
        ],
      },
      { t: 'Header' as const, c: [1, ['', [], []], [str('Zwei')]] as [number, Attr, Inline[]] },
      {
        t: 'Para' as const,
        c: [
          {
            t: 'Image' as const,
            c: [['', [], []], [], ['bild.png', '']] as [Attr, Inline[], [string, string]],
          },
          { t: 'Underline' as const, c: [str('u')] },
        ],
      },
    ],
  })
  const kant = { id: 'kant', type: 'book', title: 'Kritik' }
  const weber = { id: 'weber', type: 'book', title: 'Wirtschaft' }

  function input(abstract = true) {
    const document = convertDocument(tree(abstract), {
      from: 'markdown',
      depth: 1,
      noteStyle: false,
      takenLabels: new Set(),
    })
    return {
      document,
      name: 'Meine Arbeit',
      formulas: ['x^2'],
      images: [{ name: 'bild.png', bytes: PNG }],
      libraries: [],
      works: [kant, weber],
      problems: [],
    }
  }

  function withLibrary(): MemoryFs {
    const fs = project()
    fs.files.set('library.bib', '@book{weber,\n  title = {Schon da},\n}\n')
    return fs
  }

  it('writes a new group at the end, with pictures, the Titelei and the works', async () => {
    const fs = withLibrary()
    fs.put('assets/bild.png', 'x')
    const session = await open(fs)
    const written = expectOk(await session.importDocument(input()))
    expect(written.group).toBe('Meine Arbeit')
    expect(written.sheets).toHaveLength(2)
    expect(written.abstract).toBe(':titelei/abstract.typ')
    const [first, second] = written.sheets.map((path) => fs.files.get(`content/${path}`))
    expect(first).toBe('= Eins\n\n$x^2$ @kant @weber @fehlt\n')
    expect(second).toBe('= Zwei\n\n#box(image("assets/bild-2.png", height: 1em))u\n')
    expect(fs.bytes.get('assets/bild-2.png')).toEqual(PNG)
    expect(fs.files.get('titelei/abstract.typ')).toBe('Kurz.\n')
    const snapshot = session.snapshot()
    expect(snapshot.tree.children.at(-1)).toMatchObject({ name: 'Meine Arbeit', kind: 'group' })
    expect(parseManifest(fs.files.get('project.toml')!)).toMatchObject({
      ok: true,
      value: { manifest: { titelei: { subtitle: 'Untertitel', date: '2026-03-01' } } },
    })
    // The work the project has keeps its entry; the new one is added.
    expect(fs.files.get('library.bib')).toContain('Schon da')
    expect(fs.files.get('library.bib')).toContain('@book{kant')
    expect(written.problems.map((p) => [p.kind, p.sheet, p.detail])).toEqual([
      ['element', 1, 'underline'],
      ['key_taken', -2, 'weber'],
      ['citation', -2, 'fehlt'],
    ])
  })

  it('names the literature files of the document, read where they are', async () => {
    const fs = withLibrary()
    fs.put(
      '/Users/a/thesis/lit.bib',
      '@book{kant,\n  title = {Kritik},\n}\n@book{weber,\n  title = {Anders},\n}\n',
    )
    const session = await open(fs)
    const written = expectOk(
      await session.importDocument({
        ...input(),
        libraries: [{ path: '/Users/a/thesis/lit.bib', keys: ['kant', 'weber'] }],
        works: [],
      }),
    )
    // The file is one of the project's now, after its own: nothing is copied.
    expect(session.snapshot().bibliographyFiles.map((file) => file.path)).toEqual([
      'library.bib',
      '/Users/a/thesis/lit.bib',
    ])
    expect(fs.files.get('library.bib')).not.toContain('kant')
    expect(fs.files.get('/Users/a/thesis/lit.bib')).toContain('Kritik')
    // The project's work keeps its key; what is in neither is said.
    expect(written.problems.map((p) => [p.kind, p.detail])).toEqual([
      ['element', 'underline'],
      ['key_taken', 'weber'],
      ['citation', 'fehlt'],
    ])
  })

  it('refuses to name a file that is no literature file', async () => {
    const session = await open(withLibrary())
    const written = expectOk(
      await session.importDocument({
        ...input(),
        libraries: [
          { path: '../outside.bib', keys: [] },
          { path: '/a/lit.yaml', keys: [] },
        ],
        works: [],
      }),
    )
    expect(session.snapshot().bibliographyFiles.map((file) => file.path)).toEqual(['library.bib'])
    expect(written.problems.filter((p) => p.kind === 'bibliography').map((p) => p.detail)).toEqual([
      '../outside.bib',
      '/a/lit.yaml',
    ])
  })

  it('gives the group a name that is free', async () => {
    const session = await open(withLibrary())
    expectOk(await session.importDocument(input()))
    expect(expectOk(await session.importDocument(input())).group).toBe('Meine Arbeit (2)')
  })

  it('lets the abstract lead the group when the Titelei has one', async () => {
    const fs = withLibrary()
    fs.put('titelei/abstract.typ', 'Eigene Zusammenfassung.')
    const session = await open(fs)
    const written = expectOk(await session.importDocument(input()))
    expect(written.abstract).toBeNull()
    expect(written.sheets).toHaveLength(3)
    expect(fs.files.get(`content/${written.sheets[0]}`)).toBe('Kurz.\n')
    // What was said of the second sheet is said of the third.
    expect(written.problems[0]).toMatchObject({ kind: 'element', sheet: 2 })
  })

  it('leaves the project as it was when something fails', async () => {
    const fs = withLibrary()
    const session = await open(fs)
    const before = fs.files.get('project.toml')
    fs.failWrite = (path) => path === 'library.bib'
    const result = await session.importDocument(input())
    expect(result.ok).toBe(false)
    expect(fs.files.get('project.toml')).toBe(before)
    expect([...fs.files.keys()].some((path) => path.includes('Meine Arbeit'))).toBe(false)
    expect(fs.bytes.has('assets/bild.png')).toBe(false)
    expect(fs.trashed).toContain('assets/bild.png')
    expect(session.snapshot().tree.children.some((node) => node.name === 'Meine Arbeit')).toBe(
      false,
    )
  })
})
