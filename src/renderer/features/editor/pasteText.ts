import { syntaxTree } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import type { EditorState } from '@codemirror/state'
import { pasteQuotation } from '@core/excerpts/quote'
import type { Quotation } from '@core/excerpts/quote'
import { startOf } from '@core/excerpts/read'
import { putBetween } from '@core/excerpts/sheet'
import { insideOpaque } from '@core/typst/edit'
import { typeOnGap } from '@core/typst/paragraphs'
import { escapeMarkup, pastedText } from '@core/typst/paste'
import { intoTerm } from '@core/typst/terms'
import { showSourceFacet } from '../../editor/markup'
import { excerptField, isSheetText, unlocked } from '../../editor/excerptState'
import { copiedPassages, copiedQuotation, isOwnCopy, rememberCopy } from '../../editor/ownCopy'
import { editor } from './editorSession.svelte'
import { printPicture } from './putIn'

/**
 * Text pasted into the sheet, as paragraphs Typst reads the same way (`core/typst/paste.ts`): from
 * another program its paragraphs come behind empty lines, its other line breaks become spaces, and
 * what would be markup is escaped; what was copied in the editor itself is pasted as it is. Pasted
 * on the empty last line of a sheet, the text starts a paragraph of its own, as typed text does. In
 * code, math, raw text and comments, in the fields of widgets, and everywhere with Quelltext on,
 * the editor pastes as it always does.
 */

/** What CodeMirror copies: the selected text, or with only a caret the whole lines, as its filters leave it. */
function copiedText(state: EditorState): string {
  const { ranges } = state.selection
  const text = ranges.every((r) => r.empty)
    ? ranges.map((r) => state.doc.lineAt(r.head).text).join(state.lineBreak)
    : ranges
        .filter((r) => !r.empty)
        .map((r) => state.sliceDoc(r.from, r.to))
        .join(state.lineBreak)
  return state
    .facet(EditorView.clipboardOutputFilter)
    .reduce((left, filter) => filter(left, state), text)
}

export const rememberCopies = EditorView.domEventHandlers({
  copy: (_event, view) => remember(view),
  cut: (_event, view) => remember(view),
})

function remember({ state }: EditorView): false {
  const { from, to } = state.selection.main
  const held = isSheetText(state) ? (state.field(excerptField)?.passages ?? []) : []
  const [first] = held.filter((one) => one.from >= from && one.to <= to)
  // One that is chosen goes with its description.
  const start = first?.from === from ? startOf(first) : from
  rememberCopy(copiedText(state), null, first ? state.sliceDoc(start, to) : null)
  return false
}

/** Pastes text with passages in it into a sheet of the writer's, as paragraphs of their own. */
function pastePassages(plain: string, view: EditorView): boolean {
  const source = copiedPassages(plain)
  const { state } = view
  if (source === null || !isSheetText(state)) return false
  const excerpt = state.field(excerptField)
  const { from, to } = state.selection.main
  // Over a passage that is chosen nothing is pasted: what is typed there is its description.
  if (excerpt?.passages.some((one) => one.from < to && from < one.to)) return false
  const { changes, at } = putBetween(state.doc.toString(), from, to, source)
  view.dispatch({
    changes,
    selection: { anchor: at },
    annotations: unlocked.of(true),
    scrollIntoView: true,
    userEvent: 'input.paste',
  })
  return true
}

/** Pastes a quotation that was copied from an excerpt, with its citation; false for any other text. */
function pasteOwnQuotation(plain: string, view: EditorView, inline: boolean): boolean {
  const quotation = copiedQuotation(plain)
  if (!quotation) return false
  const { picture, words } = quotation
  if (!picture || words !== '' || inline) return putQuotation(quotation, view, inline)
  // Its file for print is made first; the writer may have gone to another sheet meanwhile.
  const { path } = editor
  void printPicture(picture).then((file) => {
    if (file !== null && editor.path === path && view.dom.isConnected)
      putQuotation({ ...quotation, picture: file }, view, false)
  })
  return true
}

function putQuotation(quotation: Quotation, view: EditorView, inline: boolean): boolean {
  const { state } = view
  const { from, to } = state.selection.main
  const input = { doc: state.doc.toString(), tree: syntaxTree(state), from, to }
  const { changes, anchor } = pasteQuotation(input, quotation, inline)
  if (changes.length === 0) return false
  view.dispatch({
    changes,
    selection: { anchor },
    scrollIntoView: true,
    userEvent: 'input.paste',
  })
  return true
}

/** Handles a paste of text; false leaves it to the editor. */
export function pasteText(event: ClipboardEvent, view: EditorView): boolean {
  const data = event.clipboardData
  if (!data) return false
  if (event.target instanceof Element && event.target.closest('textarea, input')) return false
  const { state } = view
  if (state.selection.ranges.length !== 1 || state.facet(showSourceFacet)) return false
  const { from, to } = state.selection.main
  const tree = syntaxTree(state)
  if (insideOpaque(tree, from) || insideOpaque(tree, to)) return false
  const plain = data.getData('text/plain')
  if (pastePassages(plain, view) || pasteOwnQuotation(plain, view, false)) {
    event.preventDefault()
    return true
  }
  const own = isOwnCopy(plain)
  const html = data.types.includes('text/html') ? data.getData('text/html') : null
  const lineStart = state.doc.lineAt(from).from
  const atLineStart = state.sliceDoc(lineStart, from).trim() === ''
  let paragraphs = own ? null : pastedText(plain, html, atLineStart)
  // In the term of a term list a colon would end the term: it is one of the pasted words.
  if (!own && /^[ \t]*\//.test(state.doc.lineAt(from).text))
    paragraphs =
      intoTerm({ doc: state.doc.toString(), tree, from, to }, paragraphs ?? plain) ?? paragraphs
  const text = paragraphs ?? plain
  if (text === '') return false
  // On the empty last line of a sheet the text would join the paragraph above.
  const onGap =
    from === to && state.doc.lineAt(from).length === 0
      ? typeOnGap({ doc: state.doc.toString(), tree, from, to }, text)
      : null
  if (!onGap && paragraphs === null) return false
  event.preventDefault()
  view.dispatch({
    changes: onGap ? onGap.changes : [{ from, to, insert: text }],
    selection: { anchor: onGap ? onGap.anchor : from + text.length },
    scrollIntoView: true,
    userEvent: 'input.paste',
  })
  return true
}

/**
 * A paste into a small editor that holds one piece of the sheet's text (a table's cell, a
 * footnote's card): from another program it is escaped as in the sheet (`$1,200` is a price, not
 * the start of a formula, and `]` does not end the note), and what was copied in the app is pasted
 * as it is. False leaves the paste to the editor.
 */
export function pasteIntoPiece(event: ClipboardEvent, view: EditorView): boolean {
  const data = event.clipboardData
  if (!data) return false
  const { state } = view
  if (state.selection.ranges.length !== 1 || state.facet(showSourceFacet)) return false
  const { from, to } = state.selection.main
  const tree = syntaxTree(state)
  if (insideOpaque(tree, from) || insideOpaque(tree, to)) return false
  const plain = data.getData('text/plain')
  if (plain === '' || isOwnCopy(plain)) return false
  if (pasteOwnQuotation(plain, view, true)) {
    event.preventDefault()
    return true
  }
  const atLineStart = state.sliceDoc(state.doc.lineAt(from).from, from).trim() === ''
  const text = escapeMarkup(plain, atLineStart)
  if (text === plain) return false
  event.preventDefault()
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
    scrollIntoView: true,
    userEvent: 'input.paste',
  })
  return true
}
