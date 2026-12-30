import { beforeEach, describe, expect, it } from 'vitest'
import { fakeMark, fakeZotero } from '../testing/fakeZotero'
import type { FakeZotero } from '../testing/fakeZotero'
import type { PdfPages } from '../ports'
import { areaOf, emptyCopy, readCopy, writeCopy } from './copy'
import type { ZoteroCopy } from './copy'
import { countMarks, markedLibrary } from './library'
import { surveyFiles, syncLibrary } from './sync'
import { readLibrary } from '../bib/library'

let zotero: FakeZotero
const sync = (copy: ZoteroCopy) => syncLibrary(zotero, copy, { now: () => 1000 })
async function synced(copy: ZoteroCopy = emptyCopy()): Promise<ZoteroCopy> {
  const result = await sync(copy)
  if (result.state !== 'done') throw new Error(result.state)
  return result.copy
}

beforeEach(() => {
  zotero = fakeZotero()
  zotero.put('WORK0001', { itemType: 'book', title: 'Ein Buch', citationKey: 'muster2001' })
  zotero.put('WORK0002', { itemType: 'book', title: 'Ohne Marken' })
  zotero.put('FILE0001', {
    itemType: 'attachment',
    contentType: 'application/pdf',
    parentItem: 'WORK0001',
  })
  zotero.put('FILE0002', { itemType: 'attachment', contentType: 'application/pdf' })
  zotero.put('MARK0001', fakeMark('FILE0001', 2))
  zotero.put('MARK0002', fakeMark('FILE0001', 4))
  zotero.put('MARK0003', fakeMark('FILE0002', 0))
})

describe('the copy of the library', () => {
  it('holds the marks, their files, and every work', async () => {
    const copy = await synced()
    expect([...copy.marks.keys()].sort()).toEqual(['MARK0001', 'MARK0002', 'MARK0003'])
    expect([...copy.files.keys()].sort()).toEqual(['FILE0001', 'FILE0002'])
    // A work without marks too; a loose file is no work.
    expect([...copy.works.keys()].sort()).toEqual(['WORK0001', 'WORK0002'])
    expect([...copy.skipped.keys()]).toEqual(['FILE0002'])
    expect(countMarks(copy)).toEqual({ marks: 3, works: 2 })
    zotero.asked = []
    zotero.put('MARK0001', {})
    await synced(copy)
    expect(zotero.asked.filter((path) => path.includes('itemKey=FILE0002'))).toEqual([])
  })

  it('asks once while nothing changed', async () => {
    const copy = await synced()
    zotero.asked = []
    expect(await sync(copy)).toMatchObject({ state: 'done', changed: false })
    expect(zotero.asked).toHaveLength(1)
  })

  it('reads only what is new or changed, and notices what is gone', async () => {
    const copy = await synced()
    zotero.put('MARK0002', { annotationText: 'Ein anderer Satz.' })
    zotero.put('MARK0004', fakeMark('FILE0001', 9))
    zotero.delete('MARK0003')
    zotero.asked = []
    const next = await synced(copy)
    expect([...next.marks.keys()].sort()).toEqual(['MARK0001', 'MARK0002', 'MARK0004'])
    expect(next.marks.get('MARK0002')?.text).toBe('Ein anderer Satz.')
    // The file without a mark goes with it.
    expect([...next.files.keys()]).toEqual(['FILE0001'])
    expect(zotero.asked.filter((path) => path.includes('itemKey='))).toEqual([
      '/items?itemType=annotation&itemKey=MARK0002,MARK0004',
    ])
    // The copy it began with is as it was.
    expect(copy.marks.size).toBe(3)
  })

  it('begins anew with another library', async () => {
    const copy = await synced()
    zotero = fakeZotero('OtherServer1')
    zotero.put('FILE0009', { itemType: 'attachment', contentType: 'application/pdf' })
    zotero.put('MARK0001', fakeMark('FILE0009', 7))
    const next = await synced(copy)
    expect(next.server).toBe('OtherServer1')
    expect([...next.marks.values()].map((mark) => mark.file)).toEqual(['FILE0009'])
  })

  it('goes on where it was broken off', async () => {
    const get = zotero.get
    zotero.get = (path) =>
      path.startsWith('/items/top') ? Promise.resolve({ kind: 'closed' }) : get(path)
    const broken = await sync(emptyCopy())
    expect(broken).toMatchObject({ state: 'closed', changed: true })
    if (broken.state !== 'closed') return
    expect(broken.copy.version).toBeNull()
    zotero.get = get
    zotero.asked = []
    const copy = await synced(broken.copy)
    expect(copy.works.size).toBe(2)
    expect(zotero.asked.filter((path) => path.includes('itemKey=MARK'))).toEqual([])
  })

  it('says when Zotero is closed, does not allow it, or is too old', async () => {
    const copy = await synced()
    zotero.mode = 'closed'
    expect(await sync(copy)).toMatchObject({ state: 'closed', copy, changed: false })
    zotero.mode = 'denied'
    expect(await sync(copy)).toMatchObject({ state: 'denied', copy })
    zotero.mode = 'open'
    zotero.server = null
    expect(await sync(copy)).toEqual({ state: 'outdated' })
  })

  it('does not ask again for a mark of a kind it does not know', async () => {
    zotero.put('MARK0005', fakeMark('FILE0001', 1, { annotationType: 'hologram' }))
    const copy = await synced()
    expect(copy.marks.has('MARK0005')).toBe(false)
    zotero.put('MARK0001', {})
    zotero.asked = []
    await synced(copy)
    expect(zotero.asked.some((path) => path.includes('MARK0005'))).toBe(false)
  })
})

