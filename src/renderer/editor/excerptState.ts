import { syntaxTree } from '@codemirror/language'
import {
  Annotation,
  EditorSelection,
  EditorState,
  Facet,
  Prec,
  StateField,
} from '@codemirror/state'
import type { Extension, TransactionSpec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import type { Piece } from '@core/bib/reference'
import { guard } from '@core/excerpts/lock'
import { plainPassage, readExcerpt } from '@core/excerpts/read'
import type { Excerpt, ExcerptContext } from '@core/excerpts/read'
import type { TextChange } from '@core/typst/edit'
import { besideBlock, excerptLayout } from './excerptLayout'
import type { Block, ExcerptLayout } from './excerptLayout'
import { showSourceFacet } from './markup/facets'
import { fullTree, sourceText } from './source'

/**
 * An excerpt in the editor: the passages of a work are drawn as blocks that cannot be typed into,
 * and the writer's notes between them are the text of a sheet like any other. Only an excerpt's
 * editor has this configuration; everywhere else nothing of this is there.
 */
export interface ExcerptConfig {
  context: ExcerptContext
  setContext?: (context: ExcerptContext) => void
  /** What stands over it: the title of the work and the rest of its reference. */
  head: (work: string | null) => { title: string; reference: readonly Piece[] }
  labels: {
    context: string
    contexts: Record<ExcerptContext, string>
    passage: (place: string | null) => string
    /** What stands on the line for a note, and on the first one, for the whole work. */
    note: string
    intro: string
  }
}

export const excerptConfig = Facet.define<ExcerptConfig, ExcerptConfig | null>({
  combine: (values) => values.at(-1) ?? null,
})

const read = (state: EditorState): Excerpt | null =>
  state.facet(excerptConfig) ? readExcerpt(fullTree(state), sourceText(state)) : null

export const excerptField = StateField.define<Excerpt | null>({
  create: read,
  update: (value, tr) =>
    tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? read(tr.state) : value,
})

/** A change that may touch the passages: the text read again from disk, or a passage's own tool. */
export const unlocked = Annotation.define<boolean>()

/** Whether this is the text of an excerpt: it is no part of the document, so it refers to nothing in it. */
export const isExcerptText = (state: EditorState): boolean => state.facet(excerptConfig) !== null

export const layoutOf = (state: EditorState): ExcerptLayout | null => {
  const excerpt = state.field(excerptField, false)
  return excerpt ? excerptLayout(state.doc, excerpt, state.selection.main.head) : null
}

/** The passage (or the head) that is chosen: the selection holds it alone, or the caret is at it. */
export function chosenBlock(state: EditorState, layout = layoutOf(state)): Block | null {
  const { from, to } = state.selection.main
  return (
    layout?.blocks.find((one) =>
      from === to
        ? one.coverFrom <= from && from <= one.coverTo
        : one.coverFrom <= from && to <= one.coverTo && from <= one.from && one.to <= to,
    ) ?? null
  )
}

/** What the writer types, deletes or pastes; a tool of the text does nothing at a passage. */
const BY_HAND = ['input.type', 'input.paste', 'input.drop', 'input.replace', 'delete']

/** The words of the source are locked, also when the whole sheet is replaced in or pasted over. */
const lock = EditorState.transactionFilter.of((tr) => {
  const { startState: state } = tr
  const excerpt = state.field(excerptField, false)
  if (!excerpt || tr.annotation(unlocked)) return tr
  if (!tr.docChanged) {
    // The caret has no place in the head: it stands on the line under it.
    const { head, empty } = tr.newSelection.main
    if (!tr.selection || !empty || !excerpt.head || state.facet(showSourceFacet)) return tr
    if (head > excerpt.head.to || excerpt.head.to >= state.doc.length) return tr
    return [tr, { selection: EditorSelection.cursor(excerpt.head.to + 1) }]
  }
  if (state.facet(showSourceFacet)) return []
  const changes: TextChange[] = []
  tr.changes.iterChanges((from, to, _from, _to, insert) => {
    changes.push({ from, to, insert: insert.toString() })
  }, true)
  const guarded = guard(excerpt, sourceText(state), changes)
  if (!guarded) return tr
  if (!BY_HAND.some((event) => tr.isUserEvent(event)) && chosenBlock(state)) return []
  const { caret } = guarded
  const spec: TransactionSpec = {
    changes: guarded.changes,
    ...(caret === null ? {} : { selection: EditorSelection.cursor(caret) }),
    effects: tr.effects,
    scrollIntoView: tr.scrollIntoView,
  }
  for (const event of BY_HAND) if (tr.isUserEvent(event)) spec.userEvent = event
  return spec
})

/** From a chosen passage the arrow keys lead to the notes beside it. */
const leave =
  (forward: boolean) =>
  (view: EditorView): boolean => {
    const { state } = view
    const layout = layoutOf(state)
    const block = layout && !state.facet(showSourceFacet) ? chosenBlock(state, layout) : null
    if (!layout || !block) return false
    const at = besideBlock(state.doc, layout, block, forward)
    if (at !== null) {
      view.dispatch({ selection: EditorSelection.cursor(at), scrollIntoView: true })
      return true
    }
    // Another block follows at once, or nothing: the caret steps over this one, or stays.
    const next = layout.blocks[layout.blocks.indexOf(block) + (forward ? 1 : -1)]
    if (next && next.passage >= 0) choose(view, next)
    return true
  }

/** Up and Down stop at a passage on their way: by themselves they go from text to text over it. */
const toPassage =
  (forward: boolean) =>
  (view: EditorView): boolean => {
    const { state } = view
    const { main } = state.selection
    const layout = main.empty && !state.facet(showSourceFacet) ? layoutOf(state) : null
    if (!layout) return false
    let moved = view.moveVertically(main, forward)
    // The caret does not stop on the gap under a note either (`overGaps`).
    const line = state.doc.lineAt(moved.head)
    if (line.text.trim() === '' && !layout.slots.some((slot) => slot.from === line.from))
      moved = view.moveVertically(moved, forward)
    const to = moved.head
    const passed = layout.blocks.filter(
      ({ passage, from }) =>
        passage >= 0 && (forward ? main.head < from && from <= to : to <= from && from < main.head),
    )
    const next = forward ? passed[0] : passed.at(-1)
    if (next) choose(view, next)
    return next !== undefined
  }

export function choose(view: EditorView, { from, to }: { from: number; to: number }): void {
  view.dispatch({
    selection: EditorSelection.range(from, to),
    scrollIntoView: true,
    userEvent: 'select',
  })
}

/** Enter at a passage begins the note under it: on the line that is there, or on a new one. */
function noteBelow(view: EditorView): boolean {
  const { state } = view
  const layout = layoutOf(state)
  const block = layout && !state.facet(showSourceFacet) ? chosenBlock(state, layout) : null
  if (!layout || !block) return false
  if (besideBlock(state.doc, layout, block, true) !== null) return leave(true)(view)
  view.dispatch({
    changes: { from: block.to, insert: '\n' },
    scrollIntoView: true,
    userEvent: 'input.type',
  })
  return true
}

/** The text of a selection with its passages as block quotes like any other. */
function copied(text: string, state: EditorState): string {
  const excerpt = state.field(excerptField, false)
  const config = state.facet(excerptConfig)
  if (!excerpt || !config || state.facet(showSourceFacet)) return text
  const { from, to } = state.selection.main
  const doc = sourceText(state)
  let out = ''
  let at = from
  const add = (block: { from: number; to: number }, words: string): void => {
    if (block.from < from || block.to > to) return
    out += doc.slice(at, block.from) + words
    at = block.to
  }
  if (excerpt.head) add(excerpt.head, '')
  for (const passage of excerpt.passages) add(passage, plainPassage(doc, passage, config.context))
  return out + doc.slice(at, to)
}

/** What is typed at a chosen passage is a note under it (`guard` puts it there). */
const typeNote = EditorView.inputHandler.of((view, _from, _to, insert) => {
  const block = view.state.facet(showSourceFacet) ? null : chosenBlock(view.state)
  if (!block) return false
  const { from, to } = block
  view.dispatch({ changes: { from, to, insert }, scrollIntoView: true, userEvent: 'input.type' })
  return true
})

/** What an excerpt's editor has beside the markup, which draws the passages. */
export const excerptEditing: Extension = [
  lock,
  Prec.highest(typeNote),
  EditorView.clipboardOutputFilter.of(copied),
  Prec.highest(
    keymap.of([
      { key: 'ArrowDown', run: (view) => leave(true)(view) || toPassage(true)(view) },
      { key: 'ArrowRight', run: leave(true) },
      { key: 'ArrowUp', run: (view) => leave(false)(view) || toPassage(false)(view) },
      { key: 'ArrowLeft', run: leave(false) },
      { key: 'Enter', run: noteBelow },
    ]),
  ),
]

/** What makes a view an excerpt's; `config` in a compartment where it changes. */
export const excerptView: Extension = [
  excerptField,
  EditorView.editorAttributes.compute(['selection', excerptField, showSourceFacet], (state) => {
    const drawn = state.facet(showSourceFacet) ? '' : 'cm-excerpt'
    return { class: drawn && chosenBlock(state) ? 'cm-excerpt cm-at-passage' : drawn }
  }),
]
