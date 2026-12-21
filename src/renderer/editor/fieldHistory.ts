import { redo, undo } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'

/**
 * Undo and redo from a field of a widget (a caption, a quote's source, a formula). Such a field
 * writes into the sheet as it is typed in, and there is one undo history: the sheet's. While the
 * field has the focus the widget leaves its text alone, since the writer is typing it. An undo or
 * a redo, though, changes the sheet under the field: then the field takes what the sheet has, or
 * it would show the old words and write them back with the next key.
 */

/** The fields whose sheet is being stepped back or forth right now. */
const following = new WeakSet<HTMLElement>()

/**
 * Handles Cmd/Ctrl+Z, with Shift for redo, and Cmd/Ctrl+Y in `field`: the step is the sheet's.
 * True when the key was one of them.
 */
export function historyKey(event: KeyboardEvent, view: EditorView, field: HTMLElement): boolean {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return false
  const key = event.key.toLowerCase()
  if (key !== 'z' && key !== 'y') return false
  event.preventDefault()
  following.add(field)
  try {
    if (key === 'y' || event.shiftKey) redo(view)
    else undo(view)
  } finally {
    following.delete(field)
  }
  return true
}

/** True while the writer is typing in `field`, so that a widget must not replace its text. */
export const typedIn = (field: HTMLElement): boolean =>
  document.activeElement === field && !following.has(field)

/**
 * The key press that undoes or redoes in every editor, for a window over the text that hands the
 * step to the editor it belongs to (the sheet, a note, a cell). Redo is Cmd+Shift+Z on a Mac and
 * Ctrl+Y elsewhere (Windows has no other key for it). The key's code goes with it: without one,
 * CodeMirror reads Cmd+Shift+Z as Cmd+Z first, and a redo undid one step more.
 */
export function historyStroke(redo: boolean): KeyboardEventInit & { keyCode: number } {
  const mac = /Mac/.test(navigator.platform)
  const held = { metaKey: mac, ctrlKey: !mac }
  if (redo && !mac) return { ...held, key: 'y', code: 'KeyY', keyCode: 89 }
  return { ...held, key: 'z', code: 'KeyZ', keyCode: 90, shiftKey: redo }
}
