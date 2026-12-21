import { syntaxTree } from '@codemirror/language'
import { Facet, StateEffect, StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { BibEntry } from '@core/bib/bibtex'
import {
  citationAt,
  citationGroups,
  groupExtent,
  groupOf,
  missingAt,
  scanCitations,
  scanMissingCitations,
} from '@core/typst/citations'
import type { Citation, MissingCitation } from '@core/typst/citations'
import { fullTree, sourceText } from './source'

export interface CiteConfig {
  /** The works of the bibliography, by key. */
  lookup: (key: string) => BibEntry | undefined
  /** All of them, for the `@` menu. */
  all: () => readonly BibEntry[]
  /** The language of the text: it decides "und" or "and", "o. J." or "n.d.". */
  language: string
  labels: {
    aria: (text: string) => string
    missing: (key: string) => string
    /** The chip of a place that still needs a citation. */
    needed: string
    /** The tooltip of a citation marked for checking. */
    check: (note: string | null) => string
    /** The tooltip of a citation that prints nothing in the text. */
    unprinted: string
  }
  /** Entries of the bibliography file that could not be read: the editor warns that works may be missing. */
  problems: () => readonly string[]
  /** The works cited last where the writer is, the nearest first: offered before anything is typed. */
  recent: () => readonly string[]
  /** How often the project cites a work. */
  count: (key: string) => number
  /** Opens a citation for editing. By default its card; the continuous view opens the sheet. */
  onOpen?: (view: EditorView, from: number) => void
}

const DEFAULT_CONFIG: CiteConfig = {
  lookup: () => undefined,
  all: () => [],
  language: 'de',
  problems: () => [],
  recent: () => [],
  count: () => 0,
  labels: {
    aria: (text) => text,
    missing: (key) => key,
    needed: '',
    check: (note) => note ?? '',
    unprinted: '',
  },
}

export const citeConfig = Facet.define<Partial<CiteConfig>, CiteConfig>({
  combine: (values) => Object.assign({}, DEFAULT_CONFIG, ...values) as CiteConfig,
})

function compute(state: EditorState): readonly Citation[] {
  const tree = fullTree(state)
  return scanCitations(tree, sourceText(state))
}

/** The citations of the document, rebuilt when the text or the syntax changes. */
export const citeField = StateField.define<readonly Citation[]>({
  create: (state) => compute(state),
  update: (value, tr) =>
    tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? compute(tr.state) : value,
})

function computeMissing(state: EditorState): readonly MissingCitation[] {
  const tree = fullTree(state)
  return scanMissingCitations(tree, sourceText(state))
}

/** The places that still need a citation, rebuilt when the text or the syntax changes. */
export const missingField = StateField.define<readonly MissingCitation[]>({
  create: (state) => computeMissing(state),
  update: (value, tr) =>
    tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState)
      ? computeMissing(tr.state)
      : value,
})

/**
 * Where a citation is composed: in a card under the line it is in, for which the text makes room, or
 * in a window over the text, where there is no room to make (a cell of a table).
 */
export const citePlace = Facet.define<'line' | 'window', 'line' | 'window'>({
  combine: (values) => values[0] ?? 'line',
})

/**
 * Whether the words from an `@` up to the caret at `pos` still look for something (the `@` menu), so
 * that the first of them is no key yet: "@tab mittel". False where the menu is not there.
 */
export const stillSearching = Facet.define<
  (state: EditorState, at: number, pos: number) => boolean,
  (state: EditorState, at: number, pos: number) => boolean
>({
  combine: (values) => values[0] ?? (() => false),
})

/**
 * Opens the editor on the group of citations (or the marker) that starts at `from`. With `keep` it
 * is open already and goes on with what it has just written there.
 */
export const openCiteEffect = StateEffect.define<{
  from: number
  focusAt: number
  keep?: true
  /** The work was just chosen: the caret goes into its place. */
  place?: true
}>()
/** Opens the editor for a citation that is not in the text yet, at `at`; `keep` as above. */
export const openNewCiteEffect = StateEffect.define<{
  at: number
  attributionOf?: number
  keep?: true
  /** What was typed already to look for a work. */
  query?: string
}>()
export const closeCiteEffect = StateEffect.define<null>()

