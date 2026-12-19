import { completionStatus } from '@codemirror/autocomplete'
import { redo, undo } from '@codemirror/commands'
import { WidgetType } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import { chipText } from '@core/bib/cite'
import { cellSegments } from '@core/typst/cells'
import type { CellSegment } from '@core/typst/cells'
import { setLayoutBehind, withRole } from '@core/typst/figureLayout'
import type { FigureRole } from '@core/typst/figureLayout'
import { newId } from '@core/typst/ids'
import {
  captionEdit,
  cellAt,
  cellEdit,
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
import { madeToFit } from '@core/typst/fits'
import type { Align, CellRange, Step, TableModel } from '@core/typst/tables'
import { CAPTION, captionLabel, paintCaption } from './caption'
import { citeConfig, openCite } from './citeState'
import { footnoteField, openNote } from './footnoteState'
import {
  activeTableField,
  cellMarkCard,
  setActiveTable,
  tableAtPos,
  tableField,
} from './tableState'
import { attachChipTooltip } from './chipTooltip'
import type { CellEditorHandle, CellMark, TableConfig, TableView } from './tableState'
import { drawOutcome, drawSource } from './mathDraw'
import { mathConfig, openMath } from './mathState'
import { codeField } from './codeState'
import { highlightCode } from './codeHighlight'
import { quoteConfig } from './quoteState'
import { cutAtQuoted, quotedIn } from '@core/typst/quotedText'
import type { QuotedText } from '@core/typst/quotedText'
import { smartGlyph } from '@core/typst/smartQuotes'
import { chipText as refChipText, refConfig, refField, resolve } from './refState'
import { el } from './dom'
import { historyKey, typedIn } from './fieldHistory'
import { writeHeldBackOnLeave } from './heldBack'
import { isOwnCopy, rememberCopy } from './ownCopy'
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
/**
 * What a table draws besides its own text, so that it is drawn again when one of them changes:
 * the marks that lie in it, and what its cross-references print (one string for all of them).
 */
export interface TableExtras {
  marks: readonly CellMark[]
  refs: string
  /** The numbers of the footnotes in the table, as one string. */
  notes: string
}

interface Context {
  table: TableView
  config: TableConfig
  view: EditorView
  readOnly: boolean
  extras: TableExtras
  /**
   * The cell that is being typed in right now, and whether the table was ragged when the writer
   * came into it: only then may a keystroke write the table out in full.
   */
  active: { row: number; column: number; ragged?: boolean } | null
  /** The small editor of that cell. */
  editor: CellEditorHandle | null
  /** The pointer is down on a cell: moving it onto another chooses the cells between. */
  dragging: boolean
}
const contexts = new WeakMap<HTMLElement, Context>()
/** What a table listens to outside its own element, to be taken off when the table goes. */
const watchers = new WeakMap<HTMLElement, () => void>()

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

/** What a cell is drawn with besides its text: where it starts in the sheet, and the marks in it. */
interface Drawing {
  view: EditorView
  /** Where the cell's text starts in the sheet; null for a cell that is not in the text. */
  from: number | null
  marks: readonly CellMark[]
}

/**
 * A piece of plain text, with the marks that lie in it: the marked words are wrapped, with the
 * classes the editor gives the same marks in the text.
 */
function drawText(parent: HTMLElement, text: string, start: number, drawing: Drawing): void {
  const at = drawing.from === null ? null : drawing.from + start
  const marks =
    at === null ? [] : drawing.marks.filter((m) => m.from < at + text.length && m.to > at)
  if (at === null || marks.length === 0) {
    parent.append(document.createTextNode(text))
    return
  }
  // The places where a mark starts or ends cut the text into runs that are each marked alike.
  const cuts = new Set([0, text.length])
  for (const mark of marks) {
    cuts.add(Math.max(0, mark.from - at))
    cuts.add(Math.min(text.length, mark.to - at))
  }
  const points = [...cuts].sort((x, y) => x - y)
  for (let i = 0; i + 1 < points.length; i += 1) {
    const [from, to] = [points[i]!, points[i + 1]!]
    const here = marks.filter((m) => m.from - at <= from && m.to - at >= to)
    const node = document.createTextNode(text.slice(from, to))
    if (here.length === 0) parent.append(node)
    else {
      const span = el('span', here.map((m) => m.kind).join(' '))
      const title = here.find((m) => m.title !== '')?.title
      const card = drawing.view.state.facet(cellMarkCard)
      // What the mark is about: a card with what can be done, or else its words as a tooltip. The
      // card asks for the place where the word is now, since the text above may have moved.
      if (title && card) {
        const offset = start + from
        attachChipTooltip(
          span,
          () => {
            const at = placeOf(span, offset)
            return at === null ? null : card(drawing.view, at)
          },
          true,
        )
      } else if (title) span.title = title
      span.append(node)
      parent.append(span)
    }
  }
}

/**
 * Where a place of a cell's text is in the sheet now, asked from an element that is drawn in the
 * cell: the text above the table may have moved since the cell was drawn.
 */
function placeOf(element: HTMLElement, offset: number): number | null {
  const cell = element.closest<HTMLElement>('td, th')
  const root = element.closest<HTMLElement>('.cm-table-block')
  const table = root && current(root)
  const at = table?.rows[Number(cell?.dataset['row'])]?.[Number(cell?.dataset['column'])]
  return at ? at.from + offset : null
}

/**
 * A footnote in a cell: its mark with the number it has in the sheet, as in the text. A click opens
 * the note where the notes are written (in the margin, below the text, or in a card), not the cell.
 */
function noteMark(segment: { text: string; from: number }, drawing: Drawing): HTMLElement {
  const { view } = drawing
  const at = drawing.from === null ? null : drawing.from + segment.from
  const note = view.state.field(footnoteField, false)?.find((n) => n.from === at)
  const mark = el('sup', 'cm-footnote-marker')
  mark.dataset['noteMark'] = ''
  mark.textContent = note ? String(note.number) : '*'
  mark.title = segment.text
  mark.setAttribute('role', 'button')
  mark.setAttribute('aria-label', segment.text)
  mark.addEventListener('mousedown', (event) => {
    event.preventDefault()
    event.stopPropagation()
  })
  mark.addEventListener('click', (event) => {
    event.stopPropagation()
    const now = placeOf(mark, segment.from)
    if (now !== null) openNote(view, now)
  })
  return mark
}

/**
 * Where the mark of a footnote in a table is on the screen, for the note beside it in the margin:
 * the table is a widget over its source, so the place of the note in the text has no place of its
 * own on the screen. Null for a note that is in no table, or whose table is not drawn.
 */
export function noteMarkAt(view: EditorView, from: number): DOMRect | null {
  const table = tableAtPos(view.state, from)
  if (!table) return null
  const notes = (view.state.field(footnoteField, false) ?? []).filter(
    (note) => note.from >= table.from && note.to <= table.end,
  )
  const index = notes.findIndex((note) => note.from === from)
  for (const root of view.contentDOM.querySelectorAll<HTMLElement>('.cm-table-block')) {
    if (current(root)?.from !== table.from) continue
    // The cell that is being typed in has its marks twice: in its editor, and in its drawing,
    // which is out of sight meanwhile and has no place.
    const mark = [...root.querySelectorAll<HTMLElement>('[data-note-mark]')].filter(
      (element) => !element.closest('[hidden]'),
    )[index]
    return mark ? mark.getBoundingClientRect() : null
  }
  return null
}

/** A cross-reference as the chip the text has for it: what the PDF prints, marked when it points at nothing. */
function refChip(label: string, supplement: string | null, view: EditorView): HTMLElement {
  const index = view.state.field(refField, false)
  const resolved = index ? resolve(index, label) : ({ state: 'missing' } as const)
  const chip = el('span', 'cm-xref' + (resolved.state === 'ok' ? '' : ` ${resolved.state}`))
  chip.textContent = refChipText(
    { from: 0, to: 0, label, supplement, long: false },
    resolved,
    view.state.facet(refConfig),
  )
  return chip
}

/**
 * A press on something drawn in a cell that has a window of its own (a citation, a formula): the
 * cell takes the editing with the caret there, and `open` opens the window in the cell's editor.
 */
function opensInCell(element: HTMLElement, from: number, open: (editor: EditorView) => void): void {
  element.addEventListener('mousedown', (event) => {
    const cell = element.closest<HTMLElement>('td, th')
    const root = element.closest<HTMLElement>('.cm-table-block')
    const ctx = root && contexts.get(root)
    if (event.button !== 0 || event.shiftKey || !cell || !root || !ctx || ctx.readOnly) return
    event.preventDefault()
    event.stopPropagation()
    activate(root, Number(cell.dataset['row']), Number(cell.dataset['column']), { from, to: from })
    if (ctx.editor) open(ctx.editor.view)
  })
}

/** A code block as the text draws it: a box in the mono face, coloured by its language. */
function codeBlock(lang: string, code: string): HTMLElement {
  const box = el('pre', 'cm-table-code')
  let at = 0
  for (const token of highlightCode(lang, code)) {
    if (token.from > at) box.append(document.createTextNode(code.slice(at, token.from)))
    const span = el('span', token.className)
    span.textContent = code.slice(token.from, token.to)
    box.append(span)
    at = token.to
  }
  box.append(document.createTextNode(code.slice(at)))
  return box
}

/** A formula as the compiler draws it: at once if the drawing is known, its source until it comes. */
function formula(source: string, display: boolean, view: EditorView): HTMLElement {
  const node = el('span', 'cm-math-widget')
  node.dataset['block'] = 'false'
  node.setAttribute('role', 'math')
  node.setAttribute('aria-label', source)
  const { service } = view.state.facet(mathConfig)
  const options = { source, inline: true }
  const known = service?.peek(source, display)
  if (known) drawOutcome(node, known, options)
  else {
    drawSource(node, `$${source}$`)
    void service?.get(source, display).then((outcome) => {
      if (!node.isConnected) return
      drawOutcome(node, outcome, options)
      view.requestMeasure()
    })
  }
  return node
}

/**
 * The text of a piece with its quotation marks as the PDF prints them, one character for each, so
 * that a place in the text is still a place in the source.
 */
function withQuotes(segment: Extract<CellSegment, { kind: 'text' }>, view: EditorView): string {
  if (!segment.quotes) return segment.text
  const { marks } = view.state.facet(quoteConfig)
  let text = segment.text
  for (const mark of segment.quotes) {
    const at = mark.at - segment.from
    text = text.slice(0, at) + smartGlyph(mark, marks).trim().slice(0, 1) + text.slice(at + 1)
  }
  return text
}

/** `quoted`: the passages of the cell in quotation marks. */
function drawSegments(
  parent: HTMLElement,
  segments: CellSegment[],
  drawing: Drawing,
  quoted: readonly QuotedText[],
): void {
  const { view } = drawing
  for (const [index, segment] of segments.entries()) {
    if (segment.kind === 'text') {
      // A code block is a box of its own: the empty lines that set it apart in the source are not
      // drawn as empty lines beside it.
      const before = segments[index - 1]?.kind === 'codeblock'
      const after = segments[index + 1]?.kind === 'codeblock'
      const lead = before ? (/^\s*\n/.exec(segment.text)?.[0].length ?? 0) : 0
      const text = withQuotes(segment, view).slice(lead)
      const kept = after ? text.replace(/\n\s*$/, '') : text
      const start = segment.from + lead
      for (const piece of cutAtQuoted(quoted, start, start + kept.length)) {
        const host = piece.quoted ? el('span', 'cm-quoted') : parent
        drawText(host, kept.slice(piece.from - start, piece.to - start), piece.from, drawing)
        if (host !== parent) parent.append(host)
      }
    } else if (segment.kind === 'cite') {
      const config = view.state.facet(citeConfig)
      const entry = config.lookup(segment.key)
      const chip = el('span', 'cm-cite' + (entry ? '' : ' missing'))
      chip.textContent = entry
        ? chipText(entry, {
            language: config.language,
            supplement: segment.supplement,
            form: segment.form,
          })
        : segment.key
      // A press on the chip opens the citation's own window, in the cell's editor.
      opensInCell(chip, segment.from, (editor) => openCite(editor, segment.from))
      parent.append(chip)
    } else if (segment.kind === 'note') parent.append(noteMark(segment, drawing))
    else if (segment.kind === 'ref') parent.append(refChip(segment.label, segment.supplement, view))
    else if (segment.kind === 'math') {
      const drawn = formula(segment.source, segment.display, view)
      // A press on the formula opens its window, with its source and the drawing that follows it.
      opensInCell(drawn, segment.from, (editor) => openMath(editor, segment.from + 1))
      parent.append(drawn)
    } else if (segment.kind === 'code') {
      const code = el('code', 'cm-raw')
      code.textContent = segment.text
      parent.append(code)
    } else if (segment.kind === 'codeblock') parent.append(codeBlock(segment.lang, segment.text))
    else if (segment.kind === 'quote') {
      // A quote in the text has the quotation marks of the project's language, as the text draws
      // them; the sheet holds none.
      const { marks } = view.state.facet(quoteConfig)
      const depth = parent.closest('.cm-table-quote') ? 1 : 0
      const quote = el('span', 'cm-table-quote cm-quoted')
      quote.append(document.createTextNode(marks.open[depth]!))
      drawSegments(quote, segment.children, drawing, [])
      quote.append(document.createTextNode(marks.close[depth]!))
      parent.append(quote)
    } else {
      const node =
        segment.kind === 'highlight'
          ? el('span', 'cm-highlight')
          : el(segment.kind === 'emphasis' ? 'em' : 'strong')
      drawSegments(node, segment.children, drawing, quoted)
      parent.append(node)
    }
  }
}

/** The cell as it is read: its source with the markup drawn. */
function drawCell(shown: HTMLElement, text: string, drawing: Drawing): void {
  shown.replaceChildren()
  drawSegments(shown, cellSegments(text), drawing, quotedIn(text))
  shown.classList.toggle('empty', text.trim() === '')
}

// --- building and updating the DOM ----------------------------------------------------------------

function buildTable(root: HTMLElement, table: TableView): HTMLTableElement {
  const ctx = contexts.get(root)!
  const { model } = table
  const grid = spanGrid(model)
  const element = el('table', 'cm-table')
  // Where the table stands on the page, if not as a standard one: a quiet word over its corner.
  const role = el('caption', 'cm-table-role')
  role.append(el('span', 'cm-role-tag'))
  element.append(role)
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
      if (c + (span?.colspan ?? 1) === row.length) cell.classList.add('last-column')
      const shown = el('div', 'cm-table-shown')
      cell.append(shown)
      if (!ctx.readOnly) {
        // Where the cell's small editor is mounted while the cell is being typed in.
        const field = el('div', 'cm-table-field')
        field.hidden = true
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
    // A cell is drawn again when its text changed, or what is drawn over it: the marks in it, and
    // what its cross-references print.
    const at = table.rows[r]?.[c] ?? null
    const marks = at ? ctx.extras.marks.filter((m) => m.from < at.to && m.to > at.from) : []
    const key = [
      text,
      ctx.extras.refs,
      ctx.extras.notes,
      ...marks.map((m) => `${m.from - at!.from}:${m.to - at!.from}:${m.kind}:${m.title}`),
    ].join('\u0000')
    if (shown.dataset['text'] !== key) {
      drawCell(shown, text, { view: ctx.view, from: at?.from ?? null, marks })
      shown.dataset['text'] = key
    }
    const field = cell.querySelector<HTMLElement>('.cm-table-field')
    if (field) {
      field.classList.toggle('align-right', align[c] === 'right')
      field.classList.toggle('align-center', align[c] === 'center')
      // Undo or an outside change: the cell's editor shows the text of the document, unless it
      // holds text the document cannot (brackets that do not match yet).
      const editing = ctx.active?.row === r && ctx.active.column === c ? ctx.editor : null
      if (editing && field.getAttribute('aria-invalid') !== 'true') editing.setText(text)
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
  if (field && !typedIn(field)) field.value = table.caption?.text ?? ''
  else if (!field)
    caption.querySelector('.cm-table-caption-text')!.textContent = table.caption?.text ?? ''
}

/** Writes the role's name over the table's corner, or hides its place. */
function fillRole(root: HTMLElement, table: TableView): void {
  const role = root.querySelector<HTMLElement>('.cm-table-role')
  if (!role) return
  role.hidden = table.layout === null
  role.firstElementChild!.textContent = table.layout
    ? contexts.get(root)!.config.labels.roleName(table.layout.role)
    : ''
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
type Caret = 'start' | 'end' | 'all' | 'keep' | { from: number; to: number }

/**
 * Makes a cell the one that is typed in: its small editor is mounted in it and has the focus. A
 * place a merged cell covers stands for that cell. While the editor is being updated (`later`),
 * the state hears of the cell afterwards.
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
  const mount = ctx?.config.mountEditor
  if (!ctx || !table || ctx.readOnly || !mount) return
  const { row, column } = cellAt(table.model, atRow, atColumn)
  const cell = root.querySelector<HTMLElement>(`[data-row="${row}"][data-column="${column}"]`)
  const field = cell?.querySelector<HTMLElement>('.cm-table-field')
  if (!cell || !field) return
  const same = ctx.active?.row === row && ctx.active.column === column && ctx.editor !== null
  if (ctx.active && !same) deactivateCell(root, ctx.active.row, ctx.active.column)
  ctx.active = { row, column, ragged: same ? ctx.active!.ragged && table.ragged : table.ragged }
  const text = table.model.rows[row]?.[column] ?? ''
  // The cell is being typed in and holds the text already: its caret stays where the writer has it.
  const kept =
    caret === 'keep' && same && ctx.editor!.text() === text ? ctx.editor!.selection() : null
  if (!same) {
    ctx.editor = mount(field, ctx.view, {
      text,
      label: ctx.config.labels.cell(row + 1, column + 1),
      // Where the cell is now: the text above it may have moved since.
      at: () => {
        const now = current(root)
        return now?.rows[row]?.[column]?.from ?? null
      },
      onInput: (value) => typed(root, field, row, column, value),
    })
  } else ctx.editor!.setText(text)
  const editor = ctx.editor!
  field.hidden = false
  cell.querySelector<HTMLElement>('.cm-table-shown')!.hidden = true
  field.removeAttribute('aria-invalid')
  field.removeAttribute('title')
  editor.focus()
  const end = editor.text().length
  if (kept) editor.select(kept.from, kept.to)
  else if (typeof caret === 'object') editor.select(caret.from, caret.to)
  else if (caret === 'start') editor.select(0, 0)
  else editor.select(caret === 'all' ? 0 : end, end)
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

/** Takes the small editor out of a cell, which is drawn again. */
function deactivateCell(root: HTMLElement, row: number, column: number): void {
  const ctx = contexts.get(root)
  const cell = root.querySelector<HTMLElement>(`[data-row="${row}"][data-column="${column}"]`)
  const field = cell?.querySelector<HTMLElement>('.cm-table-field')
  if (ctx?.editor && field?.getAttribute('aria-invalid') === 'true')
    keepHeldBack(root, row, column, ctx.editor.text())
  closeEditor(ctx)
  if (!cell || !field) return
  field.hidden = true
  field.removeAttribute('aria-invalid')
  field.removeAttribute('title')
  cell.querySelector<HTMLElement>('.cm-table-shown')!.hidden = false
  cell.classList.remove('editing')
}

/**
 * A cell is left while its editor holds a text the cell cannot (a lone dollar sign, a bracket
 * without its partner): the text is written all the same, with that sign escaped, so the words
 * typed there are not lost. Later, since the cell may be left for a press in the text, whose
 * place the editor has worked out already. Only into the cell as it stands in the sheet: a table
 * that reads as ragged is not written out for it.
 */
function keepHeldBack(root: HTMLElement, row: number, column: number, text: string): void {
  const fitted = madeToFit(text)
  if (fitted === text || !isCellText(fitted)) return
  setTimeout(() => {
    const ctx = contexts.get(root)
    const table = root.isConnected ? current(root) : null
    if (!ctx || !table || (ctx.active?.row === row && ctx.active.column === column)) return
    const edit = cellEdit(table, row, column, fitted)
    if (edit) ctx.view.dispatch({ changes: edit, userEvent: 'input.type' })
  })
}

/**
 * Ends the small editor of a table. It may be in the middle of telling what was typed (a key that
 * made the table write itself anew), so it is taken away once that is done.
 */
function closeEditor(ctx: Context | undefined): void {
  const editor = ctx?.editor
  if (!ctx || !editor) return
  ctx.editor = null
  queueMicrotask(() => {
    editor.view.dom.remove()
    editor.destroy()
  })
}

/**
 * What was typed in a cell goes into the sheet at once: only the text of that cell changes. Text
 * that does not fit a cell (`isCellText`) is held back, and the cell says so. A table that was
 * whole when the writer came into the cell and is read as ragged now was read otherwise than it
 * was written: the keystroke is held back too, and the table is never written out from that
 * reading.
 */
function typed(
  root: HTMLElement,
  field: HTMLElement,
  row: number,
  column: number,
  value: string,
): void {
  const ctx = contexts.get(root)
  const table = current(root)
  if (!ctx || !table) return
  if (!isCellText(value) || (table.ragged && ctx.active?.ragged === false)) {
    field.setAttribute('aria-invalid', 'true')
    field.title = ctx.config.labels.invalid
    return
  }
  field.removeAttribute('aria-invalid')
  field.removeAttribute('title')
  const edit = cellEdit(table, row, column, value)
  if (edit) ctx.view.dispatch({ changes: edit, userEvent: 'input.type' })
  else if (table.ragged || table.model.rows[row]?.[column] !== value) {
    // A cell that is not in the text yet: the table is written out in full, and the typing goes on.
    const model = { ...table.model, rows: table.model.rows.map((r) => [...r]) }
    model.rows[row]![column] = value
    applyModel(ctx.view, table, model, { row, column }, 'keep')
  }
  ctx.view.requestMeasure()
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

/**
 * Writes where the table that starts at `from` stands on the page (null for a standard one). Only
 * a table in a figure has a role.
 */
export function placeTable(view: EditorView, from: number, role: FigureRole | null): void {
  const table = view.state.field(tableField).find((t) => t.from === from)
  // A role of a later version stays until the writer chooses one: "Standard" is what it shows.
  if (table?.kind !== 'figure' || (role === null && !table.layout)) return
  const change = setLayoutBehind(view.state.doc.toString(), table.to, withRole(table.layout, role))
  if (change) view.dispatch({ changes: change, userEvent: 'input' })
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

/** The cell that is being typed in: its small editor, which cell it is, and where its text is in the sheet. */
export interface EditedCell {
  /** The cell's own editor. */
  editor: CellEditorHandle
  /** Where the table starts. */
  table: number
  row: number
  column: number
  /** Where the cell's text starts in the sheet. */
  from: number
}

/** The cell of the sheet that is being typed in, if one is. */
export function editedCell(view: EditorView): EditedCell | null {
  for (const root of view.contentDOM.querySelectorAll<HTMLElement>('.cm-table-block')) {
    const ctx = contexts.get(root)
    const table = current(root)
    if (!ctx?.active || !ctx.editor || !table) continue
    const { row, column } = ctx.active
    const cell = table.rows[row]?.[column]
    return cell ? { editor: ctx.editor, table: table.from, row, column, from: cell.from } : null
  }
  return null
}

function wireCell(
  root: HTMLElement,
  cell: HTMLElement,
  field: HTMLElement,
  row: number,
  column: number,
): void {
  const ctxOf = () => contexts.get(root)!
  /** The small editor, if this is the cell being typed in and the event is from its text. */
  const editorFor = (event: Event): CellEditorHandle | null => {
    const ctx = contexts.get(root)
    const editor = ctx?.active?.row === row && ctx.active.column === column ? ctx.editor : null
    return editor && event.target instanceof Node && editor.view.contentDOM.contains(event.target)
      ? editor
      : null
  }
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
    // A press in the cell's own editor is the editor's: it puts the caret, opens a chip.
    if (event.target instanceof Node && field.contains(event.target)) {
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

  // The keys that move between the cells are heard before the cell's editor hears them; every
  // other key is the editor's.
  field.addEventListener(
    'keydown',
    (event) => {
      const editor = editorFor(event)
      const ctx = ctxOf()
      const table = current(root)
      if (!editor || !table) return
      // A menu of the editor is open (the works after `@`): its keys choose in it.
      if (completionStatus(editor.view.state) === 'active') return
      const taken = (): void => {
        event.preventDefault()
        event.stopPropagation()
      }
      const { model } = table
      const mod = event.metaKey || event.ctrlKey
      const value = editor.text()
      const { from: start, to: end } = editor.selection()
      // In a code block of the cell, Enter is a line of the code and Tab indents it.
      const inCode = (editor.view.state.field(codeField, false) ?? []).some(
        (block) => block.outerFrom <= start && end <= block.outerTo,
      )
      if (inCode && (event.key === 'Enter' || event.key === 'Tab') && !mod) return
      const atStart = start === 0 && end === 0
      const atEnd = start === value.length && end === value.length
      const firstLine = !value.slice(0, start).includes('\n')
      const lastLine = !value.slice(end).includes('\n')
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
        taken()
        const far = to ?? { row, column }
        const next = stepCell(model, far.row, far.column, arrow)
        if (next) chooseTo(root, next.row, next.column)
        return
      }
      if (to) {
        const modifier = ['Shift', 'Alt', 'Control', 'Meta'].includes(event.key)
        if (event.key === 'Escape') {
          taken()
          chooseTo(root, row, column)
          return
        }
        if (event.key === 'Backspace' || event.key === 'Delete') {
          taken()
          applyModel(ctx.view, table, clearCells(model, chosen(root)!), { row, column })
          return
        }
        // Any other key is for the one cell again (but a shortcut, as for copying, keeps the cells).
        if (!modifier && !mod) chooseTo(root, row, column)
      }
      if (mod && event.key.toLowerCase() === 'z') {
        // One undo history: the sheet's, not the cell's own.
        taken()
        if (event.shiftKey) redo(ctx.view)
        else undo(ctx.view)
        paintRange(root)
      } else if (mod && event.key.toLowerCase() === 'y') {
        taken()
        redo(ctx.view)
        paintRange(root)
      } else if (event.key === 'Tab') {
        taken()
        if (!go(event.shiftKey ? 'previous' : 'next')) exit(root)
      } else if (event.key === 'Enter' && !event.shiftKey) {
        taken()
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
        taken()
        exit(root)
      } else if (event.key === 'ArrowUp' && firstLine && !event.shiftKey) {
        if (go('up')) taken()
      } else if (event.key === 'ArrowDown' && lastLine && !event.shiftKey) {
        if (go('down')) taken()
      } else if (event.key === 'ArrowLeft' && atStart && !mod && !event.shiftKey) {
        if (go('left', 'end')) taken()
      } else if (event.key === 'ArrowRight' && atEnd && !mod && !event.shiftKey) {
        if (go('right', 'start')) taken()
      }
    },
    true,
  )

  // Several chosen cells are copied as a spreadsheet takes them: lines, and tabs between the cells.
  field.addEventListener(
    'copy',
    (event) => {
      const table = current(root)
      const range = chosen(root)
      if (!editorFor(event) || !table || !range || !event.clipboardData) return
      event.preventDefault()
      event.stopPropagation()
      const cells = gridText(table.model, range)
      rememberCopy(cells)
      event.clipboardData.setData('text/plain', cells)
    },
    true,
  )

  // Several cells copied from a spreadsheet fill the table from here, which grows if it must. Their
  // texts are escaped, so that the table shows what the spreadsheet showed; cells copied from one
  // of the app's own tables are markup already.
  field.addEventListener(
    'paste',
    (event) => {
      const plain = event.clipboardData?.getData('text/plain') ?? ''
      const grid = parseGrid(plain, isOwnCopy(plain))
      const table = current(root)
      if (!editorFor(event) || !grid || !table) return
      event.preventDefault()
      event.stopPropagation()
      applyModel(ctxOf().view, table, pasteGrid(table.model, row, column, grid), { row, column })
    },
    true,
  )

  field.addEventListener('focusout', () => {
    queueMicrotask(() => leftFor(root, document.activeElement))
  })
}

/**
 * The cell that is typed in stays that cell until the writer goes somewhere else in the sheet: to
 * its text, a note, another table, or to this table's caption. The focus in the table's own
 * toolbar, or outside the sheet's editor altogether (the toolbar of the window and its menus,
 * another window), leaves it the cell the tools work on; a menu takes the focus while it is open,
 * and its command must still find the cell.
 */
function leftFor(root: HTMLElement, focus: Element | null): void {
  const ctx = contexts.get(root)
  if (!ctx?.active || !focus) return
  if (focus.closest('.cm-table-toolbar')) return
  if (root.contains(focus) ? !inCaption(root, focus) : !ctx.view.dom.contains(focus)) return
  deactivateAll(root)
}

/** Whether the focus is in the table's caption field. */
const inCaption = (root: HTMLElement, focus: Element | null): boolean =>
  focus !== null && root.contains(focus) && focus.closest('.cm-table-caption') !== null

// --- the widget -----------------------------------------------------------------------------------

export class TableWidget extends WidgetType {
  constructor(
    private readonly table: TableView,
    private readonly config: TableConfig,
    private readonly flags: { selected: boolean; readOnly: boolean },
    private readonly extras: TableExtras = { marks: [], refs: '', notes: '' },
  ) {
    super()
  }

  override eq(other: TableWidget): boolean {
    const a = this.table
    const b = other.table
    return (
      a.number === b.number &&
      a.layout?.role === b.layout?.role &&
      sameData(a.model, b.model) &&
      a.from === b.from &&
      other.extras.refs === this.extras.refs &&
      other.extras.notes === this.extras.notes &&
      sameData(other.extras.marks, this.extras.marks) &&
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
    fillRole(root, table)
    fillCaption(root, table)
    // In the language of the moment: the writer may have switched it since the field was made.
    const input = root.querySelector<HTMLInputElement>('.cm-table-caption-input')
    const word = this.config.labels.captionPlaceholder
    if (input && input.placeholder !== word) {
      input.placeholder = word
      input.setAttribute('aria-label', word)
    }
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
      extras: this.extras,
      active: null,
      editor: null,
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
          if (!t) return
          // A text that does not fit the caption's brackets is held back, as in a cell.
          if (!isCellText(input.value)) {
            input.setAttribute('aria-invalid', 'true')
            input.title = contexts.get(root)!.config.labels.invalid
            return
          }
          input.removeAttribute('aria-invalid')
          input.removeAttribute('title')
          const edit = captionEdit(t, input.value, newId('tbl', view.state.doc.toString()))
          if (edit) contexts.get(root)!.view.dispatch({ changes: edit, userEvent: 'input.type' })
        })
        input.addEventListener('keydown', (event) => {
          // One undo history: the sheet's, not the field's own.
          if (historyKey(event, contexts.get(root)!.view, input)) return
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault()
            exit(root)
          }
        })
        writeHeldBackOnLeave(input)
        caption.append(input)
      }
      root.append(caption)
    }
    if (this.flags.readOnly) {
      root.addEventListener('click', () => {
        const t = current(root)
        if (t) this.config.onOpen?.(view, t.from)
      })
    } else {
      // The focus comes back into the sheet's editor somewhere else than this table (from a menu,
      // from the menu bar): the cell that was typed in is left. Not at once: the focus may move
      // while the sheet's editor is being updated (a note's card or a window of the sheet that is
      // drawn and takes the focus), and leaving the cell tells that editor, which it refuses then.
      const onFocus = (): void => queueMicrotask(() => leftFor(root, document.activeElement))
      view.dom.addEventListener('focusin', onFocus)
      watchers.set(root, () => view.dom.removeEventListener('focusin', onFocus))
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
    ctx.extras = this.extras
    const shape = shapeOf(this.table)
    if (dom.dataset['shape'] !== shape) {
      // Rows or columns came or went: the grid is drawn again, and the editing goes on in the
      // same cell (or the last one that is left).
      dom.dataset['shape'] = shape
      const active = ctx.active
      const old = dom.querySelector('table')!
      // The cell's editor goes with the old grid; the cell gets a new one below.
      closeEditor(ctx)
      old.replaceWith(buildTable(dom, this.table))
      ctx.active = null
      this.paint(dom)
      paintRange(dom, this.table)
      // The grid is also drawn again when a caption's first letter makes the table a numbered one:
      // the typing goes on in the caption then, and no cell takes the focus from it.
      if (active && inCaption(dom, document.activeElement))
        queueMicrotask(() => view.dispatch({ effects: setActiveTable.of(null) }))
      else if (active) {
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
    closeEditor(contexts.get(dom))
    contexts.delete(dom)
    watchers.get(dom)?.()
    watchers.delete(dom)
  }
}
