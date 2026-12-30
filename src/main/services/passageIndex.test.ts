import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DIMENSIONS, readIndexed, splitParts } from '@core/passages/store'
import { readWords } from '@core/passages/words'
import type { Embedder, PdfTexts } from '@core/ports'
import { fakeZotero } from '@core/testing/fakeZotero'
import type { FakeZotero } from '@core/testing/fakeZotero'
import { emptyCopy } from '@core/zotero/copy'
import type { ZoteroCopy } from '@core/zotero/copy'
import { syncLibrary } from '@core/zotero/sync'
import type { PassagesStatus } from '@shared/passages'
import { createPassages } from './passageIndex'
import type { PassagesChoice, PassagesDeps } from './passageIndex'

let dir: string
let zotero: FakeZotero
let copy: ZoteroCopy
/** The PDFs that were read, and how many texts went through the model. */
let read: string[]
let embedded: number
let battery: boolean
let said: PassagesStatus[]

const PDF = { itemType: 'attachment', contentType: 'application/pdf' }
const chosen: PassagesChoice = { on: true, collections: ['COLL0001'], paused: false }
const words = 'Ein Satz über die alte Stadt am Fluss und ihre Wege. '

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ezetta-passages-'))
  zotero = fakeZotero()
  copy = emptyCopy()
  read = []
  embedded = 0
  battery = false
  said = []
  zotero.putCollection('COLL0001', 'Arbeit')
  zotero.putCollection('COLL0002', 'Anderes')
  for (const i of [1, 2, 3]) await add(i, i === 3 ? 'COLL0002' : 'COLL0001')
})
afterEach(() => rm(dir, { recursive: true, force: true }))

async function add(i: number, collection: string, content = `PDF ${i}`): Promise<void> {
  const path = join(dir, `${i}.pdf`)
  await writeFile(path, content)
  zotero.put(`WORK000${i}`, { itemType: 'book', title: `Werk ${i}`, collections: [collection] })
  zotero.put(`FILE000${i}`, { ...PDF, parentItem: `WORK000${i}` })
  zotero.files.set(`FILE000${i}`, path)
}
async function sync(): Promise<void> {
  const result = await syncLibrary(zotero, copy, { now: () => 1 })
  if (result.state === 'done') copy = result.copy
}

const texts: PdfTexts = {
  readAll(path) {
    read.push(path.replace(/^.*[\\/]/, ''))
    const survey = { total: 1, numbers: new Map(), wide: new Map() }
    return Promise.resolve({ pages: [{ half: 0, text: words.repeat(45) }], survey, labels: null })
  },
}
const embedder: Embedder = {
  embed(list) {
    embedded += list.length
    return Promise.resolve(new Float32Array(list.length * DIMENSIONS).fill(0.1))
  },
  stop() {},
}
const service = (more: Partial<PassagesDeps> = {}) =>
  createPassages({
    dir: join(dir, 'index'),
    api: zotero,
    library: () => ({ state: zotero.mode === 'open' ? 'connected' : 'closed', copy }),
    texts,
    embedder,
    hasModel: () => true,
    onBattery: () => battery,
    emit: (status) => said.push(status),
    log: () => {},
    batteryMs: 5,
    ...more,
  })

