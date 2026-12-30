import { EditorSelection, Facet, StateEffect, StateField } from '@codemirror/state'
import type { ChangeDesc, EditorState, Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import type { ViewUpdate } from '@codemirror/view'
import { lockedParts } from '@core/excerpts/read'
import { inWords } from '@core/search/hidden'
import { needsLimit, SLOW, SUPERSEDED } from '@core/search/job'
import type { AnswerOf, SearchJob } from '@core/search/job'
import { compileSearch, findMatches, replacementFor, replacementsFor } from '@core/search/search'
import type { SearchOptions, SearchResult, TextMatch } from '@core/search/search'
import { excerptField } from './excerptState'
import { sourceText } from './source'

/**
 * Find and replace in the open sheet. The editor keeps the matches of the current query
 * and draws them; the bar around it (a Svelte component) only sets the query and asks for the next
 * match. Matches are found in the source text, so a match inside hidden syntax is selected like any
 * other, which reveals it.
 *
 * A regular expression is searched for by a worker under a time limit (`SearchConfig.limited`),
 * since one that runs away would hold the window: its matches come a moment after the question.
 * Until then the state is `awaiting`, with the matches of the text before in their new places (so
 * nothing flickers while the writer types in the sheet), and nothing is replaced or stepped to.
 */

export interface SearchState {
  options: SearchOptions | null
  matches: readonly TextMatch[]
  /** Index of the match the bar points at, or -1. */
  current: number
  invalid: boolean
  truncated: boolean
  /**
   * The matches are being looked for by the worker: for a new query (`'query'`: the first match is
   * then shown) or for a text that changed (`'text'`).
   */
  awaiting: false | 'query' | 'text'
  /** The search was stopped at its time limit: the expression takes too long on this text. */
  slow: boolean
}

const EMPTY: SearchState = {
  options: null,
  matches: [],
  current: -1,
  invalid: false,
  truncated: false,
  awaiting: false,
  slow: false,
}

/** Sets the query, or ends the search with null. */
const setSearch = StateEffect.define<SearchOptions | null>()
/** Points at the first match that starts at or after a position (wrapping around). */
const focusFrom = StateEffect.define<number>()
const focusIndex = StateEffect.define<number>()
/** What the worker found, or that it was stopped at its limit. */
const found = StateEffect.define<SearchResult | typeof SLOW>()

/** The matches of the text before, where they are after a change; what was changed away is left out. */
function moved(matches: readonly TextMatch[], changes: ChangeDesc): TextMatch[] {
  const out: TextMatch[] = []
  for (const match of matches) {
    const from = changes.mapPos(match.from, 1)
    const to = changes.mapPos(match.to, -1)
    if (to > from) out.push({ from, to })
  }
  return out
}

function firstFrom(matches: readonly TextMatch[], pos: number): number {
  const at = matches.findIndex((m) => m.from >= pos)
  return at >= 0 ? at : matches.length > 0 ? 0 : -1
}

export const searchField = StateField.define<SearchState>({
  create: () => EMPTY,
  update(value, tr) {
    let options = value.options
    let anchor: number | null = null
    let index: number | null = null
    let recompute = tr.docChanged
    let asked = false
    let answer: SearchResult | typeof SLOW | null = null
    for (const effect of tr.effects) {
      if (effect.is(found)) answer = effect.value
      else if (effect.is(setSearch)) {
        options = effect.value
        recompute = true
        asked = true
        const before = value.matches[value.current]
        anchor = before ? tr.changes.mapPos(before.from, -1) : tr.state.selection.main.from
      } else if (effect.is(focusFrom)) anchor = effect.value
      else if (effect.is(focusIndex)) index = effect.value
    }
    if (!options) return value.options === null ? value : EMPTY
    let { matches, invalid, truncated, awaiting, slow } = value
    if (recompute) {
      if (anchor === null) {
        const before = value.matches[value.current]
        anchor = before ? tr.changes.mapPos(before.from, -1) : tr.state.selection.main.from
      }
      if (tr.state.facet(searchConfig).limited && needsLimit(options)) {
        // The worker is asked (by `asker`, which sees this state); an answer that is under way
        // is for a text or a query that is no longer there.
        answer = null
        invalid = compileSearch(options) === null
        matches = asked || invalid ? [] : moved(value.matches, tr.changes)
        truncated = !asked && !invalid && value.truncated
        awaiting = invalid ? false : asked || value.awaiting === 'query' ? 'query' : 'text'
        slow = false
      } else {
        const result = findMatches(sourceText(tr.state), options)
        matches = result.matches
        invalid = result.invalid
        truncated = result.truncated
        awaiting = false
        slow = false
      }
    }
    if (answer !== null && awaiting) {
      slow = answer === SLOW
      matches = answer === SLOW ? [] : answer.matches
      truncated = answer !== SLOW && answer.truncated
      awaiting = false
      if (anchor === null) {
        const before = value.matches[value.current]
        anchor = before ? before.from : tr.state.selection.main.from
      }
    }
    let current = value.current
    if (index !== null) current = Math.min(index, matches.length - 1)
    else if (anchor !== null) current = firstFrom(matches, anchor)
    if (
      matches === value.matches &&
      current === value.current &&
      options === value.options &&
      awaiting === value.awaiting &&
      slow === value.slow
    )
      return value
    return { options, matches, current, invalid, truncated, awaiting, slow }
  },
  provide: (field) =>
    EditorView.decorations.compute([field], (state) => {
      const { matches, current } = state.field(field)
      return Decoration.set(
        matches.map((m, i) =>
          Decoration.mark({
            class: i === current ? 'cm-search-match cm-search-current' : 'cm-search-match',
          }).range(m.from, m.to),
        ),
        true,
      )
    }),
})

export interface SearchConfig {
  /** Called with the new state whenever it changed, for the bar's counter. */
  onState: (state: SearchState) => void
  /**
   * Does a search under a time limit, away from the window (`lib/limitedSearch.ts`). Without it
   * every search is done at once, here.
   */
  limited?: <J extends SearchJob>(
    job: J,
    key?: string,
  ) => Promise<AnswerOf<J> | typeof SLOW | typeof SUPERSEDED>
}

const searchConfig = Facet.define<SearchConfig, SearchConfig>({
  combine: (values) => values[0] ?? { onState: () => {} },
})

const searchTheme = EditorView.baseTheme({
  '.cm-search-match': { backgroundColor: 'var(--color-selection)', borderRadius: 'var(--r-sm)' },
  '.cm-search-match.cm-search-current': {
    backgroundColor: 'var(--color-accent)',
    color: 'var(--color-on-accent)',
  },
})

/** The match to stand at once the worker has answered: asked for while the matches were awaited. */
const wanted = new WeakMap<EditorView, MatchPlace>()
/** Who waits for the worker's answer (`searchSettled`). */
const waiters = new WeakMap<EditorView, (() => void)[]>()
let askers = 0

function release(view: EditorView): void {
  const waiting = waiters.get(view)
  if (!waiting) return
  waiters.delete(view)
  for (const go of waiting) go()
}

/**
 * Resolves when the matches of the view are known: at once, unless the worker is looking. What the
 * writer asks for in that moment (the next match, a replacement) is done when it has answered.
 */
export function searchSettled(view: EditorView): Promise<void> {
  if (!stateOf(view).awaiting) return Promise.resolve()
  return new Promise((resolve) => {
    waiters.set(view, [...(waiters.get(view) ?? []), resolve])
  })
}

/**
 * Asks the worker whenever the state awaits matches, and hands its answer to the state: unless the
 * text or the query is another one by then, whose own answer is under way.
 */
const asker = ViewPlugin.fromClass(
  class {
    private readonly key = `find:${(askers += 1)}`
    private gone = false

    constructor(private readonly view: EditorView) {
      this.ask(view)
    }

    update(update: ViewUpdate): void {
      const state = update.state.field(searchField)
      const before = update.startState.field(searchField)
      if (!state.awaiting) return release(update.view)
      if (update.docChanged || state.options !== before.options || !before.awaiting)
        this.ask(update.view)
    }

    destroy(): void {
      this.gone = true
      release(this.view)
    }

    private ask(view: EditorView): void {
      const { options, awaiting } = stateOf(view)
      const limited = view.state.facet(searchConfig).limited
      if (!awaiting || !options || !limited) return
      const { doc } = view.state
      const current = (): boolean =>
        !this.gone && view.state.doc === doc && stateOf(view).options === options
      void limited({ kind: 'find', text: sourceText(view.state), options }, this.key).then(
        (answer) => {
          if (answer === SUPERSEDED || !current()) return
          view.dispatch({ effects: found.of(answer) })
          const place = wanted.get(view)
          wanted.delete(view)
          const { matches, current: at } = stateOf(view)
          if (place) selectMatch(view, place)
          else if (awaiting === 'query' && matches[at])
            view.dispatch({ effects: scrollTo(matches[at]) })
        },
        (cause: unknown) => {
          // The worker could not be started: said as a search that could not be done.
          console.error('search worker', cause)
          if (current()) view.dispatch({ effects: found.of(SLOW) })
        },
      )
    }
  },
)

export function searchExtension(config: SearchConfig): Extension {
  return [
    searchConfig.of(config),
    searchField,
    asker,
    searchTheme,
    EditorView.updateListener.of((update) => {
      const state = update.state.field(searchField)
      if (state !== update.startState.field(searchField)) config.onState(state)
    }),
  ]
}

// --- commands --------------------------------------------------------------------------------------------------

const stateOf = (view: EditorView): SearchState => view.state.field(searchField)

function scrollTo(match: TextMatch): StateEffect<unknown> {
  return EditorView.scrollIntoView(EditorSelection.range(match.from, match.to), { y: 'center' })
}

/** Sets the query. The first match from the caret on is pointed at and scrolled into view. */
export function setQuery(view: EditorView, options: SearchOptions | null): void {
  wanted.delete(view)
  view.dispatch({ effects: setSearch.of(options) })
  const { matches, current } = stateOf(view)
  const match = matches[current]
  if (match) view.dispatch({ effects: scrollTo(match) })
}

/** Selects a match and scrolls to it. The text becomes the selection, so closing the bar leaves it there. */
function select(view: EditorView, index: number): void {
  const match = stateOf(view).matches[index]
  if (!match) return
  view.dispatch({
    selection: EditorSelection.range(match.from, match.to),
    effects: [focusIndex.of(index), scrollTo(match)],
    userEvent: 'select.search',
  })
}

/** Moves to the next or the previous match, starting from the current one and wrapping around. */
export function findNext(view: EditorView, forward: boolean): void {
  const { matches, current, awaiting } = stateOf(view)
  if (matches.length === 0 || awaiting) return
  const sel = view.state.selection.main
  let index: number
  if (current >= 0 && matches[current]!.from === sel.from && matches[current]!.to === sel.to)
    index = (current + (forward ? 1 : -1) + matches.length) % matches.length
  else if (forward) index = firstFrom(matches, sel.to)
  else {
    index = matches.findLastIndex((m) => m.to <= sel.from)
    if (index < 0) index = matches.length - 1
  }
  select(view, index)
}

/**
 * Whether a step would go around the end of the sheet (or the sheet has no match): where a search
 * of several sheets goes on in the next one.
 */
export function stepLeaves(view: EditorView, forward: boolean): boolean {
  const { matches, current } = stateOf(view)
  if (matches.length === 0) return true
  const sel = view.state.selection.main
  const at = matches[current]
  if (at && at.from === sel.from && at.to === sel.to)
    return forward ? current === matches.length - 1 : current === 0
  return forward ? !matches.some((m) => m.from >= sel.to) : !matches.some((m) => m.to <= sel.from)
}

/**
 * A match of a sheet to stand at: its number among the sheet's matches (from 0) where that is
 * known, else the first that starts at `from` or after it; or the sheet's last one.
 *
 * The number is the safer of the two for a sheet that was searched as it is on disk: the editor
 * reads every line ending as one character, so in a file with Windows line endings a position on
 * disk lies behind the same place in the editor, by one for every line before it.
 */
export type MatchPlace = { from: number; index?: number } | { last: true }

/** Selects one match of the sheet; while the matches are awaited, as soon as they are there. */
export function selectMatch(view: EditorView, place: MatchPlace): void {
  const { matches, awaiting } = stateOf(view)
  if (awaiting) {
    wanted.set(view, place)
    return
  }
  if (matches.length === 0) return
  if ('last' in place) select(view, matches.length - 1)
  else if (place.index !== undefined) select(view, Math.min(place.index, matches.length - 1))
  else select(view, firstFrom(matches, place.from))
}

/** Replaces the current match and moves on to the next one. Returns false when there was none. */
export function replaceCurrent(view: EditorView, replacement: string): boolean {
  const { options, matches, current, awaiting } = stateOf(view)
  const match = matches[current]
  if (!options || !match || awaiting) return false
  const insert = replacementFor(view.state.doc.toString(), match, options, replacement)
  const end = match.from + insert.length
  view.dispatch({
    changes: { from: match.from, to: match.to, insert },
    selection: EditorSelection.cursor(end),
    effects: focusFrom.of(end),
    userEvent: 'input.replace',
  })
  const next = stateOf(view)
  if (next.current >= 0) select(view, next.current)
  return true
}

/**
 * Replaces every match of `asked` in the text as it is now, in one step (one undo): all of them,
 * whatever the bar's query is by now and however many the editor draws and counts. A replacement
 * over several sheets was asked about a while ago, and the sheets that are not open are replaced
 * in without a limit. With `wordsOnly`, the matches in what is not the sheet's words (a function's
 * name, a label, a key, an address: what the editor hides) are left and counted in `skipped`.
 * Returns how many were replaced, or `SLOW` when the search was stopped at its time limit.
 */
export async function replaceAllAsked(
  view: EditorView,
  replacement: string,
  asked: SearchOptions,
  wordsOnly = false,
): Promise<{ count: number; skipped: number } | typeof SLOW> {
  const limited = view.state.facet(searchConfig).limited
  let text = view.state.doc.toString()
  let matches: readonly TextMatch[]
  if (limited && needsLimit(asked)) {
    // The text may change while the worker looks: then it looks again, at the text there is.
    for (let tries = 0; ; tries += 1) {
      const { doc } = view.state
      const answer = await limited({ kind: 'find', text, options: asked, all: true })
      if (answer === SLOW || answer === SUPERSEDED) return SLOW
      matches = answer.matches
      if (view.state.doc === doc) break
      if (tries === 2) return SLOW
      text = view.state.doc.toString()
    }
  } else matches = findMatches(text, asked, Number.POSITIVE_INFINITY).matches
  const found = wordsOnly ? inWords(text, matches) : { kept: matches, skipped: 0 }
  // The words of a source stay as they are: only the notes of an excerpt are replaced in.
  const excerpt = view.state.field(excerptField, false)
  const locked = excerpt ? lockedParts(excerpt) : []
  const kept = found.kept.filter(
    (match) => !locked.some((passage) => match.from < passage.to && match.to > passage.from),
  )
  const skipped = matches.length - kept.length
  if (kept.length === 0) return { count: 0, skipped }
  const changes = replacementsFor(text, kept, asked, replacement)
  view.dispatch({ changes, userEvent: 'input.replace' })
  return { count: changes.length, skipped }
}

/** Ends the search: the highlights go, and the current match stays selected. */
export function endSearch(view: EditorView): void {
  const { matches, current } = stateOf(view)
  const match = matches[current]
  view.dispatch({
    effects: setSearch.of(null),
    ...(match ? { selection: EditorSelection.range(match.from, match.to) } : {}),
  })
}

/** The text a new search starts with: the selection, when it is one line of text. */
export function selectedSearchText(state: EditorState): string {
  const { from, to } = state.selection.main
  const text = state.sliceDoc(from, to)
  return to - from > 0 && to - from <= 200 && !text.includes('\n') ? text : ''
}
