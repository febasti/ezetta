import { isolateHistory } from '@codemirror/commands'
import { EditorSelection, Prec } from '@codemirror/state'
import type { ChangeDesc, EditorState, Extension, StateEffect } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { moveEdge, sentenceSteps, typedOff } from '@core/excerpts/edit'
import type { Side } from '@core/excerpts/edit'
import { bringBack } from '@core/excerpts/lock'
import { fillPlaces } from '@core/excerpts/make'
import { marksOf } from '@core/excerpts/read'
import type { ExcerptPassage } from '@core/excerpts/read'
import { moveBy } from '@core/excerpts/sheet'
import type { Placed } from '@core/excerpts/sheet'
import { addWithout } from '@core/excerpts/write'
import type { TextChange } from '@core/typst/edit'
import type { LibraryMark } from '@core/zotero/library'
import { besideTools, pickedWords, wordsToTake } from './excerptTaken'
import type { PassageTool, PassageToolId } from './excerptTaken'
import { handForm, pageForm, placeForm, typedForm, wordingForm } from './excerptForms'
import type { FormHost } from './excerptForms'
import {
  atPassage,
  choose,
  chosenBlock,
  excerptConfig,
  excerptField,
  formField,
  formPassage,
  isBeside,
  isSheetText,
  layoutOf,
  openBlock,
  setForm,
  setTaken,
  takenField,
  unlocked,
} from './excerptState'
import type { ExcerptForm, ExcerptTools } from './excerptState'
import type { IconName } from './icons'
import { showSourceFacet } from './markup/facets'
import { fullTree, sourceText } from './source'

/**
 * What can be done with a passage: a sentence more or less, its wording put right beside the page,
 * a page for one that has none, taking it out; and new ones, by hand or from Zotero. These are the
 * only changes of an excerpt that go past its lock, one step of the undo history each.
 */

const toolsOf = (state: EditorState): ExcerptTools | null => {
  const config = state.facet(excerptConfig)
  return state.readOnly && !config?.beside ? null : (config?.tools ?? null)
}

/** Changes the sheet past the lock, in one step, and says how its places have moved. */
function change(
  view: EditorView,
  changes: readonly TextChange[],
  effects: readonly StateEffect<unknown>[] = [],
): ChangeDesc {
  const tr = view.state.update({
    changes,
    effects,
    annotations: [unlocked.of(true), isolateHistory.of('full')],
    ...(changes.length > 0 ? { userEvent: 'input' } : {}),
  })
  view.dispatch(tr)
  return tr.changes
}

const passagesOf = (view: EditorView): readonly ExcerptPassage[] =>
  view.state.field(excerptField, false)?.passages ?? []

/** The marks of a passage as Zotero has them. */
const marksIn = (tools: ExcerptTools, passage: ExcerptPassage): LibraryMark[] =>
  marksOf(passage).flatMap(
    (key) => tools.workOf(passage.work)?.marks.find((mark) => mark.key === key) ?? [],
  )

/* ---- the forms ---- */

/**
 * Closes what is open; `write`: with what was typed in it, which stays open when that cannot be
 * written (null). Says how the places in the sheet have moved.
 */
function closeForm(view: EditorView, write: boolean): ChangeDesc | null {
  const open = view.state.field(formField, false)
  if (!open) return view.state.changes()
  const { form } = open
  const changes = write ? form.changes(view.state) : []
  if (changes === null) return null
  const before = passagesOf(view)
  const hadFocus = form.dom.contains(document.activeElement)
  const chosen = chosenBlock(view.state)
  const moved = change(view, changes, [setForm.of(null)])
  if (open.at === null && changes.length > 0) chooseNew(view, before, moved)
  // A passage that was chosen stays so, also when it has grown by what was typed.
  else if (chosen && chosen.passage >= 0) chooseAgain(view, chosen.passage)
  form.destroy()
  if (hadFocus) view.focus()
  return moved
}

/** Closes what is open as the sheet is left: what was typed is written if it can be. */
export const leaveForm = (view: EditorView): ChangeDesc =>
  closeForm(view, true) ?? closeForm(view, false)!

/** Chooses the first passage that was not there before. */
function chooseNew(view: EditorView, before: readonly ExcerptPassage[], moved: ChangeDesc): void {
  const known = new Set(before.map(({ from }) => moved.mapPos(from, 1)))
  const layout = layoutOf(view.state)
  const added = layout?.blocks.find((one) => one.passage >= 0 && !known.has(one.from))
  if (added) choose(view, added)
}

