import { syntaxTree } from '@codemirror/language'
import {
  Annotation,
  EditorSelection,
  EditorState,
  Facet,
  Prec,
  StateEffect,
  StateField,
} from '@codemirror/state'
import type { Extension, TransactionSpec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import type { Piece } from '@core/bib/reference'
import { guard } from '@core/excerpts/lock'
import { marksOf, plainPassage, readExcerpt } from '@core/excerpts/read'
import type { Excerpt, ExcerptContext, ExcerptPassage } from '@core/excerpts/read'
import type { TextChange } from '@core/typst/edit'
import type { LibraryMark, MarkedWork } from '@core/zotero/library'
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
  /** What stands over it: the title of the work and the rest of its reference. */
  head: (work: string | null) => { title: string; reference: readonly Piece[] }
  labels: {
    passage: (place: string | null) => string
    /** What stands on the line for a note, and on the first one, for the whole work. */
    note: string
    intro: string
  }
  /** Where a picture of the project is loaded from. */
  assetUrl: (path: string) => string | null
  /** What can be done with the passages; not where an excerpt is only shown. */
  tools?: ExcerptTools
  /** It stands beside a sheet that is written in: it is only read, and its passages go into that. */
  beside?: ExcerptBeside
}

/** What a passage gives to the text: a quotation in it or as a block, its citation, or its picture. */
export type TakeKind = 'quote' | 'block' | 'cite' | 'figure'

/** What an excerpt needs that stands beside a sheet. Passages are named by their number. */
export interface ExcerptBeside {
  /** Where a passage stands in the text already: "Zitiert in", "Das Tempo der Stadt". */
  use: (passage: number) => { said: string; name: string } | null
  openUse: (passage: number) => void
  isHidden: (passage: number) => boolean
  /** Whether only some of the passages are shown: the word about the whole is hidden with them. */
  narrowed: boolean
  showAll: () => void
  /** Another passage was chosen, or none. */
  onChoose: (passage: number | null) => void
  take: (view: EditorView, passage: number, kind: TakeKind, words: string) => void
  /** Moves the editor over to put the wording right there. */
  correct: (passage: number) => void
  /** Goes back to the text. */
  leave: () => void
  labels: Record<TakeKind, string> & {
    hidden: (count: number) => string
    showAll: string
  }
}

/** A mark on a page: its lines, or its picture, as shares of the page from its top left. */
export interface PageMark {
  key: string
  color: string
  picture: boolean
  boxes: readonly { x: number; y: number; width: number; height: number }[]
}

/** A page of a PDF as it is printed. */
export interface ShownPage {
  url: string
  width: number
  height: number
  /** Which page of the PDF it is, counted from 0, and how many there are. */
  index: number
  total: number
  /** Every mark on it, those of the passage and the others. */
  marks: readonly PageMark[]
}

/** What the passages' tools need from outside the text, and what they are called. */
export interface ExcerptTools {
  language: string
  /** The work with its marks in Zotero, while they are known. */
  work: MarkedWork | null
  /** What stands under the title: the edge of the book, and what is not in the excerpt. */
  overview: HTMLElement
  page: (keys: readonly string[], step: number) => Promise<ShownPage | null>
  show: (mark: LibraryMark) => void
  /** Puts marks into the excerpt, each at its place; one that was taken out comes back as it was. Null where it is only read. */
  take: ((view: EditorView, keys: readonly string[]) => Promise<void>) | null
  /** Puts words of a passage on the clipboard, with their citation. */
  copy: (passage: ExcerptPassage, words: string) => void
  /** Says which number is printed on the page of a mark, and gives the work as it is then. */
  setPrinted: (mark: LibraryMark, printed: number) => Promise<MarkedWork | null>
  labels: ExcerptToolLabels
}

