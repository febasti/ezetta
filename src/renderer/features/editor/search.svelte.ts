import { EXCERPTS, isExcerpt, TITELEI } from '@core/project/paths'
import { flattenSheets } from '@core/project/tree'
import { SLOW } from '@core/search/job'
import type { SearchOptions } from '@core/search/search'
import { hitsOf, neighbour } from '@core/search/sheets'
import type { Hit, SheetHits } from '@core/search/sheets'
import { TITELEI_SLOTS } from '@shared/project'
import {
  endSearch,
  findNext,
  replaceAllAsked,
  replaceCurrent,
  searchSettled,
  selectMatch,
  selectedSearchText,
  setQuery,
  stepLeaves,
} from '../../editor/search'
import type { MatchPlace, SearchState } from '../../editor/search'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { confirmDialog, notify, setSearchList, setSearchScope, ui } from '../../lib/ui.svelte'
import type { Scope } from '../../lib/ui.svelte'
import { project } from '../sidebar/project.svelte'
import { editor } from './editorSession.svelte'

/** Typing waits this long before the other sheets are read. */
const OTHERS_DELAY_MS = 150

/**
 * The find and replace bar. The editor holds the matches of the open sheet; with a wider scope
 * (the selected group, the project) the main process reads the other sheets as they are on disk,
 * and the bar counts, lists and steps through all of them.
 */
class SearchStore {
  open = $state(false)
  /** The replace row is showing: opened by its command or the bar's button, gone with the bar. */
  replaceOpen = $state(false)
  query = $state('')
  replacement = $state('')
  caseSensitive = $state(false)
  wholeWord = $state(false)
  regexp = $state(false)
  /** Counts up each time the bar asks for the query field, so it can take the focus. */
  focusTick = $state(0)

  count = $state(0)
  /** Position of the current match, 1 and up, or 0. */
  position = $state(0)
  invalid = $state(false)
  truncated = $state(false)
  /** The open sheet's matches are being looked for (a regular expression, by the worker). */
  awaiting = $state(false)
  /** The search of the open sheet was stopped at its time limit. */
  private slowHere = $state(false)
  /** The search of the other sheets was stopped at its time limit. */
  private slowOthers = $state(false)

  /** The open sheet's first matches with their lines, for the list. */
  localHits = $state.raw<readonly Hit[]>([])
  /** What the other sheets in the scope hold, in the order of the project. */
  others = $state.raw<readonly SheetHits[]>([])
  /** The other sheets are being replaced in. */
  replacing = $state(false)

  /** The match to stand at in a sheet that is being opened for it. */
  private pending: { path: string; place: MatchPlace } | null = null
  private othersTimer: ReturnType<typeof setTimeout> | null = null
  private othersTicket = 0
  /** What the editor last told of its sheet: when another sheet opens, this one is one of the others. */
  private told: SheetHits | null = null

  constructor() {
    // A sheet that opens while the bar is open is searched for the same query.
    editor.onAttach((handle) => {
      if (!this.open) return
      // The sheet that was open keeps its place in the list until the others are read again.
      const left = this.told
      if (left && left.path !== editor.path && this.wide)
        this.others = [...this.others.filter((sheet) => sheet.path !== left.path), left]
      this.told = null
      this.apply()
      const pending = this.pending
      this.pending = null
      if (pending && pending.path === editor.path) selectMatch(handle.view, pending.place)
    })
  }

  /** What is looked at: the open sheet only, the selected group, or the project. */
  get scope(): Scope {
    return ui.searchScope
  }

  /** More than the open sheet is looked at. */
  get wide(): boolean {
    return this.scope !== 'sheet'
  }

  /** The matches are listed under the fields (while more than the open sheet is looked at). */
  get listed(): boolean {
    return ui.searchList
  }

  setListed(listed: boolean): void {
    setSearchList(listed)
  }

  setScope(scope: Scope): void {
    setSearchScope(scope)
    // The editor tells its matches again, now with their lines (or without).
    this.apply()
  }

