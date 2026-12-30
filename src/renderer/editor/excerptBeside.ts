import { EditorSelection, Prec } from '@codemirror/state'
import type { EditorState, Extension } from '@codemirror/state'
import { EditorView, keymap, WidgetType } from '@codemirror/view'
import { shownText, wholeWords } from '@core/excerpts/quote'
import { shownRuns } from '@core/excerpts/read'
import type { ExcerptPassage } from '@core/excerpts/read'
import { el } from './dom'
import {
  choose,
  chosenBlock,
  excerptConfig,
  excerptField,
  formField,
  isBeside,
  layoutOf,
  setTaken,
  takenField,
} from './excerptState'
import { leaveForm } from './excerptTools'
import type { Block } from './excerptLayout'
import { shownContext, wordsToTake } from './excerptTaken'
import { showSourceFacet } from './markup/facets'

/**
 * Choosing a passage, or some of its words, with the pointer; and an excerpt that stands beside a
 * sheet: it is read, and its passages go into the sheet, where the caret stays. The text of its
 * notes can be selected to be copied, and nothing is typed.
 */

const passageAt = (state: EditorState, number: number | undefined): ExcerptPassage | null =>
  state.field(excerptField, false)?.passages[number ?? -1] ?? null

/** Which passages are hidden, as stretches of the text with what is written over and under them. */
export function hiddenStretches(state: EditorState): { from: number; to: number }[] {
  const beside = state.facet(excerptConfig)?.beside
  const layout = layoutOf(state)
  if (!beside?.narrowed || !layout) return []
  const { blocks } = layout
  /** Where a passage begins, with its description. */
  const topOf = (block: Block): number => {
    const note = passageAt(state, block.passage)?.note
    return note ? state.doc.lineAt(note.from).from : block.coverFrom
  }
  const out: { from: number; to: number }[] = []
  blocks.forEach((block, i) => {
    const next = blocks[i + 1]
    const end = next ? topOf(next) - 1 : state.doc.length
    // Under the head stands what the writer says of the whole.
    const from = block.passage < 0 ? block.coverTo + 1 : topOf(block)
    if ((block.passage >= 0 && !beside.isHidden(block.passage)) || from > end) return
    const last = out.at(-1)
    if (last && last.to + 1 >= from) last.to = end
    else out.push({ from, to: end })
  })
  // An empty line by itself is only a gap.
  return out.filter((one) => one.from < one.to)
}

/** Says at the end that not all is shown, and shows it again. */
export class HiddenPassages extends WidgetType {
  constructor(
    private readonly said: string,
    private readonly all: string,
  ) {
    super()
  }

  override eq(other: HiddenPassages): boolean {
    return other.said === this.said && other.all === this.all
  }

