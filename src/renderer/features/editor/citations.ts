import type { EditorView } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { citationAt, insertCitations, missingAt } from '@core/typst/citations'
import { addSourceCitations } from '@core/typst/quotes'
import type { Quote } from '@core/typst/quotes'
import { citeField, missingField, openCite, openNewCite } from '../../editor/citeState'
import { quoteField } from '../../editor/quoteState'

/** The block quote the selection is in, whose source a citation goes to. */
export const quoteAround = (view: EditorView, from: number, to: number): Quote | undefined =>
  (view.state.field(quoteField, false) ?? []).find(
    (q) => q.block && !q.epigraph && from >= q.openTo && to <= q.closeFrom,
  )

/**
 * The Beleg command: opens the citation editor at the caret, empty, so the first work
 * chosen is inserted (in a block quote, into its source). Where the selection already is a citation or a marker, that one opens.
 */
export function chooseCitation(view: EditorView): void {
  const { from, to } = view.state.selection.main
  const existing =
    citationAt(view.state.field(citeField), from, to) ??
    missingAt(view.state.field(missingField), from, to)
  if (existing) openCite(view, existing.from)
  else {
    // In a block quote the source goes to the quote's attribution, never into the quoted text.
    // (A note's editor has no quotes of its own: it is only text.)
    const quote = quoteAround(view, from, to)
    openNewCite(view, to, quote?.from)
  }
}

/**
 * Cites a work at the caret, behind what is selected, as one chosen in the citation editor is: in a
 * block quote into its source. The caret then stands behind the citation. False where none can be
 * written (in code, in a formula).
 */
export function citeHere(view: EditorView, key: string): boolean {
  const { state } = view
  const { from, to } = state.selection.main
  const doc = state.doc.toString()
  const quote = quoteAround(view, from, to)
  const added = quote && addSourceCitations(doc, quote, { keys: [key] })
  if (added) {
    view.dispatch({ changes: added.edit, scrollIntoView: true, userEvent: 'input' })
    return true
  }
  const result = insertCitations({ doc, tree: syntaxTree(state), from, to }, { keys: [key] })
  if (result.changes.length === 0) return false
  view.dispatch({
    changes: result.changes,
    selection: { anchor: result.anchor },
    scrollIntoView: true,
    userEvent: 'input',
  })
  return true
}
