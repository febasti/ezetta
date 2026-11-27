import { redo, undo } from '@codemirror/commands'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { commentWords } from '@core/typst/comments'
import {
  activeComment,
  activeCommentField,
  closeComment,
  commentConfig,
  removeOpenComment,
  writeComment,
} from './commentState'
import { el } from './dom'
import type { NoteEditorHandle } from './footnoteState'
import { icon } from './icons'

/** The fields that are mounted, by the view they write to: each follows changes in the document. */
const mounted = new WeakMap<EditorView, Set<(update: ViewUpdate) => void>>()

/** Tells the mounted fields of `update.view` that its document changed. */
export function followComments(update: ViewUpdate): void {
  if (!update.docChanged) return
  for (const follow of mounted.get(update.view) ?? []) follow(update)
}

/**
 * Mounts the field the open comment is written in, in its margin card. A comment is plain words,
 * so the field is a plain one that grows with them. What is typed goes into the document at once,
 * as normal changes: there is one undo history, and undo and redo in the field run on the document.
 * Enter and Escape end the writing, as leaving the field does; a comment left without a word is
 * taken out of the text. The button beside the field removes the comment.
 */
export function mountCommentEditor(host: HTMLElement, view: EditorView): NoteEditorHandle {
  const { labels } = view.state.facet(commentConfig)
  const field = el('textarea', 'cm-comment-input')
  field.rows = 1
  field.spellcheck = false
  field.setAttribute('aria-label', labels.field)
  field.value = activeComment(view.state)?.text ?? ''

  const remove = el('button', 'k-icon-button k-icon-button-sm cm-comment-remove')
  remove.type = 'button'
  remove.title = labels.remove
  remove.setAttribute('aria-label', labels.remove)
  remove.append(icon('trash', 14))
  host.append(field, remove)

  const fit = (): void => {
    field.style.height = 'auto'
    field.style.height = `${field.scrollHeight}px`
  }

  /** Back to the text, with the caret after the comment's place. */
  const leave = (): void => {
    const at = view.state.field(activeCommentField)
    const comment = activeComment(view.state)
    closeComment(view)
    view.focus()
    const anchor = comment && comment.text !== '' ? comment.to : at
    if (anchor !== null && anchor !== undefined)
      view.dispatch({ selection: { anchor: Math.min(anchor, view.state.doc.length) } })
  }

  const onInput = (): void => {
    writeComment(view, field.value)
    fit()
  }
  const onKey = (event: KeyboardEvent): void => {
    if (event.isComposing) return
    const mod = event.metaKey || event.ctrlKey
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault()
      leave()
    } else if (mod && !event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo(view)
      else undo(view)
    } else if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'y') {
      event.preventDefault()
      redo(view)
    }
  }
  /** False once the field is gone: another comment may be open by then, which is not this one's to close. */
  let mountedHere = true
  const onFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null
    if (next && host.contains(next)) return
    queueMicrotask(() => {
      if (!mountedHere || host.contains(document.activeElement)) return
      if (view.state.field(activeCommentField) !== null) closeComment(view)
    })
  }
  const onRemove = (): void => {
    const at = view.state.field(activeCommentField)
    removeOpenComment(view)
    view.focus()
    if (at !== null) view.dispatch({ selection: { anchor: Math.min(at, view.state.doc.length) } })
  }
  field.addEventListener('input', onInput)
  field.addEventListener('keydown', onKey)
  host.addEventListener('focusout', onFocusOut)
  remove.addEventListener('click', onRemove)

  // The text changed under the field (undo, redo, an edit in the text): show the words as they are.
  const follow = (update: ViewUpdate): void => {
    const comment = activeComment(update.state)
    if (!comment || commentWords(`/*${field.value}*/`) === comment.text) return
    field.value = comment.text
    fit()
  }
  const all = mounted.get(view) ?? new Set()
  all.add(follow)
  mounted.set(view, all)

  return {
    focus() {
      field.focus()
      field.setSelectionRange(field.value.length, field.value.length)
      fit()
    },
    destroy() {
      mountedHere = false
      host.removeEventListener('focusout', onFocusOut)
      mounted.get(view)?.delete(follow)
      // The field goes while it is written in (its comment was taken back): the text takes over.
      const writing = host.contains(document.activeElement)
      field.remove()
      remove.remove()
      if (writing && view.dom.isConnected) view.focus()
    },
  }
}