  override toDOM(view: EditorView): HTMLElement {
    const root = el('div', 'cm-passages-hidden', `${this.said} `)
    const button = root.appendChild(el('button', 'cm-passage-link', this.all))
    button.type = 'button'
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', () => view.state.facet(excerptConfig)?.beside?.showAll())
    return root
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/* ---- choosing ---- */

/** Where in the words of a passage a point of the window is; null beside them. */
function placeAt(root: Element, x: number, y: number): number | null {
  const range = document.caretPositionFromPoint(x, y)
  const span = range?.offsetNode.parentElement?.closest<HTMLElement>('[data-at]')
  if (!range || !span || !root.contains(span)) return null
  return Number(span.dataset['at']) + range.offset
}

/** How far the pointer goes before a press is a pull over words. */
const PULL = 4

/** A press on a passage: it chooses the passage, and pulled over its words only these. */
export function pressPassage(
  view: EditorView,
  root: HTMLElement,
  block: { from: number; to: number },
  press: MouseEvent,
): void {
  const { state } = view
  const passage = state.field(excerptField)?.passages.find((one) => one.from === block.from)
  if (!passage) return
  const context = shownContext(state, passage)
  const text = shownText(shownRuns(passage, context))
  // One that is folded opens first: its words stand elsewhere then.
  const isFolded = root.classList.contains('folded')
  const start = isFolded ? null : placeAt(root, press.clientX, press.clientY)
  const taken = state.field(takenField)
  if (!isBeside(state)) {
    // Beside its words a press shows the whole passage; at them it stays under the pointer.
    if (start === null) choose(view, block)
    else
      view.dispatch({
        selection: EditorSelection.range(block.from, block.to),
        userEvent: 'select',
      })
    view.focus()
  } else if (taken.at !== passage.from || taken.words)
    view.dispatch({ effects: setTaken.of({ at: passage.from, words: null }) })
  if (start === null) return
  const at = passage.from

  const pick = (from: number, to: number): void => {
    const words = wholeWords(text, from, to)
    const now = view.state.field(takenField)
    if (now.words?.from === words?.from && now.words?.to === words?.to) return
    view.dispatch({ effects: setTaken.of({ at, words: words && { ...words, context } }) })
  }
  if (press.detail > 1) {
    pick(start, Math.min(text.length, start + 1))
    return
  }
  let pulled = false
  const move = (event: MouseEvent): void => {
    if (event.buttons === 0) return stop()
    pulled ||= Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > PULL
    // The passage is drawn anew with every word that is added.
    const now = view.contentDOM.querySelector('.cm-passage.chosen')
    const to = pulled && now ? placeAt(now, event.clientX, event.clientY) : null
    if (to !== null) pick(start, to)
  }
  const stop = (): void => {
    document.removeEventListener('mousemove', move)
    document.removeEventListener('mouseup', stop)
  }
  document.addEventListener('mousemove', move)
  document.addEventListener('mouseup', stop)
}

/** Nothing is chosen any more, and what was open at the passage is closed. */
export function unchoose(view: EditorView): void {
  if (view.state.field(formField, false)) leaveForm(view)
  if (view.state.field(takenField).at !== null)
    view.dispatch({ effects: setTaken.of({ at: null, words: null }) })
}

/** The next passage that is shown, from the chosen one or from the end the key comes from. */
const next =
  (forward: boolean) =>
  (view: EditorView): boolean => {
    const { state } = view
    const beside = state.facet(excerptConfig)?.beside
    if (state.facet(showSourceFacet)) return false
    const shown = layoutOf(state)?.blocks.filter(
      ({ passage }) => passage >= 0 && !beside?.isHidden(passage),
    )
    if (!shown || shown.length === 0) return false
    const at = shown.findIndex((one) => one.from === state.field(takenField).at)
    const to = at < 0 ? (forward ? 0 : shown.length - 1) : at + (forward ? 1 : -1)
    const block = shown[to]
    if (block) choose(view, block)
    return true
  }

const takeChosen = (view: EditorView): boolean => {
  const { state } = view
  const passage = passageAt(state, chosenBlock(state)?.passage)
  const beside = state.facet(excerptConfig)?.beside
  if (!passage || !beside || state.facet(showSourceFacet)) return false
  const words = wordsToTake(state, passage)
  beside.take(view, chosenBlock(state)!.passage, words === '' ? 'figure' : 'quote', words)
  return true
}

const leavePane = (view: EditorView): boolean => {
  const { state } = view
  if (state.field(takenField).at !== null) unchoose(view)
  else state.facet(excerptConfig)?.beside?.leave()
  return true
}

/** Tells which passage is chosen when that changes. */
const telling = EditorView.updateListener.of(({ state, startState }) => {
  const now = chosenBlock(state)?.passage ?? null
  if (state.field(takenField).at === startState.field(takenField).at) return
  // It draws the excerpt anew with other passages: not within this update.
  setTimeout(() => state.facet(excerptConfig)?.beside?.onChoose(now))
})

/** What the view of an excerpt has beside a sheet, with the keys of its tools (`excerptToolKeys`). */
export const excerptReading: Extension = [
  telling,
  Prec.highest(
    keymap.of([
      { key: 'ArrowDown', run: next(true) },
      { key: 'ArrowUp', run: next(false) },
      { key: 'Enter', run: takeChosen },
      { key: 'Escape', run: leavePane },
    ]),
  ),
]
