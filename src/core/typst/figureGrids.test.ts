import { describe, expect, it } from 'vitest'
import {
  addGridCaption,
  besideFigure,
  cellSource,
  columnsSource,
  gridLayout,
  gridModel,
  gridSource,
  levelRows,
  newGridSource,
  removeGridCaption,
  rewriteGrid,
  setGridCaption,
  withCellMoved,
  withLevel,
} from './figureGrids'
import type { TextEdit } from './figures'
import { scanFigureGrids, scanFigures } from './figures'
import { parseTypst } from './parser'
import { numberTargets, partLetter, scanTargets } from './targets'
import { analyzeSheet } from './text'

const grids = (doc: string) => scanFigureGrids(parseTypst(doc), doc)
const figures = (doc: string) => scanFigures(parseTypst(doc), doc)
const apply = (doc: string, edits: TextEdit | readonly TextEdit[] | null): string => {
  const list = edits === null ? [] : 'from' in edits ? [edits] : [...edits]
  return list
    .sort((a, b) => b.from - a.from)
    .reduce((text, edit) => text.slice(0, edit.from) + edit.insert + text.slice(edit.to), doc)
}
const fixed = () => 0.5

const PAIR = `Before.

#grid(
  columns: 2,
  [#figure(image("assets/a.png"), caption: [The first]) <fig-a>],
  [#figure(image("assets/b.png"), caption: [The second]) <fig-b>],
)

After.`

const GROUP = `#figure(caption: [Both of them])[#grid(
  columns: (3fr, 2fr),
  [#figure(image("assets/a.png"), caption: [The first]) <fig-a>],
  [#figure(image("assets/b.png"), caption: []) <fig-b>],
)] <fig-ab> /* #layout: page-width */
`

