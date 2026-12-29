import { describe, expect, it } from 'vitest'
import { fakeMark } from '../testing/fakeZotero'
import type { ZoteroMark } from './model'
import type { PageSurvey, PrintedNumber } from './numbers'
import { pagesOfMarks, readRange } from './pages'
import type { PageQuestion } from './pages'
import { readMark } from './read'

let made = 0
/** A mark on a page of the PDF, counted from 1 as a reader counts; without a label it is that count. */
function mark(
  count: number,
  label?: string | null,
  more: Record<string, unknown> = {},
): ZoteroMark {
  made += 1
  const key = `MARK${String(made).padStart(4, '0')}`
  const data = fakeMark('FILE0001', count - 1, {
    ...(label === undefined ? {} : { annotationPageLabel: label ?? '' }),
    ...more,
  })
  return readMark({ key, version: 1, data })!
}

/** The pages of a PDF whose printed number is `offset` more than their count. */
const survey = (
  from: number,
  to: number,
  offset: number,
  { total = to, y = 0.05 } = {},
): PageSurvey => ({
  total,
  numbers: new Map(
    Array.from({ length: to - from + 1 }, (_, i): [number, PrintedNumber[]] => [
      from + i - 1,
      // The outer corner: at the left on one page, at the right on the next.
      [[from + i + offset, i % 2 === 0 ? 0.1 : 0.9, y]],
    ]),
  ),
  wide: new Map(),
})
/** Several counts on the same pages; the pages of `without` do not bear the first of them. */
const together = (first: PageSurvey, ...more: PageSurvey[]): PageSurvey => ({
  total: Math.max(first.total, ...more.map((one) => one.total)),
  numbers: new Map(
    [...new Set([first, ...more].flatMap((one) => [...one.numbers.keys()]))].map((page) => [
      page,
      [first, ...more].flatMap((one) => one.numbers.get(page) ?? []),
    ]),
  ),
  wide: new Map(),
})
const without = (one: PageSurvey, ...counts: number[]): PageSurvey => ({
  ...one,
  numbers: new Map([...one.numbers].filter(([page]) => !counts.includes(page + 1))),
})

const one = (m: ZoteroMark, question: Partial<PageQuestion> = {}) =>
  pagesOfMarks({ marks: [m], survey: null, range: null, ...question }).get(m.key)

