import { Facet } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { showTooltip } from '@codemirror/view'
import type { EditorView, TooltipView } from '@codemirror/view'
import {
  deleteColumn,
  deleteRow,
  extentOf,
  insertColumn,
  insertRow,
  insertSubhead,
  mergeCells,
  removeSubhead,
  rowKind,
  setAlign,
  setFooter,
  setFooterRows,
  setHeader,
  setHeaderRows,
  splitCell,
  subheadAt,
} from '@core/typst/tables'
import type { Align, TableModel } from '@core/typst/tables'
import { icon } from '../../editor/icons'
import { centered } from '../../editor/popover'
import type { IconName } from '../../editor/icons'
import { applyModel, focusTableCell } from '../../editor/tableWidget'
import {
  activeRange,
  activeTable,
  activeTableField,
  setActiveTable,
  tableField,
} from '../../editor/tableState'

/** Labels of the toolbar above a table, supplied by the editor (it has the i18n layer). */
export interface TableToolbarLabels {
  toolbar: string
  rowAbove: string
  rowBelow: string
  columnLeft: string
  columnRight: string
  deleteRow: string
  deleteColumn: string
  /** The name of the group of the three alignments. */
  align: string
  alignLeft: string
  alignCenter: string
  alignRight: string
  header: string
  /** The header's counterpart: the last row closes the table. */
  footer: string
  /** A row that names the rows after it. */
  subhead: string
  /** The fields beside the two buttons while they are on: how many rows the part has. */
  headerRows: string
  footerRows: string
  /** Makes the chosen cells one cell, and a merged cell single cells again. */
  merge: string
  split: string
  caption: string
  remove: string
}

export const tableLabelsFacet = Facet.define<TableToolbarLabels, TableToolbarLabels | undefined>({
  combine: (values) => values[0],
})

/** An icon button: the label is its tooltip and its name for screen readers. */
function button(
  name: IconName,
  text: string,
  onclick: () => void,
  className = '',
): HTMLButtonElement {
  const node = document.createElement('button')
  node.type = 'button'
  node.className = `k-icon-button ${className}`.trim()
  node.append(icon(name, 16))
  node.title = text
  node.setAttribute('aria-label', text)
  // The focus stays in the cell that is being edited.
  node.addEventListener('mousedown', (event) => event.preventDefault())
  node.addEventListener('click', onclick)
  return node
}

/** A field for a count, with what it shows now and the most it takes. */
interface CountField {
  dom: HTMLElement
  input: HTMLInputElement
  show: (value: number, max: number) => void
}

/**
 * A small field for a count from 1 up, the kit's NumberField as plain DOM (`k-number`). A number
 * that is typed counts at once, so nothing waits for the focus to leave; the arrow keys and the
 * two small buttons change it by one.
 */
function countField(text: string, onchange: (value: number, from: 'keys' | 'button') => void) {
  const dom = document.createElement('span')
  dom.className = 'k-number k-number-sm'
  dom.title = text
  const input = document.createElement('input')
  input.type = 'text'
  input.inputMode = 'numeric'
  input.setAttribute('aria-label', text)
  const steppers = document.createElement('span')
  steppers.className = 'k-number-steppers'
  let value = 1
  let max = 1
  const keep = (n: number): number => Math.max(1, Math.min(n, max))
  const stepper = (name: 'chevron-up' | 'chevron-down', label: string, by: 1 | -1) => {
    const node = document.createElement('button')
    node.type = 'button'
    node.tabIndex = -1
    node.setAttribute('aria-label', label)
    node.append(icon(name, 12))
    node.addEventListener('mousedown', (event) => event.preventDefault())
    node.addEventListener('click', () => onchange(keep(value + by), 'button'))
    return node
  }
  const up = stepper('chevron-up', '+', 1)
  const down = stepper('chevron-down', '−', -1)
  steppers.append(up, down)
  dom.append(input, steppers)
  input.addEventListener('focus', () => input.select())
  input.addEventListener('input', () => {
    const text = input.value.trim()
    if (/^\d+$/.test(text) && Number(text) >= 1) onchange(keep(Number(text)), 'keys')
  })
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    onchange(keep(value + (event.key === 'ArrowUp' ? 1 : -1)), 'keys')
    input.select()
  })
  // What was typed and did not count (nothing, a word) gives way to the number that holds.
  input.addEventListener('blur', () => (input.value = String(value)))
  const field: CountField = {
    dom,
    input,
    show(now, most) {
      value = now
      max = most
      up.disabled = now >= most
      down.disabled = now <= 1
      // While a number is being typed the field is the writer's, unless it holds another number
      // than the table (one too large, which was brought into the range).
      const typing = document.activeElement === input
      if (!typing || (input.value.trim() !== '' && Number(input.value) !== now))
        input.value = String(now)
    },
  }
  return field
}

