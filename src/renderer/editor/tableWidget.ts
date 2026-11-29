import { redo, undo } from '@codemirror/commands'
import { WidgetType } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import { chipText } from '@core/bib/cite'
import { newId } from '@core/typst/ids'
import {
  captionEdit,
  cellAt,
  cellEdit,
  cellSegments,
  clearCells,
  columnWidth,
  gridText,
  inRange,
  insertRow,
  isCellText,
  pasteGrid,
  parseGrid,
  rangeOver,
  rowKind,
  rewriteTable,
  spanGrid,
  stepCell,
} from '@core/typst/tables'
import type { Align, CellRange, CellSegment, Step, TableModel } from '@core/typst/tables'
import { CAPTION, captionLabel, paintCaption } from './caption'
import { citeConfig } from './citeState'
import { activeTableField, setActiveTable, tableAtPos } from './tableState'
import type { TableConfig, TableView } from './tableState'
import { el } from './dom'
import { sameData } from './sameData'

/**
 * A table in the editor: drawn as a table with its number and caption, and edited in place. A click
 * on a cell turns it into a text field with the cell's source; what is typed goes into the sheet at
 * once, as a normal transaction (so undo works), and only the text of that cell changes. Changes of
 * structure (rows, columns, alignment, merged cells) come from the toolbar above the table
 * (`tableToolbar.ts`) and rewrite the table. Several cells are chosen by dragging over them, by a
 * click with Shift, or by Shift and an arrow key at the edge of a cell's text: the toolbar merges
 * them, Backspace empties them, and copying takes them as a spreadsheet does. The widget is atomic
 * like the others: the caret cannot enter it from the text.
 */

/** What the handlers of one drawn table need, kept up to date when it is redrawn. */
interface Context {
  table: TableView
  config: TableConfig
  view: EditorView
  readOnly: boolean
  /** The cell that is a text field right now. */
  active: { row: number; column: number } | null
  /** The pointer is down on a cell: moving it onto another chooses the cells between. */
  dragging: boolean
}
const contexts = new WeakMap<HTMLElement, Context>()

const ALIGN_CLASS: Record<Align, string> = {
  auto: '',
  left: 'align-left',
  center: 'align-center',
  right: 'align-right',
}

/** The table that is at this element now (the document may have moved since it was drawn). */
function current(root: HTMLElement): TableView | null {
  const ctx = contexts.get(root)
  if (!ctx) return null
  return tableAtPos(ctx.view.state, ctx.view.posAtDOM(root)) ?? ctx.table
}

// --- drawing a cell -------------------------------------------------------------------------------

function drawSegments(parent: HTMLElement, segments: CellSegment[], view: EditorView): void {
  for (const segment of segments) {
    if (segment.kind === 'text') parent.append(document.createTextNode(segment.text))
    else if (segment.kind === 'cite') {
      const config = view.state.facet(citeConfig)
      const entry = config.lookup(segment.key)
      const chip = el('span', 'cm-cite' + (entry ? '' : ' missing'))
      chip.textContent = entry
        ? chipText(entry, { language: config.language, supplement: segment.supplement })
        : segment.key
      parent.append(chip)
    } else {
      const node = el(segment.kind === 'emphasis' ? 'em' : 'strong')
      drawSegments(node, segment.children, view)
      parent.append(node)
    }
  }
}

/** The cell as it is read: its source with the markup drawn. */
function drawCell(shown: HTMLElement, text: string, view: EditorView): void {
  shown.replaceChildren()
  drawSegments(shown, cellSegments(text), view)
  shown.classList.toggle('empty', text.trim() === '')
}

function autosize(field: HTMLTextAreaElement): void {
  field.style.height = 'auto'
  field.style.height = `${field.scrollHeight}px`
}

// --- building and updating the DOM ----------------------------------------------------------------