/** Chooses the passage of this number again, whose length has changed. */
function chooseAgain(view: EditorView, passage: number): void {
  const now = layoutOf(view.state)?.blocks.find((one) => one.passage === passage)
  if (now && chosenBlock(view.state)?.passage !== passage) choose(view, now)
}

function openForm(
  view: EditorView,
  passage: ExcerptPassage | null,
  make: (host: FormHost, passage: ExcerptPassage | null) => ExcerptForm,
): void {
  const tools = toolsOf(view.state)
  if (!tools) return
  // The passage may stand elsewhere once what is open was written.
  const moved = leaveForm(view)
  const at = passage && moved.mapPos(passage.from, 1)
  const now = passagesOf(view).find((one) => one.from === at) ?? null
  if (passage && !now) return
  const form = make(
    {
      view,
      tools,
      finish: () => void closeForm(view, true),
      cancel: () => void closeForm(view, false),
    },
    now,
  )
  const opened = setForm.of(now ? atPassage(form, now) : { form, at: null, keys: '' })
  if (view.state.facet(excerptConfig)?.beside)
    view.dispatch({ effects: now ? [opened, setTaken.of({ at: now.from, words: null })] : opened })
  else
    view.dispatch({
      effects: opened,
      ...(now ? { selection: EditorSelection.range(now.from, now.to), userEvent: 'select' } : {}),
      scrollIntoView: true,
    })
  form.focus()
}

/** A passage typed in by hand has no mark in Zotero, and its page is part of what was typed. */
const isByHand = (passage: ExcerptPassage): boolean => marksOf(passage).length === 0

export function correct(view: EditorView, passage: ExcerptPassage, pageFirst = false): void {
  openForm(view, passage, (host, now) => {
    if (typedOff(now!)) return typedForm(host, now!)
    if (isByHand(now!)) return handForm(host, now!.work ?? '', now, pageFirst)
    const { context } = view.state.facet(excerptConfig)!
    return wordingForm(host, now!, context, marksIn(host.tools, now!))
  })
}

/** Shows the page a passage is on, or closes it again. */
export function togglePage(view: EditorView, passage: ExcerptPassage): void {
  const open = view.state.field(formField, false)
  if (open?.form.kind === 'page' && formPassage(view.state, open) === passage) {
    closeForm(view, false)
    return
  }
  const tools = toolsOf(view.state)
  const marks = tools ? marksIn(tools, passage) : []
  if (marks.length > 0) openForm(view, passage, (host, now) => pageForm(host, now!, marks))
}

/**
 * Names the page of a passage without one. Where Zotero knows only which page of the PDF it is,
 * the writer is asked once for the number printed there, which then counts for the whole file.
 */
export function askPlace(view: EditorView, passage: ExcerptPassage): void {
  const tools = toolsOf(view.state)
  const excerpt = view.state.field(excerptField)
  if (!tools || !excerpt) return
  if (isByHand(passage)) return correct(view, passage, true)
  const known = tools.workOf(passage.work)
  const fill = (work = known): void => {
    const now = view.state.field(excerptField)
    if (now && work) change(view, fillPlaces(now, work, tools.language))
  }
  if (known && fillPlaces({ passages: [passage] }, known, tools.language).length > 0) return fill()
  const mark = marksIn(tools, passage).find((one) => one.page.state === 'unknown')
  const count = mark?.page.state === 'unknown' ? mark.page.count : null
  openForm(view, passage, (host, now) =>
    placeForm(
      host,
      now!,
      mark && count !== null ? { mark, count } : null,
      (printed) =>
        void tools.setPrinted(mark!, printed).then((work) => {
          if (!work) return
          closeForm(view, false)
          fill(work)
        }),
    ),
  )
}

/**
 * Asks for the number that is printed on the page of a mark before its passage goes into the text;
 * null stands for a citation without a page. Nothing is written into the excerpt.
 */
export function askPrinted(
  view: EditorView,
  passage: ExcerptPassage,
  asked: { mark: LibraryMark; count: number },
  answer: (printed: number | null) => void,
): void {
  const say = (printed: number | null): void => {
    closeForm(view, false)
    answer(printed)
  }
  openForm(view, passage, (host, now) => placeForm(host, now!, asked, say, () => say(null)))
}