  /**
   * The sheets looked at, in the order of the project: every sheet of the selected group or of the
   * project (the sheets of the Titelei first), also those left out of the export. Excerpts are other
   * people's words: they are looked through in the list of them. The open sheet is always one of them.
   */
  get order(): string[] {
    const snapshot = project.snapshot
    const open = editor.path
    if (!snapshot || !this.wide) return open === null ? [] : [open]
    const slots = TITELEI_SLOTS.flatMap((slot) => snapshot.titelei.slots[slot]?.path ?? [])
    const excerpts = snapshot.excerpts.map((one) => one.path)
    const all = [
      ...slots,
      ...flattenSheets(snapshot.tree).flatMap(({ node }) =>
        node.kind === 'sheet' ? [node.path] : [],
      ),
      ...excerpts,
    ]
    let chosen: Set<string>
    if (this.scope === 'project') chosen = new Set(all.filter((path) => !isExcerpt(path)))
    else if (project.selectedGroup === TITELEI) chosen = new Set(slots)
    else if (project.selectedGroup === EXCERPTS) chosen = new Set(excerpts)
    else {
      const group = project.node(project.selectedGroup)
      chosen = new Set(
        flattenSheets(group?.kind === 'group' ? group : snapshot.tree).flatMap(({ node }) =>
          node.kind === 'sheet' ? [node.path] : [],
        ),
      )
    }
    return all.filter((path) => chosen.has(path) || path === open)
  }

  /** The sheets with a match, in the order of the project; the open one as the editor has it. */
  sheets = $derived.by((): SheetHits[] => {
    const open = editor.path
    const others = new Map(this.others.map((sheet) => [sheet.path, sheet]))
    return this.order.flatMap((path): SheetHits[] => {
      if (path === open)
        return this.count > 0
          ? [{ path, count: this.count, truncated: this.truncated, hits: [...this.localHits] }]
          : []
      const found = others.get(path)
      return found ? [found] : []
    })
  })

  /** All matches in the scope. */
  total = $derived(this.sheets.reduce((sum, sheet) => sum + sheet.count, 0))
  /** There are more matches than were counted. */
  totalTruncated = $derived(this.sheets.some((sheet) => sheet.truncated))
  /** Where the current match stands among all of them, 1 and up, or 0. */
  totalPosition = $derived.by((): number => {
    if (this.position === 0) return 0
    let before = 0
    for (const sheet of this.sheets) {
      if (sheet.path === editor.path) return before + this.position
      before += sheet.count
    }
    return 0
  })

  /** The expression takes too long on these texts: the search was stopped, and nothing is known. */
  get slow(): boolean {
    return this.slowHere || (this.wide && this.slowOthers)
  }

  private get options(): SearchOptions {
    return {
      query: this.query,
      caseSensitive: this.caseSensitive,
      wholeWord: this.wholeWord,
      regexp: this.regexp,
      // With Quelltext on the text is its source.
      asRead: !ui.showSource,
    }
  }

  /** The editor tells the bar what it found. */
  receive(state: SearchState): void {
    this.count = state.matches.length
    this.position = state.current >= 0 ? state.current + 1 : 0
    this.invalid = state.invalid
    this.truncated = state.truncated
    this.awaiting = state.awaiting !== false
    this.slowHere = state.slow
    const text = this.wide && state.matches.length > 0 ? editor.currentText() : null
    this.localHits = text === null ? [] : hitsOf(text, state.matches, undefined, !ui.showSource)
    const path = editor.path
    this.told =
      path !== null && this.count > 0
        ? { path, count: this.count, truncated: this.truncated, hits: [...this.localHits] }
        : null
  }

  /** Opens the bar. A selected line of text becomes the query. */
  show(replace = false): void {
    const view = editor.view
    if (!view) return
    const selected = selectedSearchText(view.state)
    if (selected) this.query = selected
    this.open = true
    if (replace) this.replaceOpen = true
    this.focusTick += 1
    this.apply()
  }

  close(): void {
    if (!this.open) return
    this.open = false
    this.replaceOpen = false
    const view = editor.view
    if (view) endSearch(view)
    this.count = 0
    this.position = 0
    this.localHits = []
    this.others = []
    this.slowOthers = false
    this.pending = null
    this.told = null
    this.othersTicket += 1
    if (this.othersTimer) clearTimeout(this.othersTimer)
    editor.focus()
  }