/**
 * The toolbar above a table while one of its cells is being edited: rows, columns, alignment of the
 * column, merging the chosen cells and splitting a merged one, the header row, the footer row, a
 * subheading, a caption, and removing the table, as icons with the names as tooltips. While the
 * header or the footer is on, a small field beside its button says how many rows it has. Each
 * change rewrites the table in the sheet as one transaction, so undo takes it back.
 */
function createToolbar(view: EditorView): TooltipView {
  const labels = view.state.facet(tableLabelsFacet)!
  const dom = document.createElement('div')
  dom.className = 'cm-table-toolbar k-popover k-bar'
  dom.setAttribute('role', 'toolbar')
  dom.setAttribute('aria-label', labels.toolbar)
  // A press anywhere on the toolbar, also on a button that is off, leaves the focus in the cell;
  // only a field of the toolbar takes it.
  dom.addEventListener('mousedown', (event) => {
    if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
  })
  // Return and Escape in a field of the toolbar give the focus back to the cell.
  dom.addEventListener('keydown', (event) => {
    const at = view.state.field(activeTableField)
    if (!(event.target instanceof HTMLInputElement) || !at) return
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    event.preventDefault()
    focusTableCell(view, at.from, at.row, at.column)
  })

  const run = (
    change: (
      model: NonNullable<ReturnType<typeof activeTable>>['model'],
      row: number,
      column: number,
    ) => {
      model: NonNullable<ReturnType<typeof activeTable>>['model']
      row: number
      column: number
    } | null,
  ): void => {
    const table = activeTable(view.state)
    const at = view.state.field(activeTableField)
    if (!table || !at) return
    const result = change(table.model, at.row, at.column)
    if (result) applyModel(view, table, result.model, { row: result.row, column: result.column })
  }

  const group = (...items: HTMLElement[]): HTMLElement => {
    const box = document.createElement('div')
    box.className = 'k-bar-group'
    box.append(...items)
    return box
  }
  const alignGroup = (items: HTMLElement[]): HTMLElement => {
    const box = group(...items)
    box.setAttribute('role', 'radiogroup')
    box.setAttribute('aria-label', labels.align)
    return box
  }

  const aligns = new Map<Align, HTMLButtonElement>()
  for (const [align, text] of [
    ['left', labels.alignLeft],
    ['center', labels.alignCenter],
    ['right', labels.alignRight],
  ] as const) {
    const b = button(`align-${align}`, text, () =>
      run((model, row, column) =>
        // One of the three is chosen, as with radio buttons: the chosen one stays.
        model.align?.[column] === align
          ? null
          : { model: setAlign(model, column, align), row, column },
      ),
    )
    b.setAttribute('role', 'radio')
    aligns.set(align, b)
  }
  const header = button('table-row', labels.header, () =>
    run((model, row, column) => ({ model: setHeader(model, model.headerRows === 0), row, column })),
  )
  const merge = button('arrows-join-2', labels.merge, () => {
    const range = activeRange(view.state)
    if (!range) return
    run((model) => {
      const next = mergeCells(model, range)
      return next ? { model: next, row: range.row, column: range.column } : null
    })
  })
  const split = button('arrows-split-2', labels.split, () =>
    run((model, row, column) => {
      const next = splitCell(model, row, column)
      return next ? { model: next, row, column } : null
    }),
  )
  const footer = button('layout-bottombar', labels.footer, () =>
    run((model, row, column) => ({ model: setFooter(model, model.footerRows === 0), row, column })),
  )
  // How many rows the header and the footer have. A change from the keys leaves the focus in the
  // field (the table takes it back when it is drawn again), so the next key counts there too.
  const count = (
    text: string,
    set: (model: TableModel, rows: number) => TableModel,
  ): CountField => {
    const field = countField(text, (rows, from) => {
      run((model, row, column) => ({ model: set(model, rows), row, column }))
      if (from === 'keys') field.input.focus()
    })
    return field
  }
  const headerRows = count(labels.headerRows, setHeaderRows)
  const footerRows = count(labels.footerRows, setFooterRows)
  // In a row of the text: a new subheading above it, ready to be typed in. In a subheading: it is
  // a row of the text again.
  const subhead = button('heading', labels.subhead, () =>
    run((model, row, column) =>
      rowKind(model, row) === 'subhead'
        ? { model: removeSubhead(model, row), row, column }
        : { model: insertSubhead(model, row), row: subheadAt(model, row), column: 0 },
    ),
  )
  const caption = button('text-caption', labels.caption, () =>
    run((model, row, column) => ({ model: { ...model, kind: 'figure' }, row, column })),
  )
  const remove = button(
    'trash',
    labels.remove,
    () => {
      const table = activeTable(view.state)
      if (!table) return
      view.dispatch({
        changes: { from: table.from, to: table.end, insert: '' },
        effects: setActiveTable.of(null),
        userEvent: 'delete',
      })
      view.focus()
    },
    'danger',
  )

  dom.append(
    group(
      // A row beside a header row that has header rows on both sides of it is a header row too,
      // and so with the footer: above a header row and below a footer row the part grows.
      button('row-insert-top', labels.rowAbove, () =>
        run((model, row, column) => ({
          model: insertRow(
            model,
            row,
            row < model.headerRows
              ? 'header'
              : row > model.rows.length - model.footerRows
                ? 'footer'
                : 'body',
          ),
          row,
          column,
        })),
      ),
      button('row-insert-bottom', labels.rowBelow, () =>
        run((model, row, column) => {
          const at = row + extentOf(model, row, column).rowspan
          const part =
            at < model.headerRows
              ? 'header'
              : at > model.rows.length - model.footerRows
                ? 'footer'
                : 'body'
          return { model: insertRow(model, at, part), row: at, column }
        }),
      ),
      button(
        'row-remove',
        labels.deleteRow,
        () =>
          run((model, row, column) => {
            const next = deleteRow(model, row)
            return next ? { model: next, row: Math.min(row, next.rows.length - 1), column } : null
          }),
        'danger',
      ),
    ),
    group(
      button('column-insert-left', labels.columnLeft, () =>
        run((model, row, column) => ({ model: insertColumn(model, column), row, column })),
      ),
      button('column-insert-right', labels.columnRight, () =>
        run((model, row, column) => ({
          model: insertColumn(model, column + 1),
          row,
          column: column + 1,
        })),
      ),
      button(
        'column-remove',
        labels.deleteColumn,
        () =>
          run((model, row, column) => {
            const next = deleteColumn(model, column)
            return next
              ? { model: next, row, column: Math.min(column, (next.rows[0]?.length ?? 1) - 1) }
              : null
          }),
        'danger',
      ),
    ),
    alignGroup([...aligns.values()]),
    group(merge, split),
    group(header, headerRows.dom, footer, footerRows.dom, subhead),
    group(caption, remove),
  )

  const sync = (): void => {
    const table = activeTable(view.state)
    const at = view.state.field(activeTableField)
    if (!table || !at) return
    const align = table.model.align?.[at.column] ?? 'auto'
    for (const [name, b] of aligns) b.setAttribute('aria-checked', String(align === name))
    header.setAttribute('aria-pressed', String(table.model.headerRows > 0))
    const range = activeRange(view.state)
    const span = extentOf(table.model, at.row, at.column)
    merge.disabled = !range || mergeCells(table.model, range) === null
    split.disabled = span.rowspan === 1 && span.colspan === 1
    const kind = rowKind(table.model, at.row)
    // The footer is the last row: a table needs a row besides it and the header.
    footer.setAttribute('aria-pressed', String(table.model.footerRows > 0))
    // The fields are there while their part is: a part can have every row the other leaves it.
    const { headerRows: head, footerRows: foot, rows } = table.model
    headerRows.dom.hidden = head === 0
    footerRows.dom.hidden = foot === 0
    headerRows.show(Math.max(1, head), Math.max(1, rows.length - foot))
    footerRows.show(Math.max(1, foot), Math.max(1, rows.length - head))
    footer.disabled =
      table.model.footerRows === 0 && table.model.rows.length - table.model.headerRows < 2
    // A subheading stands among the rows of the text.
    subhead.setAttribute('aria-pressed', String(kind === 'subhead'))
    subhead.disabled = kind === 'header' || kind === 'footer'
    caption.hidden = table.kind === 'figure'
  }
  sync()
  // Tables are centered in the text, and so is their toolbar above them.
  return centered(view, { dom, update: sync }, 'text')
}

/** The toolbar, shown while a cell of a table is being edited. */
export const tableToolbar: Extension = [
  activeTableField,
  showTooltip.compute([activeTableField, tableField], (state) => {
    const table = activeTable(state)
    return table ? { pos: table.from, above: true, arrow: false, create: createToolbar } : null
  }),
]
