import { Prec, StateField } from '@codemirror/state'
import type { EditorState, Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { parseTypst } from '@core/typst/parser'
import { scanCrossRefs } from '@core/typst/targets'
import { footnoteField, openNote } from '../../editor/footnoteState'
import { chipText, refConfig, refField, resolve } from '../../editor/refState'
import type { EditedCell } from '../../editor/tableWidget'
import type { EditorCommandId } from './editorCommands'

/** The tools that work in a cell of a table: what stands in a line of text. */
export const IN_A_CELL: ReadonlySet<EditorCommandId> = new Set<EditorCommandId>([
  'undo',
  'redo',
  'emphasis',
  'strong',
  'highlight',
  'subscript',
  'superscript',
  'smallcaps',
  'code',
  'code-block',
  'formula',
  'formula-display',
  'quote-inline',
  'footnote',
  'citation',
  'cross-reference',
])

/**
 * The tools that work in a note that is open for writing. Its small editor draws emphasis and
 * citations and nothing else of the text's own (no formula, quote, reference or code), a note has
 * no note in it, and what makes a block (a heading, a list, a figure, a table) would be written
 * into the note's brackets.
 */
export const IN_A_NOTE: ReadonlySet<EditorCommandId> = new Set<EditorCommandId>([
  'undo',
  'redo',
  'emphasis',
  'strong',
  'highlight',
  'subscript',
  'superscript',
  'smallcaps',
  'citation',
  'link',
])

/** The mark of a footnote in a cell that is being typed in: its number in the sheet, as in the text. */
class NoteMark extends WidgetType {
  constructor(
    private readonly number: string,
    private readonly text: string,
    private readonly open: () => void,
  ) {
    super()
  }

  override eq(other: NoteMark): boolean {
    return other.number === this.number && other.text === this.text
  }

  override toDOM(): HTMLElement {
    const mark = document.createElement('sup')
    mark.className = 'cm-footnote-marker'
    mark.dataset['noteMark'] = ''
    mark.textContent = this.number
    mark.title = this.text
    mark.setAttribute('role', 'button')
    mark.setAttribute('aria-label', this.text)
    // The caret of the cell stays where it is: the note opens where the notes are written.
    mark.addEventListener('mousedown', (event) => event.preventDefault())
    mark.addEventListener('click', this.open)
    return mark
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/** A cross-reference in a cell that is being typed in: the chip the text has for it. */
class RefChip extends WidgetType {
  constructor(
    private readonly text: string,
    private readonly state: string,
  ) {
    super()
  }

  override eq(other: RefChip): boolean {
    return other.text === this.text && other.state === this.state
  }

  override toDOM(): HTMLElement {
    const chip = document.createElement('span')
    chip.className = 'cm-xref' + (this.state === 'ok' ? '' : ` ${this.state}`)
    chip.textContent = this.text
    return chip
  }
}

/**
 * What the small editor of a cell draws that belongs to the sheet around it: a footnote as its
 * mark with the number it has in the sheet (a click opens the note where the notes are written),
 * and a cross-reference as its chip with what the PDF prints. The cell's own text knows neither
 * the sheet's notes nor its targets, so they are asked from the sheet's editor (`view`); `at` is
 * where the cell's text starts in the sheet now. Both are whole things for the caret, as in the
 * text: it steps over them, and Backspace takes them out.
 */
export function cellElements(view: EditorView, at: () => number | null): Extension {
  const build = (state: EditorState): DecorationSet => {
    const text = state.doc.toString()
    if (!text.includes('#') && !text.includes('@')) return Decoration.none
    const tree = parseTypst(text)
    const start = at()
    const found: { from: number; to: number; widget: WidgetType }[] = []
    tree.iterate({
      enter: (ref) => {
        if (ref.name !== 'Expression') return undefined
        const name = ref.node.getChild('FuncName')
        const content = ref.node.getChild('Content')
        if (!name || !content || text.slice(name.from, name.to) !== 'footnote') return undefined
        if (content.to !== ref.to) return undefined
        const { from, to } = ref
        const note =
          start === null
            ? undefined
            : view.state.field(footnoteField, false)?.find((n) => n.from === start + from)
        found.push({
          from,
          to,
          widget: new NoteMark(
            note ? String(note.number) : '*',
            text.slice(content.from + 1, content.to - 1),
            () => {
              const now = at()
              if (now !== null) openNote(view, now + from)
            },
          ),
        })
        return false
      },
    })
    const index = view.state.field(refField, false)
    for (const ref of scanCrossRefs(tree, text)) {
      const resolved = index ? resolve(index, ref.label) : ({ state: 'missing' } as const)
      found.push({
        from: ref.from,
        to: ref.to,
        widget: new RefChip(chipText(ref, resolved, view.state.facet(refConfig)), resolved.state),
      })
    }
    found.sort((a, b) => a.from - b.from)
    const ranges = []
    let end = 0
    for (const item of found) {
      if (item.from < end) continue
      ranges.push(Decoration.replace({ widget: item.widget }).range(item.from, item.to))
      end = item.to
    }
    return Decoration.set(ranges)
  }
  const field = StateField.define<DecorationSet>({
    create: build,
    update: (value, tr) => (tr.docChanged ? build(tr.state) : value),
    provide: (f) => [
      Prec.highest(EditorView.decorations.from(f)),
      EditorView.atomicRanges.of((nested) => nested.state.field(f)),
    ],
  })
  return field
}

/**
 * Writes a footnote at the caret of the cell that is being typed in, and opens it where the notes
 * are written (in the margin, below the text, or in a card), as a note in the text.
 */
export function insertNoteInCell(view: EditorView, cell: EditedCell): void {
  const at = cell.editor.selection().to
  cell.editor.view.dispatch({
    changes: { from: at, insert: '#footnote[]' },
    selection: { anchor: at + '#footnote[]'.length },
    userEvent: 'input',
  })
  // What was typed is in the sheet by now, and so is the note.
  openNote(view, cell.from + at)
}