  /** Sends the query to the editor (after the query or an option changed). */
  apply(): void {
    const view = editor.view
    if (view) setQuery(view, this.query === '' ? null : this.options)
    if (this.query === '')
      this.receive({
        options: null,
        matches: [],
        current: -1,
        invalid: false,
        truncated: false,
        awaiting: false,
        slow: false,
      })
    this.readOthers()
  }

  /**
   * Asks for the matches of the other sheets in the scope, after a moment in which nothing else
   * is asked (the query is being typed). An answer that is no longer the newest question's is
   * dropped.
   */
  readOthers(delay = OTHERS_DELAY_MS): void {
    if (this.othersTimer) clearTimeout(this.othersTimer)
    const ticket = ++this.othersTicket
    if (!this.open || !this.wide || this.query === '') {
      this.others = []
      this.slowOthers = false
      return
    }
    this.othersTimer = setTimeout(() => {
      this.othersTimer = null
      void this.fetchOthers(ticket)
    }, delay)
  }

  private async fetchOthers(ticket: number): Promise<void> {
    const open = editor.path
    const paths = this.order.filter((path) => path !== open)
    const found =
      paths.length === 0
        ? { sheets: [], slow: false }
        : await call(window.api.search.find({ options: this.options, paths }))
    if (ticket !== this.othersTicket || found === null) return
    this.others = found.sheets
    this.slowOthers = found.slow
  }

  /** Reads the other sheets now and waits for the answer: what is asked about next is what is there. */
  private async othersNow(): Promise<void> {
    if (this.othersTimer) clearTimeout(this.othersTimer)
    this.othersTimer = null
    await this.fetchOthers(++this.othersTicket)
  }

  next(forward = true): void {
    if (!this.open) return this.show()
    const view = editor.view
    if (!view) return
    if (this.later(view, () => this.next(forward))) return
    // At the sheet's last match the next one is the first of the next sheet that has one.
    if (this.wide && stepLeaves(view, forward)) {
      const place = neighbour(this.order, this.sheets, editor.path, forward)
      if (place) {
        void this.goTo(place.path, place.index < 0 ? { last: true } : { from: 0, index: 0 })
        return
      }
    }
    findNext(view, forward)
  }

  /** Shows a match of the list: in the open sheet at once, in another after opening it. */
  async goTo(path: string, place: MatchPlace): Promise<void> {
    const view = editor.view
    if (path === editor.path) {
      if (view) selectMatch(view, place)
      return
    }
    // Stepping with Enter goes on from the field it was pressed in, in the next sheet too.
    const focused = document.activeElement
    const field =
      focused instanceof HTMLElement && focused.closest('[role="search"]') ? focused : null
    this.pending = { path, place }
    await project.openSheet(path, 'from' in place ? place.from : undefined)
    if (this.pending?.path === path && editor.path !== path) this.pending = null
    if (field?.isConnected) field.focus()
  }

  /**
   * While the worker still looks for the open sheet's matches, what was asked for is done when it
   * has answered (a query typed and Enter pressed right away). True when it was put off.
   */
  private later(view: NonNullable<typeof editor.view>, again: () => void): boolean {
    if (!this.awaiting) return false
    void searchSettled(view).then(() => {
      if (this.open && editor.view === view) again()
    })
    return true
  }

  replaceOne(): void {
    const view = editor.view
    if (!view) return
    if (this.later(view, () => this.replaceOne())) return
    replaceCurrent(view, this.replacement)
    // The sheet's last match is replaced: on to the next sheet that has one.
    if (this.wide && this.count === 0) {
      const place = neighbour(this.order, this.sheets, editor.path, true)
      if (place) void this.goTo(place.path, { from: 0, index: 0 })
    }
  }

  replaceEverything(): void {
    const view = editor.view
    if (!view) return
    if (this.later(view, () => this.replaceEverything())) return
    if (this.wide) {
      void this.replaceInScope()
      return
    }
    void this.replaceHere(view)
  }

  /**
   * Replaces every match of the open sheet: all of them, also where the sheet has more than the
   * editor draws and counts.
   */
  private async replaceHere(view: NonNullable<typeof editor.view>): Promise<void> {
    // Nothing is replaced on a count that is not known.
    if (this.query === '' || this.count === 0 || this.slowHere) return
    const done = await replaceAllAsked(view, this.replacement, this.options, !ui.showSource)
    if (done === SLOW) notify('error', i18n.t('search.slow'), 12_000)
    else this.sayReplaced(done.count > 0 ? i18n.t('search.replaced', done) : '', done.skipped)
  }

