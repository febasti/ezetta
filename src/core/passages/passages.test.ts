import { describe, expect, it } from 'vitest'
import { fakeZotero } from '../testing/fakeZotero'
import { readWork } from '../zotero/read'
import type { ZoteroCollection, ZoteroWork } from '../zotero/model'
import { closeUp, cutPassages } from './cut'
import { collectionChoices, emptyFileList, readFileList, wantedFiles, withAllBelow } from './files'
import { pageText } from './pageText'
import { DIMENSIONS, likeness, readIndexed, toBytes, writeIndexed } from './store'
import { tokenizer } from './tokens'

/** Sentences of ten words, each with its number as a word. */
const names = ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun']
const sentences = (count: number, from = 0): string =>
  Array.from(
    { length: count },
    (_, i) => `Satz ${names[(i + from) % 10]} geht langsam durch die alte Stadt am Fluss.`,
  ).join(' ')

describe('cutting a PDF into passages', () => {
  it('ends a passage with a sentence, and leaves no word out', () => {
    const passages = cutPassages([{ half: 0, text: sentences(70) }])!
    expect(passages.length).toBeGreaterThan(2)
    for (const { text } of passages) expect(text).toMatch(/\.$/)
    expect(passages.map(({ text }) => text).join(' ')).toBe(sentences(70))
  })

  it('knows the pages a passage begins and ends on', () => {
    const passages = cutPassages([
      { half: 0, text: sentences(10) },
      { half: 2, text: sentences(10) },
      { half: 4, text: sentences(30) },
    ])!
    expect(passages[0]).toMatchObject({ from: 0, to: 2 })
    expect(passages.at(-1)).toMatchObject({ to: 4 })
    // Where in the first one the second page begins.
    const turn = passages[0]!.text.length - passages[0]!.text.slice(sentences(10).length + 1).length
    expect(passages[0]!.turns).toEqual([[turn, 2]])
    expect(passages.at(-1)!.turns).toEqual([])
  })

  it('puts a word together that a line had divided', () => {
    const [passage] = cutPassages([
      { half: 0, text: `Eine Öffent-\nlichkeit und die Vor-\nund Nachteile. ${sentences(6)}` },
    ])!
    expect(passage!.text).toContain('Eine Öffentlichkeit und die Vor- und Nachteile.')
  })

  it('closes up words whose letters stand apart', () => {
    expect(closeUp('die H o m e r i c heroes, M a r y S m i t h, C A T O.')).toBe(
      'die Homeric heroes, Mary Smith, CATO.',
    )
    // Three are initials or a formula, and a letter with others at it is a word already.
    expect(closeUp('J. R. R. und a b c, l’a b c d')).toBe('J. R. R. und a b c, l’a b c d')
  })

  it('gives the few words left over to the last passage', () => {
    // Twenty sentences of ten words are one passage; two more are too few for another.
    const passages = cutPassages([{ half: 0, text: sentences(20) }])!
    expect(passages).toHaveLength(1)
  })

  it('leaves out lists of works and indexes', () => {
    const works = Array.from(
      { length: 25 },
      (_, i) => `Muster, A. (19${50 + i}). Stadt und Raum. Verlag Beispiel, S. ${i + 1}.`,
    ).join(' ')
    const index = Array.from({ length: 80 }, (_, i) => `Markt, ${i + 10}, ${i + 90}`).join(' ')
    expect(cutPassages([{ half: 0, text: works }])).toEqual([])
    expect(cutPassages([{ half: 0, text: index }])).toEqual([])
  })

  it('says of a scan that it has no text', () => {
    expect(cutPassages([])).toBeNull()
    expect(
      cutPassages([
        { half: 0, text: 'Archiv' },
        { half: 2, text: '' },
      ]),
    ).toBeNull()
  })
})

describe('the text of a page', () => {
  const run = (text: string, x: number, width = 200) => ({ text, x, width, ends: true })

  it('keeps the order of the PDF', () => {
    expect(pageText([run('eins', 300), run('zwei', 50)], 3, { width: 600, height: 800 })).toEqual([
      { half: 6, text: 'eins\nzwei\n' },
    ])
  })

  it('reads an open book as two pages', () => {
    const lines = [run('links', 50), run('rechts', 450), run('unten', 50)]
    expect(pageText(lines, 1, { width: 800, height: 600 })).toEqual([
      { half: 2, text: 'links\nunten\n' },
      { half: 3, text: 'rechts\n' },
    ])
  })

  it('does not cut a slide in two', () => {
    const lines = [run('Ein Titel über alles', 100, 600), run('links', 50), run('rechts', 450)]
    expect(pageText(lines, 0, { width: 800, height: 600 })).toHaveLength(1)
  })
})

describe('the tokens of a text', () => {
  const tokens = tokenizer({
    model: {
      vocab: { a: 1, b: 2, ab: 3, Ġ: 4, Ġab: 5, abab: 6 },
      merges: ['a b', ['Ġ', 'ab'], 'ab ab'],
    },
  })

  it('puts pairs together in the order of the file', () => {
    expect(tokens('ab abab')).toEqual([179934, 3, 5, 3, 179938])
    expect(tokens('ab ab')).toEqual([179934, 3, 5, 179938])
  })

  it('leaves out what the model has no sign for, and cuts what is too long', () => {
    expect(tokens('aü')).toEqual([179934, 1, 179938])
    const long = tokens('ab ab'.repeat(600))
    expect(long).toHaveLength(512)
    expect(long.at(-1)).toBe(179938)
  })
})