function buildTable(root: HTMLElement, table: TableView): HTMLTableElement {
  const ctx = contexts.get(root)!
  const { model } = table
  const grid = spanGrid(model)
  const element = el('table', 'cm-table')
  const head = model.headerRows > 0 ? el('thead') : null
  const body = el('tbody')
  const foot = model.footerRows > 0 ? el('tfoot') : null
  const footerAt = model.rows.length - model.footerRows
  // The widths of the columns as the sheet has them. With a column that shares the room the others
  // leave, the table is as wide as the text: the shares are parts of what is left, and a column as
  // wide as its content keeps to one line, as it does in the PDF while there is room. What is left
  // is the table less the columns with a percentage of their own; the browser takes the others
  // (as wide as their content, or a length) off before it gives the shares their part.
  const widths = (model.rows[0] ?? []).map((_, c) => columnWidth(model, c))
  const parts = widths.reduce((sum, w) => sum + (w.kind === 'share' ? w.parts : 0), 0)
  const taken = widths.reduce(
    (sum, w) => sum + (w.kind === 'fixed' && w.width.endsWith('%') ? parseFloat(w.width) : 0),
    0,
  )
  const left = Math.max(0, 100 - taken)
  element.classList.toggle('fills', parts > 0)
  if (widths.some((w) => w.kind !== 'content')) {
    const group = el('colgroup')
    for (const width of widths) {
      const col = el('col')
      if (width.kind === 'share') col.style.width = `${(width.parts / parts) * left}%`
      if (width.kind === 'fixed') col.style.width = width.width
      group.append(col)
    }
    element.append(group)
  }
  // The rows with a rule above them: a line the writer drew, a subheading, and the footer.
  const ruled = new Set([...model.rules, ...model.subheads, ...(foot ? [footerAt] : [])])
  model.rows.forEach((row, r) => {
    const tr = el('tr')
    const kind = rowKind(model, r)
    if (kind === 'subhead') tr.classList.add('subhead')
    row.forEach((_, c) => {
      const span = grid[r]![c]
      if (span && (span.row !== r || span.column !== c)) return // covered by a merged cell
      const cell = el(r < model.headerRows ? 'th' : 'td')
      if (span) {
        cell.rowSpan = span.rowspan
        cell.colSpan = span.colspan
      }
      if (parts > 0 && widths[c]!.kind === 'content' && (span?.colspan ?? 1) === 1)
        cell.classList.add('fit')
      // A rule is under the cells that end at it: of two cells that meet, the upper one's border
      // is the one that shows.
      if (ruled.has(r + (span?.rowspan ?? 1))) cell.classList.add('rule-under')
      cell.dataset['row'] = String(r)
      cell.dataset['column'] = String(c)
      const shown = el('div', 'cm-table-shown')
      cell.append(shown)
      if (!ctx.readOnly) {
        const field = el('textarea', 'cm-table-field')
        field.rows = 1
        field.hidden = true
        field.spellcheck = false
        field.setAttribute('aria-label', ctx.config.labels.cell(r + 1, c + 1))
        cell.append(field)
        wireCell(root, cell, field, r, c)
      }
      tr.append(cell)
    })
    ;(kind === 'header' ? head! : kind === 'footer' ? foot! : body).append(tr)
  })
  if (head) element.append(head)
  element.append(body)
  if (foot) element.append(foot)
  return element
}

/** Fills the cells from the table: the drawn text, the alignment, and (unless being typed in) the field. */
function fillTable(root: HTMLElement, table: TableView): void {
  const ctx = contexts.get(root)!
  const align = table.model.align ?? []
  for (const cell of root.querySelectorAll<HTMLElement>('td, th')) {
    const r = Number(cell.dataset['row'])
    const c = Number(cell.dataset['column'])
    const text = table.model.rows[r]?.[c] ?? ''
    for (const [name, className] of Object.entries(ALIGN_CLASS))
      if (className) cell.classList.toggle(className, align[c] === name)
    const shown = cell.querySelector<HTMLElement>('.cm-table-shown')!
    if (shown.dataset['text'] !== text) {
      drawCell(shown, text, ctx.view)
      shown.dataset['text'] = text
    }
    const field = cell.querySelector<HTMLTextAreaElement>('.cm-table-field')
    if (field) {
      field.classList.toggle('align-right', align[c] === 'right')
      field.classList.toggle('align-center', align[c] === 'center')
      // Undo or an outside change: the field shows the text of the document, unless it holds text
      // the document cannot (brackets that do not match yet).
      if (!field.hidden && field.value !== text && field.getAttribute('aria-invalid') !== 'true') {
        field.value = text
        autosize(field)
      }
    }
  }
}

