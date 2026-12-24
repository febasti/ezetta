import { describe, expect, it } from 'vitest'
import { parseTypst } from '../typst/parser'
import type { Passage } from '../zotero/around'
import type { LibraryMark, MarkedWork } from '../zotero/library'
import { makeExcerpt } from './make'
import { marksOf, readExcerpt } from './read'

const mark = (key: string, more: Partial<LibraryMark> = {}): LibraryMark => ({
  key,
  file: 'FILE0001',
  kind: 'highlight',
  text: `Worte ${key}.`,
  joined: [],
  digits: [],
  comment: '',
  color: '#ffd400',
  page: { state: 'printed', page: '12' },
  picture: null,
  at: 3,
  ...more,
})
const work = (marks: LibraryMark[]): MarkedWork => ({
  key: 'a2001',
  item: 'WORK0001',
  marks,
  files: [
    { key: 'FILE0002', pages: 9 },
    { key: 'FILE0001', pages: 9 },
  ],
  collections: [],
})
const read = (text: string) => readExcerpt(parseTypst(text), text)

describe('an excerpt made of a work', () => {
  it('has the file with the most marks first, and no pictures yet', () => {
    const made = makeExcerpt(
      work([
        mark('AAAAAAAA'),
        mark('BBBBBBBB', { file: 'FILE0002' }),
        mark('CCCCCCCC', { kind: 'image' }),
      ]),
      [],
      'de',
    )
    expect(made.pictures).toBe(1)
    const { passages } = read(made.text)
    expect(passages.map(marksOf)).toEqual([['BBBBBBBB'], ['AAAAAAAA']])
  })

  it('makes one passage of marks in one stretch, from the first page to the last', () => {
    const text = 'Eins steht hier. Zwei auch.'
    const around: Passage = {
      text,
      sentences: [
        { from: 0, to: 16 },
        { from: 17, to: 27 },
      ],
      marks: [
        { key: 'BBBBBBBB', from: 17, to: 21 },
        { key: 'AAAAAAAA', from: 0, to: 4 },
      ],
      whole: true,
    }
    const marks = [
      mark('BBBBBBBB', { page: { state: 'printed', page: '13' }, comment: 'Zweites.' }),
      mark('AAAAAAAA', { comment: 'Erstes.' }),
    ]
    const made = makeExcerpt(work(marks), [around], 'en')
    const { passages } = read(made.text)
    expect(passages).toHaveLength(1)
    expect(passages[0]).toMatchObject({ place: 'p. 12–13' })
    expect(marksOf(passages[0]!)).toEqual(['AAAAAAAA', 'BBBBBBBB'])
    expect(made.text).toMatch(/\]\n\nErstes\.\n\nZweites\.\n$/)
    // One page that is not sure makes the place unsure.
    const unsure = [marks[0]!, mark('AAAAAAAA', { page: { state: 'unknown', count: 4 } })]
    expect(read(makeExcerpt(work(unsure), [around], 'de').text).passages[0]?.place).toBeNull()
  })

  it('takes a note that marks nothing as one of the writer', () => {
    const { text } = makeExcerpt(
      work([mark('AAAAAAAA', { kind: 'note', text: '', comment: 'Prüfen #1' })]),
      [],
      'de',
    )
    expect(text).toBe('/*#excerpt a2001*/\n\nPrüfen \\#1 (S. 12)\n')
  })
})
