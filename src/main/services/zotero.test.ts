import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readLibrary } from '@core/bib/library'
import type { PdfPages, PdfPassages } from '@core/ports'
import type { MarkPlace } from '@core/zotero/around'
import { fakeMark, fakeZotero } from '@core/testing/fakeZotero'
import type { FakeZotero } from '@core/testing/fakeZotero'
import type { ZoteroStatus } from '@shared/zotero'
import { markedLibrarySchema, zoteroStatusSchema } from '@shared/zotero'
import { createZotero } from './zotero'
import type { SavePicture, ZoteroService } from './zotero'

let dir: string
let library: FakeZotero
let service: ZoteroService
let told: ZoteroStatus[]
const { entries } = readLibrary({
  format: 'csl-json',
  text: '[{"id":"muster2001","type":"book","title":"Ein Buch"}]',
})
const FRAME = { width: 400, height: 600, matrix: [1, 0, 0, -1, 0, 600] as const }
let under = ''
let aroundAsked: MarkPlace[][] = []
let cuts: { pdf: string; document: string; dots: number }[]
let printed = true
/** Pages printed 184 higher than they are counted, and in the second file 1000 higher. */
const pdf: PdfPages & PdfPassages = {
  around: (_, marks) => {
    aroundAsked.push([...marks])
    return Promise.resolve(
      marks.map(({ key, text }) => ({
        text: `Davor. Hier ist es: ${text} Danach.`,
        sentences: [
          { from: 0, to: 6 },
          { from: 7, to: 20 + text.length },
          { from: 21 + text.length, to: 28 + text.length },
        ],
        marks: [{ key, from: 20, to: 20 + text.length }],
        whole: true,
      })),
    )
  },
  read: (path, { pages, places }) =>
    Promise.resolve({
      survey: {
        total: 40,
        numbers: new Map(
          pages.map((page) => [
            page,
            printed ? [[page + (path.endsWith('two.pdf') ? 1001 : 185), 0.1, 0.05]] : [],
          ]),
        ),
        wide: new Map(),
      },
      areas: new Map(places.map((place) => [place.key, { frame: FRAME, text: under }])),
    }),
}
const start = (): ZoteroService =>
  createZotero({
    dataDir: dir,
    api: library,
    pdf,
    cut: (path, document, dots) => {
      cuts.push({ pdf: path, document: document('page.pdf'), dots })
      return Promise.resolve(new Uint8Array([cuts.length]))
    },
    compress: (png) => new Uint8Array([...png, 255]),
    emit: (status) => told.push(zoteroStatusSchema.parse(status)),
    log: () => {},
    lookMs: 1e6,
  })
const files = (): Promise<string[]> => readdir(join(dir, 'zotero')).catch(() => [])
const pageOf = () => service.library(entries).works[0]?.marks[0]?.page

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ezetta-zotero-'))
  told = []
  printed = true
  under = ''
  cuts = []
  aroundAsked = []
  library = fakeZotero()
  library.put('WORK0001', { itemType: 'book', title: 'Ein Buch', citationKey: 'muster2001' })
  library.put('FILE0001', {
    itemType: 'attachment',
    contentType: 'application/pdf',
    parentItem: 'WORK0001',
  })
  library.put('MARK0001', fakeMark('FILE0001', 2))
  library.files.set('FILE0001', '/books/one.pdf')
  service = start()
})
afterEach(async () => {
  service.stop()
  await rm(dir, { recursive: true, force: true })
})

const save: SavePicture = (mark) => Promise.resolve(`assets/${mark.key}.png`)