/**
 * The cells that are chosen in this table, when they are more than the one being edited. While the
 * editor draws the table again it says which table this is; the place in the text cannot be asked then.
 */
function chosen(root: HTMLElement, table = current(root)): CellRange | null {
  const ctx = contexts.get(root)
  const active = ctx?.view.state.field(activeTableField, false)
  return table && active?.to && active.from === table.from
    ? rangeOver(table.model, active, active.to)
    : null
}

/** Marks the chosen cells. */
function paintRange(root: HTMLElement, table = current(root)): void {
  const range = chosen(root, table)
  root.classList.toggle('ranging', range !== null)
  for (const cell of root.querySelectorAll<HTMLElement>('td, th'))
    cell.classList.toggle(
      'in-range',
      range !== null && inRange(range, Number(cell.dataset['row']), Number(cell.dataset['column'])),
    )
}

function fillCaption(root: HTMLElement, table: TableView): void {
  const ctx = contexts.get(root)!
  const caption = root.querySelector<HTMLElement>('.cm-table-caption')
  if (!caption) return
  paintCaption(
    caption,
    captionLabel(ctx.config.supplement, table.number, ctx.config.separator),
    (table.caption?.text ?? '').trim() === '',
  )
  const field = caption.querySelector<HTMLInputElement>('input')
  if (field && document.activeElement !== field) field.value = table.caption?.text ?? ''
  else if (!field)
    caption.querySelector('.cm-table-caption-text')!.textContent = table.caption?.text ?? ''
}

/** What decides the elements of the grid: its size, the header rows, the merged cells, the lines. */
function shapeOf(table: TableView): string {
  const { model } = table
  const spans = model.spans.map((s) => `${s.row}.${s.column}.${s.rowspan}.${s.colspan}`)
  return [
    table.kind,
    `${model.rows.length}x${model.rows[0]?.length ?? 0}`,
    model.headerRows,
    model.footerRows,
    spans.join(','),
    model.rules.join(','),
    model.subheads.join(','),
    model.widths?.join(',') ?? '',
  ].join(':')
}

function label(table: TableView, ctx: Context): string {
  return table.number !== null
    ? ctx.config.labels.aria(ctx.config.supplement, table.number, table.caption?.text ?? '')
    : ctx.config.labels.ariaPlain
}

// --- editing a cell -------------------------------------------------------------------------------

/** Where the caret goes in a cell that takes the editing; `keep` leaves it where it is in a cell that has it. */
type Caret = 'start' | 'end' | 'all' | 'keep'

/**
 * Makes a cell a text field, with the focus in it. A place a merged cell covers stands for that
 * cell. While the editor is being updated (`later`), the state hears of the cell afterwards.
 */
