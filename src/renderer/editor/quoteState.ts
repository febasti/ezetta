import { syntaxTree } from '@codemirror/language'
import { Facet, StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Transaction } from '@codemirror/state'
import { quoteMarks, scanQuotes } from '@core/typst/quotes'
import type { Quote, QuoteMarks } from '@core/typst/quotes'
import { insideOpaque } from '@core/typst/edit'
import { atTop, paragraphBounds, smartQuotes } from '@core/typst/smartQuotes'
import type { SmartMark } from '@core/typst/smartQuotes'
import { fullTree, sourceText } from './source'

export interface QuoteConfig {
  /** The quotation marks of the project's language. The file holds none of its own. */
  marks: QuoteMarks
  /** From this many words an inline quote offers to become a block quote. */
  blockFromWords: number
  /** Block quotes get quotation marks too: a project setting, with marks from the same language. */
  blockMarks: boolean
  labels: {
    /** The hint button's text, with the number of words. */
    hint: (words: number) => string
    mark: (which: 'open' | 'close') => string
    /** The button that adds a source (a citation) to a block quote that has none. */
    addSource: string
    /** The field for the source of an epigraph: its name for screen readers and its placeholder. */
    source: string
    sourceInvalid: string
    /** The name drawn beside a translation. */
    translation: string
    /** The button that adds a translation behind a block quote that has none. */
    addTranslation: string
  }
}

const DEFAULT_CONFIG: QuoteConfig = {
  marks: quoteMarks('de'),
  blockFromWords: 40,
  blockMarks: false,
  labels: {
    hint: (words) => String(words),
    mark: () => '',
    addSource: '',
    source: '',
    sourceInvalid: '',
    translation: '',
    addTranslation: '',
  },
}

export const quoteConfig = Facet.define<Partial<QuoteConfig>, QuoteConfig>({
  combine: (values) => Object.assign({}, DEFAULT_CONFIG, ...values) as QuoteConfig,
})

function compute(state: EditorState): readonly Quote[] {
  const tree = fullTree(state)
  return scanQuotes(tree, sourceText(state), {
    blockMarks: state.facet(quoteConfig).blockMarks,
  })
}

/** The quotes of the document, rebuilt when the text or the syntax changes. */
export const quoteField = StateField.define<readonly Quote[]>({
  create: (state) => compute(state),
  update: (value, tr) =>
    tr.docChanged ||
    syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
    tr.state.facet(quoteConfig) !== tr.startState.facet(quoteConfig)
      ? compute(tr.state)
      : value,
})

/**
 * The quotation marks typed as `"` and `'` (Typst's smart quotes), with what Typst makes of each:
 * the editor draws them as the PDF prints them. An edit reads again only the paragraphs it touched
 * (a mark's role depends on its paragraph alone), unless it typed or took away something that can
 * change how the text far from it is read (a bracket, a backtick, a dollar, a hash, a comment's
 * slash), or happened in code: then all of it.
 */
export const smartQuoteField = StateField.define<readonly SmartMark[]>({
  create: (state) => smartQuotes(fullTree(state), sourceText(state)),
  update: (value, tr) => {
    if (!tr.docChanged)
      return syntaxTree(tr.state) !== syntaxTree(tr.startState)
        ? smartQuotes(fullTree(tr.state), sourceText(tr.state))
        : value
    return updated(value, tr) ?? smartQuotes(fullTree(tr.state), sourceText(tr.state))
  },
})

/** What may change how text far from an edit is read. */
const FAR = /[[\]`$#/\\<>@*_]/

/** The marks after an edit, reading only the paragraphs it touched; null to read all. */
function updated(value: readonly SmartMark[], tr: Transaction): readonly SmartMark[] | null {
  let from = Infinity
  let to = -1
  let far = false
  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    if (FAR.test(tr.startState.doc.sliceString(fromA, toA)) || FAR.test(inserted.toString()))
      far = true
    from = Math.min(from, fromB)
    to = Math.max(to, toB)
  })
  if (far) return null
  const tree = fullTree(tr.state)
  const doc = sourceText(tr.state)
  if (insideOpaque(tree, from) || insideOpaque(tree, to)) return null
  const [start, end] = paragraphBounds(tree, doc, from, to)
  // The text outside was read the same way before: its edges were between paragraphs then too.
  const old = fullTree(tr.startState)
  const oldEnd = tr.changes.invertedDesc.mapPos(end, 1)
  if (
    (start > 0 && !atTop(old, start - 1)) ||
    (end < doc.length && !atTop(old, oldEnd)) ||
    (start > 0 && !atTop(tree, start - 1)) ||
    (end < doc.length && !atTop(tree, end))
  )
    return null
  // Every change lies between the edges: the marks before them stay, those after move by as much
  // as the text grew or shrank.
  const delta = tr.changes.newLength - tr.changes.length
  const after = value.slice(firstFrom(value, oldEnd))
  return value.slice(0, firstFrom(value, start)).concat(
    smartQuotes(tree, doc, start, end, true),
    delta === 0
      ? after
      : after.map((mark) => ({
          ...mark,
          at: mark.at + delta,
          partner: mark.partner === null ? null : mark.partner + delta,
        })),
  )
}

/** The index of the first mark at or after `pos`. */
function firstFrom(marks: readonly SmartMark[], pos: number): number {
  let lo = 0
  let hi = marks.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (marks[mid]!.at < pos) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Marks the quote that starts at the position for removal (the first press next to its marks). */
export const armQuote = StateEffect.define<number>()

/**
 * The quote whose marks were pressed once, by where it starts: it is drawn on the selection's
 * ground, and the next Backspace or Delete next to its marks takes it off, keeping its text. Any
 * other edit or move of the caret lets it go again.
 */
export const armedQuoteField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(armQuote)) return effect.value
    return tr.docChanged || tr.selection ? null : value
  },
})

/**
 * The block quote that ends at `pos` (behind the label of a translation): where the chips of its
 * source are drawn.
 */
export function quoteClosingAt(state: EditorState, pos: number): Quote | undefined {
  return state.field(quoteField).find((q) => q.block && !q.epigraph && q.end === pos)
}

/** The epigraph that ends on the line that ends at `pos`: where the field of its source is drawn. */
export function epigraphEndingAt(state: EditorState, pos: number): Quote | undefined {
  return state.field(quoteField).find((q) => q.epigraph && state.doc.lineAt(q.end).to === pos)
}