const FRAME = { width: 400, height: 600, matrix: [1, 0, 0, -1, 0, 600] as const }
/** A PDF of forty pages, printed 184 higher than they are counted. */
const pdf = (read: number[][] = []): PdfPages => ({
  read: (path, { pages, places }) => {
    read.push([...pages])
    return Promise.resolve(
      path === '/books/one.pdf'
        ? {
            survey: {
              total: 40,
              numbers: new Map(
                pages.filter((page) => page < 40).map((page) => [page, [[page + 185, 0.1, 0.05]]]),
              ),
              wide: new Map(),
            },
            areas: new Map(
              places.map(({ key }) => [key, { frame: FRAME, text: `Unter ${key} steht dies.` }]),
            ),
          }
        : null,
    )
  },
})
const survey = (copy: ZoteroCopy, read: number[][] = [], failed = new Set<string>()) =>
  surveyFiles(
    copy,
    { api: zotero, pdf: pdf(read) },
    { failed, onFile: () => {}, stopped: () => false },
  )

describe('the numbers printed in the files', () => {
  beforeEach(() => void zotero.files.set('FILE0001', '/books/one.pdf'))

  it('are read around the marks, once', async () => {
    const copy = await synced()
    const read: number[][] = []
    const failed = new Set<string>()
    await survey(copy, read, failed)
    expect(read).toEqual([Array.from({ length: 17 }, (_, i) => i)])
    // The other file is not on this computer: it is not looked for again in this run.
    expect(failed).toEqual(new Set(['FILE0002']))
    await survey(copy, read, failed)
    expect(read).toHaveLength(1)
    zotero.put('MARK0004', fakeMark('FILE0001', 10))
    await survey(await synced(copy), read, failed)
    expect(read[1]).toEqual([17, 18, 19, 20, 21, 22])
  })

  it('give the marks of the project’s works their pages', async () => {
    const copy = await synced()
    await survey(copy)
    const { entries } = readLibrary({
      format: 'csl-json',
      text: '[{"id":"muster2001","type":"book","title":"Ein Buch"}]',
    })
    const library = markedLibrary(copy, entries, new Map())
    expect(library.works.map((work) => [work.key, work.marks.map((mark) => mark.page)])).toEqual([
      [
        'muster2001',
        [
          { state: 'corrected', page: '187', offset: 184, by: 'text' },
          { state: 'corrected', page: '189', offset: 184, by: 'text' },
        ],
      ],
    ])
    // The work without marks, which the literature does not have, is counted by its collections.
    expect(library.unmatched).toEqual({ works: 1, marks: 1, outside: [[]] })
    expect(library.works[0]?.item).toBe('WORK0001')
    const said = markedLibrary(copy, entries, new Map([['FILE0001', [{ page: 0, offset: 10 }]]]))
    expect(said.works[0]?.marks[0]?.page).toMatchObject({ page: '13', by: 'writer' })
  })
})

it('reads what is under a picture once, and again when it was moved', async () => {
  zotero.files.set('FILE0001', '/books/one.pdf')
  const picture = (x: number) =>
    fakeMark('FILE0001', 3, {
      annotationType: 'image',
      annotationPosition: JSON.stringify({ pageIndex: 3, rects: [[x, 100, 200, 200]] }),
    })
  zotero.put('MARK0004', picture(50))
  const copy = await synced()
  const read: number[][] = []
  await survey(copy, read)
  expect(areaOf(copy, copy.marks.get('MARK0004')!)?.text).toBe('Unter MARK0004 steht dies.')
  await survey(copy, read)
  expect(read).toHaveLength(1)
  zotero.put('MARK0004', picture(60))
  const moved = await synced(copy)
  expect(areaOf(moved, moved.marks.get('MARK0004')!)).toBeNull()
  await survey(moved, read)
  // Only its place: the numbers of the pages are known.
  expect(read[1]).toEqual([])
  expect(areaOf(moved, moved.marks.get('MARK0004')!)).not.toBeNull()
  zotero.delete('MARK0004')
  expect((await synced(moved)).areas.size).toBe(0)
})