describe('the index of passages', () => {
  it('holds the PDFs of the chosen collections, read or not', async () => {
    await sync()
    const passages = service()
    await passages.choose(chosen)
    await passages.look()
    expect(read).toEqual(['1.pdf', '2.pdf'])
    expect(passages.status()).toMatchObject({ state: 'done', files: { done: 2, of: 2 } })
    expect(passages.status().passages).toBe(embedded)

    const bytes = await readFile(join(dir, 'index', 'FILE0001.passages'))
    const parts = splitParts(bytes)!
    const text = readIndexed(gunzipSync(parts.texts).toString())!
    expect(text.passages.length * 2).toBe(embedded)
    expect(parts.vectors).toHaveLength(text.passages.length * DIMENSIONS)
    expect(readWords(parts.words)!.lengths).toHaveLength(text.passages.length)
    expect(passages.indexed().map(({ file }) => file.key)).toEqual(['FILE0001', 'FILE0002'])
  })

  it('goes on where it was, also after a new start, and reads only what is new', async () => {
    await sync()
    const first = service()
    await first.choose(chosen)
    await first.look()
    read = []
    await add(4, 'COLL0001')
    // Something about the first file is another, and not the file itself.
    zotero.put('FILE0001', { title: 'Volltext' })
    await writeFile(join(dir, '2.pdf'), 'eine neue Fassung')
    zotero.put('FILE0002', { title: 'Neu' })
    await sync()
    const next = service()
    await next.choose(chosen)
    await next.look()
    expect(read).toEqual(['2.pdf', '4.pdf'])
    expect(next.status()).toMatchObject({ state: 'done', files: { done: 3, of: 3 } })
  })

  it('stops when the writer says so, and goes on', async () => {
    await sync()
    const passages = service({
      texts: {
        async readAll(...asked) {
          void passages.choose({ ...chosen, paused: true })
          return texts.readAll(...asked)
        },
      },
    })
    await passages.choose(chosen)
    await passages.look()
    await expect.poll(() => passages.status().state).toBe('paused')
    expect(passages.status().files.done).toBeLessThan(2)
    // Paused, it is not begun again by something new in Zotero.
    await passages.look()
    expect(passages.status().state).toBe('paused')
  })

  it('waits for Zotero, and for the computer to be plugged in', async () => {
    await sync()
    const passages = service()
    zotero.mode = 'closed'
    await passages.choose(chosen)
    await passages.look()
    expect(passages.status().state).toBe('waiting')
    zotero.mode = 'open'
    battery = true
    for (const i of [4, 5, 6, 7]) await add(i, 'COLL0001')
    await sync()
    await passages.look()
    expect(passages.status()).toMatchObject({ state: 'battery', files: { done: 0, of: 6 } })
    battery = false
    await expect.poll(() => passages.status().state).toBe('done')
  })

  it('reads a few files on the battery too, and all when the writer says so', async () => {
    battery = true
    await sync()
    const passages = service({ batteryMs: 60_000 })
    await passages.choose(chosen)
    await passages.look()
    expect(passages.status()).toMatchObject({ state: 'done', files: { done: 2, of: 2 } })
    for (const i of [4, 5, 6, 7, 8, 9]) await add(i, 'COLL0001')
    await sync()
    await passages.look()
    expect(passages.status()).toMatchObject({ state: 'battery', files: { done: 2, of: 8 } })
    passages.goOn()
    await expect.poll(() => passages.status().state).toBe('done')
    expect(passages.status().files).toEqual({ done: 8, of: 8 })
  })

  it('waits when Zotero is closed between two files', async () => {
    await sync()
    const passages = service({
      texts: {
        readAll: (...asked) => {
          zotero.mode = 'closed'
          zotero.files.clear()
          return texts.readAll(...asked)
        },
      },
    })
    await passages.choose(chosen)
    await passages.look()
    expect(passages.status()).toMatchObject({
      state: 'waiting',
      files: { done: 1, of: 2 },
      unread: [],
    })
  })

  it('names what has no text, and what cannot be read', async () => {
    zotero.files.delete('FILE0002')
    await sync()
    const passages = service({
      texts: {
        readAll: async (...asked) => ({ ...(await texts.readAll(...asked))!, pages: [] }),
      },
    })
    await passages.choose(chosen)
    await passages.look()
    expect(passages.status()).toMatchObject({
      state: 'done',
      files: { done: 2, of: 2 },
      scans: ['Werk 1'],
      unread: ['Werk 2'],
    })
    expect(embedded).toBe(0)
  })

  it('goes on when a file Zotero names is not on the disk', async () => {
    await sync()
    await rm(join(dir, '1.pdf'))
    const passages = service()
    await passages.choose(chosen)
    await passages.look()
    expect(passages.status()).toMatchObject({ state: 'done', unread: ['Werk 1'] })
    expect(read).toEqual(['2.pdf'])
  })

  it('says when there is no model, when none is chosen, and when it cannot be run', async () => {
    await sync()
    const without = service({ hasModel: () => false })
    await without.choose(chosen)
    await without.look()
    expect(without.status().state).toBe('noModel')
    const none = service()
    await none.choose({ ...chosen, collections: [] })
    await none.look()
    expect(none.status().state).toBe('choose')
    const broken = service({ embedder: { ...embedder, embed: () => Promise.reject(new Error()) } })
    await broken.choose(chosen)
    await broken.look()
    // Not again and again: only when the writer asks for it.
    await broken.look()
    expect(broken.status()).toMatchObject({ state: 'failed', files: { done: 0, of: 2 } })
  })

  it('keeps a collection given up by mistake until the app starts anew', async () => {
    await sync()
    const passages = service()
    await passages.choose(chosen)
    await passages.look()
    await passages.choose({ ...chosen, collections: ['COLL0002'] })
    await passages.look()
    expect(passages.status().files).toEqual({ done: 1, of: 1 })
    read = []
    await passages.choose(chosen)
    await passages.look()
    expect(read).toEqual([])
    const next = service()
    await next.choose(chosen)
    await next.look()
    expect((await readdir(join(dir, 'index'))).sort()).toEqual([
      'FILE0001.passages',
      'FILE0002.passages',
      'index.json',
    ])
  })

  it('stays when it is switched off, and is deleted when the writer says so', async () => {
    await sync()
    const passages = service()
    await passages.choose(chosen)
    await passages.look()
    const before = passages.status().passages
    await passages.choose({ ...chosen, on: false })
    expect(passages.status().state).toBe('off')
    expect(passages.indexed()).toEqual([])
    await passages.choose(chosen)
    await passages.look()
    expect(passages.status()).toMatchObject({ state: 'done', passages: before })
    await passages.choose({ ...chosen, on: false })
    await passages.clear()
    expect(await readdir(dir)).not.toContain('index')
    // The writer's own files are as they were.
    expect(await readFile(join(dir, '1.pdf'), 'utf8')).toBe('PDF 1')
  })
})
