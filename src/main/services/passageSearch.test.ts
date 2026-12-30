import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readLibrary } from '@core/bib/library'
import type { Passage } from '@core/passages/cut'
import { DIMENSIONS, joinParts, toBytes, writeIndexed } from '@core/passages/store'
import { packWords, signOf, stems } from '@core/passages/words'
import type { Embedder } from '@core/ports'
import { fakeZotero } from '@core/testing/fakeZotero'
import type { FakeZotero } from '@core/testing/fakeZotero'
import { emptyCopy } from '@core/zotero/copy'
import type { ZoteroCopy } from '@core/zotero/copy'
import { syncLibrary } from '@core/zotero/sync'
import { createLookup } from './passageLookup'
import { createPassageSearch } from './passageSearch'

/** A model for the tests: texts are near to each other when they share words. */
const vectorOf = (text: string): Float32Array => {
  const out = new Float32Array(DIMENSIONS)
  for (const word of stems(text)) out[signOf(word) % DIMENSIONS]! += 1
  const length = Math.hypot(...out) || 1
  return out.map((n) => n / length)
}
const embed: Embedder['embed'] = (texts) =>
  Promise.resolve(Float32Array.from(texts.flatMap((text) => [...vectorOf(text)])))

let dir: string
let zotero: FakeZotero
let copy: ZoteroCopy
/** The files that were read, each with its work. */
let signs: Map<string, { sign: string; work: string }>

const { entries } = readLibrary(
  '@book{urry, title={The Tourist Gaze}, author={Urry, John}, year={1990}}' +
    '@book{eade, title={Contesting the Sacred}, author={Eade, John}, year={1991}}',
)

const GAZE = 'Tourists look at places through signs. The gaze is made by photographs.'
const SACRED = 'Pilgrims come to the shrine with many meanings. The shrine takes them all.'
const TOWN = 'The town built new roads. Traffic grew every year.'

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ezetta-search-'))
  zotero = fakeZotero()
  copy = emptyCopy()
  signs = new Map()
  await add('URRY0001', { title: 'The Tourist Gaze', date: '1990' }, 'Urry', [GAZE, TOWN])
  await add('EADE0001', { title: 'Contesting the Sacred', date: '1991' }, 'Eade', [TOWN, SACRED])
  await add('ELSE0001', { title: 'Roads and their Towns', pages: '185-186' }, 'Weg', [TOWN, TOWN])
})
afterEach(() => rm(dir, { recursive: true, force: true }))

/** A work with its PDF, whose first passage is on page 1 and the others on page 2. */
async function add(
  key: string,
  data: Record<string, unknown>,
  name: string,
  texts: string[],
): Promise<void> {
  const file = `F${key.slice(1)}`
  const creators = [{ creatorType: 'author', lastName: name, firstName: 'A.' }]
  zotero.put(key, { itemType: 'book', creators, ...data })
  zotero.put(file, { itemType: 'attachment', contentType: 'application/pdf', parentItem: key })
  const passages = texts.map((text, i): Passage => {
    const half = i === 0 ? 0 : 2
    return { text, from: half, to: half, turns: [] }
  })
  const survey = { total: 2, numbers: new Map(), wide: new Map() }
  const vectors = Float32Array.from(texts.flatMap((text) => [...vectorOf(text)]))
  await writeFile(
    join(dir, `${file}.passages`),
    joinParts(
      gzipSync(writeIndexed({ passages, survey, labels: null })),
      packWords(texts),
      toBytes(vectors),
    ),
  )
  signs.set(file, { sign: '1', work: key })
  const result = await syncLibrary(zotero, copy, { now: () => 1 })
  if (result.state === 'done') copy = result.copy
}

const search = () =>
  createPassageSearch({
    dir,
    embedder: { embed, stop() {} },
    indexed: () =>
      [...signs].map(([key, { sign, work }]) => ({
        file: { key, version: 1, work, kind: 'pdf' as const },
        sign,
      })),
    copy: () => copy,
    corrections: () => [],
    thread: { ...createLookup(), stop() {} },
  })

