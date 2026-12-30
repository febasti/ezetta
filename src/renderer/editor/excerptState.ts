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
import type { Extension, Line, TransactionSpec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import type { Piece } from '@core/bib/reference'
import { guard } from '@core/excerpts/lock'
import {
  marksOf,
  mayHoldPassages,
  plainPassage,
  readExcerpt,
  readPassages,
} from '@core/excerpts/read'
import type { Excerpt, ExcerptContext, ExcerptPassage } from '@core/excerpts/read'
import type { TextChange } from '@core/typst/edit'
import type { LibraryMark, MarkedWork } from '@core/zotero/library'
import { besideBlock, besideInSheet, excerptLayout, sheetLayout } from './excerptLayout'
import type { Block, ExcerptLayout } from './excerptLayout'
import { showSourceFacet } from './markup/facets'
import { fullTree, sourceText } from './source'
import type { ShownPage } from './pageSheet'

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
    /** What stands on the free lines: over a passage, on the first one, and on the last. */
    describe: string
    intro: string
    note: string
  }
  /** Where a picture of the project is loaded from. */
  assetUrl: (path: string) => string | null
  /** What can be done with the passages; not where an excerpt is only shown. */
  tools?: ExcerptTools
  /** It stands beside a sheet that is written in: it is only read, and its passages go into that. */
  beside?: ExcerptBeside
  /** This is no excerpt but a sheet of the writer's with passages in it. */
  sheet?: SheetPassages
  /** The scrapsheets the passages of an excerpt are sorted into. */
  sorting?: ExcerptSorting
}

/** What a sheet needs to know of its passages, which can be of several works. */
export interface SheetPassages {
  /** Whose words they are, in a word: "Simmel". */
  author: (work: string | null) => string
  /** Where a passage is cited in the text. */
  links: (passage: ExcerptPassage) => PassageLink[]
  /** Whether its work has an excerpt, and the way to the passage there. */
  hasOrigin: (passage: ExcerptPassage) => boolean
  openOrigin: (passage: ExcerptPassage) => void
  /** A press on a passage where the sheet is only read opens the sheet there. */
  open?: (at: number) => void
  labels: { origin: string; remove: string; move: string }
}

/** Where else a passage stands: "Zitiert in", "Das Tempo der Stadt". */
export interface PassageLink {
  said: string
  name: string
  /** It is cited there; otherwise it is only sorted into a sheet. */
  cited: boolean
  open: () => void
}

/** All places a passage says it stands at, too. */
export const linksOf = (
  { sheet, sorting, beside }: ExcerptConfig,
  passage: ExcerptPassage,
  number: number,
): PassageLink[] =>
  sheet?.links(passage) ?? sorting?.links(passage) ?? [beside?.use(number) ?? []].flat()

export interface ExcerptSorting {
  /** Where a passage is already, a place in each sheet, and where it is cited. */
  links: (passage: ExcerptPassage) => PassageLink[]
  /** Asks where it shall go, under the button that was pressed. */
  sort: (view: EditorView, passage: ExcerptPassage, button: HTMLElement) => void
  label: string
}

/** What a passage gives to the text: a quotation in it or as a block, its citation, or its picture. */
export type TakeKind = 'quote' | 'block' | 'cite' | 'figure'

/** What an excerpt, or a scrapsheet with passages, needs beside a sheet. Passages are named by their number. */
export interface ExcerptBeside {
  /** Where a passage stands in the text already. */
  use: (passage: number) => PassageLink | null
  isHidden: (passage: number) => boolean
  /** Whether only some of the passages are shown: the word about the whole is hidden with them. */
  narrowed: boolean
  showAll: () => void
  /** Another passage was chosen, or none. */
  onChoose: (passage: number | null) => void
  take: (view: EditorView, passage: number, kind: TakeKind, words: string) => void
  /** Moves the editor over to put the wording right there; null where that is not done. */
  correct: ((passage: number) => void) | null
  /** Goes back to the text. */
  leave: () => void
  labels: Record<TakeKind, string> & {
    hidden: (count: number) => string
    showAll: string
  }
}