it('is the same after it was written down', async () => {
  zotero.files.set('FILE0001', '/books/one.pdf')
  const copy = await synced()
  await survey(copy)
  expect(readCopy(writeCopy(copy))).toEqual(copy)
  for (const none of ['', '{}', 'null', '{"format":2,"server":"x","marks":[{}]}'])
    expect(readCopy(none)).toBeNull()
  expect(readCopy(writeCopy(copy).replace('"format":2', '"format":99'))).toBeNull()
})

it('takes over what an earlier version kept, and reads again what it did not', async () => {
  zotero.files.set('FILE0001', '/books/one.pdf')
  const copy = await synced()
  await survey(copy)
  const { printed, ...rest } = JSON.parse(writeCopy(copy)) as Record<string, unknown>
  expect(printed).toBeDefined()
  const marks = (rest['marks'] as Record<string, unknown>[]).map(({ lines: _, ...mark }) => mark)
  const older = readCopy(
    JSON.stringify({ ...rest, marks, surveys: [['FILE0001', 1, 40, [[4, [189]]]]] }),
  )!
  expect(older.marks.size).toBe(copy.marks.size)
  expect(older.surveys.size).toBe(0)
  const now = await synced(older)
  await survey(now)
  expect(now).toEqual(copy)
  // Once, and not at every look.
  zotero.asked = []
  zotero.put('MARK0009', fakeMark('FILE0001', 2))
  await synced(now)
  expect(zotero.asked.some((path) => path.includes('itemKey=MARK0001'))).toBe(false)
})

it('keeps the collections, and follows where the works are put', async () => {
  zotero.putCollection('SAMM0001', 'Dissertation')
  zotero.putCollection('SAMM0002', 'Theorie', 'SAMM0001')
  zotero.put('WORK0001', { collections: ['SAMM0002', 'GONE0001'] })
  const copy = await synced()
  expect([...copy.collections.values()]).toEqual([
    expect.objectContaining({ key: 'SAMM0001', name: 'Dissertation', parent: null }),
    expect.objectContaining({ key: 'SAMM0002', name: 'Theorie', parent: 'SAMM0001' }),
  ])
  expect(copy.works.get('WORK0001')?.collections).toEqual(['SAMM0002', 'GONE0001'])
  zotero.asked = []
  await synced(copy)
  // Something else changed: only their versions are asked for.
  zotero.put('MARK0001', {})
  await synced(copy)
  expect(zotero.asked.filter((path) => path.startsWith('/collections'))).toEqual([
    '/collections?format=versions',
  ])
  zotero.putCollection('SAMM0002', 'Theorie der Stadt', 'SAMM0001')
  zotero.delete('SAMM0001')
  zotero.put('WORK0001', { collections: [] })
  const later = await synced(copy)
  expect([...later.collections.values()].map(({ name, parent }) => [name, parent])).toEqual([
    ['Theorie der Stadt', 'SAMM0001'],
  ])
  expect(later.works.get('WORK0001')?.collections).toEqual([])
})

it('lists the works without marks of the literature too', async () => {
  zotero.putCollection('SAMM0001', 'Dissertation')
  zotero.put('WORK0002', { citationKey: 'leer1999', collections: ['SAMM0001'] })
  zotero.put('WORK0003', { itemType: 'book', title: 'Fremd', collections: ['SAMM0001'] })
  const copy = await synced()
  const { entries } = readLibrary({
    format: 'csl-json',
    text: '[{"id":"muster2001","type":"book"},{"id":"leer1999","type":"book"}]',
  })
  const library = markedLibrary(copy, entries, new Map())
  expect(
    library.works.map(({ key, marks, collections }) => [key, marks.length, collections]),
  ).toEqual([
    ['muster2001', 2, []],
    ['leer1999', 0, ['SAMM0001']],
  ])
  expect(library.unmatched.outside).toEqual([['SAMM0001']])
})

it('goes through a copy that has only the marked works again', () => {
  const old = JSON.parse(writeCopy({ ...emptyCopy('S'), version: 7 }))
  delete old.skipped
  expect(readCopy(JSON.stringify(old))).toMatchObject({ version: null, skipped: new Map() })
  expect(readCopy(writeCopy({ ...emptyCopy('S'), version: 7 }))?.version).toBe(7)
})

it('reads a copy from before the collections, and its works anew', () => {
  const old = JSON.parse(
    writeCopy({
      ...emptyCopy('S'),
      works: new Map([
        [
          'WORK0001',
          {
            key: 'WORK0001',
            version: 4,
            type: 'book',
            citationKey: 'a',
            doi: null,
            title: 'T',
            names: [],
            year: null,
            pages: null,
            collections: [],
          },
        ],
      ]),
    }),
  )
  delete old.collections
  delete old.works[0].collections
  const copy = readCopy(JSON.stringify(old))!
  expect(copy.collections.size).toBe(0)
  expect(copy.works.get('WORK0001')).toMatchObject({ version: -1, collections: [] })
})