describe('reading a grid of figures', () => {
  it('reads figures side by side, each with its own number', () => {
    const [grid] = grids(PAIR)
    expect(grid).toMatchObject({ shares: [1, 1], group: null, layout: null })
    expect(PAIR.slice(grid!.from, grid!.end)).toMatch(/^#grid\([^]*\)$/)
    expect(grid!.cells.map((cell) => PAIR.slice(cell.from, cell.to))).toEqual([
      '#figure(image("assets/a.png"), caption: [The first]) <fig-a>',
      '#figure(image("assets/b.png"), caption: [The second]) <fig-b>',
    ])
    expect(figures(PAIR)).toMatchObject([
      { label: 'fig-a', path: 'assets/a.png', numbered: true, part: null, cell: { index: 0 } },
      { label: 'fig-b', path: 'assets/b.png', numbered: true, part: null, cell: { index: 1 } },
    ])
  })

  it('reads a grid with a caption of the whole as one figure in parts', () => {
    const [grid] = grids(GROUP)
    expect(grid).toMatchObject({
      from: 0,
      shares: [3, 2],
      group: { label: 'fig-ab', numbered: true, caption: { text: 'Both of them' } },
      layout: { role: 'page-width' },
    })
    expect(GROUP.slice(grid!.to, grid!.end)).toBe(' <fig-ab> /* #layout: page-width */')
    // A part has a letter and no number, with words in its caption or without.
    expect(figures(GROUP)).toMatchObject([
      { label: 'fig-a', numbered: false, part: 0 },
      { label: 'fig-b', numbered: false, part: 1 },
    ])
  })

  it('takes the cells for figures by themselves while the caption of the whole has no words', () => {
    const doc = GROUP.replace('Both of them', ' ')
    expect(grids(doc)[0]!.group).toMatchObject({ numbered: false })
    expect(figures(doc)).toMatchObject([
      { numbered: true, part: null },
      { numbered: false, part: null },
    ])
  })

  it('reads a picture by itself in a cell, and a place on the page behind a grid', () => {
    const doc =
      '#grid(columns: (auto, auto), [#image("a.png")], [#image("b.png", width: 50%)]) /* #layout: own-page */'
    // Columns that are `auto`: the pictures of a row are equally high.
    expect(grids(doc)[0]).toMatchObject({
      shares: [1, 1],
      level: true,
      layout: { role: 'own-page' },
    })
    expect(figures(doc)).toMatchObject([
      { kind: 'image', path: 'a.png', layout: null },
      { kind: 'image', path: 'b.png', width: '50%' },
    ])
  })

  it('gives a figure in a cell no place of its own', () => {
    const doc =
      '#grid(columns: 2, [#figure(image("a.png")) <fig-a> /* #layout: margin */], [#image("b.png")])'
    expect(grids(doc)).toEqual([])
  })

  it.each([
    ['another named argument', '#grid(columns: 2, gutter: 1em, [#image("a.png")])'],
    [
      'columns of a fixed width',
      '#grid(columns: (3cm, 1fr), [#image("a.png")], [#image("b.png")])',
    ],
    ['a cell with words', '#grid(columns: 2, [#image("a.png")], [Words])'],
    ['a cell with two pictures', '#grid(columns: 2, [#image("a.png") #image("b.png")])'],
    ['a cell that is no content', '#grid(columns: 2, image("a.png"), image("b.png"))'],
    ['no cell', '#grid(columns: 2)'],
    ['text on its line', 'Words #grid(columns: 2, [#image("a.png")], [#image("b.png")])'],
    ['a list item', '- #grid(columns: 2, [#image("a.png")], [#image("b.png")])'],
    [
      'a figure with more than the grid',
      '#figure(caption: [A])[#grid(columns: 2, [#image("a.png")]) and words]',
    ],
    ['a figure without a caption', '#figure[#grid(columns: 2, [#image("a.png")])]'],
  ])('leaves a grid with %s as it is', (_, doc) => {
    expect(grids(doc)).toEqual([])
    expect(figures(doc)).toEqual([])
  })

  it('still reads a figure by itself, with its place on the page', () => {
    const doc = '#figure(image("a.png"), caption: [A]) <fig-a> /* #layout: margin */'
    expect(figures(doc)).toMatchObject([{ cell: null, part: null, layout: { role: 'margin' } }])
  })
})

describe('numbering', () => {
  it('counts a figure in parts once, and letters its parts', () => {
    const doc = `${PAIR}\n\n${GROUP}\n#figure(image("c.png"), caption: [Last]) <fig-c>\n`
    const targets = scanTargets(parseTypst(doc), doc)
    expect(targets.map((t) => [t.label, t.level, t.title])).toEqual([
      ['fig-a', 0, 'The first'],
      ['fig-b', 0, 'The second'],
      ['fig-ab', 0, 'Both of them'],
      ['fig-a', 1, 'The first'],
      ['fig-b', 1, ''],
      ['fig-c', 0, 'Last'],
    ])
    const numbered = numberTargets([{ path: 'a.typ', inExport: true, targets }])
    expect(numbered.map((t) => t.number)).toEqual(['1', '2', '3', '3a', '3b', '4'])
    expect(analyzeSheet(doc).figures).toBe(4)
  })

  it('goes on with the letters in the next sheet only for a new figure', () => {
    const one = scanTargets(parseTypst(GROUP), GROUP)
    const numbered = numberTargets([
      { path: 'a.typ', inExport: true, targets: one },
      { path: 'b.typ', inExport: true, targets: one },
    ])
    expect(numbered.map((t) => t.number)).toEqual(['1', '1a', '1b', '2', '2a', '2b'])
  })

  it('counts with letters as Typst does', () => {
    expect([1, 2, 26, 27, 52, 53].map(partLetter)).toEqual(['a', 'b', 'z', 'aa', 'az', 'ba'])
  })
})

describe('writing a grid of figures', () => {
  it('writes the columns as a number, as shares, or as `auto` for rows of equal height', () => {
    expect(columnsSource([1, 1, 1], true)).toBe('(auto, auto, auto)')
    expect(columnsSource([1], true)).toBe('(auto,)')
    expect(columnsSource([1, 1, 1])).toBe('3')
    expect(columnsSource([2, 2])).toBe('2')
    expect(columnsSource([3, 2])).toBe('(3fr, 2fr)')
    expect(columnsSource([1.333333, 1])).toBe('(1.33fr, 1fr)')
  })

  it('reads what it writes', () => {
    for (const model of [
      { shares: [2.25, 1], level: false, cells: ['#image("a.png")', '#image("b.png")'] },
      { shares: [1, 1], level: true, cells: ['#image("a.png")', '#image("b.png")'] },
      { shares: [1], level: true, cells: ['#image("a.png")', '#image("b.png")'] },
    ]) {
      const doc = gridSource(model)
      expect(gridModel(doc, grids(doc)[0]!)).toEqual(model)
    }
  })

  it('makes a new grid of frames, each a figure with a label of its own', () => {
    const doc = 'Text with <fig-taken>.'
    const source = newGridSource(doc, 2, 3)
    const [grid] = grids(source)
    // Its pictures will be equally high in every row.
    expect(grid).toMatchObject({ shares: [1, 1, 1], level: true, group: null })
    const cells = figures(source)
    expect(cells).toHaveLength(6)
    expect(cells.every((cell) => cell.empty && cell.kind === 'figure' && !cell.numbered)).toBe(true)
    expect(new Set(cells.map((cell) => cell.label)).size).toBe(6)
    expect(cells.some((cell) => cell.label === 'fig-taken')).toBe(false)
    // Within what the picker offers and a grid takes.
    expect(grids(newGridSource('', 99, 99))[0]!.shares).toHaveLength(12)
    expect(figures(newGridSource('', 99, 1))).toHaveLength(5)
    expect(figures(newGridSource('', 0, 0))).toHaveLength(1)
  })

  it('makes a grid of a figure and a new picture, on the place the figure had', () => {
    const doc =
      'A.\n\n#figure(\n  image("a.png", width: 60%),\n  caption: [One],\n) <fig-a> /* #layout: page-width */\n\nB.'
    const cell = cellSource(doc, 'assets/b.png', fixed)
    const out = apply(doc, besideFigure(doc, figures(doc)[0]!, cell))
    expect(out).toBe(
      `A.\n\n#grid(\n  columns: (auto, auto),\n  [#figure(\n  image("a.png", width: 60%),\n  caption: [One],\n) <fig-a>],\n  [${cell}],\n) /* #layout: page-width */\n\nB.`,
    )
    expect(grids(out)[0]).toMatchObject({ layout: { role: 'page-width' } })
    expect(figures(out).map((f) => f.label)).toEqual(['fig-a', expect.stringMatching(/^fig-/)])
  })

  it('drops a place on the page that a grid does not take', () => {
    const doc = '#figure(image("a.png"), caption: [One]) <fig-a> /* #layout: full-page 20% 30% */'
    const out = apply(doc, besideFigure(doc, figures(doc)[0]!, '#image("b.png")', 'before'))
    expect(out).toBe(
      '#grid(\n  columns: (auto, auto),\n  [#image("b.png")],\n  [#figure(image("a.png"), caption: [One]) <fig-a>],\n)',
    )
    expect(gridLayout({ role: 'margin', focus: [50, 50] })).toBeNull()
    expect(gridLayout({ role: 'own-page', focus: [10, 10] })).toEqual({
      role: 'own-page',
      focus: [50, 50],
    })
  })

  it('moves a cell', () => {
    const model = { shares: [3, 2], level: false, cells: ['a', 'b', 'c'] }
    expect(withCellMoved(model, 0, 2).cells).toEqual(['b', 'c', 'a'])
    expect(withCellMoved(model, 2, 0).cells).toEqual(['c', 'a', 'b'])
    expect(withCellMoved(model, 1, 1)).toBe(model)
  })

  it('turns rows of equal height on and off, with as many pictures in a row as before', () => {
    const model = { shares: [3, 2], level: false, cells: ['a', 'b', 'c'] }
    expect(withLevel(model, true)).toEqual({ shares: [1, 1], level: true, cells: ['a', 'b', 'c'] })
    expect(withLevel(withLevel(model, true), false)).toMatchObject({ shares: [1, 1], level: false })
  })

  it('shares the width of every row by the shapes of its pictures', () => {
    // A picture three to two beside one two to three: nine parts of the width to four.
    const [row] = levelRows([1.5, 2 / 3], 2)
    expect(row!.widths.map((w) => Number(w.toFixed(4)))).toEqual([0.6923, 0.3077])
    expect(row!.part).toBe(1)
    // Every row fills the width, whatever its pictures: each has its own height.
    const rows = levelRows([1.5, 1.5, 4, 1], 2)
    expect(rows.map((r) => r.widths.reduce((sum, w) => sum + w, 0))).toEqual([1, 1])
    expect(rows.map((r) => r.part)).toEqual([1, 1])
    // A last row with fewer pictures is as high as the row before it: one of three alike takes a
    // third of what the three take.
    expect(levelRows([1.5, 1.5, 1.5, 1.5], 3)[1]).toEqual({ widths: [1], part: 1 / 3 })
    // But never wider than the grid, and a shape that is not known is four to three.
    expect(levelRows([1, 1, 1, 5], 3)[1]).toEqual({ widths: [1], part: 1 })
    expect(levelRows([NaN, 0], 2)[0]!.widths).toEqual([0.5, 0.5])
    expect(levelRows([], 3)).toEqual([])
  })

  it('writes only the grid, and keeps the caption of the whole and the place', () => {
    const grid = grids(GROUP)[0]!
    const out = apply(
      GROUP,
      rewriteGrid(GROUP, grid, { ...gridModel(GROUP, grid), shares: [1, 1] }),
    )
    expect(out).toBe(GROUP.replace('(3fr, 2fr)', '2'))
    expect(rewriteGrid(GROUP, grid, gridModel(GROUP, grid))).toBeNull()
  })

  it('makes the last cell a figure by itself again, on the grid’s place', () => {
    const grid = grids(GROUP)[0]!
    const first = (doc: string, at: number) => {
      const model = gridModel(doc, grids(doc)[0]!)
      return { ...model, shares: [1], cells: [model.cells[at]!] }
    }
    const out = apply(GROUP, rewriteGrid(GROUP, grid, first(GROUP, 0)))
    expect(out).toBe(
      '#figure(image("assets/a.png"), caption: [The first]) <fig-a> /* #layout: page-width */\n',
    )
    const pair = grids(PAIR)[0]!
    expect(apply(PAIR, rewriteGrid(PAIR, pair, first(PAIR, 1)))).toBe(
      'Before.\n\n#figure(image("assets/b.png"), caption: [The second]) <fig-b>\n\nAfter.',
    )
    expect(apply(GROUP, rewriteGrid(GROUP, grid, { shares: [1], level: false, cells: [] }))).toBe(
      '\n',
    )
  })

  it('gives a grid a caption of the whole, changes it and takes it away', () => {
    const grid = grids(PAIR)[0]!
    expect(addGridCaption(PAIR, grid, 'One ] bracket')).toBeNull()
    const captioned = apply(PAIR, addGridCaption(PAIR, grid, 'Both', fixed))
    const [group] = grids(captioned)
    expect(group!.group).toMatchObject({ numbered: true, caption: { text: 'Both' } })
    expect(group!.group!.label).toMatch(/^fig-/)
    expect(addGridCaption(captioned, group!)).toBeNull()

    const changed = apply(captioned, setGridCaption(captioned, group!, 'Both of _them_'))
    expect(grids(changed)[0]!.group!.caption.text).toBe('Both of them')
    expect(setGridCaption(changed, grids(changed)[0]!, 'Both of _them_')).toBeNull()
    expect(setGridCaption(PAIR, grid, 'x')).toBeNull()

    expect(apply(changed, removeGridCaption(changed, grids(changed)[0]!))).toBe(PAIR)
    const placed = grids(GROUP)[0]!
    expect(apply(GROUP, removeGridCaption(GROUP, placed))).toMatch(
      /^#grid\([^]*\) \/\* #layout: page-width \*\/\n$/,
    )
    expect(removeGridCaption(PAIR, grid)).toBeNull()
  })
})
