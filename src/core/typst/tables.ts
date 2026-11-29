import type { Tree } from '@lezer/common'
import { balanced, callIn, parseArgs, skipGroup } from './args'
import type { TextEdit } from './figures'
import { parseTypst } from './parser'

/**
 * Tables: `#figure(table(columns: 3, table.header[A][B][C], [a], [b], [c]),
 * caption: [Text]) <tbl-x>`, or a bare `#table(…)`. A table is drawn as a grid and edited cell by
 * cell. Read are: a number of columns (or a list of widths), an alignment, a header of one or more
 * rows, a footer (`table.footer`, the header's counterpart at the end), subheadings (a row that
 * names the rows after it, `table.header(level: 2, …)`), cells that are content blocks, merged
 * cells (`table.cell(colspan: 2, rowspan: 2)[…]`), and lines between rows (`table.hline()`).
 * Anything else (code in place of a cell, a cell put at a place by `x` and `y`, a line or a header
 * with other arguments) stays visible as source and is never rewritten. Arguments the editor has
 * no field for (stroke, inset, the fill of one cell, …) are kept as written when the table is
 * changed.
 */

export type Align = 'left' | 'center' | 'right' | 'auto'

/** A cell: where its text is in the document (between the brackets), and the text. */
export interface Cell {
  from: number
  to: number
  text: string
}

/**
 * A cell that is more than `[text]`: a merged cell, which covers `rowspan` rows and `colspan`
 * columns from its place, or a cell with arguments of its own.
 */
export interface Span {
  row: number
  column: number
  rowspan: number
  colspan: number
  /** Arguments of `table.cell(…)` that are not understood (a fill, an alignment), as written. */
  extra: string[]
}

export interface Table {
  /** A figure around the table (numbered, with a caption), or a bare table. */
  kind: 'figure' | 'bare'
  /** The extent of the expression, and of the expression plus a `<label>` right after it. */
  from: number
  to: number
  end: number
  label: string | null
  /** The caption's text between its brackets, or null without one. */
  caption: { from: number; to: number; text: string } | null
  columns: number
  align: Align[] | null
  /** How many rows at the top are the header (`table.header`); 0 without one. */
  headerRows: number
  /**
   * The grid, every row as wide as the table: the cell that is written at a place, or null where
   * a merged cell covers the place or the text has no cell (the table is ragged).
   */
  rows: (Cell | null)[][]
  /** The cells do not fill the grid: the next change rewrites the table. */
  ragged: boolean
  model: TableModel
}

/** The table as plain data, for writing it. */
export interface TableModel {
  kind: 'figure' | 'bare'
  /** The width of each column as written (`auto`, `1fr`), or null for a plain number of columns. */
  widths: string[] | null
  align: Align[] | null
  /** An `align:` that is not a list of left, center, right: kept as written. */
  alignRaw: string | null
  /** How many rows at the top are the header. */
  headerRows: number
  /** How many rows at the end are the footer (`table.footer`): a sum, a note. */
  footerRows: number
  /** The rows that are subheadings: each names the rows after it, up to the next one. */
  subheads: number[]
  /** The text of every place of the grid; a place that a merged cell covers is empty. */
  rows: string[][]
  /** The merged cells, and the cells with arguments of their own. */
  spans: Span[]
  /** The rows with a line above them (`table.hline()`); the number of rows for a line under the last. */
  rules: number[]
  /** Arguments of `table(…)` and of `figure(…)` that are not understood, as written. */
  tableExtra: string[]
  figureExtra: string[]
  caption: string | null
  label: string | null
}

const LABEL = /^[ \t]*<([\p{L}\p{N}_:.-]+)>/u
const ALIGN = /^(left|center|right|auto|start|end)$/
/** More rows or columns than this in one merged cell is not a table someone wrote. */
const MAX_SPAN = 200
/**
 * The most columns a table has. One with more is not read as a table, so the editor never makes
 * one: a column or a paste that would go past it is left out.
 */
export const MAX_COLUMNS = 60

/** True if the text can stand between the brackets of a cell or a caption. */
export const isCellText = balanced

// --- reading --------------------------------------------------------------------------------------

function contentCell(doc: string, from: number, to: number): Cell | null {
  if (doc[from] !== '[' || skipGroup(doc, from, to) !== to) return null
  return { from: from + 1, to: to - 1, text: doc.slice(from + 1, to - 1) }
}

/** A cell as it is written, before it has a place in the grid. */
interface ReadCell {
  cell: Cell
  rowspan: number
  colspan: number
  extra: string[]
}

/** `[text]`, `table.cell(colspan: 2)[text]` or `table.cell(colspan: 2, [text])`. */
function readCell(doc: string, from: number, to: number): ReadCell | null {
  const plain = contentCell(doc, from, to)
  if (plain) return { cell: plain, rowspan: 1, colspan: 1, extra: [] }
  const name = 'table.cell'
  if (!doc.startsWith(`${name}(`, from)) return null
  const open = from + name.length
  const end = skipGroup(doc, open, to)
  if (end < 0) return null
  const read: ReadCell = { cell: { from: 0, to: 0, text: '' }, rowspan: 1, colspan: 1, extra: [] }
  let body: Cell | null = null
  for (const arg of parseArgs(doc, open, end - 1)) {
    if (arg.name === null) {
      const cell = contentCell(doc, arg.valueFrom, arg.valueTo)
      if (!cell || body) return null
      body = cell
    } else if (arg.name === 'colspan' || arg.name === 'rowspan') {
      const value = doc.slice(arg.valueFrom, arg.valueTo)
      const count = /^\d+$/.test(value) ? Number(value) : 0
      if (count < 1 || count > MAX_SPAN) return null
      read[arg.name] = count
    } else if (arg.name === 'x' || arg.name === 'y')
      return null // a cell put at a place of its own: not a table the grid can hold
    else read.extra.push(doc.slice(arg.from, arg.to))
  }
  if (end < to) {
    const cell = contentCell(doc, end, to)
    if (!cell || body) return null
    body = cell
  }
  return body ? { ...read, cell: body } : null
}

