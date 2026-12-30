import { describe, expect, it } from 'vitest'
import { citedPage, findPage } from './leaf'
import type { ZoteroMark } from './model'
import type { PageSurvey } from './numbers'
import { printedOn } from './pages'
import type { PrintedPages } from './pages'

describe('the page a place names', () => {
  it('is the first one, by its number or as it is written', () => {
    expect(citedPage('S. 190–192, dort mehr')).toEqual({ number: 190, label: null })
    expect(citedPage('42')).toEqual({ number: 42, label: null })
    expect(citedPage('S. xiv')).toEqual({ number: null, label: 'xiv' })
  })
  it('is none for another kind of place, words, or nothing', () => {
    for (const place of ['Kap. 3', 'dort weitere Belege', '', null])
      expect(citedPage(place)).toEqual({ number: null, label: null })
  })
})

describe('finding a printed page', () => {
  const find = async (
    number: number,
    printed: (page: number) => PrintedPages | null,
    { total = 400, guesses = [number - 1] } = {},
  ) => {
    const read: number[] = []
    const found = await findPage({
      number,
      total,
      guesses,
      printed,
      read: (page) => {
        read.push(page)
        return Promise.resolve()
      },
    })
    return { ...found, read }
  }
  const single = (from: number): PrintedPages => ({ from, to: from })

  it('goes from what is printed at a guess to the page', async () => {
    expect(await find(190, (page) => single(page - 11))).toEqual({
      page: 201,
      known: true,
      read: [189, 201],
    })
  })
  it('goes on where the count shifts on the way', async () => {
    // Plates that are not counted lie behind page 100 of the PDF.
    const found = await find(190, (page) => single(page < 100 ? page + 1 : page - 7), {
      guesses: [50],
    })
    expect(found.page).toBe(197)
  })
  it('finds it on a page that holds two of the book', async () => {
    const open = (page: number): PrintedPages => ({ from: 2 * page, to: 2 * page + 1 })
    for (const number of [190, 191]) expect((await find(number, open)).page).toBe(95)
    expect((await find(191, open, { guesses: [120] })).page).toBe(95)
  })
  it('asks elsewhere where the guesses say nothing', async () => {
    const found = await find(190, (page) => (page < 195 ? null : single(page - 11)))
    expect(found.page).toBe(201)
  })
  it('tells a number that is not in the PDF from one nobody knows', async () => {
    const article = (page: number): PrintedPages => single(page + 185)
    expect(await find(500, article, { total: 22 })).toMatchObject({ page: null, known: true })
    expect(await find(190, () => null)).toMatchObject({ page: null, known: false })
  })
})

describe('what is printed on a page without a mark', () => {
  const survey = (more: Partial<PageSurvey> = {}): PageSurvey => ({
    total: 40,
    numbers: new Map(),
    wide: new Map(),
    ...more,
  })
  const mark = (page: number, label: string): ZoteroMark => ({
    key: `MARK${label.padStart(4, '0')}`,
    version: 1,
    file: 'FILE0001',
    kind: 'highlight',
    text: 'Ein Satz.',
    comment: '',
    color: '#ffd400',
    label,
    page,
    runsOn: false,
    ends: null,
    rect: null,
    strokes: null,
    sort: '',
  })

  it('is read from the pages around it', () => {
    const numbers = new Map(
      Array.from({ length: 12 }, (_, page) => [page, [[page + 185, 0.5, 0.95]]] as const),
    )
    const printed = printedOn({
      marks: [],
      range: null,
      survey: survey({ numbers: numbers as unknown as PageSurvey['numbers'] }),
    })
    expect(printed(5)).toEqual({ from: 190, to: 190 })
    expect(printed(39)).toBeNull()
  })
  it('is what the writer said of the file', () => {
    const question = { marks: [], range: null, survey: survey() }
    const printed = printedOn({ ...question, corrections: [{ page: 3, offset: 184 }] })
    expect(printed(5)).toEqual({ from: 190, to: 190 })
  })
  it('is what marks before and behind it agree on, and nothing beyond them', () => {
    const marks = [mark(3, '188'), mark(9, '194'), mark(20, '300')]
    const printed = printedOn({ marks, range: null, survey: survey() })
    expect(printed(3)).toEqual({ from: 188, to: 188 })
    expect(printed(5)).toEqual({ from: 190, to: 190 })
    expect(printed(12)).toBeNull()
    expect(printed(21)).toBeNull()
  })
  it('is two numbers on a scan of an open book', () => {
    const frame = { width: 800, height: 600, matrix: [1, 0, 0, -1, 0, 600] as const }
    const wide = new Map(
      Array.from({ length: 20 }, (_, page) => [
        page,
        {
          frame,
          halves: [[[100 + 2 * page, 0.1, 0.05]], [[101 + 2 * page, 0.9, 0.05]]] as const,
        },
      ]),
    )
    const printed = printedOn({
      marks: [],
      range: null,
      survey: survey({ total: 20, wide: wide as unknown as PageSurvey['wide'] }),
    })
    expect(printed(10)).toEqual({ from: 120, to: 121 })
  })
})