/** What the passages' tools need from outside the text, and what they are called. */
export interface ExcerptTools {
  language: string
  /** A work with its marks in Zotero, while they are known. */
  workOf: (key: string | null) => MarkedWork | null
  /** What stands under the title: the edge of the book, and what is not in the excerpt. Null in a sheet. */
  overview: HTMLElement | null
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

function read(state: EditorState): Excerpt | null {
  const config = state.facet(excerptConfig)
  if (!config) return null
  const doc = sourceText(state)
  if (!config.sheet) return readExcerpt(fullTree(state), doc)
  // Most sheets have no passage, and this is asked with every key.
  if (!mayHoldPassages(doc)) return null
  const held = readPassages(fullTree(state), doc)
  return held.passages.length + held.out.length > 0 ? held : null
}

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
/**
 * Whether the writer pressed the prompt over the chosen passage: what is typed goes there anyway,
 * and now it looks like the field it is, with a caret. Any other change ends that.
 */
export const setPrompt = StateEffect.define<boolean>()
export const promptField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setPrompt)) return effect.value
    return value && !tr.docChanged && !tr.selection
  },
})
export const isBeside = (state: EditorState): boolean =>
  state.facet(excerptConfig)?.beside !== undefined

/** Whether this is the text of an excerpt: it is no part of the document, so it refers to nothing in it. */
export const isExcerptText = (state: EditorState): boolean =>
  state.facet(excerptConfig) !== null && !isSheetText(state)

/** Whether this is a sheet of the writer's, in which passages can stand between everything else. */
export const isSheetText = (state: EditorState): boolean =>
  state.facet(excerptConfig)?.sheet !== undefined

