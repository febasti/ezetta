import { Facet } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { showTooltip } from '@codemirror/view'
import type { EditorView, TooltipView } from '@codemirror/view'
import {
  MAX_COLUMNS,
  columnWidth,
  deleteColumns,
  deleteRows,
  extentOf,
  insertColumn,
  insertRow,
  insertSubhead,
  mergeCells,
  removeSubhead,
  rowKind,
  setAlign,
  setColumnShare,
  setFooter,
  setFooterRows,
  setHeader,
  setHeaderRows,
  splitCell,
  subheadAt,
} from '@core/typst/tables'
import type { Align, CellRange, TableModel } from '@core/typst/tables'
import { BLOCK_ROLES } from '@core/typst/figureLayout'
import { icon } from '../../editor/icons'
import { centered } from '../../editor/popover'
import { roleButton, showRole } from '../../editor/roleButton'
import type { IconName } from '../../editor/icons'
import { applyModel, focusTableCell, placeTable } from '../../editor/tableWidget'
import {
  activeRange,
  activeTable,
  activeTableField,
  setActiveTable,
  tableField,
} from '../../editor/tableState'
import { openRoleMenu, roleLabels } from './roleMenu'

/** Labels of the toolbar above a table, supplied by the editor (it has the i18n layer). */
export interface TableToolbarLabels {
  toolbar: string
  rowAbove: string
  rowBelow: string
  columnLeft: string
  columnRight: string
  deleteRow: string
  deleteColumn: string
  /** The same for the rows and the columns of several chosen cells. */
  deleteRows: (count: number) => string
  deleteColumns: (count: number) => string
  /** The column takes the room the others leave, so the table is as wide as the text. */
  stretch: string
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
 * subheading, a caption, where the table stands on the page, and removing the table, as icons with the names as tooltips. While the
 * header or the footer is on, a small field beside its button says how many rows it has. With
 * several cells chosen, the buttons are for all of them: their rows and columns are deleted and
 * aligned together, and a new row or column goes beside the whole of them. Each change rewrites
 * the table in the sheet as one transaction, so undo takes it back.
 */
function createToolbar(view: EditorView): TooltipView {
  const labels = view.state.facet(tableLabelsFacet)!
  const dom = document.createElement('div')
  dom.className = 'cm-table-toolbar k-popover k-bar k-bar-flat'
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

  /**
   * The rows and columns a button is for: those of the chosen cells, or of the cell being edited
   * with all a merged cell covers. Deleting and aligning take the one row and column of a single
   * cell (`chosen` is null then), so that a merged cell does not take more with it than was meant.
   */
  const reach = (model: TableModel, row: number, column: number): CellRange => {
    const { rowspan, colspan } = extentOf(model, row, column)
    return activeRange(view.state) ?? { row, column, rows: rowspan, columns: colspan }
  }
  const chosen = (): CellRange | null => activeRange(view.state)
  /** The part of the table a new row at `index` is one of: it has rows of the part on both sides. */
  const partAt = (model: TableModel, index: number): 'header' | 'body' | 'footer' =>
    index < model.headerRows
      ? 'header'
      : index > model.rows.length - model.footerRows
        ? 'footer'
        : 'body'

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
      run((model, row, column) => {
        const range = chosen()
        const from = range?.column ?? column
        const count = range?.columns ?? 1
        // One of the three is chosen, as with radio buttons: the chosen one stays.
        const all = model.align?.slice(from, from + count).every((a) => a === align)
        return all ? null : { model: setAlign(model, from, align, count), row, column }
      }),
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
    run((model, row, column) => {
      if (rowKind(model, row) === 'subhead')
        return { model: removeSubhead(model, row), row, column }
      const top = reach(model, row, column).row
      return { model: insertSubhead(model, top), row: subheadAt(model, top), column: 0 }
    }),
  )
  // A stretched column shares the room the other columns leave; the table is then as wide as the
  // text. Off, the column is as wide as its content again.
  const stretched = (model: TableModel, from: number, count: number): boolean =>
    Array.from({ length: count }, (_, i) => columnWidth(model, from + i)).every(
      (width) => width.kind === 'share',
    )
  const stretch = button('arrow-bar-both', labels.stretch, () =>
    run((model, row, column) => {
      const range = chosen()
      const from = range?.column ?? column
      const count = range?.columns ?? 1
      return {
        model: setColumnShare(model, from, !stretched(model, from, count), count),
        row,
        column,
      }
    }),
  )
  const rowRemove = button(
    'row-remove',
    labels.deleteRow,
    () =>
      run((model, row, column) => {
        const range = chosen()
        const from = range?.row ?? row
        const next = deleteRows(model, from, range?.rows ?? 1)
        return next ? { model: next, row: Math.min(from, next.rows.length - 1), column } : null
      }),
    'danger',
  )
  const columnRemove = button(
    'column-remove',
    labels.deleteColumn,
    () =>
      run((model, row, column) => {
        const range = chosen()
        const from = range?.column ?? column
        const next = deleteColumns(model, from, range?.columns ?? 1)
        return next
          ? { model: next, row, column: Math.min(from, (next.rows[0]?.length ?? 1) - 1) }
          : null
      }),
    'danger',
  )
  const columnLeft = button('column-insert-left', labels.columnLeft, () =>
    run((model, row, column) => {
      const at = reach(model, row, column).column
      return { model: insertColumn(model, at), row, column: at }
    }),
  )
  const columnRight = button('column-insert-right', labels.columnRight, () =>
    run((model, row, column) => {
      const range = reach(model, row, column)
      const at = range.column + range.columns
      return { model: insertColumn(model, at), row, column: at }
    }),
  )
  const caption = button('text-caption', labels.caption, () =>
    run((model, row, column) => ({ model: { ...model, kind: 'figure' }, row, column })),
  )
  // Where the table stands on the page: the role's name, which opens a menu of the two roles a
  // table takes, with its own marked. Only a table in a figure has one; the cell that is being
  // typed in stays the edited one.
  const place = roleButton('cm-table-place')
  place.addEventListener('mousedown', (event) => event.preventDefault())
  place.addEventListener('click', () => {
    const table = activeTable(view.state)
    const at = view.state.field(activeTableField)
    if (!table || !at) return
    openRoleMenu(
      place,
      table.layout?.role ?? null,
      (role) => {
        placeTable(view, table.from, role)
        focusTableCell(view, table.from, at.row, at.column, 'keep')
      },
      BLOCK_ROLES,
    )
  })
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
        run((model, row, column) => {
          const at = reach(model, row, column).row
          return { model: insertRow(model, at, partAt(model, at)), row: at, column }
        }),
      ),
      button('row-insert-bottom', labels.rowBelow, () =>
        run((model, row, column) => {
          const range = reach(model, row, column)
          const at = range.row + range.rows
          return { model: insertRow(model, at, partAt(model, at)), row: at, column }
        }),
      ),
      rowRemove,
    ),
    group(columnLeft, columnRight, stretch, columnRemove),
    alignGroup([...aligns.values()]),
    group(merge, split),
    group(header, headerRows.dom, footer, footerRows.dom, subhead),
    group(caption, place, remove),
  )

  const sync = (): void => {
    const table = activeTable(view.state)
    const at = view.state.field(activeTableField)
    if (!table || !at) return
    const range = activeRange(view.state)
    // The alignment that every chosen column has is the one that shows as chosen.
    const columns = (table.model.align ?? []).slice(
      range?.column ?? at.column,
      (range?.column ?? at.column) + (range?.columns ?? 1),
    )
    for (const [name, b] of aligns)
      b.setAttribute('aria-checked', String(columns.length > 0 && columns.every((a) => a === name)))
    // Deleting says how much goes when it is more than one, and is off for the whole table: that
    // is what "Tabelle entfernen" is for.
    const name = (b: HTMLButtonElement, text: string): void => {
      b.title = text
      b.setAttribute('aria-label', text)
    }
    const rowCount = range?.rows ?? 1
    const columnCount = range?.columns ?? 1
    name(rowRemove, rowCount > 1 ? labels.deleteRows(rowCount) : labels.deleteRow)
    name(columnRemove, columnCount > 1 ? labels.deleteColumns(columnCount) : labels.deleteColumn)
    stretch.setAttribute(
      'aria-pressed',
      String(stretched(table.model, range?.column ?? at.column, columnCount)),
    )
    rowRemove.disabled = rowCount >= table.model.rows.length
    columnRemove.disabled = columnCount >= (table.model.rows[0]?.length ?? 1)
    // A table with more columns than this would not be read as a table again.
    const full = (table.model.rows[0]?.length ?? 1) >= MAX_COLUMNS
    columnLeft.disabled = full
    columnRight.disabled = full
    header.setAttribute('aria-pressed', String(table.model.headerRows > 0))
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
    place.hidden = table.kind !== 'figure'
    place.dataset['role'] = table.layout?.role ?? 'standard'
    const { role, roleName } = roleLabels()
    showRole(place, role, roleName(table.layout?.role ?? null))
  }
  sync()
  // Tables are centered in the text, and so is their toolbar over them.
  return overTable(view, centered(view, { dom, update: sync }, 'text'))
}