describe('what is kept of a PDF', () => {
  it('is read back as it was written', () => {
    const text = {
      passages: [{ text: 'Ein Satz.', from: 2, to: 3, turns: [[4, 3] as [number, number]] }],
      survey: { total: 2, numbers: new Map([[1, [[17, 0.5, 0.9] as const]]]), wide: new Map() },
      labels: ['i', '1'],
    }
    expect(readIndexed(writeIndexed(text))).toEqual(text)
    expect(readIndexed('{"format":0}')).toBeNull()
    expect(readIndexed('nichts')).toBeNull()
  })

  it('keeps the direction of a vector in one byte a number', () => {
    const vectors = Float32Array.from({ length: 2 * DIMENSIONS }, (_, i) => Math.sin(i * 1.7) / 20)
    const bytes = toBytes(vectors)
    expect(bytes).toHaveLength(vectors.length)
    for (const at of [0, DIMENSIONS])
      expect(
        likeness(bytes.subarray(at, at + DIMENSIONS), vectors.subarray(at, at + DIMENSIONS)),
      ).toBeGreaterThan(0.9999)
    expect(toBytes(new Float32Array(DIMENSIONS)).every((byte) => byte === 0)).toBe(true)
  })
})

describe('the files of the library', () => {
  const library = () => {
    const zotero = fakeZotero()
    const pdf = { itemType: 'attachment', contentType: 'application/pdf' }
    zotero.put('WORK0001', { itemType: 'book', title: 'Eins', collections: ['COLL0002'] })
    zotero.put('WORK0002', { itemType: 'book', title: 'Zwei', collections: ['COLL0003'] })
    zotero.put('WORK0003', { itemType: 'book', title: 'Drei' })
    for (const i of [1, 2, 3]) zotero.put(`FILE000${i}`, { ...pdf, parentItem: `WORK000${i}` })
    zotero.put('FILE0004', {
      itemType: 'attachment',
      contentType: 'text/html',
      parentItem: 'WORK0001',
    })
    zotero.put('FILE0005', pdf)
    return zotero
  }
  const collection = (key: string, name: string, parent: string | null = null) =>
    [key, { key, version: 1, name, parent }] as [string, ZoteroCollection]
  const collections = new Map([
    collection('COLL0001', 'Arbeit'),
    collection('COLL0002', 'Stadt', 'COLL0001'),
    collection('COLL0003', 'Anderes'),
  ])
  const works = new Map(
    [
      ['WORK0001', ['COLL0002']],
      ['WORK0002', ['COLL0003']],
      ['WORK0003', []],
    ].map(([key, within]) => [
      key as string,
      {
        ...readWork({ key: key as string, version: 1, data: { itemType: 'book' } })!,
        collections: within as string[],
      } as ZoteroWork,
    ]),
  )

  it('are read once, and then only what is new', async () => {
    const zotero = library()
    const { list, failure } = await readFileList(zotero, emptyFileList())
    expect(failure).toBeNull()
    expect([...list.files.keys()]).toHaveLength(5)
    zotero.put('FILE0006', {
      itemType: 'attachment',
      contentType: 'application/pdf',
      parentItem: 'WORK0003',
    })
    zotero.delete('FILE0002')
    zotero.asked.length = 0
    const next = await readFileList(zotero, list)
    expect(zotero.asked[1]).toBe('/items?itemType=attachment&itemKey=FILE0006')
    expect([...next.list.files.keys()].sort()).toEqual([
      'FILE0001',
      'FILE0003',
      'FILE0004',
      'FILE0005',
      'FILE0006',
    ])
  })

  it('are kept as they were while Zotero is closed', async () => {
    const zotero = library()
    const { list } = await readFileList(zotero, emptyFileList())
    zotero.mode = 'closed'
    expect(await readFileList(zotero, list)).toEqual({ list, failure: 'closed' })
  })

  it('belong to the index when they are PDFs of a chosen collection or one below it', async () => {
    const { list } = await readFileList(library(), emptyFileList())
    const keys = (chosen: string[]) =>
      wantedFiles(list, { works, collections }, chosen).map(({ key }) => key)
    expect(keys([])).toEqual([])
    expect(keys(['COLL0001'])).toEqual(['FILE0001'])
    expect(keys(['COLL0003', 'none'])).toEqual(['FILE0002', 'FILE0003'])
    expect([...withAllBelow(['COLL0001'], collections)]).toEqual(['COLL0001', 'COLL0002'])
  })

  it('offers the collections in their order, with the works below them', () => {
    expect(
      collectionChoices({ works, collections }).map(({ key, depth, works }) => [key, depth, works]),
    ).toEqual([
      ['COLL0003', 0, 1],
      ['COLL0001', 0, 1],
      ['COLL0002', 1, 1],
      ['none', 0, 1],
    ])
  })
})