function activate(
  root: HTMLElement,
  atRow: number,
  atColumn: number,
  caret: Caret = 'end',
  later = false,
): void {
  const ctx = contexts.get(root)
  const table = current(root)
  if (!ctx || !table || ctx.readOnly) return
  const { row, column } = cellAt(table.model, atRow, atColumn)
  const cell = root.querySelector<HTMLElement>(`[data-row="${row}"][data-column="${column}"]`)
  const field = cell?.querySelector<HTMLTextAreaElement>('.cm-table-field')
  if (!cell || !field) return
  if (ctx.active && (ctx.active.row !== row || ctx.active.column !== column))
    deactivateCell(root, ctx.active.row, ctx.active.column)
  ctx.active = { row, column }
  const text = table.model.rows[row]?.[column] ?? ''
  // The cell is being typed in and holds the text already: its caret stays where the writer has it.
  const kept =
    caret === 'keep' && !field.hidden && field.value === text
      ? ([field.selectionStart, field.selectionEnd] as const)
      : null
  field.hidden = false
  cell.querySelector<HTMLElement>('.cm-table-shown')!.hidden = true
  if (field.value !== text) field.value = text
  field.removeAttribute('aria-invalid')
  autosize(field)
  field.focus()
  const at = caret === 'start' ? 0 : field.value.length
  if (kept) field.setSelectionRange(kept[0], kept[1])
  else field.setSelectionRange(caret === 'all' ? 0 : at, at)
  cell.classList.add('editing')
  const mark = (): void => {
    const now = current(root)
    const marked = ctx.view.state.field(activeTableField)
    if (!now || ctx.active?.row !== row || ctx.active.column !== column) return
    if (marked?.from !== now.from || marked.row !== row || marked.column !== column || marked.to)
      ctx.view.dispatch({ effects: setActiveTable.of({ from: now.from, row, column, to: null }) })
    paintRange(root)
    ctx.view.requestMeasure()
  }
  if (later) queueMicrotask(mark)
  else mark()
}

function deactivateCell(root: HTMLElement, row: number, column: number): void {
  const cell = root.querySelector<HTMLElement>(`[data-row="${row}"][data-column="${column}"]`)
  const field = cell?.querySelector<HTMLTextAreaElement>('.cm-table-field')
  if (!cell || !field) return
  field.hidden = true
  cell.querySelector<HTMLElement>('.cm-table-shown')!.hidden = false
  cell.classList.remove('editing')
}

function deactivateAll(root: HTMLElement): void {
  const ctx = contexts.get(root)
  if (!ctx?.active) return
  deactivateCell(root, ctx.active.row, ctx.active.column)
  ctx.active = null
  ctx.view.dispatch({ effects: setActiveTable.of(null) })
  paintRange(root)
  ctx.view.requestMeasure()
}

/** Leaves the table: the caret goes behind it, and the editor has the focus. */
function exit(root: HTMLElement): void {
  const ctx = contexts.get(root)
  const table = current(root)
  if (!ctx || !table) return
  deactivateAll(root)
  ctx.view.dispatch({ selection: { anchor: table.end }, scrollIntoView: true })
  ctx.view.focus()
}

/** Chooses the cells from the one being edited to another; that cell itself chooses it alone. */
function chooseTo(root: HTMLElement, row: number, column: number): void {
  const ctx = contexts.get(root)
  const table = current(root)
  if (!ctx?.active || !table) return
  const alone = ctx.active.row === row && ctx.active.column === column
  ctx.view.dispatch({
    effects: setActiveTable.of({
      from: table.from,
      ...ctx.active,
      to: alone ? null : { row, column },
    }),
  })
  paintRange(root)
}

const ARROWS: Record<string, Step> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}

/**
 * Writes a changed structure into the sheet, then puts the focus back in the cell, with all its
 * text chosen (or, while it is being typed in, with the caret where it is: `keep`).
 */
export function applyModel(
  view: EditorView,
  table: TableView,
  model: TableModel,
  focus?: { row: number; column: number },
  caret: Caret = 'all',
): void {
  // A bare table that becomes a figure is numbered, so it gets its id (a label) now.
  const id = newId('tbl', view.state.doc.toString())
  view.dispatch({ changes: rewriteTable(table, model, id), userEvent: 'input.type' })
  if (focus) focusTableCell(view, table.from, focus.row, focus.column, caret)
}