/** Between the toolbar and the table, in pixels; twice that to the top of the view. */
const GAP = 4

/**
 * Puts the toolbar into the space over the table, not over the line before it. Where the top of a
 * long table is out of view, the toolbar stays at the top of the view while the table is in sight,
 * and goes under the table or to the end of the view where it would hide the cell being typed in.
 */
function overTable(view: EditorView, tooltip: TooltipView): TooltipView {
  const middle = tooltip.getCoords!
  // No wider than the pane the text is in (two sheets side by side): its tools then take two lines.
  const fit = (): void => {
    tooltip.dom.style.maxWidth = `${Math.min(720, view.scrollDOM.clientWidth - 2 * GAP)}px`
  }
  fit()
  const update = tooltip.update?.bind(tooltip)
  tooltip.update = (change) => {
    if (change.geometryChanged) fit()
    update?.(change)
  }
  tooltip.getCoords = (pos) => {
    const at = middle(pos)
    const editing = view.contentDOM.querySelector('.cm-table-block .editing')
    const table = editing?.closest('.cm-table')?.getBoundingClientRect()
    if (!editing || !table) return at
    const cell = editing.getBoundingClientRect()
    const { top, bottom } = view.scrollDOM.getBoundingClientRect()
    const height = tooltip.dom.getBoundingClientRect().height
    const lowest = top + height + 2 * GAP
    const over = Math.max(table.top - GAP, Math.min(lowest, table.bottom))
    const hides = cell.top < over && cell.bottom > over - height
    const y = hides ? Math.min(table.bottom + height + GAP, bottom - GAP) : over
    return { left: at.left, right: at.right, top: y, bottom: y }
  }
  return tooltip
}

/** The toolbar, shown while a cell of a table is being edited. */
export const tableToolbar: Extension = [
  activeTableField,
  showTooltip.compute([activeTableField, tableField], (state) => {
    const table = activeTable(state)
    return table ? { pos: table.from, above: true, arrow: false, create: createToolbar } : null
  }),
]