describe('the page a mark is on', () => {
  it('takes a label that is no count of the pages as printed', () => {
    expect(one(mark(3, '187'))).toEqual({ state: 'printed', page: '187' })
    expect(one(mark(3, 'xiv'))).toEqual({ state: 'printed', page: 'xiv' })
  })

  it('never hands on a mere count as a page', () => {
    expect(one(mark(3))).toEqual({ state: 'unknown', count: 3 })
    expect(one(mark(3, null))).toEqual({ state: 'unknown', count: 3 })
  })

  it('finds the printed number by the pages around it', () => {
    expect(one(mark(3), { survey: survey(1, 15, 184) })).toEqual({
      state: 'corrected',
      page: '187',
      offset: 184,
      by: 'text',
    })
    expect(one(mark(3), { survey: survey(1, 15, 0) })).toEqual({ state: 'printed', page: '3' })
  })

  it('follows the numbers where plates shift them', () => {
    const shifted = together(survey(1, 99, 10), survey(100, 200, 6))
    expect(one(mark(50), { survey: shifted })).toMatchObject({ page: '60' })
    expect(one(mark(150), { survey: shifted })).toMatchObject({ page: '156' })
    // Also right beside the shift: the number on the page itself counts, not that of most around it.
    expect(one(mark(99), { survey: shifted })).toMatchObject({ page: '109' })
    expect(one(mark(100), { survey: shifted })).toMatchObject({ page: '106' })
    // A page without a number between two counts belongs to either.
    expect(one(mark(99), { survey: without(shifted, 99, 100) })?.state).toBe('unknown')
    expect(one(mark(50), { survey: without(shifted, 50) })).toMatchObject({ page: '60' })
  })

  it('believes no single page, and no pages that disagree', () => {
    expect(one(mark(3), { survey: survey(2, 4, 184, { total: 40 }) })?.state).toBe('unknown')
    const torn = together(survey(1, 20, 40), survey(1, 20, 90, { y: 0.95 }))
    expect(one(mark(6), { survey: torn })?.state).toBe('unknown')
    expect(one(mark(6), { survey: torn, range: { from: 91, to: 110 } })).toMatchObject({
      page: '96',
    })
  })

  it('is content with three pages in a PDF of a few', () => {
    expect(one(mark(3), { survey: survey(2, 4, 184) })).toMatchObject({ page: '187' })
  })

  it('takes a journal’s number before a note on each page that goes up with the count', () => {
    const notes = together(survey(1, 10, 89), survey(1, 10, 0, { y: 0.87 }))
    expect(one(mark(7), { survey: notes })).toMatchObject({ page: '96' })
  })

  it('believes only numbers that stand at one place', () => {
    const strewn: PageSurvey = {
      total: 20,
      numbers: new Map(
        Array.from({ length: 20 }, (_, i) => [i, [[i + 41, 0.1, ((i * 7) % 20) / 20]]]),
      ),
      wide: new Map(),
    }
    expect(one(mark(6), { survey: strewn })?.state).toBe('unknown')
  })

  it('says nothing of a page before the first number', () => {
    // The text begins on the ninth page of the PDF: page 3 is one of the front matter.
    expect(one(mark(3), { survey: survey(9, 40, -8) })?.state).toBe('unknown')
  })

  it('checks with the pages of the work', () => {
    const range = { from: 185, to: 206 }
    expect(one(mark(3), { survey: survey(1, 22, 184), range })).toMatchObject({ page: '187' })
    // What stands at the edge of the pages is something else: a year, the number of a section.
    expect(one(mark(3), { survey: survey(1, 22, 40), range })?.state).toBe('unknown')
    expect(one(mark(3, '900'), { range })?.state).toBe('unknown')
  })

  it('counts from the first page of a work that is as long as the PDF', () => {
    const range = { from: 185, to: 206 }
    const silent: PageSurvey = { total: 22, numbers: new Map(), wide: new Map() }
    expect(one(mark(3), { survey: silent, range })).toEqual({
      state: 'corrected',
      page: '187',
      offset: 184,
      by: 'range',
    })
    // A few notes that go up with the pages say nothing against it.
    const notes = { ...survey(2, 6, 0), total: 22 }
    expect(one(mark(3), { survey: notes, range })).toMatchObject({ page: '187', by: 'range' })
    // A cover sheet before it: the first page is no longer the work's.
    expect(one(mark(3), { survey: { ...silent, total: 23 }, range })?.state).toBe('unknown')
  })

  it('reads the number in a label with words around it, and checks it as any other', () => {
    expect(one(mark(33, 'p. 129'))).toEqual({ state: 'printed', page: '129' })
    expect(one(mark(3, 'S. 12'))).toEqual({ state: 'printed', page: '12' })
    // A cover sheet was counted when the PDF was labelled.
    expect(one(mark(33, 'p. 129'), { survey: survey(2, 36, 95) })).toMatchObject({
      state: 'corrected',
      page: '128',
    })
    // Two counts in one label: the one that is printed, or the first.
    expect(one(mark(11, '12 [10]'), { survey: survey(1, 14, -1) })).toEqual({
      state: 'printed',
      page: '10',
    })
    expect(one(mark(11, '12 [10]'))).toEqual({ state: 'printed', page: '12' })
    for (const label of ['A 12', '12a', 'xiv'])
      expect(one(mark(3, label), { survey: survey(1, 22, 184) })).toEqual({
        state: 'printed',
        page: label,
      })
  })

  it('believes the page before a label that says something else, unless the work decides', () => {
    const pages = survey(1, 22, 184)
    expect(one(mark(3, '190'), { survey: pages })).toMatchObject({ page: '187' })
    // The last numbers are pages away: neither is sure.
    expect(one(mark(20, '210'), { survey: survey(1, 15, 184, { total: 22 }) })?.state).toBe(
      'unknown',
    )
    // Two counts, and the label is one of them.
    const two = together(survey(1, 22, 184), survey(1, 22, 182, { y: 0.95 }))
    expect(one(mark(3, '185'), { survey: two })).toEqual({ state: 'printed', page: '185' })
    expect(one(mark(3, '19'), { survey: pages, range: { from: 185, to: 206 } })).toMatchObject({
      state: 'corrected',
      page: '187',
    })
    expect(one(mark(3, '19'), { survey: pages, range: { from: 17, to: 38 } })).toEqual({
      state: 'printed',
      page: '19',
    })
  })

  it('keeps to what the writer said, from the page on where it was said', () => {
    const corrections = [
      { page: 9, offset: -8 },
      { page: 99, offset: -12 },
    ]
    const at = (count: number) => one(mark(count), { survey: survey(1, 200, 50), corrections })
    expect(at(50)).toEqual({ state: 'corrected', page: '42', offset: -8, by: 'writer' })
    expect(at(150)).toMatchObject({ page: '138' })
    expect(at(100)).toMatchObject({ page: '88' })
    // Before the first of them the first holds, but a page before page 1 is none.
    expect(at(9)).toMatchObject({ page: '1' })
    expect(at(5)?.state).toBe('unknown')
  })

  it('lets the printed numbers go on from what the writer said', () => {
    const corrections = [{ page: 9, offset: 10 }]
    const shifted = together(survey(1, 99, 10), survey(100, 200, 6))
    expect(one(mark(10), { survey: shifted, corrections })).toMatchObject({
      page: '20',
      by: 'writer',
    })
    expect(one(mark(150), { survey: shifted, corrections })).toMatchObject({
      page: '156',
      by: 'text',
    })
  })

  it('names both pages of words that run on', () => {
    const runsOn = {
      annotationPosition: JSON.stringify({
        pageIndex: 2,
        rects: [[50, 60, 300, 72]],
        nextPageRects: [[50, 700, 300, 712]],
      }),
    }
    expect(one(mark(3, '187', runsOn))).toEqual({ state: 'printed', page: '187', to: '188' })
    expect(one(mark(3, undefined, runsOn))).toEqual({ state: 'unknown', count: 3 })
  })

  it('knows no page in a file that has none', () => {
    const inBook = { annotationPosition: '{"type":"FragmentSelector","value":"epubcfi(/6/4)"}' }
    expect(one(mark(1, '12', inBook))).toEqual({ state: 'unknown', count: null })
  })
})

