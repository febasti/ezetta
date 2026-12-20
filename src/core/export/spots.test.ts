import { describe, expect, it } from 'vitest'
import { linesAt } from './lengths'
import type { SpotPage } from './lengths'
import { bandLength, bandPlace, bandsOf } from './measures'
import { readSpots, spotAt, spotsOf } from './spots'
import { parseStyle } from './style'

/** A page of 400 by 600 points with margins of 50, set in 10 pt. */
const PAGE = {
  ...{ w: 400, h: 600, facing: false, em: 10, leading: 4 },
  ...{ top: 50, bottom: 50, inside: 50, outside: 50 },
  ...{ 'has-notes': false, notes: 0, 'notes-gap': 0, cols: 1, 'col-gap': 0 },
}
const SIZES = [
  { width: 400, height: 600 },
  { width: 400, height: 600 },
]
type Mark = Record<string, unknown>
const a = (id: string, page: number, px: number, py: number, more: Mark = {}): Mark => ({
  ...{ id, s: 'a', em: 10, page, px, py },
  ...more,
})
const z = (id: string, page: number, px: number, py: number): Mark => ({
  ...{ id, s: 'z', page, px, py },
})
const styleOf = (toml: string) => parseStyle(`engine = 3\n${toml}`).style
const read = (marks: Mark[], toml = '', page: Mark = {}, sizes = SIZES) =>
  readSpots(marks, [{ ...PAGE, ...page }], sizes, styleOf(toml))!

describe('readSpots', () => {
  it('makes a box of the marks around a thing', () => {
    const spots = read([
      a('heading_1', 1, 50, 80, { em: 20 }),
      z('heading_1', 1, 350, 104),
      a('body', 1, 50, 120),
      z('body', 1, 200, 160),
    ])
    expect(spotsOf(spots, 'heading_1')).toMatchObject([
      { element: 'heading_1', page: 1, x0: 50, y0: 80, x1: 350, y1: 104, em: 20 },
    ])
    // A paragraph is as wide as the column, wherever its last line ends.
    expect(spotsOf(spots, 'body')).toMatchObject([{ x0: 50, x1: 350, y0: 120, y1: 160 }])
    // All headings are those of every level.
    expect(spotsOf(spots, 'heading')).toHaveLength(1)
    // Every page is there, with its margins.
    expect(spotsOf(spots, 'page').map((s) => s.page)).toEqual([1, 2])
  })

  it('is nothing for what is not an answer', () => {
    expect(readSpots(undefined, undefined, SIZES, {})).toBeNull()
    expect(readSpots([], [{ w: 400 }], SIZES, {})).toBeNull()
    // What is not a mark is left out, and so is a thing that does not end.
    const spots = read([{ id: 'quote' }, 'x' as never, a('quote', 1, 50, 60)])
    expect(spotsOf(spots, 'quote')).toEqual([])
  })

  it('makes a box on each page of what goes over a page, and counts it once', () => {
    const spots = read([a('quote', 1, 60, 500), z('quote', 2, 340, 90)])
    const boxes = spots.list.filter((s) => s.element === 'quote')
    expect(boxes.map((s) => [s.page, s.y0, s.y1, s.more ?? false])).toEqual([
      [1, 500, 550, false],
      [2, 50, 90, true],
    ])
    expect(spotsOf(spots, 'quote')).toHaveLength(1)
  })

  it('ends a paragraph where its words end, not where the next thing begins', () => {
    const spots = read(
      [a('body', 1, 50, 100), z('body', 1, 50, 140), a('body', 1, 50, 140), z('body', 1, 90, 170)],
      '[element.body]\nsize = "10pt"\nparagraph_spacing = "1em"\n',
    )
    const [first, second] = spotsOf(spots, 'body')
    expect(first).toMatchObject({ y1: 130, follows: true })
    expect(second).toMatchObject({ led: true })
  })

  it('tells the parts of a table apart, and the rows of each', () => {
    const cell = (p: string, x: number, y: number): Mark[] => [
      a('cell', 1, 50 + x * 100, 100 + y * 20, { p, x, y }),
      z('cell', 1, 150 + x * 100, 120 + y * 20),
    ]
    const spots = read([
      a('table', 1, 50, 100),
      ...[...cell('head', 0, 0), ...cell('head', 1, 0)],
      ...[...cell('row', 0, 1), ...cell('row', 1, 1)],
      ...[...cell('foot', 0, 2), ...cell('foot', 1, 2)],
      z('table', 1, 250, 160),
    ])
    expect(spotsOf(spots, 'table')).toMatchObject([{ x0: 50, x1: 250, y0: 100, y1: 160 }])
    expect(spotsOf(spots, 'table/head')).toMatchObject([{ y0: 100, y1: 120, x0: 50, x1: 250 }])
    expect(spotsOf(spots, 'table/foot')).toMatchObject([{ y0: 140, y1: 160 }])
    expect(spotsOf(spots, 'table/sub')).toEqual([])
    expect(spotAt(spots, 1, 120, 130)?.key).toBe('table/row')
  })

  it('has the three places of a header on one row, and none where nothing stands', () => {
    const bar = (page: number, height: number): Mark[] => [
      ...[a('header_left', page, 50, 30), z('header_left', page, 50, 30 + height)],
      ...[a('header_center', page, 200, 30), z('header_center', page, 200, 30)],
      ...[a('header_right', page, 300, 30), z('header_right', page, 350, 30 + height)],
    ]
    const spots = read([...bar(1, 8), ...bar(2, 0)])
    expect(spotsOf(spots, 'header').map((s) => s.page)).toEqual([1])
    expect(spotAt(spots, 1, 320, 33)).toMatchObject({ element: 'header', slot: 'right' })
    expect(spotAt(spots, 2, 320, 33)?.element).toBe('page')
  })

  it('says what is under a point: the innermost thing, the paper in the margins', () => {
    const spots = read([
      ...[a('quote', 1, 60, 100), a('citations', 1, 80, 120), z('citations', 1, 140, 120)],
      z('quote', 1, 340, 150),
    ])
    expect(spotAt(spots, 1, 100, 118)?.key).toBe('citations')
    expect(spotAt(spots, 1, 300, 140)?.key).toBe('quote')
    expect(spotAt(spots, 1, 10, 140)?.key).toBe('page')
    expect(spotAt(spots, 3, 10, 140)).toBeNull()
  })
})

