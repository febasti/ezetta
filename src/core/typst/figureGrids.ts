import { typstString } from './args'
import { fitsIn } from './fits'
import type { FigureLayout, FigureRole } from './figureLayout'
import { layoutOf, layoutSource } from './figureLayout'
import type { Figure, FigureGrid, TextEdit } from './figures'
import { MAX_GRID_COLUMNS, newFigureId } from './figures'

/**
 * Writing a grid of figures (reading one is `scanFigureGrids` in `figures.ts`, which also says what
 * a grid is). A cell's source is never written anew: what stands between its brackets is kept as it
 * is, so the arguments of a figure that the app has no field for stay. Only the grid around the
 * cells is written:
 *
 *   #grid(
 *     columns: 2,
 *     [#figure(image("assets/a.png"), caption: [Text]) <fig-a>],
 *     [#figure(image("assets/b.png"), caption: [Text]) <fig-b>],
 *   )
 *
 * A grid with one cell left is that figure again, by itself.
 */

/**
 * The roles a grid takes (`figureLayout.ts`). In the notes' column there is no room for one, and
 * no single picture of it covers a page: with those two roles a grid is a standard one.
 */
export const GRID_ROLES = [
  'text-width',
  'text-and-margin',
  'page-width',
  'own-page',
] as const satisfies readonly FigureRole[]

const isGridRole = (role: FigureRole): boolean => (GRID_ROLES as readonly string[]).includes(role)

/** The layout of a figure as a grid can keep it: null for a role a grid does not take. */
export const gridLayout = (layout: FigureLayout | null): FigureLayout | null =>
  layout && isGridRole(layout.role) ? { role: layout.role, focus: [50, 50] } : null

/**
 * What a grid holds: the shares of its columns, whether the pictures of a row are equally high
 * (then the shares say only how many stand in a row), and the source of each cell.
 */
export interface GridModel {
  shares: number[]
  level: boolean
  cells: string[]
}

export const gridModel = (doc: string, grid: FigureGrid): GridModel => ({
  shares: [...grid.shares],
  level: grid.level,
  cells: grid.cells.map((cell) => doc.slice(cell.from, cell.to).trim()),
})

/** A share as the sheet writes it: with two decimals at most. */
const shareSource = (share: number): string => `${Number(share.toFixed(2))}fr`

/**
 * The `columns` of a grid: `auto` for each where the pictures of a row are equally high, their
 * number while they are equally wide, else their shares.
 */
export function columnsSource(shares: readonly number[], level = false): string {
  const equal = shares.every((share) => share === shares[0])
  if (equal && !level) return String(shares.length)
  const tracks = level ? shares.map(() => 'auto') : shares.map(shareSource)
  // One track in parentheses would be the track itself, not a list: the comma makes it one.
  return `(${tracks.join(', ')}${tracks.length === 1 ? ',' : ''})`
}

/** The source of a grid of figures. */
export function gridSource(model: GridModel): string {
  const cells = model.cells.map((cell) => `  [${cell}],\n`).join('')
  return `#grid(\n  columns: ${columnsSource(model.shares, model.level)},\n${cells})`
}

/** The source of a new figure in a cell: a picture with an empty caption and a label of its own. */
export const cellSource = (doc: string, path: string, random?: () => number): string =>
  `#figure(image(${typstString(path)}), caption: []) <${newFigureId(doc, random)}>`

/**
 * The largest grid the size picker offers: six pictures across are small ones at the text's width,
 * and five rows of them are about what a page holds with their captions. A grid written by hand
 * may be larger.
 */
export const GRID_PICKER = { rows: 5, columns: 6 } as const

/** The frame that stands in for a picture not chosen yet in a cell: lower than a figure's own. */
const CELL_PLACEHOLDER = 'rect(width: 100%, height: 3cm)'

/** The source of a new cell without a picture: a frame to choose one in, with a label of its own. */
export const emptyCellSource = (doc: string, random?: () => number): string =>
  `#figure(${CELL_PLACEHOLDER}, caption: []) <${newFigureId(doc, random)}>`

/**
 * The source of a new grid of `rows` by `columns` frames, each to choose a picture in. `doc` is the
 * text it goes into: every cell gets a label that is free there and in the grid itself.
 */
export function newGridSource(
  doc: string,
  rows: number,
  columns: number,
  random?: () => number,
): string {
  const across = Math.min(MAX_GRID_COLUMNS, Math.max(1, Math.round(columns)))
  const down = Math.min(GRID_PICKER.rows, Math.max(1, Math.round(rows)))
  const cells: string[] = []
  for (let n = 0; n < across * down; n += 1)
    cells.push(emptyCellSource(`${doc}\n${cells.join('\n')}`, random))
  return gridSource({ shares: Array<number>(across).fill(1), level: true, cells })
}

/** A figure's source as a cell holds it: with its label, without the comment that says where it stands. */
const asCell = (doc: string, figure: Figure): string =>
  doc.slice(figure.from, layoutOf(doc, figure.to).labelEnd)

/**
 * The edit that puts a new cell beside a figure that stands by itself: the two become a grid of two
 * columns. The figure keeps the place it has on the page if a grid can take it.
 */
export function besideFigure(
  doc: string,
  figure: Figure,
  cell: string,
  side: 'before' | 'after' = 'after',
): TextEdit {
  const own = asCell(doc, figure)
  const layout = gridLayout(figure.layout)
  const source = gridSource({
    shares: [1, 1],
    level: true,
    cells: side === 'after' ? [own, cell] : [cell, own],
  })
  return {
    from: figure.from,
    to: figure.end,
    insert: layout ? `${source} ${layoutSource(layout)}` : source,
  }
}

