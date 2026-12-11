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

/** The most columns a new picture adds to by itself: with more, it starts a new row. */
const COLUMNS_BY_ITSELF = 3

/** What a grid holds: the shares of its columns, and the source of each cell. */
export interface GridModel {
  shares: number[]
  cells: string[]
}

export const gridModel = (doc: string, grid: FigureGrid): GridModel => ({
  shares: [...grid.shares],
  cells: grid.cells.map((cell) => doc.slice(cell.from, cell.to).trim()),
})

/** A share as the sheet writes it: with two decimals at most. */
const shareSource = (share: number): string => `${Number(share.toFixed(2))}fr`

/** The `columns` of a grid: their number while they are equally wide, else their shares. */
export function columnsSource(shares: readonly number[]): string {
  const equal = shares.every((share) => share === shares[0])
  if (equal) return String(shares.length)
  // One share in parentheses would be the share itself, not a list: the comma makes it one.
  return `(${shares.map(shareSource).join(', ')}${shares.length === 1 ? ',' : ''})`
}

/** The source of a grid of figures. */
export function gridSource(model: GridModel): string {
  const cells = model.cells.map((cell) => `  [${cell}],\n`).join('')
  return `#grid(\n  columns: ${columnsSource(model.shares)},\n${cells})`
}

/** The source of a new figure in a cell: a picture with an empty caption and a label of its own. */
export const cellSource = (doc: string, path: string, random?: () => number): string =>
  `#figure(image(${typstString(path)}), caption: []) <${newFigureId(doc, random)}>`

/**
 * The largest grid the size picker offers: eight pictures across and twelve rows of them fill a
 * page. A grid written by hand, or grown by its tools, may be larger.
 */
export const GRID_PICKER = { rows: 12, columns: 8 } as const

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
  return gridSource({ shares: Array<number>(across).fill(1), cells })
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
  const source = gridSource({ shares: [1, 1], cells: side === 'after' ? [own, cell] : [cell, own] })
  return {
    from: figure.from,
    to: figure.end,
    insert: layout ? `${source} ${layoutSource(layout)}` : source,
  }
}

/** The model with other columns, equally wide: as many as asked, within what a grid takes. */
export function withColumns(model: GridModel, count: number): GridModel {
  const columns = Math.min(MAX_GRID_COLUMNS, Math.max(1, Math.round(count)))
  return { ...model, shares: Array<number>(columns).fill(1) }
}

/**
 * The model with a new cell at `index`. A grid of one row gets a column for it, up to three; with
 * more pictures than that the new one starts or fills a row.
 */
export function withCell(model: GridModel, index: number, cell: string): GridModel {
  const at = Math.min(model.cells.length, Math.max(0, index))
  const cells = [...model.cells.slice(0, at), cell, ...model.cells.slice(at)]
  const oneRow = model.cells.length <= model.shares.length
  if (!oneRow || cells.length <= model.shares.length || model.shares.length >= COLUMNS_BY_ITSELF)
    return { shares: model.shares, cells }
  const mean = model.shares.reduce((sum, share) => sum + share, 0) / model.shares.length
  return { shares: [...model.shares, mean], cells }
}

/** The model without the cell at `index`: a column that no picture is left for goes with it. */
export function withoutCell(model: GridModel, index: number): GridModel {
  const cells = model.cells.filter((_, at) => at !== index)
  if (cells.length >= model.shares.length) return { shares: model.shares, cells }
  const column = index % model.shares.length
  return { shares: model.shares.filter((_, at) => at !== column), cells }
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
 * The shares that make the pictures of a row equally high: each column as wide as its picture's
 * shape asks (`shapes` are the pictures' widths over their heights, one for each column). The
 * narrowest column has the share 1.
 */
export function levelShares(shapes: readonly number[]): number[] {
  const valid = shapes.map((shape) => (Number.isFinite(shape) && shape > 0 ? shape : 1))
  const least = Math.min(...valid)
  return valid.map((shape) => Number((shape / least).toFixed(2)))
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