/** Opens the fields for a passage that is typed in, or closes them when nothing was typed. */
export function byHand(view: EditorView): void {
  const open = view.state.field(formField, false)
  if (open?.at === null) {
    open.form.focus()
    return
  }
  const work = view.state.field(excerptField, false)?.work
  if (work) openForm(view, null, (host) => handForm(host, work, null, true))
}

/* ---- what is not in it ---- */

/** Does something with the text that brings new passages, and chooses the first of them. */
export function putIn(view: EditorView, changes: readonly TextChange[]): void {
  const before = passagesOf(view)
  chooseNew(view, before, change(view, changes))
}

/** Brings passages back that were taken out, as they were. */
export const putBack = (view: EditorView, passages: readonly ExcerptPassage[]): void =>
  putIn(view, passages.flatMap(bringBack))

/** Leads to the passage that has a mark. */
export function chooseMark(view: EditorView, key: string): void {
  const passage = passagesOf(view).find((one) => marksOf(one).includes(key))
  if (passage) choose(view, passage)
  view.focus()
}

/** Leaves marks out of the excerpt: they are not offered again. */
export function leaveOut(view: EditorView, keys: readonly string[]): void {
  const excerpt = view.state.field(excerptField)
  const named = excerpt && addWithout(excerpt, keys)
  if (named) change(view, [named])
}

/* ---- the tools of a chosen passage ---- */

const EDGES: Partial<Record<PassageToolId, [Side, boolean]>> = {
  moreBefore: ['before', true],
  lessBefore: ['before', false],
  moreAfter: ['after', true],
  lessAfter: ['after', false],
}

export function passageTools(state: EditorState, passage: ExcerptPassage): PassageTool[] {
  const tools = toolsOf(state)
  const config = state.facet(excerptConfig)
  if (!tools || !config) return []
  const { labels } = tools
  const hasPage = marksIn(tools, passage).length > 0
  if (config.beside) {
    const { copy, correct, typeOff, openPage: page } = labels
    return besideTools(passage, config.beside, { copy, page, correct, typeOff }, hasPage)
  }
  const { sheet, sorting } = config
  const out: PassageTool[] = []
  if (sorting)
    out.push({
      id: 'sort',
      label: sorting.label,
      icon: 'chevron-down',
      disabled: false,
      named: true,
    })
  if (sheet?.hasOrigin(passage))
    out.push({ id: 'origin', label: sheet.labels.origin, icon: 'notebook', disabled: false })
  const picture = typedOff(passage) !== null
  // Only this view shows how far a passage goes.
  if (config.context === 'sentence' && !picture && !isByHand(passage)) {
    const steps = sentenceSteps(passage)
    const add = (id: PassageToolId, icon: IconName, enabled: boolean): void => {
      const apart = id === 'moreBefore'
      out.push({ id, label: labels[id as 'moreBefore'], icon, disabled: !enabled, apart })
    }
    // A sentence can be left out again only where one was taken in.
    add('moreBefore', 'row-insert-top', steps.before.more)
    if (steps.before.less) add('lessBefore', 'chevron-down', true)
    add('moreAfter', 'row-insert-bottom', steps.after.more)
    if (steps.after.less) add('lessAfter', 'chevron-up', true)
  }
  out.push({ id: 'copy', label: labels.copy, icon: 'copy', disabled: false, apart: true })
  if (hasPage)
    out.push({ id: 'page', label: labels.openPage, icon: 'book-2', disabled: false, apart: true })
  // Its wording is put right in the excerpt, against the page.
  if (sheet) {
    const { remove } = sheet.labels
    out.push({ id: 'takeOut', label: remove, icon: 'trash', disabled: false, apart: true })
    return out
  }
  const correct = picture ? labels.typeOff : labels.correct
  out.push(
    { id: 'correct', label: correct, icon: 'pencil', disabled: false, apart: true },
    { id: 'takeOut', label: labels.takeOut, icon: 'trash', disabled: false, apart: true },
  )
  return out
}