export interface ExcerptToolLabels {
  tools: string
  moreBefore: string
  lessBefore: string
  moreAfter: string
  lessAfter: string
  correct: string
  typeOff: string
  takeOut: string
  corrected: string
  picture: string
  done: string
  take: string
  cancel: string
  wording: string
  wordingHint: string
  pictureHint: string
  byHandTitle: string
  page: string
  openPage: string
  noNumber: string
  setPage: string
  /** `count`: which page of the PDF, from 1. */
  askPage: (count: number) => string
  printed: string
  takePage: string
  forAll: string
  pdfPage: (count: number) => string
  pageBefore: string
  pageAfter: string
  wholePage: string
  onlyPlace: string
  closePage: string
  pageLoading: string
  noPage: string
  show: string
  absentHere: (count: number) => string
  bringBack: string
  copy: string
  copied: string
  withoutPage: string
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

/**
 * What is open at a passage, or for a new one: its wording to be put right, a page, a question. It
 * keeps its own element, so that it stays as it is when the passage around it is drawn anew.
 */
export interface ExcerptForm {
  kind: 'wording' | 'typed' | 'page' | 'place' | 'hand'
  dom: HTMLElement
  /** What was typed as a change of the sheet: nothing when all is as it was, null when it cannot be. */
  changes: (state: EditorState) => TextChange[] | null
  focus: () => void
  destroy: () => void
}
export interface OpenForm {
  form: ExcerptForm
  /** Where its passage begins, and which marks it has; null for a passage that is typed in. */
  at: number | null
  keys: string
}

export const setForm = StateEffect.define<OpenForm | null>()

export const formField = StateField.define<OpenForm | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setForm)) return effect.value
    if (!value || value.at === null || !tr.docChanged) return value
    return { ...value, at: tr.changes.mapPos(value.at, 1) }
  },
})

const keysOf = (passage: ExcerptPassage): string => marksOf(passage).join(' ')
export const atPassage = (form: ExcerptForm, passage: ExcerptPassage): OpenForm => ({
  form,
  at: passage.from,
  keys: keysOf(passage),
})

/** The passage a form is open at, also when the whole text was read anew meanwhile. */
export function formPassage(
  state: EditorState,
  open = state.field(formField, false),
): ExcerptPassage | null {
  const passages = state.field(excerptField, false)?.passages ?? []
  if (!open || open.at === null) return null
  return (
    passages.find((one) => one.from === open.at) ??
    (open.keys === '' ? undefined : passages.find((one) => keysOf(one) === open.keys)) ??
    null
  )
}

/**
 * The passage of which only some words are chosen; beside a sheet, where the selection is not the
 * excerpt's, also the one that is chosen whole.
 */
interface Taken {
  /** Where the passage begins; null without one. */
  at: number | null
  /** Counted in its words as they are shown (`shownText`) with so much of what stands around them. */
  words: { from: number; to: number; context: ExcerptContext } | null
}
export const setTaken = StateEffect.define<Taken>()
export const takenField = StateField.define<Taken>({
  create: () => ({ at: null, words: null }),
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setTaken)) return effect.value
    if (value.at === null) return value
    // By itself the excerpt has a selection: another one, or the same again, is of the whole.
    if (tr.selection && !isBeside(tr.startState)) return { at: null, words: null }
    return tr.docChanged ? { at: tr.changes.mapPos(value.at, 1), words: null } : value
  },
})
export const isBeside = (state: EditorState): boolean =>
  state.facet(excerptConfig)?.beside !== undefined

/** Whether this is the text of an excerpt: it is no part of the document, so it refers to nothing in it. */
export const isExcerptText = (state: EditorState): boolean => state.facet(excerptConfig) !== null

export const layoutOf = (state: EditorState): ExcerptLayout | null => {
  const excerpt = state.field(excerptField, false)
  if (!excerpt) return null
  // Beside a sheet it has no caret.
  return excerptLayout(state.doc, excerpt, isBeside(state) ? null : state.selection.main.head)
}

/** The passage (or the head) that is chosen: the selection holds it alone, or the caret is at it. */
export function chosenBlock(state: EditorState, layout = layoutOf(state)): Block | null {
  const { from, to } = state.selection.main
  if (isBeside(state)) {
    const at = state.field(takenField, false)?.at
    return layout?.blocks.find((one) => one.passage >= 0 && one.from === at) ?? null
  }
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
  if (isBeside(view.state)) {
    view.dispatch({
      effects: [setTaken.of({ at: from, words: null }), EditorView.scrollIntoView(from)],
    })
    return
  }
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
  formField,
  takenField,
  EditorView.clipboardOutputFilter.of(copied),
  EditorView.editorAttributes.compute(
    ['selection', excerptField, takenField, excerptConfig, showSourceFacet],
    (state) => {
      const drawn = state.facet(showSourceFacet) ? '' : 'cm-excerpt'
      return { class: drawn && chosenBlock(state) ? 'cm-excerpt cm-at-passage' : drawn }
    },
  ),
]
