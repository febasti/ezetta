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
import { applyModel, editedCell, focusTableCell, placeTable } from '../../editor/tableWidget'
import {
  activeRange,
  activeTable,
  activeTableField,
  setActiveTable,
  tableField,
} from '../../editor/tableState'
import { openDropdown } from '../../lib/menu.svelte'
import type { MenuItem } from '../../lib/menu.svelte'
import { openRoleMenu, roleLabels } from './roleMenu'

/** What a button with a word says, and its whole name: its tooltip and its name for screen readers. */
export interface ButtonText {
  word: string
  name: string
}

/** Labels of the toolbar above a table, supplied by the editor (it has the i18n layer). */
export interface TableToolbarLabels {
  toolbar: string
  /** The two menus, by how many rows or columns are chosen: "Zeile", "2 Zeilen". */
  rows: (count: number) => string
  columns: (count: number) => string
  rowAbove: string
  rowBelow: string
  columnLeft: string
  columnRight: string
  deleteRows: (count: number) => string
  deleteColumns: (count: number) => string
  /** The column takes the room the others leave, so the table is as wide as the text. */
  stretch: (count: number) => string
  /** The other way: as wide as its content again. */
  fit: string
  /** The name of the group of the three alignments. */
  align: string
  alignLeft: string
  alignCenter: string
  alignRight: string
  /** A part of the table and what is done with cells: the word on the button and its full name. */
  header: ButtonText
  /** The header's counterpart: the last row closes the table. */
  footer: ButtonText
  /** Puts in a row that names the rows after it, and makes such a row one of the text again. */
  subhead: string
  plainRow: string
  /** The fields beside the two buttons while they are on: how many rows the part has. */
  headerRows: string
  footerRows: string
  /** Makes the chosen cells one cell, and a merged cell single cells again. */
  merge: ButtonText
  split: ButtonText
  caption: ButtonText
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

/** A button with a word. */
function wordButton(text: ButtonText, onclick: () => void): HTMLButtonElement {
  const node = document.createElement('button')
  node.type = 'button'
  node.className = 'k-button k-button-plain'
  node.textContent = text.word
  node.title = text.name
  node.setAttribute('aria-label', text.name)
  node.addEventListener('mousedown', (event) => event.preventDefault())
  node.addEventListener('click', onclick)
  return node
}

/** A button with a word that opens a menu under it. */
function menuButton(
  view: EditorView,
  items: () => MenuItem[],
): { dom: HTMLButtonElement; show: (word: string) => void } {
  const dom = document.createElement('button')
  dom.type = 'button'
  dom.className = 'k-button k-button-plain cm-table-menu'
  dom.setAttribute('aria-haspopup', 'menu')
  const name = document.createElement('span')
  dom.append(name, icon('chevron-down', 12))
  dom.addEventListener('mousedown', (event) => event.preventDefault())
  // What the menu offers is read once: the table does not change while it is open.
  dom.addEventListener('click', () => openDropdown(dom, items()))
  // A menu that closes gives the focus back to its button, and the button to the cell, which keeps
  // its caret and the cells chosen with it.
  dom.addEventListener('focus', (event) => {
    const from = event.relatedTarget
    if (from instanceof Element && from.closest('[role="menu"]')) editedCell(view)?.editor.focus()
  })
  return {
    dom,
    show(word) {
      if (name.textContent !== word) name.textContent = word
      // A menu is called what its button is called.
      dom.setAttribute('aria-label', word)
    },
  }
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
 * The toolbar above a table while one of its cells is being edited. What is done with rows and with
 * columns stands in two menus; the header, the footer, merging and splitting are words, since no
 * symbol for them is known; the alignments and the bin are symbols. Merging and splitting are there
 * only while they can be done. While the header or the footer is on, a small field beside its button
 * says how many rows it has. With several cells chosen, all of it is for all of them: their rows and
 * columns are deleted and aligned together, and a new row or column goes beside the whole of them.
 * Each change rewrites the table in the sheet as one transaction, so undo takes it back.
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
  const header = wordButton(labels.header, () =>
    run((model, row, column) => ({ model: setHeader(model, model.headerRows === 0), row, column })),
  )
  const merge = wordButton(labels.merge, () => {
    const range = activeRange(view.state)
    if (!range) return
    run((model) => {
      const next = mergeCells(model, range)
      return next ? { model: next, row: range.row, column: range.column } : null
    })
  })
  const split = wordButton(labels.split, () =>
    run((model, row, column) => {
      const next = splitCell(model, row, column)
      return next ? { model: next, row, column } : null
    }),
  )
  const footer = wordButton(labels.footer, () =>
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
  // A stretched column shares the room the other columns leave; the table is then as wide as the
  // text. Otherwise the column is as wide as its content.
  const stretched = (model: TableModel, from: number, count: number): boolean =>
    Array.from({ length: count }, (_, i) => columnWidth(model, from + i)).every(
      (width) => width.kind === 'share',
    )

  const rowItems = (): MenuItem[] => {
    const table = activeTable(view.state)
    const at = view.state.field(activeTableField)
    if (!table || !at) return []
    const count = chosen()?.rows ?? 1
    const kind = rowKind(table.model, at.row)
    // A row beside a header row that has header rows on both sides of it is a header row too, and
    // so with the footer: above a header row and below a footer row the part grows.
    return [
      {
        label: labels.rowAbove,
        onselect: () =>
          run((model, row, column) => {
            const at = reach(model, row, column).row
            return { model: insertRow(model, at, partAt(model, at)), row: at, column }
          }),
      },
      {
        label: labels.rowBelow,
        onselect: () =>
          run((model, row, column) => {
            const range = reach(model, row, column)
            const at = range.row + range.rows
            return { model: insertRow(model, at, partAt(model, at)), row: at, column }
          }),
      },
      // In a row of the text: a new subheading above it, ready to be typed in. In a subheading: it
      // is a row of the text again.
      kind === 'subhead'
        ? {
            label: labels.plainRow,
            onselect: () =>
              run((model, row, column) => ({ model: removeSubhead(model, row), row, column })),
          }
        : {
            label: labels.subhead,
            // A subheading stands among the rows of the text.
            disabled: kind === 'header' || kind === 'footer',
            onselect: () =>
              run((model, row, column) => {
                const top = reach(model, row, column).row
                return { model: insertSubhead(model, top), row: subheadAt(model, top), column: 0 }
              }),
          },
      { separator: true },
      {
        // Deleting says how much goes when it is more than one, and is off for the whole table:
        // that is what "Tabelle entfernen" is for.
        label: labels.deleteRows(count),
        danger: true,
        disabled: count >= table.model.rows.length,
        onselect: () =>
          run((model, row, column) => {
            const range = chosen()
            const from = range?.row ?? row
            const next = deleteRows(model, from, range?.rows ?? 1)
            return next ? { model: next, row: Math.min(from, next.rows.length - 1), column } : null
          }),
      },
    ]
  }

  const columnItems = (): MenuItem[] => {
    const table = activeTable(view.state)
    const at = view.state.field(activeTableField)
    if (!table || !at) return []
    const range = chosen()
    const from = range?.column ?? at.column
    const count = range?.columns ?? 1
    const all = table.model.rows[0]?.length ?? 1
    // A table with more columns than this would not be read as a table again.
    const full = all >= MAX_COLUMNS
    const wide = stretched(table.model, from, count)
    return [
      {
        label: labels.columnLeft,
        disabled: full,
        onselect: () =>
          run((model, row, column) => {
            const at = reach(model, row, column).column
            return { model: insertColumn(model, at), row, column: at }
          }),
      },
      {
        label: labels.columnRight,
        disabled: full,
        onselect: () =>
          run((model, row, column) => {
            const range = reach(model, row, column)
            const at = range.column + range.columns
            return { model: insertColumn(model, at), row, column: at }
          }),
      },
      { separator: true },
      {
        label: wide ? labels.fit : labels.stretch(count),
        onselect: () =>
          run((model, row, column) => ({
            model: setColumnShare(model, from, !wide, count),
            row,
            column,
          })),
      },
      { separator: true },
      {
        label: labels.deleteColumns(count),
        danger: true,
        disabled: count >= all,
        onselect: () =>
          run((model, row) => {
            const next = deleteColumns(model, from, count)
            return next
              ? { model: next, row, column: Math.min(from, (next.rows[0]?.length ?? 1) - 1) }
              : null
          }),
      },
    ]
  }
  const rowMenu = menuButton(view, rowItems)
  const columnMenu = menuButton(view, columnItems)
  const caption = wordButton(labels.caption, () =>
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

  const cells = group(merge, split)
  dom.append(
    group(rowMenu.dom, columnMenu.dom),
    alignGroup([...aligns.values()]),
    cells,
    group(header, headerRows.dom, footer, footerRows.dom),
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
    rowMenu.show(labels.rows(range?.rows ?? 1))
    columnMenu.show(labels.columns(range?.columns ?? 1))
    header.setAttribute('aria-pressed', String(table.model.headerRows > 0))
    const span = extentOf(table.model, at.row, at.column)
    merge.hidden = !range || mergeCells(table.model, range) === null
    split.hidden = span.rowspan === 1 && span.colspan === 1
    cells.hidden = merge.hidden && split.hidden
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