/** Puts the editing in a cell of the table that starts at `from`. */
export function focusTableCell(
  view: EditorView,
  from: number,
  row: number,
  column: number,
  caret: Caret = 'all',
): void {
  for (const root of view.contentDOM.querySelectorAll<HTMLElement>('.cm-table-block')) {
    if (view.posAtDOM(root) === from) {
      activate(root, row, column, caret)
      return
    }
  }
}

function wireCell(
  root: HTMLElement,
  cell: HTMLElement,
  field: HTMLTextAreaElement,
  row: number,
  column: number,
): void {
  const ctxOf = () => contexts.get(root)!
  // The click does not move the caret of the text: the cell takes the editing. With Shift it
  // chooses the cells from the one being edited to this one.
  cell.addEventListener('mousedown', (event) => {
    const ctx = ctxOf()
    if (event.button !== 0) return
    const other = ctx.active && (ctx.active.row !== row || ctx.active.column !== column)
    if (event.shiftKey && other) {
      event.preventDefault()
      chooseTo(root, row, column)
      return
    }
    ctx.dragging = true
    const up = (): void => {
      const now = contexts.get(root)
      if (now) now.dragging = false
    }
    window.addEventListener('mouseup', up, { once: true })
    if (event.target === field) {
      if (chosen(root)) chooseTo(root, row, column)
      return
    }
    event.preventDefault()
    activate(root, row, column)
  })
  // The pointer is dragged from a cell onto this one: the cells between them are chosen.
  cell.addEventListener('mouseenter', (event) => {
    const ctx = ctxOf()
    if (!ctx.dragging || !(event.buttons & 1) || !ctx.active) return
    const alone = ctx.active.row === row && ctx.active.column === column
    if (alone && !chosen(root)) return
    chooseTo(root, row, column)
  })

  field.addEventListener('input', () => {
    const ctx = ctxOf()
    const table = current(root)
    if (!table) return
    autosize(field)
    if (!isCellText(field.value)) {
      field.setAttribute('aria-invalid', 'true')
      field.title = ctx.config.labels.invalid
      return
    }
    field.removeAttribute('aria-invalid')
    field.removeAttribute('title')
    const edit = cellEdit(table, row, column, field.value)
    if (edit) ctx.view.dispatch({ changes: edit, userEvent: 'input.type' })
    else if (table.ragged || table.model.rows[row]?.[column] !== field.value) {
      // A cell that is not in the text yet: the table is written out in full, and the typing goes on.
      const model = { ...table.model, rows: table.model.rows.map((r) => [...r]) }
      model.rows[row]![column] = field.value
      applyModel(ctx.view, table, model, { row, column }, 'keep')
    }
    ctx.view.requestMeasure()
  })

  field.addEventListener('keydown', (event) => {
    const ctx = ctxOf()
    const table = current(root)
    if (!table) return
    const { model } = table
    const mod = event.metaKey || event.ctrlKey
    const atStart = field.selectionStart === 0 && field.selectionEnd === 0
    const atEnd =
      field.selectionStart === field.value.length && field.selectionEnd === field.value.length
    const firstLine = !field.value.slice(0, field.selectionStart).includes('\n')
    const lastLine = !field.value.slice(field.selectionEnd).includes('\n')
    const arrow = ARROWS[event.key]
    const to = chosen(root) ? ctx.view.state.field(activeTableField)!.to : null
    /** Goes to the cell a step away; false at the edge of the table. */
    const go = (step: Step, caret: 'start' | 'end' | 'all' = 'all'): boolean => {
      const next = stepCell(model, row, column, step)
      if (next) activate(root, next.row, next.column, caret)
      return next !== null
    }
    if (arrow && event.shiftKey && !mod) {
      // Shift and an arrow key where the text of the cell ends: the cells are chosen, from this
      // one on. Inside the text they choose text, as in every field.
      const edge = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? atStart : atEnd
      if (!to && !edge) return
      event.preventDefault()
      const far = to ?? { row, column }
      const next = stepCell(model, far.row, far.column, arrow)
      if (next) chooseTo(root, next.row, next.column)
      return
    }
    if (to) {
      const modifier = ['Shift', 'Alt', 'Control', 'Meta'].includes(event.key)
      if (event.key === 'Escape') {
        event.preventDefault()
        chooseTo(root, row, column)
        return
      }
      if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault()
        applyModel(ctx.view, table, clearCells(model, chosen(root)!), { row, column })
        return
      }
      // Any other key is for the one cell again (but a shortcut, as for copying, keeps the cells).
      if (!modifier && !mod) chooseTo(root, row, column)
    }
    if (mod && event.key.toLowerCase() === 'z') {
      // One undo history: the sheet's, not the field's own.
      event.preventDefault()
      if (event.shiftKey) redo(ctx.view)
      else undo(ctx.view)
      paintRange(root)
    } else if (mod && event.key.toLowerCase() === 'y') {
      event.preventDefault()
      redo(ctx.view)
      paintRange(root)
    } else if (event.key === 'Tab') {
      event.preventDefault()
      if (!go(event.shiftKey ? 'previous' : 'next')) exit(root)
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (!go('down')) {
        // Enter in the last row adds a row: typing a table in goes on without the mouse. The
        // footer closes the table, so Enter in its last row leaves it.
        if (model.footerRows > 0) exit(root)
        else
          applyModel(ctx.view, table, insertRow(model, model.rows.length), {
            row: model.rows.length,
            column,
          })
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      exit(root)
    } else if (event.key === 'ArrowUp' && firstLine && !event.shiftKey) {
      if (go('up')) event.preventDefault()
    } else if (event.key === 'ArrowDown' && lastLine && !event.shiftKey) {
      if (go('down')) event.preventDefault()
    } else if (event.key === 'ArrowLeft' && atStart && !mod && !event.shiftKey) {
      if (go('left', 'end')) event.preventDefault()
    } else if (event.key === 'ArrowRight' && atEnd && !mod && !event.shiftKey) {
      if (go('right', 'start')) event.preventDefault()
    }
  })

  // Several chosen cells are copied as a spreadsheet takes them: lines, and tabs between the cells.
  field.addEventListener('copy', (event) => {
    const table = current(root)
    const range = chosen(root)
    if (!table || !range || !event.clipboardData) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', gridText(table.model, range))
  })

  // Several cells copied from a spreadsheet fill the table from here, which grows if it must.
  field.addEventListener('paste', (event) => {
    const grid = parseGrid(event.clipboardData?.getData('text/plain') ?? '')
    const table = current(root)
    if (!grid || !table) return
    event.preventDefault()
    applyModel(ctxOf().view, table, pasteGrid(table.model, row, column, grid), { row, column })
  })

  field.addEventListener('focusout', (event) => {
    const next = event.relatedTarget as Node | null
    if (next && (root.contains(next) || (next as HTMLElement).closest?.('.cm-table-toolbar')))
      return
    queueMicrotask(() => {
      const ctx = contexts.get(root)
      if (!ctx?.active) return
      const focus = document.activeElement
      if (focus && (root.contains(focus) || focus.closest('.cm-table-toolbar'))) return
      deactivateAll(root)
    })
  })
}

