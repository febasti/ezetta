import { syntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { EditInput, EditResult } from '@core/typst/edit'
import { colonInTerm, colonsLost, slashSpace, spaceAfterColon } from '@core/typst/terms'
import { showSourceFacet } from '../../editor/markup'

/**
 * Typing in a term list (`core/typst/terms.ts`), whose items the editor draws without their slash
 * and their colon:
 *
 * - A colon typed in a term is a colon of its words; with a space typed behind it at the term's
 *   end ("Term: ") it is the item's own colon, and the caret goes on to the description.
 * - A space typed behind a slash that stands alone at the start of a line starts an item (the slash
 *   menu has closed by then: it takes no space).
 * - A change that takes the colon of an item away while its slash stays (a selection over both
 *   parts, deleted or typed over) leaves the colon: an item without it would not be one, and would
 *   not compile.
 *
 * With Quelltext on, what is typed stays as typed.
 */
export function termInput(): Extension {
  return [
    EditorView.inputHandler.of((target, from, to, text) => {
      if (text !== ':' && text !== ' ') return false
      const { state } = target
      if (state.facet(showSourceFacet) || state.selection.ranges.length !== 1) return false
      // Only a line that starts with a slash can be an item: the whole text is read for no other.
      const line = state.doc.lineAt(from)
      if (!/^[ \t]*\//.test(line.text) || to > line.to) return false
      const input: EditInput = { doc: state.doc.toString(), tree: syntaxTree(state), from, to }
      const result: EditResult | null =
        text === ':' ? colonInTerm(input) : (slashSpace(input) ?? spaceAfterColon(input))
      if (!result) return false
      target.dispatch({
        changes: result.changes,
        selection: { anchor: result.anchor },
        scrollIntoView: true,
        userEvent: 'input.type',
      })
      return true
    }),
    EditorState.transactionFilter.of((tr) => {
      if (!tr.docChanged || tr.isUserEvent('undo') || tr.isUserEvent('redo')) return tr
      const { startState } = tr
      if (startState.facet(showSourceFacet)) return tr
      const changes: { from: number; to: number; insert: string; end: number }[] = []
      tr.changes.iterChanges((from, to, _fromB, toB, inserted) => {
        changes.push({ from, to, insert: inserted.toString(), end: toB })
      })
      // Only a change that takes text away can take a colon.
      if (!changes.some((change) => change.to > change.from)) return tr
      const lost = colonsLost(syntaxTree(startState), changes)
      if (lost.length === 0) return tr
      const { newDoc } = tr
      return [
        tr,
        {
          // The caret stays in front of the colon: what is typed next goes on with the term.
          changes: lost.map((index) => {
            const at = changes[index]!.end
            const next = newDoc.sliceString(at, at + 1)
            return { from: at, insert: next === ' ' || next === '' || next === '\n' ? ':' : ': ' }
          }),
          sequential: true,
        },
      ]
    }),
  ]
}
