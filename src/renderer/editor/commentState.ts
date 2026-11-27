import { syntaxTree } from '@codemirror/language'
import { Facet, StateEffect, StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { commentSource, removeComment, scanComments } from '@core/typst/comments'
import type { Comment } from '@core/typst/comments'
import { showSourceFacet } from './markup/facets'
import { fullTree, sourceText } from './source'

/**
 * Where comments are shown and written: in the text, as a small pill at their place, or beside it,
 * as a card in the margin with a symbol at their place. A `//` line is a line of the text in both.
 */
export type CommentMode = 'text' | 'margin'

export interface CommentConfig {
  mode: CommentMode
  labels: {
    /** Accessible name of the symbol in the text. */
    marker: (text: string) => string
    /** Accessible name of a margin card, which opens the comment. */
    card: (text: string) => string
    /** Name of the field a comment is written in. */
    field: string
    remove: string
    empty: string
  }
}

const DEFAULT_CONFIG: CommentConfig = {
  mode: 'text',
  labels: {
    marker: (text) => text,
    card: (text) => text,
    field: '',
    remove: '',
    empty: '',
  },
}

export const commentConfig = Facet.define<Partial<CommentConfig>, CommentConfig>({
  combine: (values) => Object.assign({}, DEFAULT_CONFIG, ...values) as CommentConfig,
})

const NONE: readonly Comment[] = []

/** The comments that have a card in the margin: all of the sheet's, or none while comments show in the text. */
export const commentField = StateField.define<readonly Comment[]>({
  create: (state) => compute(state),
  update(value, tr) {
    const changed =
      tr.docChanged ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
      tr.state.facet(commentConfig) !== tr.startState.facet(commentConfig)
    return changed ? compute(tr.state) : value
  },
})

function compute(state: EditorState): readonly Comment[] {
  if (state.facet(commentConfig).mode !== 'margin') return NONE
  return scanComments(fullTree(state), sourceText(state))
}

/** The margin reports whether it has room for cards. Without room a comment is a pill in the text. */
export const marginRoomEffect = StateEffect.define<boolean>()

export const marginRoomField = StateField.define<boolean>({
  create: () => true,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(marginRoomEffect)) return effect.value
    return value
  },
})

/**
 * True while a comment is drawn as a symbol with its words beside the text. With "Quelltext" on the
 * text shows it as written, and its card stays.
 */
export const commentsBeside = (state: EditorState): boolean =>
  state.facet(commentConfig).mode === 'margin' &&
  (state.field(marginRoomField, false) ?? false) &&
  !state.facet(showSourceFacet)

export const openCommentEffect = StateEffect.define<number>()
export const closeCommentEffect = StateEffect.define<null>()

/** Start of the comment that is being written in its card, or null. Mapped through every change. */
export const activeCommentField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(openCommentEffect)) return effect.value
      if (effect.is(closeCommentEffect)) return null
    }
    if (value === null) return null
    const at = tr.docChanged ? tr.changes.mapPos(value, 1) : value
    // A comment that is gone (taken back by undo, deleted in the text) is not open any more.
    const stays =
      (!tr.docChanged && tr.state.facet(commentConfig) === tr.startState.facet(commentConfig)) ||
      tr.state.field(commentField).some((comment) => comment.from === at)
    return stays ? at : null
  },
})

export const commentStartingAt = (state: EditorState, from: number): Comment | undefined =>
  (state.field(commentField, false) ?? NONE).find((comment) => comment.from === from)

/** The comment that is being written in its card. */
export function activeComment(state: EditorState): Comment | undefined {
  const from = state.field(activeCommentField, false) ?? null
  return from === null ? undefined : commentStartingAt(state, from)
}

/**
 * Opens the card of the comment at `from` for writing. False where comments have no cards. Another
 * comment that was open and has no word is taken out of the text, as when its card is left.
 */
export function openComment(view: EditorView, from: number): boolean {
  if (view.state.readOnly || !commentStartingAt(view.state, from)) return false
  const left = activeComment(view.state)
  if (!left || left.from === from || left.text !== '') {
    view.dispatch({ effects: openCommentEffect.of(from) })
    return true
  }
  const change = removeComment(sourceText(view.state), left)
  view.dispatch({
    changes: change,
    // The effect names the comment where it stands after the change.
    effects: openCommentEffect.of(from > change.from ? from - (change.to - change.from) : from),
    userEvent: 'delete',
  })
  return true
}

/** Ends the writing of the open comment. A comment left without a word is taken out of the text. */
export function closeComment(view: EditorView): void {
  const comment = activeComment(view.state)
  if (view.state.field(activeCommentField, false) == null) return
  view.dispatch({
    effects: closeCommentEffect.of(null),
    ...(comment && comment.text === ''
      ? { changes: removeComment(sourceText(view.state), comment), userEvent: 'delete' }
      : {}),
  })
}

/** Gives the open comment these words. */
export function writeComment(view: EditorView, words: string): void {
  const comment = activeComment(view.state)
  if (!comment) return
  const insert = words.trim() === '' ? '/*  */' : commentSource(words)
  if (insert === view.state.sliceDoc(comment.from, comment.to)) return
  view.dispatch({
    changes: { from: comment.from, to: comment.to, insert },
    userEvent: 'input.type',
  })
}

/** Takes the open comment out of the text. */
export function removeOpenComment(view: EditorView): void {
  const comment = activeComment(view.state)
  if (!comment) return
  view.dispatch({
    effects: closeCommentEffect.of(null),
    changes: removeComment(sourceText(view.state), comment),
    userEvent: 'delete',
  })
}