describe('an excerpt', () => {
  it('has the marks of a work with what stands around them, and their pages', async () => {
    const annotationPosition = JSON.stringify({ pageIndex: 3, rects: [[50, 100, 250, 200]] })
    const picture = { annotationType: 'image', annotationPosition }
    library.put('BILD0001', fakeMark('FILE0001', 3, picture))
    library.put('MARK0002', fakeMark('FILE0001', 5, { annotationComment: 'Dazu *mehr*.' }))
    await service.switch(true)
    await service.look()
    const before = library.asked.length
    const { text, left } = await service.excerpt(entries, 'muster2001', 'de', save)
    expect(left).toBe(0)
    expect(aroundAsked).toHaveLength(1)
    expect(aroundAsked[0]?.map((mark) => mark.key)).toEqual(['MARK0001', 'MARK0002'])
    expect(text).toBe(
      '/*#excerpt muster2001*/\n\n' +
        '#quote(block: true, attribution: [@muster2001[S. 187]])[/*#around*/Davor./*#end*/ ' +
        'Hier ist es: /*#marked yellow MARK0001*/Ein Satz./*#end*/ /*#around*/Danach./*#end*/]\n\n' +
        '#quote(block: true, attribution: [@muster2001[S. 188]])[' +
        '/*#marked yellow BILD0001*/#image("/assets/BILD0001.png")/*#end*/]\n\n' +
        'Dazu \\*mehr\\*.\n' +
        '#quote(block: true, attribution: [@muster2001[S. 190]])[/*#around*/Davor./*#end*/ ' +
        'Hier ist es: /*#marked yellow MARK0002*/Ein Satz./*#end*/ /*#around*/Danach./*#end*/]\n',
    )
    // One small question whether Zotero is there; nothing is written, nothing read anew.
    expect(library.asked.slice(before)).toEqual(['/items?limit=1&format=keys'])
  })

  it('has the words of the marks alone where the PDF is not on this computer', async () => {
    library.files.clear()
    await service.switch(true)
    await service.look()
    const { text } = await service.excerpt(entries, 'muster2001', 'de', save)
    expect(aroundAsked).toEqual([])
    expect(text).toContain('[/*#marked yellow MARK0001*/Ein Satz./*#end*/]')
  })

  it('is not made of marks while Zotero is closed, and is empty for a work without any', async () => {
    const empty = { text: '/*#excerpt fehlt*/\n', left: 0, empty: true }
    expect(await service.excerpt(entries, 'fehlt', 'de', save)).toEqual(empty)
    await service.switch(true)
    await service.look()
    library.mode = 'closed'
    expect(await service.excerpt(entries, 'fehlt', 'de', save)).toEqual(empty)
    const closed = { code: 'zotero_closed' }
    await expect(service.excerpt(entries, 'muster2001', 'de', save)).rejects.toMatchObject(closed)
    await expect(
      service.passages(entries, 'muster2001', ['MARK0001'], 'de', save),
    ).rejects.toMatchObject(closed)
  })

  it('gets the passages of single marks, and says which pictures there are none of', async () => {
    library.put('BILD0001', fakeMark('FILE0001', 3, { annotationType: 'image' }))
    library.put('MARK0002', fakeMark('FILE0001', 5))
    await service.switch(true)
    await service.look()
    const keys = ['MARK0002', 'BILD0001']
    const nowhere = () => Promise.resolve(null)
    const made = await service.passages(entries, 'muster2001', keys, 'de', nowhere)
    expect(made.left).toBe(1)
    expect(made.blocks).toMatchObject([{ keys: ['MARK0002'], place: 'S. 190' }])
    expect(aroundAsked.at(-1)?.map((mark) => mark.key)).toEqual(['MARK0002'])
  })

  it('shows the page of a mark, and the pages beside it', async () => {
    const place = (more: object): Record<string, unknown> => ({
      annotationPosition: JSON.stringify({ pageIndex: 2, rects: [[40, 540, 240, 552]], ...more }),
    })
    const next = { nextPageRects: [[40, 588, 140, 600]] }
    library.put('MARK0001', fakeMark('FILE0001', 2, place(next)))
    const picture = place({ rects: [[100, 300, 300, 450]] })
    library.put('BILD0001', fakeMark('FILE0001', 2, { annotationType: 'image', ...picture }))
    library.put('NOTE0001', fakeMark('FILE0001', 2, { annotationType: 'note', annotationText: '' }))
    await service.switch(true)
    await service.look()
    const page = await service.page(['MARK0001'], 0)
    expect(page).toMatchObject({ width: 400, height: 600, index: 2, total: 40, wide: false })
    // The marks that are on it, as shares from its top left; a note marks nothing.
    const color = '#ffd400'
    const near = (value: number): unknown => expect.closeTo(value, 6)
    const box = (...[x, y, width, height]: number[]): unknown[] => [
      { x: near(x!), y: near(y!), width: near(width!), height: near(height!) },
    ]
    expect(page!.marks).toHaveLength(2)
    expect(page!.marks).toEqual(
      expect.arrayContaining([
        { key: 'MARK0001', color, picture: false, boxes: box(0.1, 0.08, 0.5, 0.02) },
        { key: 'BILD0001', color, picture: true, boxes: box(0.25, 0.25, 0.5, 0.25) },
      ]),
    )
    // The rest of a mark that runs on.
    expect(await service.page(['MARK0001'], 1)).toMatchObject({
      index: 3,
      marks: [{ key: 'MARK0001', color, picture: false, boxes: box(0.1, 0, 0.25, 0.02) }],
    })
    await service.page(['MARK0001'], 0)
    expect(cuts).toHaveLength(2)
    expect(await service.page(['MARK0001'], -3)).toBeNull()
    await service.switch(false)
    expect(await service.page(['MARK0001'], 0)).toBeNull()
  })
})