describe('the works that fit a paragraph', () => {
  it('come with the place, the nearest sentence in it and what is known of the work', async () => {
    zotero.put('MARK0001', {
      itemType: 'annotation',
      annotationType: 'highlight',
      parentItem: 'FRRY0001',
      annotationText: 'The gaze is made by photographs',
      annotationPageLabel: '1',
      annotationPosition: '{"pageIndex":0,"rects":[[1,1,2,2]]}',
      annotationSortIndex: '00000|000000|00000',
    })
    const result = await syncLibrary(zotero, copy, { now: () => 1 })
    if (result.state === 'done') copy = result.copy
    const found = await search().find(
      { words: 'What does the gaze of photographs do?', around: '', cited: [] },
      entries,
    )
    expect(found.searched).toBe(3)
    const [first] = found.works
    expect(first).toMatchObject({
      item: 'URRY0001',
      key: 'urry',
      names: ['Urry'],
      year: '1990',
      marks: 1,
    })
    const place = first!.places[0]!
    expect(place).toMatchObject({
      file: 'FRRY0001',
      count: 1,
      page: null,
      text: GAZE,
      marked: 'here',
    })
    expect(place.text.slice(place.from, place.to)).toContain('The gaze is made by photographs.')
    expect(first!.places[1]).toMatchObject({ count: 2, marked: null })
  })

  it('can be cited there already, and one the literature lacks has no key', async () => {
    const asked = { words: 'Neue Straßen: The town built new roads.', around: '', cited: ['urry'] }
    const { works } = await search().find(asked, entries)
    expect(works.map(({ item }) => item)).toContain('URRY0001')
    expect(works[0]).toMatchObject({ item: 'ELSE0001', key: null })
    // Its pages in the journal say what is printed on a PDF of just as many.
    expect(works[0]!.places.map(({ page }) => page).sort()).toEqual(['185', '186'])
  })

  it('are near to what stands around a few words, too', async () => {
    const { works } = await search().find({ words: 'It does.', around: GAZE, cited: [] }, entries)
    expect(works[0]).toMatchObject({ item: 'URRY0001' })
    expect(works[0]!.places[0]!.text).toBe(GAZE)
  })

  it('begin with the one that has the same words, which are what is shown', async () => {
    const words = 'He writes that pilgrims come to the shrine with many meanings, as tourists do.'
    const asked = { words, around: `${GAZE} ${GAZE}`, cited: ['eade'] }
    const { works } = await search().find(asked, entries)
    const [first, second] = works
    expect(first).toMatchObject({ item: 'EADE0001', key: 'eade' })
    const place = first!.places[0]!
    expect(place).toMatchObject({ same: true, count: 2 })
    expect(place.text.slice(place.from, place.to)).toBe(
      'Pilgrims come to the shrine with many meanings.',
    )
    expect(second!.places[0]!.same).toBe(false)
  })

  it('that are cited there take no place from the others', async () => {
    for (let i = 1; i <= 9; i += 1)
      await add(`MORE000${i}`, { title: `Town number ${i}`, citationKey: `more${i}` }, 'Viel', [
        TOWN,
      ])
    const words = 'Neue Straßen: roads and traffic.'
    const all = await search().find({ words, around: '', cited: [] }, entries)
    expect(all.works).toHaveLength(8)
    const some = await search().find({ words, around: '', cited: ['urry', 'eade'] }, entries)
    const others = some.works.filter(({ key }) => key !== 'urry' && key !== 'eade')
    expect(others).toHaveLength(8)
  })

  it('has a work that is in the library twice once', async () => {
    await add('ERRY0002', { title: 'The tourist gaze' }, 'Urry', [GAZE])
    const { works, searched } = await search().find({ words: GAZE, around: '', cited: [] }, entries)
    expect(searched).toBe(3)
    expect(works.filter(({ title }) => /gaze/i.test(title))).toHaveLength(1)
    expect(works[0]).toMatchObject({ item: 'URRY0001', key: 'urry' })
  })

  it('leaves out a file that is damaged or gone, and reads one that is new', async () => {
    const one = search()
    await writeFile(join(dir, 'FRRY0001.passages'), 'kaputt')
    signs.set('FGONE001', { sign: '1', work: 'URRY0001' })
    const asked = { words: GAZE, around: '', cited: [] }
    expect((await one.find(asked, entries)).works.map(({ item }) => item)).not.toContain('URRY0001')
    await add('URRY0001', {}, 'Urry', [GAZE])
    signs.set('FRRY0001', { sign: '2', work: 'URRY0001' })
    expect((await one.find(asked, entries)).works[0]!.item).toBe('URRY0001')
  })

  it('are none before anything was read', async () => {
    signs.clear()
    expect(await search().ask(['wann'], entries)).toMatchObject({ searched: 0, passages: [] })
    expect(await search().nearest('wann', entries)).toEqual({ searched: 0, passages: [] })
    expect(await search().find({ words: GAZE, around: '', cited: [] }, entries)).toEqual({
      searched: 0,
      works: [],
    })
  })
})