// --- the widget -----------------------------------------------------------------------------------

export class TableWidget extends WidgetType {
  constructor(
    private readonly table: TableView,
    private readonly config: TableConfig,
    private readonly flags: { selected: boolean; readOnly: boolean },
  ) {
    super()
  }

  override eq(other: TableWidget): boolean {
    const a = this.table
    const b = other.table
    return (
      a.number === b.number &&
      sameData(a.model, b.model) &&
      other.flags.selected === this.flags.selected &&
      other.config.labels === this.config.labels &&
      other.config.supplement === this.config.supplement &&
      other.config.separator === this.config.separator
    )
  }

  override get estimatedHeight(): number {
    return 40 + this.table.model.rows.length * 34
  }

  private paint(root: HTMLElement): void {
    const { table, flags } = this
    root.classList.toggle('selected', flags.selected)
    root.setAttribute('aria-label', label(table, contexts.get(root)!))
    fillTable(root, table)
    fillCaption(root, table)
  }

  override toDOM(view: EditorView): HTMLElement {
    const root = el('figure', 'cm-table-block')
    root.dataset['shape'] = shapeOf(this.table)
    root.setAttribute('role', 'group')
    contexts.set(root, {
      table: this.table,
      config: this.config,
      view,
      readOnly: this.flags.readOnly,
      active: null,
      dragging: false,
    })
    const scroll = el('div', 'cm-table-scroll')
    scroll.append(buildTable(root, this.table))
    root.append(scroll)
    // The caption stands under every table that can be typed in: a bare one has the word alone,
    // and what is typed there makes it a numbered table. Where nothing can be typed, a bare table
    // has none.
    if (this.table.kind === 'figure' || !this.flags.readOnly) {
      const caption = el('figcaption', `${CAPTION.row} cm-table-caption`)
      caption.append(el('span', `${CAPTION.label} cm-table-number`))
      if (this.flags.readOnly) caption.append(el('span', `${CAPTION.text} cm-table-caption-text`))
      else {
        const input = el('input', `${CAPTION.input} cm-table-caption-input`)
        input.type = 'text'
        input.placeholder = this.config.labels.captionPlaceholder
        input.setAttribute('aria-label', this.config.labels.captionPlaceholder)
        input.setAttribute('autocomplete', 'off')
        input.addEventListener('input', () => {
          const t = current(root)
          if (!t || !isCellText(input.value)) return
          const edit = captionEdit(t, input.value, newId('tbl', view.state.doc.toString()))
          if (edit) contexts.get(root)!.view.dispatch({ changes: edit, userEvent: 'input.type' })
        })
        input.addEventListener('keydown', (event) => {
          const v = contexts.get(root)!.view
          const mod = event.metaKey || event.ctrlKey
          if (mod && event.key.toLowerCase() === 'z') {
            event.preventDefault()
            if (event.shiftKey) redo(v)
            else undo(v)
          } else if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault()
            exit(root)
          }
        })
        caption.append(input)
      }
      root.append(caption)
    }
    if (this.flags.readOnly) {
      root.addEventListener('click', () => {
        const t = current(root)
        if (t) this.config.onOpen?.(view, t.from)
      })
    }
    this.paint(root)
    return root
  }

  override updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const ctx = contexts.get(dom)
    // Where nothing can be typed only a numbered table has a caption: one that becomes numbered
    // (or bare) is drawn again.
    const kindChanged = dom.dataset['shape']?.split(':')[0] !== this.table.kind
    if (!ctx || (kindChanged && (this.flags.readOnly || ctx.readOnly))) return false
    ctx.table = this.table
    ctx.config = this.config
    ctx.view = view
    ctx.readOnly = this.flags.readOnly
    const shape = shapeOf(this.table)
    if (dom.dataset['shape'] !== shape) {
      // Rows or columns came or went: the grid is drawn again, and the editing goes on in the
      // same cell (or the last one that is left).
      dom.dataset['shape'] = shape
      const active = ctx.active
      const old = dom.querySelector('table')!
      old.replaceWith(buildTable(dom, this.table))
      ctx.active = null
      this.paint(dom)
      paintRange(dom, this.table)
      if (active) {
        const rows = this.table.model.rows.length
        const columns = this.table.model.rows[0]?.length ?? 1
        const row = Math.min(active.row, rows - 1)
        activate(dom, row, Math.min(active.column, columns - 1), 'all', true)
      }
    } else {
      this.paint(dom)
      paintRange(dom, this.table)
    }
    view.requestMeasure()
    return true
  }

  override ignoreEvent(): boolean {
    return true
  }

  override destroy(dom: HTMLElement): void {
    contexts.delete(dom)
  }
}