describe('the page a citation names', () => {
  const ask = (place: string | null, near = '') =>
    service.citedPage(entries, { work: 'muster2001', place, near })
  const begin = async (): Promise<void> => {
    await service.switch(true)
    await service.look()
  }

  it('is found by its printed number, with its marks and notes', async () => {
    library.put(
      'MARK0002',
      fakeMark('FILE0001', 5, {
        annotationText: 'Sechs Wörter stehen hier in einer Reihe.',
        annotationComment: 'Dazu Weber.',
        annotationPosition: JSON.stringify({ pageIndex: 5, rects: [[50, 300, 300, 312]] }),
      }),
    )
    await begin()
    expect(await service.hasPdf(entries, 'muster2001')).toBe('yes')
    // Page 6 of the PDF is printed 190.
    const near = 'Er sagt: "Sechs Wörter stehen hier in einer Reihe." @muster2001[S. 190]'
    expect(await ask('S. 190, dort mehr', near)).toMatchObject({
      state: 'page',
      file: 'FILE0001',
      found: 'place',
      printed: { from: 190, to: 190 },
      quoted: ['MARK0002'],
      shown: { index: 5, total: 40, marks: [{ key: 'MARK0002' }] },
      notes: [{ key: 'MARK0002', text: 'Dazu Weber.' }],
    })
    expect(
      await service.citedPage(entries, { work: 'muster2001', file: 'FILE0001', index: 6 }),
    ).toMatchObject({ printed: { from: 191, to: 191 }, notes: [], shown: { index: 6 } })
  })

  it('is found where nothing is marked, and asked for by reading alone', async () => {
    library.delete('MARK0001')
    await begin()
    expect(await ask('S. 215')).toMatchObject({ found: 'place', shown: { index: 30, marks: [] } })
    expect(library.asked.every((path) => path.startsWith('/'))).toBe(true)
    // Nothing of a file without marks is kept with the copy.
    expect(await readFile(join(dir, 'zotero', 'library.json'), 'utf8')).not.toContain('FILE0001')
  })

  it('is the first of the work where the citation names none', async () => {
    library.put('WORK0001', { pages: '187-200' })
    await begin()
    expect(await ask(null)).toMatchObject({ found: 'start', shown: { index: 2 } })
    expect(await ask('Kap. 3')).toMatchObject({ found: 'start', shown: { index: 0 } })
  })

  it('is said to be outside the PDF, or not to be known, which the writer can put right', async () => {
    await begin()
    expect(await ask('S. 900')).toMatchObject({ found: 'outside' })
    printed = false
    library.put('FILE0001', { title: 'Another scan' })
    await service.look()
    expect(await ask('S. 190')).toMatchObject({ found: 'unknown', printed: null })
    await service.setPage('FILE0001', { count: 4, printed: 188 })
    expect(await ask('S. 190')).toMatchObject({ found: 'place', shown: { index: 5 } })
  })

  it('is looked for in the second PDF of a work when the first does not have it', async () => {
    library.put('FILE0002', {
      itemType: 'attachment',
      contentType: 'application/pdf',
      parentItem: 'WORK0001',
    })
    library.files.set('FILE0002', '/books/two.pdf')
    await begin()
    expect(await ask('S. 1015')).toMatchObject({ file: 'FILE0002', shown: { index: 14 } })
  })

  it('is not there without a PDF, without the file, and with Zotero closed', async () => {
    await begin()
    library.files.clear()
    expect(await ask('S. 190')).toEqual({ state: 'away' })
    library.delete('MARK0001')
    library.delete('FILE0001')
    await service.look()
    expect(await service.hasPdf(entries, 'muster2001')).toBe('no')
    expect(await ask('S. 190')).toEqual({ state: 'none' })
    expect(await service.hasPdf(entries, 'other')).toBe('no')
    library.put('WORK0001', { title: 'Ein Buch' })
    await service.look()
    library.mode = 'closed'
    expect(await service.hasPdf(entries, 'muster2001')).toBe('away')
    await service.switch(false)
    expect(await service.hasPdf(entries, 'muster2001')).toBe('off')
  })
})