describe('linesAt', () => {
  const page = (more: Partial<SpotPage>): SpotPage => ({
    ...{ width: 400, height: 600, facing: false, em: 10, leading: 4, textFrom: 1 },
    ...{ top: 50, bottom: 50, inside: 60, outside: 40 },
    ...{ hasNotes: false, notes: 0, notesGap: 0, columns: 1, columnGap: 0 },
    ...{ headings: 0, headingsGap: 0, headingsOutside: false },
    ...more,
  })

  it('turns the margins of a left page of a book', () => {
    expect(linesAt(page({ facing: true }), 1)).toEqual({ x0: 60, x1: 360 })
    expect(linesAt(page({ facing: true }), 2)).toEqual({ x0: 40, x1: 340 })
  })

  it('finds the column a point is in, and the notes beside the text', () => {
    const two = page({ columns: 2, columnGap: 20 })
    expect(linesAt(two, 1, 70)).toEqual({ x0: 60, x1: 200 })
    expect(linesAt(two, 1, 230)).toEqual({ x0: 220, x1: 360 })
    const notes = page({ hasNotes: true, notes: 80, notesGap: 10 })
    expect(linesAt(notes, 1)).toEqual({ x0: 60, x1: 270 })
    expect(linesAt(notes, 1, 300)).toEqual({ x0: 280, x1: 360, note: true })
  })

  it('finds the column of the headings beside the text, at the outer edge of a book', () => {
    const column = { headings: 70, headingsGap: 10 }
    const single = page(column)
    expect(linesAt(single, 1)).toEqual({ x0: 140, x1: 360 })
    expect(linesAt(single, 1, 60)).toEqual({ x0: 60, x1: 130 })
    const book = page({ ...column, facing: true, headingsOutside: true })
    expect(linesAt(book, 1)).toEqual({ x0: 60, x1: 280 })
    expect(linesAt(book, 1, 290)).toEqual({ x0: 290, x1: 360 })
    expect(linesAt(book, 2)).toEqual({ x0: 120, x1: 340 })
    expect(linesAt(book, 2, 40)).toEqual({ x0: 40, x1: 110 })
    // The contents before the text have no such column.
    expect(linesAt(page({ ...column, textFrom: 3 }), 1)).toEqual({ x0: 60, x1: 360 })
  })
})

describe('bandsOf', () => {
  const TOML =
    '[element.heading_2]\nsize = "1.2em"\nabove = "2em"\nbelow = "5pt"\n' +
    '[element.page]\nmargin_top = "10%"\n'
  const style = styleOf(TOML)
  const spots = read([a('heading_2', 2, 50, 200, { em: 14 }), z('heading_2', 2, 350, 216)], TOML)

  it('is the space a value keeps, at the place of its element', () => {
    const [heading] = spotsOf(spots, 'heading_2')
    // An em of a heading is its own type's size as it is printed.
    expect(bandsOf(spots, style, 'heading_2', 'above', heading!)).toMatchObject([
      { page: 2, axis: 'y', sign: 1, y0: 172, y1: 200 },
    ])
    expect(bandsOf(spots, style, 'heading_2', 'below', heading!)).toMatchObject([
      { y0: 216, y1: 221 },
    ])
    expect(bandsOf(spots, style, 'heading_2', 'weight', heading!)).toEqual([])
  })

  it('is the column of the headings beside the text, and its distance to it', () => {
    const beside = { heads: 60, 'heads-gap': 20, 'heads-outer': true, facing: true }
    const marks = [a('heading_2', 1, 290, 200), z('heading_2', 1, 350, 216)]
    const own = read(marks, TOML, beside)
    const [heading] = spotsOf(own, 'heading')
    expect(bandsOf(own, style, 'heading', 'heading_column', heading!)).toMatchObject([
      { axis: 'x', sign: -1, x0: 290, x1: 350 },
    ])
    expect(bandsOf(own, style, 'heading', 'heading_column_gap', heading!)).toMatchObject([
      { axis: 'x', sign: -1, x0: 270, x1: 290 },
    ])
    expect(bandsOf(spots, style, 'heading', 'heading_column', heading!)).toEqual([])
  })

  it('is measured from the edges of the paper for the margins', () => {
    const [page] = spotsOf(spots, 'page')
    const [top] = bandsOf(spots, style, 'page', 'margin_top', page!)
    expect(bandLength(top!)).toBe(50)
    expect(bandsOf(spots, style, 'page', 'margin_outside', page!)).toMatchObject([
      { axis: 'x', sign: -1, x0: 350, x1: 400 },
    ])
  })

  it('is shown at the place that is near, or at one that has it', () => {
    expect(bandPlace(spots, style, 'heading_2', 'above', null)?.page).toBe(2)
    expect(bandPlace(spots, style, 'quote', 'above', null)).toBeNull()
  })
})
