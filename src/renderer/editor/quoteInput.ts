import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { insideOpaque } from '@core/typst/edit'
import { elisionAt, markToWrite, typedMark, wrapInMarks } from '@core/typst/quoteTyping'
import type { TextEdit } from '@core/typst/figures'
import { sourceText } from './source'

/**
 * Quotation marks as they are typed (`quoteTyping.ts`): a mark of any kind is written as `"` or
 * `'`, one inside a double quotation as `'`, an elided word gets its apostrophe, and a mark typed
 * over a selection puts it in marks. Where the app writes something else than what was typed, that
 * is a step of its own in the history: Cmd+Z right after it gives back what was typed, which stays
 * as it is (a fixed mark). `off`: what is typed stays as typed (Quelltext).
 */
export function quoteInput(off: () => boolean): Extension {
  return EditorView.inputHandler.of((view, from, to, text) => {
    if (off() || text.length !== 1 || view.state.selection.ranges.length !== 1) return false
    const { state } = view
    const mark = typedMark(text)
    if (!mark) {
      // The end of a word: an elided letter before it gets its apostrophe.
      if (from !== to || !state.doc.sliceString(Math.max(0, from - 5), from).includes("'"))
        return false
      const elided = elisionAt(syntaxTree(state), sourceText(state), from, text)
      if (elided === null) return false
      typeThen(view, from, text, [{ from: elided, to: elided + 1, insert: '’' }])
      return true
    }
    const doc = sourceText(state)
    const tree = syntaxTree(state)
    if (insideOpaque(tree, from) || insideOpaque(tree, to)) return false
    if (from !== to) {
      const made = wrapInMarks({ doc, tree, from, to }, mark)
      if (!made) return false
      view.dispatch({
        changes: made.changes,
        selection: { anchor: made.anchor },
        userEvent: 'input.type',
      })
      return true
    }
    // After a backslash the mark is a straight one, as written.
    if (doc[from - 1] === '\\') return false
    const write = markToWrite(tree, doc, from, mark)
    const elided = mark === "'" ? elisionAt(tree, doc, from, text) : null
    const fixes: TextEdit[] = []
    if (elided !== null) fixes.push({ from: elided, to: elided + 1, insert: '’' })
    if (write !== text) fixes.push({ from, to: from + 1, insert: write })
    if (fixes.length === 0) return false
    typeThen(view, from, text, fixes)
    return true
  })
}

/** Types `text` at `pos` as typed, then makes the app's changes, a step of their own. */
function typeThen(view: EditorView, pos: number, text: string, fixes: TextEdit[]): void {
  view.dispatch({
    changes: { from: pos, insert: text },
    selection: { anchor: pos + text.length },
    userEvent: 'input.type',
  })
  view.dispatch({
    changes: fixes,
    annotations: isolateHistory.of('full'),
    userEvent: 'input.type',
  })
}