/** `button`: what was pressed, for what opens under it. */
export function runPassageTool(view: EditorView, id: PassageToolId, button?: HTMLElement): void {
  const { state } = view
  const block = chosenBlock(state)
  const passage = block && state.field(excerptField)?.passages[block.passage]
  if (!passage) return
  const { beside, tools, sheet, sorting } = state.facet(excerptConfig)!
  const edge = EDGES[id]
  if (id === 'copy') tools?.copy(passage, wordsToTake(state, passage))
  else if (id === 'quote' || id === 'block' || id === 'cite' || id === 'figure')
    beside?.take(view, block.passage, id, wordsToTake(state, passage))
  else if (id === 'sort') sorting?.sort(view, passage, button ?? view.contentDOM)
  else if (id === 'origin') sheet?.openOrigin(passage)
  else if (id === 'correct' && beside) beside.correct?.(block.passage)
  else if (edge) {
    change(view, moveEdge(sourceText(state), passage, ...edge))
    chooseAgain(view, block.passage)
  } else if (id === 'page') togglePage(view, passage)
  else if (id === 'correct') correct(view, passage)
  else {
    closeForm(view, false)
    view.dispatch({ changes: view.state.selection.main, userEvent: 'delete' })
    view.focus()
  }
}

/* ---- moving a passage of a sheet ---- */

/** Puts a passage somewhere else in its sheet, with its description, and chooses it there. */
export function movePassage(view: EditorView, placed: Placed | null): void {
  if (!placed) return
  view.dispatch({
    changes: placed.changes,
    annotations: [unlocked.of(true), isolateHistory.of('full')],
    userEvent: 'move',
  })
  const now = layoutOf(view.state)?.blocks.find((one) => one.from === placed.at)
  if (now) choose(view, now)
}

/** Alt and an arrow key move the passage past the next thing over or under it. */
const step =
  (down: boolean) =>
  (view: EditorView): boolean => {
    const { state } = view
    if (!isSheetText(state) || state.readOnly || state.facet(showSourceFacet)) return false
    const block = openBlock(state)
    const excerpt = state.field(excerptField)
    const passage = block && excerpt?.passages[block.passage]
    if (!passage) return false
    movePassage(view, moveBy(fullTree(state), sourceText(state), excerpt!, passage, down))
    return true
  }

/** Tab at a chosen passage leads to its tools. */
const toTools = (view: EditorView): boolean => {
  if (view.state.facet(showSourceFacet) || !chosenBlock(view.state)) return false
  const first = view.contentDOM.querySelector<HTMLElement>(
    '.cm-passage.chosen [data-tool]:not(:disabled)',
  )
  first?.focus()
  return first !== null
}

/** Another passage is chosen, or the source is shown: what was open is written and closed. */
const following = EditorView.updateListener.of(({ state, startState, view }) => {
  const open = state.field(formField, false)
  if (!open) return
  const passage = formPassage(state, open)
  const chosen = chosenBlock(state)
  const isGone = open.at !== null && passage === null
  const isLeft =
    open.at !== null &&
    chosen !== null &&
    chosen.passage >= 0 &&
    (state.selection !== startState.selection ||
      state.field(takenField) !== startState.field(takenField)) &&
    chosen.from !== passage?.from
  if (!isGone && !isLeft && !state.facet(showSourceFacet)) return
  setTimeout(() => {
    if (view.dom.isConnected && view.state.field(formField, false) === open) leaveForm(view)
  })
})

/** Escape gives the whole passage again, where only some of its words are chosen. */
const wholeAgain = (view: EditorView): boolean => {
  const { state } = view
  const block = state.facet(showSourceFacet) ? null : chosenBlock(state)
  const passage = block && state.field(excerptField)?.passages[block.passage]
  if (!passage || !pickedWords(state, passage)) return false
  const at = isBeside(state) ? passage.from : null
  view.dispatch({ effects: setTaken.of({ at, words: null }) })
  return true
}

/** A passage that is chosen alone, or the words chosen in it, is copied as a quotation with its citation. */
const copyChosen = Prec.highest(
  EditorView.domEventHandlers({
    copy: (event, view) => {
      const { state } = view
      if (state.facet(showSourceFacet) || (event.target as Element).closest('.cm-excerpt-form'))
        return false
      if ((chosenBlock(state)?.passage ?? -1) < 0) return false
      event.preventDefault()
      runPassageTool(view, 'copy')
      return true
    },
  }),
)

export const excerptToolKeys: Extension = [
  following,
  copyChosen,
  Prec.highest(
    keymap.of([
      { key: 'Tab', run: toTools },
      { key: 'Escape', run: wholeAgain },
      { key: 'Alt-ArrowUp', run: step(false) },
      { key: 'Alt-ArrowDown', run: step(true) },
    ]),
  ),
]