/** The model with the cell at `from` moved to stand at `to`. */
export function withCellMoved(model: GridModel, from: number, to: number): GridModel {
  if (from === to || from < 0 || from >= model.cells.length) return model
  const cells = [...model.cells]
  const [moved] = cells.splice(from, 1)
  cells.splice(Math.min(cells.length, Math.max(0, to)), 0, moved!)
  return { ...model, cells }
}

/**
 * The model with the pictures of every row equally high (each as wide as its shape asks, the row
 * as wide as the grid), or with columns equally wide again.
 */
export const withLevel = (model: GridModel, level: boolean): GridModel => ({
  ...model,
  shares: model.shares.map(() => 1),
  level,
})

/** A picture's shape where it is not known: a frame without a picture, a file not read yet. */
export const FRAME_SHAPE = 4 / 3

/**
 * How the pictures of a grid with rows of equal height share the width: for each row the share of
 * the row's pictures each one takes (`widths`, which sum to 1), and how much of the width the row's
 * pictures take beside those of a full row (`part`). `shapes` are the pictures' widths over their
 * heights, in order. A row is as wide as the grid, so its pictures are as high as their shapes
 * allow, and `part` is 1; the last row, if it has fewer pictures than the others, is no higher than
 * the row before it, so its pictures may take less (it stands in the middle). The gaps between the
 * pictures are not in these sums: whoever draws the rows takes them off the width first.
 */
export function levelRows(
  shapes: readonly number[],
  columns: number,
): { widths: number[]; part: number }[] {
  const rows: { widths: number[]; part: number }[] = []
  const valid = shapes.map((shape) => (Number.isFinite(shape) && shape > 0 ? shape : FRAME_SHAPE))
  const across = Math.max(1, columns)
  let before = 0
  for (let at = 0; at < valid.length; at += across) {
    const row = valid.slice(at, at + across)
    const sum = row.reduce((total, shape) => total + shape, 0)
    // As high as the row before: its pictures then take `sum / before` of what that row's take.
    const short = row.length < across && before > sum
    rows.push({ widths: row.map((shape) => shape / sum), part: short ? sum / before : 1 })
    if (!short) before = sum
  }
  return rows
}

/**
 * The edit that writes the grid as `model` has it. With one cell left the grid goes: the figure
 * stands by itself again, on the place the grid had on the page, and the caption of the whole goes
 * with the grid. Without a cell everything goes.
 */
export function rewriteGrid(doc: string, grid: FigureGrid, model: GridModel): TextEdit | null {
  if (model.cells.length === 0) return { from: grid.from, to: grid.end, insert: '' }
  if (model.cells.length === 1) {
    const labelEnd = layoutOf(doc, grid.to).labelEnd
    return { from: grid.from, to: grid.group ? labelEnd : grid.to, insert: model.cells[0]! }
  }
  const insert = gridSource(model)
  if (doc.slice(grid.inner.from, grid.inner.to) === insert) return null
  return { from: grid.inner.from, to: grid.inner.to, insert }
}

/**
 * The edit that gives a picture by itself in a cell a caption: it becomes a figure, with a label a
 * reference can point at. Null for a figure, and for a caption that does not fit its brackets.
 */
export function captionCell(
  doc: string,
  figure: Figure,
  caption: string,
  random?: () => number,
): TextEdit | null {
  if (figure.kind !== 'image' || !fitsIn('content', caption)) return null
  const picture = doc.slice(figure.from + 1, figure.to)
  const label = figure.label ? '' : ` <${newFigureId(doc, random)}>`
  return {
    from: figure.from,
    to: figure.to,
    insert: `#figure(${picture}, caption: [${caption}])${label}`,
  }
}

/**
 * Gives a grid a caption of the whole: a figure around it, with a label a reference can point at.
 * Its cells are then the parts of that figure. Null for a grid that has one, and for a caption that
 * does not fit its brackets. `random` is only given in tests.
 */
export function addGridCaption(
  doc: string,
  grid: FigureGrid,
  caption = '',
  random?: () => number,
): TextEdit[] | null {
  if (grid.group || !fitsIn('content', caption)) return null
  return [
    { from: grid.inner.from, to: grid.inner.from, insert: `#figure(caption: [${caption}])[` },
    { from: grid.inner.to, to: grid.inner.to, insert: `] <${newFigureId(doc, random)}>` },
  ]
}

/** Writes the caption of the whole. Null if nothing changes or it does not fit its brackets. */
export function setGridCaption(doc: string, grid: FigureGrid, caption: string): TextEdit | null {
  const current = grid.group?.caption
  if (!current || !fitsIn('content', caption) || doc.slice(current.from, current.to) === caption)
    return null
  return { from: current.from, to: current.to, insert: caption }
}

/**
 * Takes the caption of the whole away: the figure around the grid goes with its label, and the
 * cells are figures by themselves again. Null for a grid without one.
 */
export function removeGridCaption(doc: string, grid: FigureGrid): TextEdit[] | null {
  if (!grid.group) return null
  return [
    { from: grid.from, to: grid.inner.from, insert: '' },
    { from: grid.inner.to, to: layoutOf(doc, grid.to).labelEnd, insert: '' },
  ]
}