describe('the pictures from Zotero', () => {
  const picture = (rect = [50, 100, 250, 200]) =>
    fakeMark('FILE0001', 4, {
      annotationType: 'image',
      annotationText: '',
      annotationPosition: JSON.stringify({ pageIndex: 4, rects: [rect] }),
    })
  const pictures = (): Promise<string[]> => readdir(join(dir, 'zotero', 'pictures')).catch(() => [])
  const shown = () => service.library(entries).works[0]?.marks.find((mark) => mark.picture)

  it('have the words under them, and are cut out of the page once', async () => {
    under = 'Unter dem Bild steht dies.'
    library.put('BILD0001', picture())
    await service.switch(true)
    await service.look()
    expect(shown()).toMatchObject({
      text: under,
      page: { page: '189' },
      picture: { width: 200, height: 100 },
    })
    expect(await service.picture('BILD0001', 'row')).toEqual(new Uint8Array([1]))
    expect(await service.picture('BILD0001', 'row')).toEqual(new Uint8Array([1]))
    expect(cuts).toHaveLength(1)
    expect(cuts[0]).toMatchObject({ pdf: '/books/one.pdf', dots: 259 })
    expect(cuts[0]?.document).toContain('dx: -50pt, dy: -400pt, image("page.pdf", page: 5,')
    // One for the printed page is made anew, and belongs to the project.
    await service.picture('BILD0001', 'print')
    expect(cuts[1]?.dots).toBe(540)
    // One for an excerpt is made smaller, and belongs to the project too.
    expect(await service.picture('BILD0001', 'excerpt')).toEqual(new Uint8Array([3, 255]))
    expect(await pictures()).toEqual([`${shown()!.picture!.id}.png`])
    expect(await service.picture('MARK0001', 'row')).toBeNull()
  })

  it('are made anew when they are moved, and go with the mark and with the switch', async () => {
    library.put('BILD0001', picture())
    library.put('BILD0002', picture([0, 0, 90, 90]))
    await service.switch(true)
    await service.look()
    const before = shown()!.picture!.id
    await service.picture('BILD0001', 'row')
    await service.picture('BILD0002', 'row')
    library.put('BILD0001', picture([50, 100, 250, 300]))
    library.delete('BILD0002')
    await service.look()
    expect(shown()!.picture).toMatchObject({ height: 200 })
    expect(shown()!.picture!.id).not.toBe(before)
    expect(await pictures()).toEqual([])
    await service.picture('BILD0001', 'row')
    expect(await pictures()).toHaveLength(1)
    await service.switch(false)
    expect(await pictures()).toEqual([])
    expect(await service.picture('BILD0001', 'row')).toBeNull()
  })

  it('are there while Zotero is closed when they were made before', async () => {
    library.put('BILD0001', picture())
    library.put('BILD0002', picture([0, 0, 90, 90]))
    await service.switch(true)
    await service.look()
    await service.picture('BILD0001', 'row')
    service.stop()
    library.locate = () => Promise.resolve(null)
    service = start()
    await service.switch(true)
    expect(await service.picture('BILD0001', 'row')).toEqual(new Uint8Array([1]))
    expect(await service.picture('BILD0002', 'row')).toBeNull()
  })
})