describe('the passages that may answer a question', () => {
  it('come by work as they stand there, with their pages', async () => {
    const wordings = ['Was sagt Uryr zur Rolle der Straßen?', 'photographs of the gaze', ' ']
    const found = await search().ask(wordings, entries)
    expect(found.searched).toBe(3)
    expect(found.passages.map(({ item }) => item).slice(0, 2)).toEqual(['URRY0001', 'URRY0001'])
    expect(found.passages).toHaveLength(6)
    const [first, second] = found.passages
    expect(first).toMatchObject({ key: 'urry', names: ['Urry'], text: GAZE, year: '1990' })
    expect(first!.pages).toEqual([{ at: 0, count: 1, page: null }])
    expect(second).toMatchObject({ text: TOWN, pages: [{ count: 2 }] })
    expect(first!.score).toBeGreaterThan(second!.score)
  })

  it('come the nearest first for the writer, with the sentences that are nearest', async () => {
    const { searched, passages } = await search().nearest(' photographs of the gaze ', entries)
    expect(searched).toBe(3)
    expect(passages).toHaveLength(6)
    const [first] = passages
    expect(first).toMatchObject({ key: 'urry', text: GAZE })
    expect(first!.text.slice(first!.from, first!.to)).toContain('The gaze is made by photographs.')
    const scores = passages.map(({ score }) => score)
    expect(scores).toEqual([...scores].sort((a, b) => b - a))
    expect(await search().nearest(' ', entries)).toEqual({ searched: 0, passages: [] })
  })

  it('show the sentence with the year when a time is asked for', async () => {
    const idle = 'Nobody knew the mill by then, and few people ever went to see it at all.'
    const filler =
      'The river ran on past the houses while the children played beside the water there.'
    const text = `The mill of the valley stood for long. ${filler} ${idle} ${filler} It burned in 1871.`
    await add('LONG0001', { title: 'Something else', date: '1999' }, 'Muster', [text])
    const shown = async (question: string): Promise<string> => {
      const one = (await search().nearest(question, entries)).passages.find((p) => p.text === text)!
      return one.text.slice(one.from, one.to)
    }
    expect(await shown('wann burned it')).toContain('1871')
  })

  it('come with what stands beside them, and with what only shares words', async () => {
    const all = Array.from({ length: 30 }, (_, i) => `${TOWN} Nummer ${i}.`)
    all[20] = 'Nebenbei: Die Laterne von Eschweiler kam 1870.'
    await add('LONG0001', { title: 'Something else', date: '1999' }, 'Muster', all)
    const found = await search().ask(['wann kam sie', 'Laterne Eschweiler', 'lantern'], entries)
    const everything = [...found.passages, ...found.worded]
    const lantern = everything.filter(({ text }) => text === all[20])
    expect(lantern).toHaveLength(1)
    expect(lantern[0]).toMatchObject({ before: all[19], after: all[21] })
  })

  it('are looked for by the name of an author, too', async () => {
    await add('LONG0001', { title: 'Something else', date: '1999' }, 'MacCannell', [TOWN])
    const { named } = await search().ask(['was sagt McCannel'], entries)
    expect(named).toEqual(['MacCannell'])
  })
})
