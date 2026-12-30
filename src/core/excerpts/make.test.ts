import { describe, expect, it } from 'vitest'
import { parseTypst } from '../typst/parser'
import type { Passage } from '../zotero/around'
import type { LibraryMark, MarkedWork } from '../zotero/library'
import { fillPlaces, makeExcerpt, missingMarks } from './make'
import { knownMarks, marksOf, readExcerpt } from './read'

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
  it('has the file with the most marks first, and the pictures there are files of', () => {
    const made = makeExcerpt(
      work([
        mark('AAAAAAAA'),
        mark('BBBBBBBB', { file: 'FILE0002' }),
        mark('CCCCCCCC', { kind: 'image', comment: 'Die Karte' }),
        mark('DDDDDDDD', { kind: 'image' }),
      ]),
      [],
      new Map([['CCCCCCCC', 'assets/a2001-12-CCCCCCCC.png']]),
      'de',
    )
    expect(made.left).toBe(1)
    const excerpt = read(made.text)
    expect(excerpt.passages.map(marksOf)).toEqual([['BBBBBBBB'], ['AAAAAAAA'], ['CCCCCCCC']])
    expect(excerpt.passages[2]!.parts).toMatchObject([
      { text: '', picture: 'assets/a2001-12-CCCCCCCC.png' },
    ])
    expect(made.text).toContain('/*#end*/]\n\nDie Karte\n')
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
    const made = makeExcerpt(work(marks), [around], new Map(), 'en')
    const { passages } = read(made.text)
    expect(passages).toHaveLength(1)
    expect(passages[0]).toMatchObject({ place: 'p. 12–13' })
    expect(marksOf(passages[0]!)).toEqual(['AAAAAAAA', 'BBBBBBBB'])
    expect(made.text).toMatch(/\n\nErstes\. \\\nZweites\.\n#quote\(.*\)\[.*\]\n$/)
    // One page that is not sure makes the place unsure.
    const unsure = [marks[0]!, mark('AAAAAAAA', { page: { state: 'unknown', count: 4 } })]
    expect(
      read(makeExcerpt(work(unsure), [around], new Map(), 'de').text).passages[0]?.place,
    ).toBeNull()
  })

  it('takes a note that marks nothing as one of the writer', () => {
    const note = work([mark('AAAAAAAA', { kind: 'note', text: '', comment: 'Prüfen #1' })])
    const { text } = makeExcerpt(note, [], new Map(), 'de')
    // Its words are the writer's own now, so the first lines keep that it was taken in.
    expect(text).toBe('/*#excerpt a2001*/\n/*#without AAAAAAAA*/\n\nPrüfen \\#1 (S. 12)\n')
    expect(missingMarks(note, knownMarks(read(text)))).toEqual([])
  })

  it('gets its missing pages once they are known, and keeps those it has', () => {
    const unknown = { page: { state: 'unknown', count: 4 } } as const
    const marks = [mark('AAAAAAAA', unknown), mark('BBBBBBBB'), mark('CCCCCCCC', unknown)]
    const { text } = makeExcerpt(work(marks), [], new Map(), 'de')
    const now = work([
      mark('AAAAAAAA', { page: { state: 'printed', page: '4' } }),
      mark('BBBBBBBB', { page: { state: 'printed', page: '99' } }),
      mark('CCCCCCCC', unknown),
    ])
    const changes = fillPlaces(read(text), now, 'de')
    expect(changes).toHaveLength(1)
    expect(changes[0]!.insert).toBe('@a2001[S. 4]')
  })

  it('knows which marks it has not got', () => {
    const all = work([mark('AAAAAAAA'), mark('BBBBBBBB'), mark('CCCCCCCC', { kind: 'ink' })])
    const { text } = makeExcerpt(work([mark('BBBBBBBB')]), [], new Map(), 'de')
    const missing = missingMarks(all, knownMarks(read(text)))
    expect(missing.map((one) => one.key)).toEqual(['AAAAAAAA', 'CCCCCCCC'])
  })
})