export type ActiveCite = {
  /** The same as long as the editor stays open, whatever it writes. */
  opening: object
} & (
  | { kind: 'group'; from: number; focusAt: number; place?: true }
  | { kind: 'new'; at: number; attributionOf?: number; query?: string }
)

/**
 * What the citation editor is open on: a group of citations (or a marker) in the text, or a place
 * where the first work will be inserted. Mapped through every change.
 */
export const activeCiteField = StateField.define<ActiveCite | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(openCiteEffect)) {
        const { keep, ...place } = effect.value
        return { kind: 'group', ...place, opening: (keep && value?.opening) || {} }
      }
      if (effect.is(openNewCiteEffect)) {
        const { keep, ...place } = effect.value
        return { kind: 'new', ...place, opening: (keep && value?.opening) || {} }
      }
      if (effect.is(closeCiteEffect)) return null
    }
    if (value === null || !tr.docChanged) return value
    return value.kind === 'new'
      ? {
          ...value,
          at: tr.changes.mapPos(value.at, 1),
          ...(value.attributionOf === undefined
            ? {}
            : { attributionOf: tr.changes.mapPos(value.attributionOf, 1) }),
        }
      : {
          ...value,
          from: tr.changes.mapPos(value.from, 1),
          focusAt: tr.changes.mapPos(value.focusAt, 1),
        }
  },
})

/** The place a new citation will go, while the editor is open for one. */
export function activeNew(state: EditorState): number | null {
  const active = state.field(activeCiteField)
  return active?.kind === 'new' ? active.at : null
}

/** Where the block quote starts whose source is being chosen, while the editor is open for one. */
export function activeNewSource(state: EditorState): number | null {
  const active = state.field(activeCiteField)
  return active?.kind === 'new' ? (active.attributionOf ?? null) : null
}

export function activeMissing(state: EditorState): MissingCitation | undefined {
  const active = state.field(activeCiteField)
  return active?.kind !== 'group'
    ? undefined
    : state.field(missingField).find((marker) => marker.from === active.from)
}

/** The group of citations being edited: all that print together, the first one at `from`. */
export function activeGroup(state: EditorState): Citation[] | undefined {
  const active = state.field(activeCiteField, false)
  if (active?.kind !== 'group') return undefined
  const citations = state.field(citeField)
  const { from } = active
  const text = (a: number, b: number): string => state.sliceDoc(a, b)
  const first = citations.find((citation) => citation.from === from)
  if (first) return groupOf(citations, text, first)
  // An undo wrote the group anew: its place is where the change was, not where the first one starts.
  return citationGroups(citations, text).find((group) => {
    const extent = groupExtent(group)
    return extent.from <= from && from <= extent.to
  })
}

/**
 * Opens the citation at `pos` for editing (or whatever the configuration says to do instead). With
 * `place` it was just written, and the caret goes into its place.
 */
export function openCite(view: EditorView, pos: number, place?: 'place'): void {
  // A citation, or the marker of a place that still needs one: both open in the same card.
  const citation = citationAt(view.state.field(citeField), pos)
  const marker = citation ? null : missingAt(view.state.field(missingField), pos)
  if (!citation && !marker) return
  // Citations that print together are one chip and open together, from the start of the group.
  const start = citation
    ? groupOf(view.state.field(citeField), (a, b) => view.state.sliceDoc(a, b), citation)[0]!.from
    : marker!.from
  const { onOpen } = view.state.facet(citeConfig)
  if (onOpen) onOpen(view, start)
  else
    view.dispatch({
      effects: openCiteEffect.of({
        from: start,
        focusAt: citation?.from ?? start,
        ...(place ? { place: true } : {}),
      }),
    })
}

/**
 * Opens the editor for a citation that is not in the text yet, at the caret. With `attributionOf`
 * (where a block quote starts) it is the source of that quote: the first work chosen makes its
 * attribution, and the next ones are added to it.
 */
export function openNewCite(view: EditorView, at: number, attributionOf?: number): void {
  view.dispatch({
    effects: openNewCiteEffect.of(attributionOf === undefined ? { at } : { at, attributionOf }),
  })
}

export function closeCite(view: EditorView): void {
  view.dispatch({ effects: closeCiteEffect.of(null) })
}
