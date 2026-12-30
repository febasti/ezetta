import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { currentCompletions, setSelectedCompletion } from '@codemirror/autocomplete'
import { syntaxTree } from '@codemirror/language'
import { EditorSelection } from '@codemirror/state'
import type { EditorState, Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { BibEntry } from '@core/bib/bibtex'
import { chipText } from '@core/bib/cite'
import { searchWorks } from '@core/bib/search'
import { asksForTarget, atQuery, firstRows } from '@core/cite/atMenu'
import type { AtQuery } from '@core/cite/atMenu'
import { insideOpaque } from '@core/typst/edit'
import { isCitableKey } from '@core/typst/citations'
import { distanceFrom, findTargets, nearestFirst } from '@core/typst/targetSearch'
import { crossRefSource } from '@core/typst/targets'
import type { NumberedTarget } from '@core/typst/targets'
import { citeConfig, openCite, openNewCiteEffect, stillSearching } from '../../editor/citeState'
import { el } from '../../editor/dom'
import { icon } from '../../editor/icons'
import { showSourceFacet } from '../../editor/markup'
import { marked, rangesOf } from '../../editor/marked'
import { isExcerptText } from '../../editor/excerptState'
import { activeRefField, openNewRefEffect, refConfig, refField } from '../../editor/refState'
import { i18n } from '../../i18n/i18n.svelte'
import { citeLabelsFacet } from './citeEditor'
import { rowSign } from './cardParts'
import { labelFor } from './refEditor'
import { bookOf, targetPicture } from './targetList'
import type { TargetEntry } from './targetList'

/**
 * The menu that `@` opens in the text: a few works and a few targets of cross-references, and the
 * way into the two cards that have them all. Without words it offers the works cited last and what
 * stands nearest to the writer; with words it searches both as the cards do.
 *
 * A chosen work is written and its card opens with the caret in the place, since a page is what
 * most citations still need. A chosen target is written and done; one without a label gets it then.
 */

/** A row of the menu. What it shows beside its name is drawn by `atMenuRow`. */
export interface AtOption extends Completion {
  row: 'work' | 'target' | 'more'
  title: string
  query: string
  /** At the end of the row: how often the project cites a work. */
  side: string
  target?: NumberedTarget
}
export const isAt = (option: Completion | undefined): option is AtOption =>
  option !== undefined && 'row' in option

/** What the menu is looking for at `pos`, if anything. */
export function atQueryAt(state: EditorState, pos: number): (AtQuery & { from: number }) | null {
  const line = state.doc.lineAt(pos)
  const { lookup } = state.facet(citeConfig)
  const targets = state.field(refField, false)?.targets ?? []
  const found = atQuery(
    state.sliceDoc(line.from, pos),
    (name) => lookup(name) !== undefined || targets.some((target) => target.label === name),
  )
  return found && { ...found, from: line.from + found.at }
}

/** While its words still find something, what stands behind an `@` is a search and no key. */
export const atWords: Extension = stillSearching.of((state, at, pos) => {
  const asked = pos - at <= 60 ? atQueryAt(state, pos) : null
  if (asked?.from !== at) return false
  if (searchWorks(state.facet(citeConfig).all(), asked.query).length > 0) return true
  return (
    state.field(activeRefField, false) !== undefined &&
    findTargets(bookOf(state, at).entries, asked.query, 'all').length > 0
  )
})

/** The heading of a group, with how many were found for the words. */
const heading = (name: string, count: number | null) => (): HTMLElement => {
  const head = el('completion-section' as 'div', '', name)
  if (count !== null) head.append(el('span', 'count', String(count)))
  return head
}

export function atSource(context: CompletionContext): CompletionResult | null {
  const { state, pos } = context
  if (state.readOnly) return null
  const asked = atQueryAt(state, pos)
  // Not in code, math, or raw text.
  if (!asked || insideOpaque(syntaxTree(state), asked.from)) return null
  const { query } = asked
  const works = worksFor(state, query)
  const targets = targetsFor(state, query, asked.from)
  const { supplements } = state.facet(refConfig)
  const { sec, fig, tbl, eq, lst } = supplements
  const all = state.facet(citeConfig).all()
  const targetsFirst = asksForTarget(query, [sec, fig, tbl, eq, lst], all)
  const options = [
    ...group(works, targetsFirst ? 1 : 0, query),
    ...group(targets, targetsFirst ? 0 : 1, query),
  ]
  if (options.length === 0) return null
  // Every key typed searches again: the results are not a prefix match CodeMirror could narrow itself.
  return {
    from: asked.from + 1,
    options,
    filter: false,
    getMatch: (option) => rangesOf(option.displayLabel ?? '', query),
    update: (_result, _from, _to, next) => atSource(next),
  }
}

/** The rows of a group that are shown, and how many there are. */
interface Group {
  name: string
  rows: AtOption[]
  /** What the words found, or everything there is. */
  count: number
  more: (left: number) => string
  open: (view: EditorView, at: number, to: number, query: string) => void
}

function group({ name, rows, count, more, open }: Group, rank: number, query: string): AtOption[] {
  if (rows.length === 0) return []
  const section = { name, rank, header: heading(name, query ? count : null) }
  const left = count - rows.length
  const last: AtOption = {
    row: 'more',
    label: more(left),
    displayLabel: more(left),
    title: '',
    side: '',
    query: '',
    apply: (view, _option, from, to) => open(view, from - 1, to, query),
  }
  return [...rows, ...(left > 0 ? [last] : [])].map((option) => ({ ...option, section }))
}

function worksFor(state: EditorState, query: string): Group {
  const config = state.facet(citeConfig)
  const all = config.all().filter((entry) => isCitableKey(entry.key))
  const recent = query
    ? []
    : config
        .recent()
        .flatMap((key) => config.lookup(key) ?? [])
        .filter((entry) => isCitableKey(entry.key))
  const found = query
    ? searchWorks(all, query)
    : recent.length > 0
      ? recent
      : all.toSorted((a, b) => config.count(b.key) - config.count(a.key))
  const row = (entry: BibEntry): AtOption => {
    const uses = config.count(entry.key)
    return {
      row: 'work',
      // The key is what is written; the work is read by who and when, as its chip says it.
      label: entry.key,
      displayLabel: chipText(entry, { language: config.language }),
      title: entry.title ?? '',
      side: uses > 0 ? i18n.t('cite.count', { count: uses }) : '',
      query,
      apply: (view, _option, from, to) => writeWork(view, entry.key, from - 1, to),
    }
  }
  return {
    name: i18n.t(recent.length > 0 ? 'cite.recent' : 'at.works'),
    rows: firstRows(found).map(row),
    count: query ? found.length : all.length,
    more: (count) => i18n.t('at.moreWorks', { count }),
    open: (view, at, to, typed) =>
      view.dispatch({
        changes: { from: at, to },
        effects: openNewCiteEffect.of({ at, ...(typed ? { query: typed } : {}) }),
        userEvent: 'input.complete',
      }),
  }
}

/** Writes the citation of a work over the `@` and its words, and opens it at its place. */
function writeWork(view: EditorView, key: string, at: number, to: number): void {
  const { state } = view
  // A letter right behind it would be one with the key.
  const next = state.sliceDoc(to, to + 1)
  const insert = `@${key}${/[\p{L}\p{N}_[]/u.test(next) ? ' ' : ''}`
  view.dispatch({
    changes: { from: at, to, insert },
    selection: EditorSelection.cursor(at + 1 + key.length),
    scrollIntoView: true,
    userEvent: 'input.complete',
  })
  // With Quelltext on the text is written as it is, its brackets too.
  if (!state.facet(showSourceFacet) && state.facet(citeLabelsFacet)) openCite(view, at, 'place')
}

function targetsFor(state: EditorState, query: string, at: number): Group {
  const { entries, here } = bookOf(state, at)
  const found = query
    ? findTargets(entries, query, 'all', distanceFrom(here))
    : nearestFirst(entries, here)
  const row = ({ target, text, title }: TargetEntry): AtOption => ({
    row: 'target',
    // Without a label the text typed so far stays until the label is made.
    label: target.label ?? text,
    displayLabel: text,
    // A formula is its picture.
    title: target.kind === 'eq' ? '' : title,
    side: '',
    query,
    target,
    apply: (view, _option, from, to) => void writeTarget(view, target, from - 1, to),
  })
  // A note and a cell have no card for references of their own, an excerpt no references.
  const none = state.field(activeRefField, false) === undefined || isExcerptText(state)
  const rows = none ? [] : firstRows(found).map(row)
  return {
    name: i18n.t(query ? 'at.targets' : 'at.near'),
    rows,
    count: found.length,
    more: (count) => i18n.t('at.moreTargets', { count }),
    open: (view, place, to, typed) =>
      view.dispatch({
        changes: { from: place, to },
        effects: openNewRefEffect.of({ at: place, ...(typed ? { query: typed } : {}) }),
        userEvent: 'input.complete',
      }),
  }
}

async function writeTarget(
  view: EditorView,
  target: NumberedTarget,
  at: number,
  to: number,
): Promise<void> {
  const typed = view.state.sliceDoc(at, to)
  const made = await labelFor(view, target)
  if (!made) return
  // The text went on while another sheet was written: leave it alone.
  if (view.state.sliceDoc(at, to) !== typed) return
  const insert = crossRefSource(made.label, view.state.sliceDoc(to, to + 1))
  const changes = [{ from: at, to, insert }, ...(made.edit ? [made.edit] : [])]
  const mapped = view.state.changes(changes)
  view.dispatch({
    changes: mapped,
    selection: EditorSelection.cursor(mapped.mapPos(to, 1)),
    scrollIntoView: true,
    userEvent: 'input.complete',
  })
}

/** What a row shows beside its name: the picture before it, the title under it, the count at its end. */
export const atMenuRow = {
  picture(option: AtOption, view: EditorView): HTMLElement {
    if (option.target) return targetPicture(view, option.target)
    const box = el('span', 'pic glyph')
    box.append(...(option.row === 'work' ? rowSign('book') : []))
    if (!box.hasChildNodes()) box.append(icon(option.row === 'work' ? 'book' : 'dots', 16))
    return box
  },
  title(option: AtOption): HTMLElement | null {
    if (option.title === '') return null
    const title = marked(option.title, option.query, 'cm-at-title')
    title.title = option.title
    return title
  },
  side: (option: AtOption): HTMLElement | null =>
    option.side ? el('span', 'cm-at-side', option.side) : null,
}

/**
 * With nothing typed no row is marked, so that Enter behind a lone `@` is a new line and not the
 * work cited last. The arrows lead into the list from there.
 */
export const nothingMarked: Extension = EditorView.updateListener.of(
  ({ view, state, startState }) => {
    const options = currentCompletions(state)
    const first = options[0]
    if (options === currentCompletions(startState) || !isAt(first)) return
    if (first.query === '' && atQueryAt(state, state.selection.main.head)?.query === '')
      view.dispatch({ effects: setSelectedCompletion(-1) })
  },
)
