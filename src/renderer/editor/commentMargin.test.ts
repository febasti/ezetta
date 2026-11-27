import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { Decoration, DecorationSet } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import {
  activeCommentField,
  commentConfig,
  commentField,
  marginRoomEffect,
  marginRoomField,
  openCommentEffect,
} from './commentState'
import type { CommentMode } from './commentState'
import { figureField } from './figureState'
import { markupExtension } from './markup'
import { CommentMarker, CommentPill } from './markup/widgets'
import { mathField } from './mathState'
import { quoteField } from './quoteState'
import { typstLanguage } from './typst'

function stateOf(doc: string, mode: CommentMode, showSource = false): EditorState {
  return EditorState.create({
    doc,
    selection: { anchor: doc.length },
    extensions: [
      typstLanguage,
      figureField,
      mathField,
      quoteField,
      commentConfig.of({ mode }),
      commentField,
      activeCommentField,
      marginRoomField,
      markupExtension({ showSource, labels: { comment: (text) => text } }),
    ],
  })
}

/** What stands in place of comments in the text: symbols (their words beside it) and pills. */
function drawn(state: EditorState): { symbols: number; pills: number } {
  let symbols = 0
  let pills = 0
  for (const source of state.facet(EditorView.decorations)) {
    if (typeof source === 'function') continue
    ;(source as DecorationSet).between(0, state.doc.length, (_from, _to, value: Decoration) => {
      const { widget } = value.spec as { widget?: unknown }
      if (widget instanceof CommentMarker) symbols += 1
      if (widget instanceof CommentPill) pills += 1
    })
  }
  return { symbols, pills }
}

const DOC = 'Eins. /* erster */ Zwei./* zweiter */ Drei @a/*#check*/ und/*#cite-needed*/.\nEnde.'

describe('comments beside the text', () => {
  it('are pills in the text unless the margin is chosen', () => {
    const state = stateOf(DOC, 'text')
    expect(state.field(commentField)).toEqual([])
    expect(drawn(state)).toEqual({ symbols: 0, pills: 4 })
  })

  it('are a symbol at their place, and what the citations write is none of them', () => {
    const state = stateOf(DOC, 'margin')
    expect(state.field(commentField).map((c) => c.text)).toEqual(['erster', 'zweiter'])
    expect(drawn(state)).toEqual({ symbols: 2, pills: 2 })
  })

  it('stay a symbol when the caret is next to them', () => {
    const state = stateOf(DOC, 'margin').update({ selection: { anchor: 6 } }).state
    expect(drawn(state).symbols).toBe(2)
  })

  it('are pills again while the margin has no room, and as written in the source', () => {
    const narrow = stateOf(DOC, 'margin').update({ effects: marginRoomEffect.of(false) }).state
    expect(drawn(narrow)).toEqual({ symbols: 0, pills: 4 })
    // Their cards are still wanted: the margin shows them again as soon as it has room.
    expect(narrow.field(commentField)).toHaveLength(2)
    expect(drawn(stateOf(DOC, 'margin', true))).toEqual({ symbols: 0, pills: 0 })
  })

  it('keep the open comment through changes, and let go of one that is gone', () => {
    const from = DOC.indexOf('/* zweiter')
    let state = stateOf(DOC, 'margin').update({ effects: openCommentEffect.of(from) }).state
    state = state.update({ changes: { from: 0, insert: 'Null. ' } }).state
    expect(state.field(activeCommentField)).toBe(from + 6)
    state = state.update({
      changes: { from: from + 6, to: from + 6 + '/* zweiter */'.length, insert: '/* neu */' },
    }).state
    expect(state.field(activeCommentField)).toBe(from + 6)
    state = state.update({ changes: { from: from + 6, to: from + 6 + '/* neu */'.length } }).state
    expect(state.field(activeCommentField)).toBeNull()
  })
})