  /**
   * Says what "Alle ersetzen" did: how many were replaced, and how many were left because they
   * are no words of the text (a key, an address, a function's name), which stays to be read.
   */
  private sayReplaced(replaced: string, skipped: number): void {
    const left = skipped > 0 ? i18n.t('search.skipped', { count: skipped }) : ''
    const text = [replaced, left].filter((part) => part !== '').join(' ')
    if (text !== '') notify('info', text, skipped > 0 ? 12_000 : undefined)
  }

  /**
   * Replaces every match in the scope. Sheets that are not open have no undo, so the writer is
   * asked first, and the project as it is goes into a named version, which is the way back. The
   * open sheet is replaced in the editor (one undo step), after the others: when no version could
   * be taken, nothing at all is replaced.
   */
  private async replaceInScope(): Promise<void> {
    if (this.replacing) return
    this.replacing = true
    try {
      // What was typed a moment ago is on disk before the sheets are counted for the question.
      await editor.flush()
      await this.othersNow()
      await this.replaceAsked()
    } finally {
      this.replacing = false
      this.readOthers(0)
    }
  }

  private async replaceAsked(): Promise<void> {
    const view = editor.view
    if (!view || this.query === '') return
    // Nothing is replaced on a count that is not known.
    if (this.slow || this.awaiting) return
    if (!this.sheets.some((sheet) => sheet.path !== editor.path)) {
      await this.replaceHere(view)
      return
    }
    const options = this.options
    const replacement = this.replacement
    // What the editor hides is not meant; with the source shown, all of it is.
    const wordsOnly = !ui.showSource
    const open = editor.path
    const paths = this.sheets.flatMap((sheet) => (sheet.path === open ? [] : [sheet.path]))
    const versions = project.snapshot?.historyEnabled ?? false
    const versionName = i18n.t('search.versionName', { query: options.query.slice(0, 80) })
    const confirmed = await confirmDialog({
      title: i18n.t('search.confirm.title', {
        matches: i18n.t('search.matches', { count: this.total }) + (this.totalTruncated ? '+' : ''),
        sheets: i18n.t('search.inSheets', { count: this.sheets.length }),
      }),
      message: versions ? i18n.t('search.confirm.versioned') : i18n.t('search.confirm.unversioned'),
      confirmLabel: i18n.t('search.replaceAll'),
      // Without versions there is no way back.
      danger: !versions,
    })
    if (!confirmed || editor.path !== open) return
    // The open sheet stays in the editor until it is replaced in too: a writer who goes on to
    // another sheet while the others are written waits that moment, and no sheet is left out.
    const result = await editor.hold(async () => {
      // The open sheet's last words belong to the state before, too.
      await editor.flush()
      const written = await call(
        window.api.search.replace({ options, replacement, paths, versionName, wordsOnly }),
      )
      if (written === null) return null
      project.apply(written.snapshot)
      // Stopped at the time limit: no sheet was written, and the open one is left alone too.
      if (written.slow) return { written, here: SLOW as typeof SLOW }
      // With the query that was asked about (the field may hold another by now), in whichever
      // editor shows the sheet now.
      const now = editor.view
      const here =
        now && editor.path === open
          ? await replaceAllAsked(now, replacement, options, wordsOnly)
          : { count: 0, skipped: 0 }
      return { written, here }
    })
    if (result === null) return
    const { written: done } = result
    if (result.here === SLOW) notify('error', i18n.t('search.slow'), 12_000)
    const here = result.here === SLOW ? { count: 0, skipped: 0 } : result.here
    const sheets = done.sheets + (here.count > 0 ? 1 : 0)
    if (done.failed.length > 0)
      notify('error', i18n.t('search.replaceFailed', { count: done.failed.length }), 12_000)
    this.sayReplaced(
      sheets > 0
        ? i18n.t('search.replacedIn', {
            count: done.replaced + here.count,
            sheets: i18n.t('search.inSheets', { count: sheets }),
          })
        : '',
      done.skipped + here.skipped,
    )
  }
}

export const search = new SearchStore()