describe('a scan of an open book, two pages at once', () => {
  const frame = { width: 800, height: 600, matrix: [1, 0, 0, -1, 0, 600] as const }
  /** Page 1 of the PDF is 40 and 41, page 2 is 42 and 43; `silent`: the scan has no text. */
  const book = (silent = false): PageSurvey => ({
    total: 30,
    numbers: new Map(
      Array.from({ length: 30 }, (_, i) => [
        i,
        silent
          ? []
          : [
              [40 + 2 * i, 0.05, 0.95],
              [41 + 2 * i, 0.95, 0.95],
            ],
      ]),
    ),
    wide: new Map(
      Array.from({ length: 30 }, (_, i) => [
        i,
        {
          frame,
          halves: silent ? [[], []] : [[[40 + 2 * i, 0.1, 0.95]], [[41 + 2 * i, 0.9, 0.95]]],
        },
      ]),
    ),
  })
  const at = (count: number, ...lefts: number[]) =>
    mark(count, undefined, {
      annotationPosition: JSON.stringify({
        pageIndex: count - 1,
        rects: lefts.map((left, i) => [left, 300 - i * 12, left + 200, 310 - i * 12]),
      }),
    })

  it('has a page on each half', () => {
    expect(one(at(5, 100), { survey: book() })).toMatchObject({ page: '48', by: 'text' })
    expect(one(at(5, 500), { survey: book() })).toMatchObject({ page: '49' })
    expect(one(at(5, 100, 500), { survey: book() })).toMatchObject({ page: '48', to: '49' })
  })

  it('is not counted on by single pages from what the writer said', () => {
    const corrections = [{ page: 4, offset: 48 - 5 }]
    expect(one(at(20, 100), { survey: book(), corrections })).toMatchObject({ page: '78' })
    expect(one(at(20, 500), { survey: book(), corrections })).toMatchObject({ page: '79' })
  })

  it('without a text, needs the writer’s word twice', () => {
    const survey = book(true)
    const first = { page: 4, offset: 49 - 5, right: true }
    const said = (...corrections: PageQuestion['corrections'] & object) => ({ survey, corrections })
    expect(one(at(5, 500), said(first))).toMatchObject({ page: '49', by: 'writer' })
    expect(one(at(20, 100), said(first))?.state).toBe('unknown')
    const second = { page: 9, offset: 58 - 10 }
    expect(one(at(20, 100), said(first, second))).toMatchObject({ page: '78' })
    expect(one(at(5, 100), said(first, second))).toMatchObject({ page: '48' })
    // The pages are wide, but each is one page all the same.
    const single = { page: 9, offset: 54 - 10 }
    expect(one(at(20, 100), said(first, single))).toMatchObject({ page: '64' })
  })
})

it('reads the pages of a work', () => {
  expect(readRange('185–206')).toEqual({ from: 185, to: 206 })
  expect(readRange('S. 1021-34')).toEqual({ from: 1021, to: 1034 })
  for (const none of [null, '', '12', 'e1003', '40-12']) expect(readRange(none)).toBeNull()
})
