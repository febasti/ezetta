import { describe, expect, it } from 'vitest'
import { fakeMark } from '../testing/fakeZotero'
import type { ZoteroMark } from './model'
import { edgeNumbers, pagesOfMarks, readRange } from './pages'
import type { PageQuestion, PageSurvey } from './pages'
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
const survey = (from: number, to: number, offset: number, total = to): PageSurvey => ({
  total,
  numbers: new Map(
    Array.from({ length: to - from + 1 }, (_, i) => [from + i - 1, [from + i + offset]]),
  ),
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
    const shifted: PageSurvey = {
      total: 200,
      numbers: new Map([...survey(1, 99, 10).numbers, ...survey(100, 200, 6).numbers]),
    }
    expect(one(mark(50), { survey: shifted })).toMatchObject({ page: '60' })
    expect(one(mark(150), { survey: shifted })).toMatchObject({ page: '156' })
  })

  it('believes no single page, and no pages that disagree', () => {
    expect(one(mark(3), { survey: survey(2, 4, 184) })?.state).toBe('unknown')
    const torn: PageSurvey = {
      total: 12,
      numbers: new Map(Array.from({ length: 12 }, (_, i) => [i, [i + 41, i + 91]])),
    }
    expect(one(mark(6), { survey: torn })?.state).toBe('unknown')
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
    const silent: PageSurvey = { total: 22, numbers: new Map() }
    expect(one(mark(3), { survey: silent, range })).toEqual({
      state: 'corrected',
      page: '187',
      offset: 184,
      by: 'range',
    })
    // A cover sheet before it: the first page is no longer the work's.
    expect(one(mark(3), { survey: { ...silent, total: 23 }, range })?.state).toBe('unknown')
  })

  it('leaves open what a label and the pages disagree about, unless the work decides', () => {
    const pages = survey(1, 22, 184)
    expect(one(mark(3, '190'), { survey: pages })?.state).toBe('unknown')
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

it('reads the numbers at the edges of a page', () => {
  expect(edgeNumbers(['186 Georg Simmel', 'Zwei', 'Drei 12', 'Vier', 'Fünf 3'])).toEqual([3, 186])
  expect(edgeNumbers(['– 187 –'])).toEqual([187])
  expect(edgeNumbers(['Kapitel2', '3a'])).toEqual([])
  // Spaced digits are one number, at both ends of a line; words of numbers are not.
  expect(edgeNumbers(['2 8 G E O R G'])).toEqual([28])
  expect(edgeNumbers(['Ein Titel 1 8 7'])).toEqual([187])
  expect(edgeNumbers(['12 Bände 34'])).toEqual([12, 34])
  expect(edgeNumbers([])).toEqual([])
})

it('reads the pages of a work', () => {
  expect(readRange('185–206')).toEqual({ from: 185, to: 206 })
  expect(readRange('S. 1021-34')).toEqual({ from: 1021, to: 1034 })
  for (const none of [null, '', '12', 'e1003', '40-12']) expect(readRange(none)).toBeNull()
})
