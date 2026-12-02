import { hasWords } from '@core/typst/captions'
import { syntaxTree } from '@codemirror/language'
import { Facet, StateEffect, StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { FigureRole } from '@core/typst/figureLayout'
import { rangeOver, scanTables, tableAt } from '@core/typst/tables'
import type { CellRange, Table } from '@core/typst/tables'
import { fullTree, sourceText } from './source'

export interface TableConfig {
  /** Numbered tables in the sheets before this one, so numbering runs on across the project. */
  offset: number
  /** The word before the number ("Tabelle", "Table"): the language of the text, not of the UI. */
  supplement: string
  /** The mark after the number of the caption: ":" in "Tabelle 1:". */
  separator: string
  labels: {
    aria: (supplement: string, number: number, caption: string) => string
    ariaPlain: string
    captionPlaceholder: string
    cell: (row: number, column: number) => string
    invalid: string
    /** The name of each role: where a table stands on the page. */
    roleName: (role: FigureRole | null) => string
  }
  /** Opens a table. Without it a table is edited in place; the continuous view opens the sheet. */
  onOpen?: (view: EditorView, from: number) => void
  /**
   * Mounts the small editor of the cell that is being typed in, in `host`. Without it the cells
   * of a table cannot be typed in.
   */
  mountEditor?: (
    host: HTMLElement,
    view: EditorView,
    options: CellEditorOptions,
  ) => CellEditorHandle
}

/** What the editor of a cell is given. */
export interface CellEditorOptions {
  /** The cell's text. */
  text: string
  /** The name of the cell, for screen readers. */
  label: string
  /** Where the cell's text starts in the sheet now; null while the cell is not in the text. */
  at: () => number | null
  /** The text of the cell after something was typed. */
  onInput: (text: string) => void
}

/**
 * The small editor of a cell: an editor of its own with the look and the tools of the text, which
 * holds the cell's text and nothing else.
 */
export interface CellEditorHandle {
  view: EditorView
  text: () => string
  /** What is chosen, as places of the cell's text. */
  selection: () => { from: number; to: number }
  select: (from: number, to: number) => void
  focus: () => void
  /** The sheet has another text for the cell (undo, a tool): the editor shows it. */
  setText: (text: string) => void
  destroy: () => void
}

const DEFAULT_CONFIG: TableConfig = {
  offset: 0,
  supplement: 'Tabelle',
  separator: ':',
  labels: {
    aria: (supplement, number, caption) => `${supplement} ${number}: ${caption}`,
    ariaPlain: 'Table',
    captionPlaceholder: '',
    cell: (row, column) => `${row},${column}`,
    invalid: '',
    roleName: (role) => role ?? '',
  },
}

export const tableConfig = Facet.define<Partial<TableConfig>, TableConfig>({
  combine: (values) => Object.assign({}, DEFAULT_CONFIG, ...values) as TableConfig,
})

/** A table of the sheet, with the number it shows (only a table in a figure is numbered). */
export interface TableView extends Table {
  number: number | null
}

function compute(state: EditorState): readonly TableView[] {
  const tree = fullTree(state)
  const { offset } = state.facet(tableConfig)
  let count = offset
  return scanTables(tree, sourceText(state)).map((table) => ({
    ...table,
    number: table.kind === 'figure' && hasWords(table.caption?.text) ? ++count : null,
  }))
}

/** The tables of the document, rebuilt when the text, the syntax, or the numbering changes. */
export const tableField = StateField.define<readonly TableView[]>({
  create: (state) => compute(state),
  update(value, tr) {
    const changed =
      tr.docChanged ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
      tr.state.facet(tableConfig) !== tr.startState.facet(tableConfig)
    return changed ? compute(tr.state) : value
  },
})

/**
 * The cell being edited: which table (where it starts), and the row and column in it. With `to`
 * several cells are chosen: the rectangle from the cell to that one.
 */
export interface ActiveTable {
  from: number
  row: number
  column: number
  to: { row: number; column: number } | null
}

export const setActiveTable = StateEffect.define<ActiveTable | null>()

/** Where the editing is, for the toolbar above the table. Mapped through every change. */
export const activeTableField = StateField.define<ActiveTable | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setActiveTable)) return effect.value
    // A change of the text leaves the one cell chosen: the rectangle was of the table before it.
    return value === null || !tr.docChanged
      ? value
      : { ...value, from: tr.changes.mapPos(value.from, -1), to: null }
  },
})

export function activeTable(state: EditorState): TableView | undefined {
  const active = state.field(activeTableField)
  return active === null ? undefined : state.field(tableField).find((t) => t.from === active.from)
}

/** The cells that are chosen in the table being edited, when they are more than the one cell. */
export function activeRange(state: EditorState): CellRange | null {
  const active = state.field(activeTableField)
  const table = activeTable(state)
  return table && active?.to ? rangeOver(table.model, active, active.to) : null
}

/**
 * A stretch of the sheet that is marked in a table's cell: a word the spelling and grammar check
 * found, or the one the list of issues has open. `kind` is the classes the editor gives the same
 * mark in the text. A table is a widget over its source, so the marks the editor draws on text do
 * not show in it: the table draws them itself from this list.
 */
export interface CellMark {
  from: number
  to: number
  kind: string
  /** What is wrong, as a tooltip. */
  title: string
}

export const setCellMarks = StateEffect.define<readonly CellMark[]>()

/**
 * The card a marked word in a cell shows while the pointer rests on it: what the mark at this
 * place of the sheet is about, with buttons. Null for nothing to show. Without it the word has
 * its mark's `title` as a plain tooltip.
 */
export const cellMarkCard = Facet.define<
  (view: EditorView, pos: number) => HTMLElement | null,
  ((view: EditorView, pos: number) => HTMLElement | null) | undefined
>({ combine: (values) => values[0] })

/** The marks of the sheet, moved along with every change of the text. */
export const cellMarksField = StateField.define<readonly CellMark[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setCellMarks)) return effect.value
    if (!tr.docChanged || value.length === 0) return value
    return value
      .map((mark) => ({
        ...mark,
        from: tr.changes.mapPos(mark.from, 1),
        to: tr.changes.mapPos(mark.to, -1),
      }))
      .filter((mark) => mark.to > mark.from)
  },
})

/** The marks that lie in a stretch of the sheet. */
export function cellMarksIn(state: EditorState, from: number, to: number): readonly CellMark[] {
  return (state.field(cellMarksField, false) ?? []).filter((m) => m.from < to && m.to > from)
}

/** The table at a position of the document. */
export function tableAtPos(state: EditorState, pos: number): TableView | null {
  return tableAt(state.field(tableField), pos) as TableView | null
}