describe('the marks from Zotero', () => {
  it('are not asked for until they are switched on', async () => {
    await service.look()
    expect(library.asked).toEqual([])
    expect(service.status()).toMatchObject({ state: 'off', marks: 0 })
    expect(service.library(entries).works).toEqual([])
  })

  it('are read with their pages, and kept for the next start', async () => {
    await service.switch(true)
    await service.look()
    expect(service.status()).toMatchObject({ state: 'connected', marks: 1, works: 1 })
    expect(told.at(0)?.state).toBe('reading')
    expect(pageOf()).toEqual({ state: 'corrected', page: '187', offset: 184, by: 'text' })
    expect(markedLibrarySchema.safeParse(service.library(entries)).success).toBe(true)
    service.stop()

    library.mode = 'closed'
    service = start()
    await service.switch(true)
    await service.look()
    expect(service.status()).toMatchObject({ state: 'closed', marks: 1 })
    expect(pageOf()).toMatchObject({ page: '187' })
  })

  it('follow what is changed and deleted in Zotero', async () => {
    await service.switch(true)
    await service.look()
    told = []
    await service.look()
    expect(told).toEqual([])
    library.put('MARK0002', fakeMark('FILE0001', 5))
    await service.look()
    expect(told.at(-1)).toMatchObject({ state: 'connected', marks: 2 })
    library.delete('MARK0001')
    library.delete('MARK0002')
    await service.look()
    expect(told.at(-1)).toMatchObject({ marks: 0, works: 0 })
  })

  it('say when Zotero does not let the app read, and come when it does', async () => {
    library.mode = 'denied'
    await service.switch(true)
    await service.look()
    expect(service.status().state).toBe('denied')
    library.mode = 'open'
    await service.look()
    expect(service.status()).toMatchObject({ state: 'connected', marks: 1 })
  })

  it('get their pages later when Zotero was closed while they were looked for', async () => {
    library.files.clear()
    await service.switch(true)
    await service.look()
    expect(pageOf()).toEqual({ state: 'unknown', count: 3 })
    library.mode = 'closed'
    await service.look()
    library.mode = 'open'
    library.files.set('FILE0001', '/books/one.pdf')
    await service.look()
    expect(pageOf()).toMatchObject({ page: '187' })
  })

  it('go with the switch, but not what the writer said of a page', async () => {
    await service.switch(true)
    await service.look()
    await service.setPage('FILE0001', { count: 1, printed: 11 })
    expect(pageOf()).toMatchObject({ page: '13', by: 'writer' })
    expect((await files()).sort()).toEqual(['library.json', 'pages.json'])
    await service.switch(false)
    expect(await files()).toEqual(['pages.json'])
    expect(service.status()).toMatchObject({ state: 'off', marks: 0 })
    await service.switch(true)
    await service.look()
    expect(pageOf()).toMatchObject({ page: '13', by: 'writer' })
    await service.setPage('FILE0001', null)
    expect(pageOf()).toMatchObject({ page: '187' })
  })

  it('are read anew when the copy is damaged, and the writer’s pages are set aside', async () => {
    await service.switch(true)
    await service.look()
    await service.setPage('FILE0001', { count: 1, printed: 11 })
    service.stop()
    await writeFile(join(dir, 'zotero', 'library.json'), '{"format":1,')
    await writeFile(join(dir, 'zotero', 'pages.json'), 'damaged')
    service = start()
    await service.switch(true)
    await service.look()
    expect(service.status()).toMatchObject({ state: 'connected', marks: 1 })
    const aside = (await files()).find((name) => name.startsWith('pages-damaged-'))
    expect(await readFile(join(dir, 'zotero', aside!), 'utf8')).toBe('damaged')
  })

  it('are used where their page is cited or their words stand', async () => {
    library.put(
      'MARK0002',
      fakeMark('FILE0001', 9, {
        annotationText: 'Sechs Worte, die man wiedererkennt, hoffentlich.',
      }),
    )
    // Nothing in it to show, nor a place on a page: it is left out.
    library.put('MARK0003', fakeMark('FILE0001', 9, { annotationText: '' }))
    await service.switch(true)
    await service.look()
    expect(service.library(entries).works[0]?.marks.map((mark) => mark.key)).toEqual([
      'MARK0001',
      'MARK0002',
    ])
    const sheet = (path: string, content: string) => ({ path, content })
    expect(
      await service.used(entries, [
        sheet('a.typ', 'Siehe @muster2001[S. 187].'),
        sheet('b.typ', 'Nichts.'),
      ]),
    ).toEqual([
      {
        path: 'a.typ',
        found: {
          words: [],
          pages: ['MARK0001'],
          at: { MARK0001: 6 },
          cited: [['muster2001', 187, 187]],
        },
      },
      { path: 'b.typ', found: { words: [], pages: [], at: {}, cited: [] } },
    ])
    expect(
      await service.used(entries, [
        sheet('b.typ', '"Sechs Worte, die man wiedererkennt, hoffentlich" @muster2001'),
      ]),
    ).toEqual([
      {
        path: 'b.typ',
        found: { words: ['MARK0002'], pages: [], at: { MARK0002: 50 }, cited: [] },
      },
    ])
  })

  it('stop when it is switched off while they are read', async () => {
    let go: () => void = () => {}
    const get = library.get
    library.get = async (path) => {
      if (path.includes('itemKey=')) await new Promise<void>((done) => (go = done))
      return get(path)
    }
    await service.switch(true)
    await expect.poll(() => library.asked.length).toBeGreaterThan(1)
    const off = service.switch(false)
    go()
    await off
    expect(service.status()).toMatchObject({ state: 'off', marks: 0 })
    expect(await files()).toEqual([])
  })
})