/** A part of a table with a name: the header, a subheading, or the footer. */
interface ReadPart {
  kind: 'header' | 'subhead' | 'footer'
  cells: ReadCell[]
}

/**
 * `table.header[A][B][C]`, `table.header([A], table.cell(colspan: 2)[B])`, a subheading
 * `table.header(level: 2, …)`, or `table.footer` in the same two forms. `undefined` for what is
 * none of them, null for one the grid cannot hold (other arguments, a level below the second).
 */
function readPart(doc: string, from: number, to: number): ReadPart | null | undefined {
  const name = ['table.header', 'table.footer'].find(
    (n) => doc.startsWith(n, from) && /[([]/.test(doc[from + n.length] ?? ''),
  )
  if (!name) return undefined
  let kind: ReadPart['kind'] = name === 'table.footer' ? 'footer' : 'header'
  let at = from + name.length
  const cells: ReadCell[] = []
  if (doc[at] === '(') {
    const call = callIn(doc, from, to)
    if (!call) return null
    for (const arg of parseArgs(doc, call.open, call.close)) {
      if (arg.name === 'level' && kind !== 'footer') {
        const level = doc.slice(arg.valueFrom, arg.valueTo).trim()
        if (level !== '1' && level !== '2') return null
        kind = level === '2' ? 'subhead' : 'header'
        continue
      }
      const cell = arg.name === null ? readCell(doc, arg.valueFrom, arg.valueTo) : null
      if (!cell) return null
      cells.push(cell)
    }
    return cells.length > 0 ? { kind, cells } : null
  }
  while (at < to) {
    if (doc[at] !== '[') return null
    const end = skipGroup(doc, at, to)
    if (end < 0) return null
    const cell = { from: at + 1, to: end - 1, text: doc.slice(at + 1, end - 1) }
    cells.push({ cell, rowspan: 1, colspan: 1, extra: [] })
    at = end
  }
  return cells.length > 0 ? { kind, cells } : null
}

/** `3` or `(auto, 1fr, 1fr)`: the number of columns and, for a list, the widths. */
function readColumns(
  doc: string,
  from: number,
  to: number,
): { count: number; widths: string[] | null } | null {
  const text = doc.slice(from, to).trim()
  if (/^\d+$/.test(text)) {
    const count = Number(text)
    return count > 0 && count <= MAX_COLUMNS ? { count, widths: null } : null
  }
  if (doc[from] !== '(' || skipGroup(doc, from, to) !== to) return null
  const args = parseArgs(doc, from, to - 1)
  if (args.length === 0 || args.length > MAX_COLUMNS || args.some((a) => a.name !== null))
    return null
  const widths = args.map((a) => doc.slice(a.valueFrom, a.valueTo).trim())
  // `(3)` is the number 3 in brackets, not a list of one width: Typst reads three columns.
  if (widths.length === 1 && /^\d+$/.test(widths[0]!) && !/,\s*\)$/.test(text))
    return readColumns(widths[0]!, 0, widths[0]!.length)
  return widths.every((w) => w !== '' && !/[()[\]{}"]/.test(w))
    ? { count: widths.length, widths }
    : null
}

function readAlign(doc: string, from: number, to: number, columns: number): Align[] | null {
  const text = doc.slice(from, to).trim()
  if (ALIGN.test(text)) return Array<Align>(columns).fill(normalize(text))
  if (doc[from] !== '(' || skipGroup(doc, from, to) !== to) return null
  const args = parseArgs(doc, from, to - 1)
  const tokens = args.map((a) => doc.slice(a.valueFrom, a.valueTo).trim())
  if (args.length === 0 || args.some((a) => a.name !== null) || !tokens.every((t) => ALIGN.test(t)))
    return null
  const out = tokens.map(normalize)
  while (out.length < columns) out.push('auto') // fewer entries than columns: the rest is automatic
  return out.slice(0, columns)
}

const normalize = (token: string): Align =>
  token === 'start' ? 'left' : token === 'end' ? 'right' : (token as Align)

/**
 * Puts cells into the grid as Typst does: each into the next free place, row by row, and a merged
 * cell takes the places to its right and below it.
 */
class Placer {
  readonly cells: (Cell | null)[][] = []
  readonly spans: Span[] = []
  private readonly taken: boolean[][] = []
  /** The rows in which a cell starts. */
  private readonly started = new Set<number>()
  private row = 0
  private column = 0

  constructor(private readonly columns: number) {}

  private grow(rows: number): void {
    while (this.taken.length < rows) {
      this.taken.push(Array<boolean>(this.columns).fill(false))
      this.cells.push(Array<Cell | null>(this.columns).fill(null))
    }
  }

  private seek(): void {
    while (this.taken[this.row]?.[this.column]) {
      this.column += 1
      if (this.column >= this.columns) {
        this.column = 0
        this.row += 1
      }
    }
  }

  /** False for a cell that does not fit where it would go (Typst refuses such a table). */
  put(read: ReadCell): boolean {
    this.seek()
    const { row, column } = this
    if (column + read.colspan > this.columns) return false
    this.grow(row + read.rowspan)
    for (let r = row; r < row + read.rowspan; r += 1)
      for (let c = column; c < column + read.colspan; c += 1) {
        if (this.taken[r]![c]) return false
        this.taken[r]![c] = true
      }
    this.cells[row]![column] = read.cell
    this.started.add(row)
    if (read.rowspan > 1 || read.colspan > 1 || read.extra.length > 0)
      this.spans.push({
        row,
        column,
        rowspan: read.rowspan,
        colspan: read.colspan,
        extra: read.extra,
      })
    this.column += read.colspan
    if (this.column >= this.columns) {
      this.column = 0
      this.row += 1
    }
    return true
  }

  /** The row the next cell starts, if no cell has started in it: where a line can stand. */
  boundary(): number | null {
    this.seek()
    return this.started.has(this.row) ? null : this.row
  }

  get rows(): number {
    return this.taken.length
  }

  /** True if every place of the first `rows` rows has a cell or is covered by one. */
  full(rows = this.rows): boolean {
    return this.taken.slice(0, rows).every((row) => row.every(Boolean))
  }
}

interface ReadTable {
  columns: number
  widths: string[] | null
  align: Align[] | null
  alignRaw: string | null
  headerRows: number
  footerRows: number
  subheads: number[]
  rows: (Cell | null)[][]
  spans: Span[]
  rules: number[]
  ragged: boolean
  tableExtra: string[]
}

/** Reads the `table(…)` call in `from`–`to` of the document. */
function readTable(doc: string, from: number, to: number): ReadTable | null {
  const call = callIn(doc, from, to)
  if (!call || call.name !== 'table') return null
  let columns = { count: 1, widths: null as string[] | null }
  let alignArg: { from: number; to: number } | null = null
  const tableExtra: string[] = []
  const items: { from: number; to: number }[] = []
  for (const arg of parseArgs(doc, call.open, call.close)) {
    if (arg.name === 'columns') {
      const read = readColumns(doc, arg.valueFrom, arg.valueTo)
      if (!read) return null
      columns = read
    } else if (arg.name === 'align') alignArg = { from: arg.valueFrom, to: arg.valueTo }
    else if (arg.name !== null) tableExtra.push(doc.slice(arg.from, arg.to))
    else items.push({ from: arg.valueFrom, to: arg.valueTo })
  }
  const grid = new Placer(columns.count)
  let headerRows = 0
  let footerRows = 0
  const subheads: number[] = []
  const rules: number[] = []
  for (const [index, item] of items.entries()) {
    const part = readPart(doc, item.from, item.to)
    if (part === null) return null
    if (part?.kind === 'header') {
      // The header comes first, and its rows are full.
      if (index !== 0 || !part.cells.every((cell) => grid.put(cell)) || !grid.full()) return null
      headerRows = grid.rows
      continue
    }
    if (part) {
      // A subheading and the footer start a row that no cell from above reaches into, and fill
      // their rows; a subheading is one row, and the footer is the last thing in the table.
      const row = grid.boundary()
      if (row === null || row !== grid.rows) return null
      if (!part.cells.every((cell) => grid.put(cell)) || !grid.full()) return null
      if (part.kind === 'subhead') {
        if (grid.rows !== row + 1) return null
        subheads.push(row)
      } else {
        if (index !== items.length - 1) return null
        footerRows = grid.rows - row
      }
      continue
    }
    if (/^table\.hline\(\s*\)$/.test(doc.slice(item.from, item.to))) {
      const row = grid.boundary()
      if (row === null) return null // a line in the middle of a row
      rules.push(row)
      continue
    }
    const cell = readCell(doc, item.from, item.to)
    // Code, a spread, a line with arguments, a cell that does not fit: not a table the grid can hold.
    if (!cell || !grid.put(cell)) return null
  }
  if (grid.rows === 0) return null
  const align = alignArg
    ? readAlign(doc, alignArg.from, alignArg.to, columns.count)
    : Array<Align>(columns.count).fill('auto')
  return {
    columns: columns.count,
    widths: columns.widths,
    align,
    alignRaw: alignArg && !align ? doc.slice(alignArg.from, alignArg.to).trim() : null,
    headerRows,
    footerRows,
    subheads,
    rows: grid.cells,
    spans: grid.spans,
    rules: [...new Set(rules)],
    ragged: !grid.full(),
    tableExtra,
  }
}

function modelOf(
  kind: 'figure' | 'bare',
  read: ReadTable,
  caption: string | null,
  figureExtra: string[],
  label: string | null,
): TableModel {
  return {
    kind,
    widths: read.widths,
    align: read.align,
    alignRaw: read.alignRaw,
    headerRows: read.headerRows,
    footerRows: read.footerRows,
    subheads: [...read.subheads],
    rows: read.rows.map((row) => row.map((cell) => cell?.text ?? '')),
    spans: read.spans.map((span) => ({ ...span, extra: [...span.extra] })),
    rules: [...read.rules],
    tableExtra: read.tableExtra,
    figureExtra,
    caption,
    label,
  }
}

/** What a read table gives a `Table`: everything but the lists the model has. */
function shown(
  read: ReadTable,
): Pick<Table, 'columns' | 'align' | 'headerRows' | 'rows' | 'ragged'> {
  const { columns, align, headerRows, rows, ragged } = read
  return { columns, align, headerRows, rows, ragged }
}

export function scanTables(tree: Tree, doc: string): Table[] {
  const out: Table[] = []
  tree.iterate({
    enter: (ref) => {
      if (ref.name !== 'Expression') return undefined
      const node = ref.node
      const nameNode = node.getChild('FuncName')
      const name = nameNode ? doc.slice(nameNode.from, nameNode.to) : ''
      if (name === 'footnote') return false
      const argsNode = node.getChild('Args')
      if (!argsNode || (name !== 'figure' && name !== 'table')) return undefined
      if (node.getChild('Content')) return false // trailing content blocks: not a plain table
      const label = name === 'figure' ? LABEL.exec(doc.slice(node.to, node.to + 120)) : null
      const end = node.to + (label ? label[0].length : 0)

      if (name === 'table') {
        const read = readTable(doc, node.from + 1, node.to)
        if (!read) return false
        out.push({
          kind: 'bare',
          from: node.from,
          to: node.to,
          end: node.to,
          label: null,
          caption: null,
          ...shown(read),
          model: modelOf('bare', read, null, [], null),
        })
        return false
      }
      // A figure around a table: the table, a caption, and arguments it does not know.
      let inner: ReadTable | null = null
      let caption: Table['caption'] = null
      const figureExtra: string[] = []
      for (const arg of parseArgs(doc, argsNode.from, argsNode.to - 1)) {
        if (arg.name === null) {
          const read: ReadTable | null = inner ? null : readTable(doc, arg.valueFrom, arg.valueTo)
          if (!read) return false // not a figure around a table the grid can hold (an image, say)
          inner = read
        } else if (
          arg.name === 'caption' &&
          doc[arg.valueFrom] === '[' &&
          doc[arg.valueTo - 1] === ']' &&
          skipGroup(doc, arg.valueFrom, arg.valueTo) === arg.valueTo
        ) {
          caption = {
            from: arg.valueFrom + 1,
            to: arg.valueTo - 1,
            text: doc.slice(arg.valueFrom + 1, arg.valueTo - 1),
          }
        } else figureExtra.push(doc.slice(arg.from, arg.to))
      }
      if (!inner) return false
      out.push({
        kind: 'figure',
        from: node.from,
        to: node.to,
        end,
        label: label ? label[1]! : null,
        caption,
        ...shown(inner),
        model: modelOf(
          'figure',
          inner,
          caption?.text ?? null,
          figureExtra,
          label ? label[1]! : null,
        ),
      })
      return false
    },
  })
  return out
}

export function tableAt(tables: readonly Table[], from: number, to = from): Table | null {
  return tables.find((t) => t.from <= from && t.end >= to) ?? null
}

// --- the grid of a model --------------------------------------------------------------------------

const columnsOf = (model: TableModel): number => model.rows[0]?.length ?? 1

/**
 * How wide a column is: as wide as its content (`auto`, and what the grid cannot read), a share of
 * the room the other columns leave (`1fr`: with one such column the table is as wide as the text),
 * or a width that is written (`30%`, `3cm`, `2em`; the units are those of CSS too).
 */
export type ColumnWidth =
  { kind: 'content' } | { kind: 'share'; parts: number } | { kind: 'fixed'; width: string }

export function columnWidth(model: TableModel, column: number): ColumnWidth {
  const text = model.widths?.[column] ?? 'auto'
  const share = /^(\d+(?:\.\d+)?)fr$/.exec(text)
  if (share && Number(share[1]) > 0) return { kind: 'share', parts: Number(share[1]) }
  return /^\d+(?:\.\d+)?(?:pt|mm|cm|in|em|%)$/.test(text)
    ? { kind: 'fixed', width: text }
    : { kind: 'content' }
}

/**
 * Makes a column (or `count` columns from it on) share the room the others leave, or as wide as
 * its content again. A table whose columns are all as wide as their content has no list of widths.
 */
export function setColumnShare(
  model: TableModel,
  column: number,
  share: boolean,
  count = 1,
): TableModel {
  const next = copy(model)
  const widths = next.widths ?? Array<string>(columnsOf(model)).fill('auto')
  for (let c = column; c < column + count && c < widths.length; c += 1)
    widths[c] = share ? '1fr' : 'auto'
  next.widths = widths.every((width) => width === 'auto') ? null : widths
  return next
}

/** What a row is: a row of the header or the footer, a subheading, or a row of the text. */
export type RowKind = 'header' | 'subhead' | 'footer' | 'body'

export function rowKind(model: TableModel, row: number): RowKind {
  if (row < model.headerRows) return 'header'
  if (row >= model.rows.length - model.footerRows) return 'footer'
  return model.subheads.includes(row) ? 'subhead' : 'body'
}

/**
 * For every place of the grid the merged cell (or cell with arguments) that holds it, or null for
 * a plain cell. A place is covered when its span starts somewhere else.
 */
export function spanGrid(model: TableModel): (Span | null)[][] {
  const grid = model.rows.map((row) => Array<Span | null>(row.length).fill(null))
  for (const span of model.spans)
    for (let r = span.row; r < span.row + span.rowspan && r < grid.length; r += 1)
      for (let c = span.column; c < span.column + span.colspan && c < grid[r]!.length; c += 1)
        grid[r]![c] = span
  return grid
}

const startsAt = (span: Span | null | undefined, row: number, column: number): boolean =>
  !span || (span.row === row && span.column === column)

/** The cell that holds a place: the place itself, or where the merged cell over it starts. */
export function cellAt(
  model: TableModel,
  row: number,
  column: number,
): { row: number; column: number } {
  const span = spanGrid(model)[row]?.[column]
  return span ? { row: span.row, column: span.column } : { row, column }
}

/** The rows and columns a cell covers: 1 and 1 unless it is merged. */
export function extentOf(
  model: TableModel,
  row: number,
  column: number,
): { rowspan: number; colspan: number } {
  const span = model.spans.find((s) => s.row === row && s.column === column)
  return { rowspan: span?.rowspan ?? 1, colspan: span?.colspan ?? 1 }
}

export type Step = 'next' | 'previous' | 'up' | 'down' | 'left' | 'right'

/**
 * The cell a step away from a cell: the next or the one before in reading order (Tab), or the
 * neighbour on a side (the arrow keys). Merged cells count once. Null at the edge of the table.
 */
export function stepCell(
  model: TableModel,
  row: number,
  column: number,
  step: Step,
): { row: number; column: number } | null {
  const grid = spanGrid(model)
  const rows = model.rows.length
  const columns = columnsOf(model)
  const { rowspan, colspan } = extentOf(model, row, column)
  const holder = (r: number, c: number): { row: number; column: number } | null => {
    if (r < 0 || c < 0 || r >= rows || c >= columns) return null
    const span = grid[r]![c]
    return span ? { row: span.row, column: span.column } : { row: r, column: c }
  }
  if (step === 'up') return holder(row - 1, column)
  if (step === 'down') return holder(row + rowspan, column)
  if (step === 'left') return holder(row, column - 1)
  if (step === 'right') return holder(row, column + colspan)
  const by = step === 'next' ? 1 : -1
  for (let i = row * columns + column + by; i >= 0 && i < rows * columns; i += by) {
    const r = Math.floor(i / columns)
    const c = i % columns
    if (startsAt(grid[r]![c], r, c)) return { row: r, column: c }
  }
  return null
}

/** A rectangle of cells: its first row and column, and how many rows and columns. */
export interface CellRange {
  row: number
  column: number
  rows: number
  columns: number
}

/** The rectangle over two cells, made larger until no merged cell is cut by its edge. */
export function rangeOver(
  model: TableModel,
  a: { row: number; column: number },
  b: { row: number; column: number },
): CellRange {
  let top = Math.min(a.row, b.row)
  let left = Math.min(a.column, b.column)
  let bottom = Math.max(a.row, b.row)
  let right = Math.max(a.column, b.column)
  for (let grown = true; grown;) {
    grown = false
    for (const span of model.spans) {
      const last = { row: span.row + span.rowspan - 1, column: span.column + span.colspan - 1 }
      if (span.row > bottom || last.row < top || span.column > right || last.column < left) continue
      if (span.row < top || last.row > bottom || span.column < left || last.column > right) {
        top = Math.min(top, span.row)
        left = Math.min(left, span.column)
        bottom = Math.max(bottom, last.row)
        right = Math.max(right, last.column)
        grown = true
      }
    }
  }
  return { row: top, column: left, rows: bottom - top + 1, columns: right - left + 1 }
}

/** True if a place is in a rectangle of cells. */
export const inRange = (range: CellRange, row: number, column: number): boolean =>
  row >= range.row &&
  row < range.row + range.rows &&
  column >= range.column &&
  column < range.column + range.columns

// --- writing --------------------------------------------------------------------------------------

function cellSource(text: string, span: Span | null): string {
  const args: string[] = []
  if (span && span.colspan > 1) args.push(`colspan: ${span.colspan}`)
  if (span && span.rowspan > 1) args.push(`rowspan: ${span.rowspan}`)
  if (span) args.push(...span.extra)
  return args.length > 0 ? `table.cell(${args.join(', ')})[${text}]` : `[${text}]`
}

/** The source of a table, one row to a line. */
export function tableSource(model: TableModel): string {
  const columns = columnsOf(model)
  const figure = model.kind === 'figure'
  const pad = figure ? '    ' : '  '
  const grid = spanGrid(model)
  // The cells that are written in a row: not the places a merged cell covers.
  const cells = (r: number): string[] =>
    model.rows[r]!.flatMap((text, c) =>
      startsAt(grid[r]![c], r, c) ? [cellSource(text, grid[r]![c] ?? null)] : [],
    )
  const lines: string[] = []
  lines.push(
    model.widths
      ? `columns: (${model.widths.slice(0, columns).join(', ')}),`
      : `columns: ${columns},`,
  )
  if (model.alignRaw) lines.push(`align: ${model.alignRaw},`)
  else if (model.align && model.align.some((a) => a !== 'auto'))
    lines.push(`align: (${model.align.join(', ')}),`)
  for (const extra of model.tableExtra) lines.push(`${extra},`)
  // The header and the footer: one plain row is written short, anything else one row to a line.
  const part = (name: string, from: number, to: number): void => {
    if (to - from === 1 && grid[from]!.every((span) => span === null))
      lines.push(`${name}${cells(from).join('')},`)
    else if (to > from) {
      lines.push(`${name}(`)
      for (let r = from; r < to; r += 1)
        if (cells(r).length > 0) lines.push(`  ${cells(r).join(', ')},`)
      lines.push('),')
    }
  }
  const headerRows = Math.min(model.headerRows, model.rows.length)
  const footerAt = Math.max(headerRows, model.rows.length - model.footerRows)
  part('table.header', 0, headerRows)
  for (let r = headerRows; r < footerAt; r += 1) {
    if (model.rules.includes(r)) lines.push('table.hline(),')
    if (model.subheads.includes(r)) lines.push(`table.header(level: 2, ${cells(r).join(', ')}),`)
    else if (cells(r).length > 0) lines.push(`${cells(r).join(', ')},`)
  }
  if (model.rules.includes(footerAt)) lines.push('table.hline(),')
  part('table.footer', footerAt, model.rows.length)
  const body = lines.map((l) => `${pad}${l}`).join('\n')
  if (!figure) return `#table(\n${body}\n)`
  const parts = [`  table(\n${body}\n  ),`]
  if (model.caption) parts.push(`  caption: [${model.caption}],`)
  for (const extra of model.figureExtra) parts.push(`  ${extra},`)
  return `#figure(\n${parts.join('\n')}\n)`
}

/**
 * The edit that writes a changed model in place of the table (its label stays where it is). A bare
 * table that becomes a figure, and so a numbered table, is given `id` as its label, when there is
 * one: that is when a table becomes something a cross-reference can point at.
 */
export function rewriteTable(table: Table, model: TableModel, id?: string): TextEdit {
  const label = model.kind === 'figure' && table.label === null && id ? ` <${id}>` : ''
  return { from: table.from, to: table.to, insert: tableSource(model) + label }
}

const copy = (model: TableModel): TableModel => ({
  ...model,
  widths: model.widths ? [...model.widths] : null,
  align: model.align ? [...model.align] : null,
  subheads: [...model.subheads],
  rows: model.rows.map((row) => [...row]),
  spans: model.spans.map((span) => ({ ...span, extra: [...span.extra] })),
  rules: [...model.rules],
  tableExtra: [...model.tableExtra],
  figureExtra: [...model.figureExtra],
})

/**
 * Puts a changed model in order: merged cells end where the table ends, the header reaches as far
 * down as the merged cells that start in it, the footer and the subheadings are below it, a merged
 * cell of the text ends before the next subheading and before the footer, a cell that is plain
 * again is no span, a covered place has no text, and a line stands below the header, above the end
 * of the footer, above a row in which a cell starts (in a row that cells from above cover whole it
 * cannot show, and Typst would draw it under them), and once.
 */
function tidy(model: TableModel): TableModel {
  const rows = model.rows.length
  const columns = columnsOf(model)
  model.spans = model.spans.filter((span) => span.row < rows && span.column < columns)
  for (const span of model.spans) {
    span.rowspan = Math.max(1, Math.min(span.rowspan, rows - span.row))
    span.colspan = Math.max(1, Math.min(span.colspan, columns - span.column))
  }
  let header = Math.max(0, Math.min(model.headerRows, rows))
  for (let grown = true; grown;) {
    grown = false
    for (const span of model.spans)
      if (span.row < header && span.row + span.rowspan > header) {
        header = span.row + span.rowspan
        grown = true
      }
  }
  model.headerRows = header
  model.footerRows = Math.max(0, Math.min(model.footerRows, rows - header))
  const footerAt = rows - model.footerRows
  model.subheads = [...new Set(model.subheads)]
    .filter((row) => row >= header && row < footerAt)
    .sort((a, b) => a - b)
  for (const span of model.spans) {
    if (span.row < header) continue
    const stop =
      span.row >= footerAt
        ? rows
        : model.subheads.includes(span.row)
          ? span.row + 1
          : (model.subheads.find((row) => row > span.row) ?? footerAt)
    span.rowspan = Math.min(span.rowspan, stop - span.row)
  }
  model.spans = model.spans.filter(
    (span) => span.rowspan > 1 || span.colspan > 1 || span.extra.length > 0,
  )
  const grid = spanGrid(model)
  model.rows.forEach((row, r) =>
    row.forEach((_, c) => {
      if (!startsAt(grid[r]![c], r, c)) row[c] = ''
    }),
  )
  const startsCell = (r: number): boolean =>
    model.rows[r]!.some((_, c) => startsAt(grid[r]![c], r, c))
  model.rules = [...new Set(model.rules)]
    .filter((row) => row >= header && row <= (model.footerRows > 0 ? footerAt : rows))
    .filter((row) => row === rows || startsCell(row))
    .sort((a, b) => a - b)
  return model
}

/**
 * A new, empty row at `index` (0 is before the first). It is a row of the text between the header
 * and the footer; with `part` it is one more row of the header or of the footer. A merged cell it
 * falls into grows by it.
 */
export function insertRow(
  model: TableModel,
  index: number,
  part: 'header' | 'body' | 'footer' = 'body',
): TableModel {
  const next = copy(model)
  const footerAt = model.rows.length - model.footerRows
  const [low, high] =
    part === 'header'
      ? [0, model.headerRows]
      : part === 'footer'
        ? [footerAt, model.rows.length]
        : [model.headerRows, footerAt]
  const at = Math.max(low, Math.min(index, high))
  next.rows.splice(at, 0, Array<string>(columnsOf(model)).fill(''))
  for (const span of next.spans) {
    if (span.row >= at) span.row += 1
    else if (span.row + span.rowspan > at) span.rowspan += 1
  }
  // A line right where the row goes stays under it: the row joins the rows above.
  next.rules = next.rules.map((row) => (row >= at ? row + 1 : row))
  next.subheads = next.subheads.map((row) => (row >= at ? row + 1 : row))
  if (part === 'header') next.headerRows += 1
  if (part === 'footer') next.footerRows += 1
  return tidy(next)
}

/** A new, empty column at `index`. A table that has `MAX_COLUMNS` columns stays as it is. */
export function insertColumn(model: TableModel, index: number): TableModel {
  const next = copy(model)
  if (columnsOf(model) >= MAX_COLUMNS) return next
  const at = Math.max(0, Math.min(index, columnsOf(model)))
  for (const row of next.rows) row.splice(at, 0, '')
  next.widths?.splice(at, 0, 'auto')
  next.align?.splice(at, 0, 'auto')
  for (const span of next.spans) {
    if (span.column >= at) span.column += 1
    else if (span.column + span.colspan > at) span.colspan += 1
  }
  return tidy(next)
}

/** Null when it would leave nothing (the last row or column). A merged cell loses the row. */
export function deleteRow(model: TableModel, index: number): TableModel | null {
  if (model.rows.length <= 1 || index < 0 || index >= model.rows.length) return null
  const next = copy(model)
  next.spans = next.spans.filter((span) => span.row !== index || span.rowspan > 1)
  for (const span of next.spans) {
    if (span.row === index) {
      // The merged cell starts in the row: what is left of it starts a row lower, with its text.
      next.rows[index + 1]![span.column] = next.rows[index]![span.column]!
      span.rowspan -= 1
    } else if (span.row > index) span.row -= 1
    else if (span.row + span.rowspan > index) span.rowspan -= 1
  }
  if (index >= next.rows.length - next.footerRows) next.footerRows -= 1
  next.rows.splice(index, 1)
  next.rules = next.rules.map((row) => (row > index ? row - 1 : row))
  next.subheads = next.subheads
    .filter((row) => row !== index)
    .map((row) => (row > index ? row - 1 : row))
  if (index < next.headerRows) next.headerRows -= 1
  return tidy(next)
}

/** Takes `count` rows out from `index` on. Null when they are all the rows, or none of them. */
export function deleteRows(model: TableModel, index: number, count: number): TableModel | null {
  if (count < 1 || index < 0 || index + count > model.rows.length) return null
  let next: TableModel | null = model
  for (let i = 0; i < count && next; i += 1) next = deleteRow(next, index)
  return next
}

/** Takes `count` columns out from `index` on. Null when they are all the columns, or none. */
export function deleteColumns(model: TableModel, index: number, count: number): TableModel | null {
  if (count < 1 || index < 0 || index + count > columnsOf(model)) return null
  let next: TableModel | null = model
  for (let i = 0; i < count && next; i += 1) next = deleteColumn(next, index)
  return next
}

export function deleteColumn(model: TableModel, index: number): TableModel | null {
  if (columnsOf(model) <= 1 || index < 0 || index >= columnsOf(model)) return null
  const next = copy(model)
  next.spans = next.spans.filter((span) => span.column !== index || span.colspan > 1)
  for (const span of next.spans) {
    if (span.column === index) {
      next.rows[span.row]![index + 1] = next.rows[span.row]![index]!
      span.colspan -= 1
    } else if (span.column > index) span.column -= 1
    else if (span.column + span.colspan > index) span.colspan -= 1
  }
  for (const row of next.rows) row.splice(index, 1)
  next.widths?.splice(index, 1)
  next.align?.splice(index, 1)
  return tidy(next)
}

/** Sets the alignment of a column, or of `count` columns from it on. */
export function setAlign(model: TableModel, column: number, align: Align, count = 1): TableModel {
  const next = copy(model)
  const list = next.align ?? Array<Align>(columnsOf(model)).fill('auto')
  for (let c = column; c < column + count && c < list.length; c += 1) list[c] = align
  next.align = list
  next.alignRaw = null
  return next
}

/** With a header the first row is one (a header of more rows stays as it is); without, none is. */
export function setHeader(model: TableModel, header: boolean): TableModel {
  const next = copy(model)
  next.headerRows = header ? Math.max(1, model.headerRows) : 0
  return tidy(next)
}

/**
 * Makes the first `count` rows the header, as far as the footer leaves rows. A merged cell that
 * would reach over the header's new end is cut there, so the header has the rows that were asked.
 */
export function setHeaderRows(model: TableModel, count: number): TableModel {
  const next = copy(model)
  const rows = Math.max(0, Math.min(Math.floor(count), model.rows.length - model.footerRows))
  for (const span of next.spans)
    if (span.row < rows) span.rowspan = Math.min(span.rowspan, rows - span.row)
  next.headerRows = rows
  return tidy(next)
}

/** Makes the last `count` rows the footer, as far as the header leaves rows. */
export function setFooterRows(model: TableModel, count: number): TableModel {
  const next = copy(model)
  next.footerRows = Math.max(0, Math.min(Math.floor(count), model.rows.length - model.headerRows))
  return tidy(next)
}

/**
 * With a footer the last row is one (a footer of more rows stays as it is); without, none is. The
 * footer is the header's counterpart: the rows that close the table, a sum or a note.
 */
export function setFooter(model: TableModel, footer: boolean): TableModel {
  const next = copy(model)
  next.footerRows = footer ? Math.max(1, model.footerRows) : 0
  return tidy(next)
}

/**
 * A new subheading at `index`: a row with one cell over all columns that names the rows after it.
 * The row it is put in is the one `subheadAt` gives.
 */
export function insertSubhead(model: TableModel, index: number): TableModel {
  const at = subheadAt(model, index)
  const next = insertRow(model, at)
  next.subheads.push(at)
  next.spans.push({ row: at, column: 0, rowspan: 1, colspan: columnsOf(model), extra: [] })
  return tidy(next)
}

/** The row a new subheading at `index` is: between the header and the footer. */
export const subheadAt = (model: TableModel, index: number): number =>
  Math.max(model.headerRows, Math.min(index, model.rows.length - model.footerRows))

/** Makes a subheading a row of the text again; its cell stays as it is. */
export function removeSubhead(model: TableModel, row: number): TableModel {
  const next = copy(model)
  next.subheads = next.subheads.filter((r) => r !== row)
  return tidy(next)
}

/**
 * Makes the cells of a rectangle one cell, with the texts of all of them. Null for a single cell,
 * and for a rectangle that is in two parts of the table (the header and the text, the text and the
 * footer, a subheading and the rows beside it): a cell cannot be in both.
 */
export function mergeCells(model: TableModel, range: CellRange): TableModel | null {
  const last = { row: range.row + range.rows - 1, column: range.column + range.columns - 1 }
  const area = rangeOver(model, range, last)
  if (area.rows * area.columns <= 1) return null
  const bottom = area.row + area.rows - 1
  if (rowKind(model, area.row) !== rowKind(model, bottom)) return null
  if (area.rows > 1 && model.subheads.some((row) => row >= area.row && row <= bottom)) return null
  const next = copy(model)
  const grid = spanGrid(model)
  const texts: string[] = []
  for (let r = area.row; r < area.row + area.rows; r += 1)
    for (let c = area.column; c < area.column + area.columns; c += 1)
      if (startsAt(grid[r]![c], r, c) && model.rows[r]![c]!.trim() !== '')
        texts.push(model.rows[r]![c]!.trim())
  const first = grid[area.row]![area.column]
  const extra = first && startsAt(first, area.row, area.column) ? [...first.extra] : []
  next.spans = next.spans.filter((span) => !inRange(area, span.row, span.column))
  next.spans.push({
    row: area.row,
    column: area.column,
    rowspan: area.rows,
    colspan: area.columns,
    extra,
  })
  next.rows[area.row]![area.column] = texts.join(' ')
  return tidy(next)
}

/** Makes a merged cell single cells again; its text stays in the first. Null for a cell that is not merged. */
export function splitCell(model: TableModel, row: number, column: number): TableModel | null {
  const at = cellAt(model, row, column)
  const next = copy(model)
  const span = next.spans.find((s) => s.row === at.row && s.column === at.column)
  if (!span || (span.rowspan === 1 && span.colspan === 1)) return null
  span.rowspan = 1
  span.colspan = 1
  return tidy(next)
}

/** Empties the cells of a rectangle. */
export function clearCells(model: TableModel, range: CellRange): TableModel {
  const next = copy(model)
  next.rows.forEach((row, r) =>
    row.forEach((_, c) => {
      if (inRange(range, r, c)) row[c] = ''
    }),
  )
  return next
}

/** The texts of a rectangle of cells as a spreadsheet takes them: lines, and tabs between the cells. */
export function gridText(model: TableModel, range: CellRange): string {
  return model.rows
    .slice(range.row, range.row + range.rows)
    .map((row) =>
      row
        .slice(range.column, range.column + range.columns)
        .map((text) => text.replace(/[\t\n]+/g, ' '))
        .join('\t'),
    )
    .join('\n')
}

export function setCaption(model: TableModel, caption: string | null): TableModel {
  const next = copy(model)
  next.caption = caption && caption.trim() !== '' ? caption : null
  // A caption makes a bare table a figure, so that it is numbered.
  if (next.caption && next.kind === 'bare') next.kind = 'figure'
  return next
}

/**
 * Puts a block of text (rows of cells, as copied from a spreadsheet) in at a cell, growing the
 * table. Merged cells it falls on are single cells again, so that every text has its place. What
 * would stand past the last column a table can have (`MAX_COLUMNS`) is left out.
 */
export function pasteGrid(
  model: TableModel,
  row: number,
  column: number,
  data: readonly (readonly string[])[],
): TableModel {
  let next = copy(model)
  const width = Math.min(Math.max(0, ...data.map((line) => line.length)), MAX_COLUMNS - column)
  // A paste that starts in the footer makes the footer longer; any other adds rows of the text
  // above the footer, which keeps its own.
  const inFooter = row >= model.rows.length - model.footerRows
  const room = (): number => next.rows.length - (inFooter ? 0 : next.footerRows)
  while (row + data.length > room()) next = insertRow(next, room(), inFooter ? 'footer' : 'body')
  for (let missing = column + width - columnsOf(next); missing > 0; missing -= 1)
    next = insertColumn(next, columnsOf(next))
  const area = { row, column, rows: data.length, columns: width }
  for (const span of next.spans) {
    const cut =
      span.row < area.row + area.rows &&
      span.row + span.rowspan > area.row &&
      span.column < area.column + area.columns &&
      span.column + span.colspan > area.column
    if (cut) {
      span.rowspan = 1
      span.colspan = 1
    }
  }
  data.forEach((line, dr) => {
    line.slice(0, width).forEach((text, dc) => {
      next.rows[row + dr]![column + dc] = text
    })
  })
  return tidy(next)
}

/** Rows of cells from copied text: lines, and tab-separated cells. Null for a single piece of text. */
export function parseGrid(text: string): string[][] | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
  if (lines.length === 1 && !lines[0]!.includes('\t')) return null
  return lines.map((line) => line.split('\t').map((cell) => cell.trim()))
}

/**
 * The edit for a cell's text: only the text between the brackets changes. Null for text with
 * brackets that do not match, or for a cell that is not in the text (the table is ragged).
 */
export function cellEdit(table: Table, row: number, column: number, text: string): TextEdit | null {
  const cell = table.rows[row]?.[column]
  if (!cell || !balanced(text) || table.ragged) return null
  return cell.text === text ? null : { from: cell.from, to: cell.to, insert: text }
}

export function captionEdit(table: Table, text: string, id?: string): TextEdit | null {
  if (!balanced(text)) return null
  if (table.caption && text.trim() !== '')
    return table.caption.text === text
      ? null
      : { from: table.caption.from, to: table.caption.to, insert: text }
  const model = setCaption(table.model, text)
  return model.caption === table.model.caption && model.kind === table.model.kind
    ? null
    : rewriteTable(table, model, id)
}

/** A new table of empty cells, with a header row. */
export function newTable(rows: number, columns: number, label: string): TableModel {
  return {
    kind: 'figure',
    widths: null,
    align: Array<Align>(columns).fill('auto'),
    alignRaw: null,
    headerRows: 1,
    footerRows: 0,
    subheads: [],
    rows: Array.from({ length: rows }, () => Array<string>(columns).fill('')),
    spans: [],
    rules: [],
    tableExtra: [],
    figureExtra: [],
    caption: null,
    label,
  }
}

// --- what a cell shows ----------------------------------------------------------------------------

/** The text of a cell as the table draws it: plain text, emphasis, strong, and citations. */
export type CellSegment =
  | { kind: 'text'; text: string }
  | { kind: 'emphasis' | 'strong'; children: CellSegment[] }
  | { kind: 'cite'; key: string; supplement: string | null }

/**
 * Splits the source of a cell into what is drawn. Everything that is not emphasis, strong, or a
 * citation (formulas, links, code) is shown as written, so nothing is hidden that cannot be edited.
 */
export function cellSegments(text: string, depth = 0): CellSegment[] {
  const out: CellSegment[] = []
  const push = (segment: CellSegment): void => {
    const last = out[out.length - 1]
    if (segment.kind === 'text' && last?.kind === 'text') last.text += segment.text
    else out.push(segment)
  }
  const tree = parseTypst(text)
  let at = 0
  const top = tree.topNode
  for (let node = top.firstChild; node; node = node.nextSibling) {
    if (node.from > at) push({ kind: 'text', text: text.slice(at, node.from) })
    const raw = text.slice(node.from, node.to)
    if ((node.name === 'Emphasis' || node.name === 'Strong') && depth < 3 && raw.length > 2) {
      push({
        kind: node.name === 'Emphasis' ? 'emphasis' : 'strong',
        children: cellSegments(raw.slice(1, -1), depth + 1),
      })
    } else if (node.name === 'Ref') {
      const supplement = node.getChild('Supplement')
      const key = text.slice(node.from + 1, supplement ? supplement.from : node.to)
      if (/^(?:fig|tbl|eq|sec|lst)-/.test(key)) push({ kind: 'text', text: raw })
      else
        push({
          kind: 'cite',
          key,
          supplement: supplement ? text.slice(supplement.from + 1, supplement.to - 1) : null,
        })
    } else push({ kind: 'text', text: node.name === 'Escape' ? raw.slice(1) : raw })
    at = node.to
  }
  if (at < text.length) push({ kind: 'text', text: text.slice(at) })
  return out
}