export const layoutOf = (state: EditorState): ExcerptLayout | null => {
  const excerpt = state.field(excerptField, false)
  if (!excerpt) return null
  if (isSheetText(state)) return sheetLayout(state.doc, excerpt)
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

/**
 * The passage that is worked on: the chosen one, or the one whose description the caret is in.
 */
export function openBlock(state: EditorState, layout = layoutOf(state)): Block | null {
  const chosen = chosenBlock(state, layout)
  if (chosen || !layout || isBeside(state)) return chosen
  const { from, to } = state.selection.main
  const at = state
    .field(excerptField)!
    .passages.findIndex(({ note }) => note && note.from <= from && to <= note.to)
  return layout.blocks.find((one) => at >= 0 && one.passage === at) ?? null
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
  const inSheet = isSheetText(state)
  const source = state.facet(showSourceFacet)
  if (source && !inSheet) return []
  const changes: TextChange[] = []
  tr.changes.iterChanges((from, to, _from, _to, insert) => {
    changes.push({ from, to, insert: insert.toString() })
  }, true)
  const guarded = guard(excerpt, sourceText(state), changes, inSheet)
  if (!guarded) return tr
  if (!source && !BY_HAND.some((event) => tr.isUserEvent(event)) && chosenBlock(state)) return []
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

const beside = (state: EditorState, layout: ExcerptLayout, block: Block, forward: boolean) =>
  (isSheetText(state) ? besideInSheet : besideBlock)(state.doc, layout, block, forward)

/** From a chosen passage the arrow keys lead to the text beside it. */
const leave =
  (forward: boolean) =>
  (view: EditorView): boolean => {
    const { state } = view
    const layout = layoutOf(state)
    const block = layout && !state.facet(showSourceFacet) ? chosenBlock(state, layout) : null
    if (!layout || !block) return false
    const at = beside(state, layout, block, forward)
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
    if (isSheetText(state)) {
      const line = state.doc.lineAt(main.head)
      if (moved.head >= line.from && moved.head <= line.to && moved.head !== main.head) return false
      const next = nextInSheet(state, line, forward)
      if (next) choose(view, next)
      return next !== null
    }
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

/**
 * Chooses a passage that was pressed. It is in sight already, so nothing moves: neither is it
 * scrolled to, nor does it leave the pointer when lines over it take less room without the caret.
 */
export function chooseInPlace(view: EditorView, block: { from: number; to: number }): void {
  const { from, to } = block
  const topOf = (): number | null => {
    const shown = [...view.contentDOM.querySelectorAll('.cm-passage')]
    return shown.find((one) => view.posAtDOM(one) === from)?.getBoundingClientRect().top ?? null
  }
  const before = topOf()
  view.dispatch(
    isBeside(view.state)
      ? { effects: setTaken.of({ at: from, words: null }) }
      : { selection: EditorSelection.range(from, to), userEvent: 'select' },
  )
  view.requestMeasure({
    read: () => {
      const after = topOf()
      return before === null || after === null ? 0 : after - before
    },
    write: (moved) => {
      if (Math.abs(moved) >= 1) view.scrollDOM.scrollTop += moved
    },
  })
}

/** While the prompt is written on, the keys that would act on the passage only leave it. */
const promptKeys = EditorView.domEventHandlers({
  keydown: (event, view) => {
    if (!view.state.field(promptField)) return false
    if (!['Backspace', 'Delete', 'Enter', 'Escape'].includes(event.key)) return false
    view.dispatch({ effects: setPrompt.of(false) })
    return true
  },
})

/**
 * Enter at a passage begins a paragraph under it: on the line that is there, or on a new one. At
 * the end of its description it goes on to the passage.
 */
function enter(view: EditorView): boolean {
  const { state } = view
  const layout = state.facet(showSourceFacet) ? null : layoutOf(state)
  if (!layout) return false
  const block = chosenBlock(state, layout)
  if (!block) {
    const { from, to } = state.selection.main
    const { passages } = state.field(excerptField)!
    const at = from === to ? passages.findIndex((one) => one.note?.to === from) : -1
    const described = layout.blocks.find((one) => at >= 0 && one.passage === at)
    if (described) choose(view, described)
    return described !== undefined
  }
  const at = beside(state, layout, block, true)
  // In a sheet what follows is a paragraph of its own already.
  const isFree = at !== null && (!isSheetText(state) || state.doc.lineAt(at).text.trim() === '')
  if (isFree) return leave(true)(view)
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

/**
 * In a sheet the empty line between a passage and the text beside it is only the gap: from the end
 * of a paragraph Right leads to the passage behind it, and Left the other way.
 */
const toSide =
  (forward: boolean) =>
  (view: EditorView): boolean => {
    const { state } = view
    const { main } = state.selection
    if (!main.empty || !isSheetText(state) || state.facet(showSourceFacet)) return false
    const line = state.doc.lineAt(main.head)
    if (main.head !== (forward ? line.to : line.from)) return false
    const next = nextInSheet(state, line, forward)
    if (next) choose(view, next)
    return next !== null
  }

/** The passage beside a line of a sheet, with nothing but empty lines between them. */
function nextInSheet(state: EditorState, line: Line, forward: boolean): Block | null {
  const layout = layoutOf(state)
  if (!layout) return null
  const { from, to } = line
  const here = { passage: -1, from, to, coverFrom: from, coverTo: to }
  if (besideInSheet(state.doc, layout, here, forward) !== null) return null
  const { blocks } = layout
  return (
    (forward ? blocks.find((one) => one.from > to) : blocks.findLast((one) => one.to < from)) ??
    null
  )
}

/** What is typed at a chosen passage is its description (`guard` puts it there). */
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
  Prec.highest(promptKeys),
  Prec.highest(typeNote),
  Prec.highest(
    keymap.of([
      { key: 'ArrowDown', run: (view) => leave(true)(view) || toPassage(true)(view) },
      { key: 'ArrowRight', run: (view) => leave(true)(view) || toSide(true)(view) },
      { key: 'ArrowUp', run: (view) => leave(false)(view) || toPassage(false)(view) },
      { key: 'ArrowLeft', run: (view) => leave(false)(view) || toSide(false)(view) },
      { key: 'Enter', run: enter },
    ]),
  ),
]

/** What makes a view an excerpt's; `config` in a compartment where it changes. */
export const excerptView: Extension = [
  excerptField,
  formField,
  takenField,
  promptField,
  EditorView.clipboardOutputFilter.of(copied),
  EditorView.editorAttributes.compute(
    ['selection', excerptField, takenField, excerptConfig, showSourceFacet],
    (state) => {
      // A sheet has the margin for the sources only while there are passages in it.
      const isPlain = state.facet(showSourceFacet) || !state.field(excerptField)
      const drawn = isPlain
        ? ''
        : isSheetText(state)
          ? 'cm-excerpt cm-sheet-passages'
          : 'cm-excerpt'
      return { class: drawn && chosenBlock(state) ? `${drawn} cm-at-passage` : drawn }
    },
  ),
]
