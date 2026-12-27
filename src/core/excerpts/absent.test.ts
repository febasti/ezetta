import { describe, expect, it } from 'vitest'
import { inWords } from '../search/hidden'
import { parseTypst } from '../typst/parser'
import type { LibraryMark, MarkedWork } from '../zotero/library'
import { absentOf } from './absent'
import { readExcerpt } from './read'
import { passageSource } from './write'

const mark = (key: string, page: number, more: Partial<LibraryMark> = {}): LibraryMark => ({
  key,
  file: 'FILE0001',
  kind: 'highlight',
  text: `Worte ${key}.`,
  joined: [],
  digits: [],
  comment: '',
  color: '#ffd400',
  page: { state: 'printed', page: String(page) },
  picture: null,
  at: page,
  ...more,
})
const work = (marks: LibraryMark[]): MarkedWork => ({
  key: 'a2001',
  item: 'WORK0001',
  marks,
  files: [{ key: 'FILE0001', pages: 20 }],
  collections: [],
})
const passage = (place: string, text: string, key: string | null = null): string =>
  passageSource('a2001', {
    place,
    parts: [{ text, mark: { color: key ? 'blue' : 'hand', keys: key ? [key] : [] } }],
  })
const read = (text: string) => readExcerpt(parseTypst(text), text)

describe('what is not in an excerpt', () => {
  const text = [
    '/*#excerpt a2001*/\n/*#without LEFT0001 NOTE0001 GONE0001*/',
    passage('S. 2', 'Drin.', 'MARK0001'),
    `${passage('S. 9', 'Wie berichtigt.', 'MARK0002')} /*#corrected*/ /*#out*/`,
    `${passage('S. 5', 'Von Hand.')} /*#out*/`,
    `${passage('Kap. 3', 'Ohne Zahl.')} /*#out*/`,
  ].join('\n\n')
  const book = work([
    mark('MARK0001', 2),
    mark('LEFT0001', 7),
    mark('NOTE0001', 8, { kind: 'note', text: '' }),
    mark('MARK0002', 9),
    mark('NEWS0001', 11),
  ])

  it('is listed in the order of the book, as it was when it was taken out', () => {
    const { gone, news } = absentOf(read(text), book)
    expect(gone.map((one) => [one.page, one.text, one.passage !== null])).toEqual([
      ['5', 'Von Hand.', true],
      ['7', 'Worte LEFT0001.', false],
      ['9', 'Wie berichtigt.', true],
      ['Kap. 3', 'Ohne Zahl.', true],
    ])
    expect(gone[2]).toMatchObject({ keys: ['MARK0002'], color: '#2ea8e5' })
    expect(gone[2]!.passage!.corrected).toBe(true)
    expect(news.map((one) => one.keys)).toEqual([['NEWS0001']])
  })

  it('is what the file has of it while Zotero is not there', () => {
    const { gone, news } = absentOf(read(text), null)
    expect(gone.map((one) => one.page)).toEqual(['5', '9', 'Kap. 3'])
    expect(news).toEqual([])
  })

  it('has a picture as it stands in the project, or as Zotero has it', () => {
    const picture = { id: 'P', width: 100, height: 50 }
    const image = mark('BILD0001', 3, { kind: 'image', text: '', picture })
    const out = `/*#excerpt a2001*/\n\n#quote(block: true, attribution: [@a2001[S. 3]])[/*#marked red BILD0001*/#image("/assets/x.png")/*#end*/] /*#out*/`
    const [one] = absentOf(read(out), work([image])).gone
    expect(one).toMatchObject({ text: '', picture: { path: 'assets/x.png' } })
    const [left] = absentOf(read('/*#excerpt a2001*/\n/*#without BILD0001*/\n'), work([image])).gone
    expect(left).toMatchObject({ picture: { mark: image }, passage: null })
  })

  it('is not found by a search, which nobody could see', () => {
    const at = text.indexOf('Von Hand')
    const seen = text.indexOf('Drin')
    const { kept, skipped } = inWords(text, [
      { from: seen, to: seen + 4 },
      { from: at, to: at + 3 },
    ])
    expect(kept).toEqual([{ from: seen, to: seen + 4 }])
    expect(skipped).toBe(1)
  })
})
