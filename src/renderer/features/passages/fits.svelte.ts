import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'
import { tick } from 'svelte'
import { namesText, yearText, authorText } from '@core/bib/cite'
import { kindWord } from '@core/cite/locator'
import { askedIn, noteAt } from '@core/passages/query'
import { commentSource } from '@core/typst/comments'
import { blockQuoteWords } from '@core/typst/quotes'
import { insertMark } from '@core/zotero/insert'
import type { FoundWorks } from '@shared/passages'
import { askedField, setAsked } from '../../editor/asked'
import type { AskedRange } from '../../editor/asked'
import { fullTree, sourceText } from '../../editor/source'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { notify, showRightTab } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { quoteAround } from '../editor/citations'
import { editor } from '../editor/editorSession.svelte'
import { project } from '../sidebar/project.svelte'

export type FoundWork = FoundWorks['works'][number]
export type FoundPlace = FoundWork['places'][number]

/** What the list is for: the text the writer chose, or the paragraph they were in. */
interface Asked {
  chosen: boolean
  /** The project it is in (`project.opened`): another one has none of it. */
  opened: number
  path: string
  /** Where it was last, as the pane shows the text. */
  at: number
  /** Its source as it is now, by which it is found again in a sheet that is opened anew. */
  source: string
  /** Its source as it was searched for. */
  searched: string
  /** The same up to the end of its paragraph, where places are noted. */
  noted: string
  text: string
  words: string
  around: string
  cited: string[]
}

/** More than a long sheet; no more goes to the search. */
const MOST = 100_000

const withoutNotes = (source: string): string => source.replace(/\s*\/\*[^]*?\*\//g, '')

/** Where some words stand in a sheet, the nearest to a place when they stand there often; or -1. */
function nearestOf(doc: string, words: string, to: number): number {
  let nearest = -1
  if (words === '') return nearest
  for (let at = doc.indexOf(words); at >= 0; at = doc.indexOf(words, at + 1))
    if (nearest < 0 || Math.abs(at - to) < Math.abs(nearest - to)) nearest = at
  return nearest
}

/**
 * The works that fit what the writer chose, or their paragraph. They are searched for when the writer asks, and stay as they
 * are while the text is written on.
 */
class FitsStore {
  asked = $state.raw<Asked | null>(null)
  found = $state.raw<FoundWorks | null>(null)
  state = $state<'searching' | 'done' | 'failed'>('done')
  /** The work that is open, by its key in Zotero. */
  open = $state<string | null>(null)
  /** Whether text is chosen in the sheet, which is what would be searched for next. */
  choosing = $state(false)
  /** What the writer said does not fit, by what was asked for; for as long as the app is open. */
  private dismissed = $state.raw<Readonly<Record<string, readonly string[]>>>({})
  private shown = false
  private run = 0

  private readonly place = $derived(
    this.asked ? `${this.asked.path}\n${this.asked.text.slice(0, 60)}` : '',
  )
  readonly hidden = $derived(this.dismissed[this.place] ?? [])
  readonly works = $derived(
    (this.found?.works ?? []).filter((work) => !this.hidden.includes(work.item)),
  )
  /** Whether something else stands there now; what was noted at it does not count. */
  readonly changed = $derived(
    this.asked !== null && withoutNotes(this.asked.source) !== withoutNotes(this.asked.searched),
  )

  /** Searches for the text the writer chose, or the paragraph they are in, and shows the list. */
  async ask(): Promise<void> {
    if (editor.view) await this.askFor(editor.view, editor.view.state.selection.main)
  }

  /** Searches once more for the same place, as it reads now. */
  async askAnew(): Promise<void> {
    if (!(await this.goBack())) return
    const range = editor.view?.state.field(askedField, false)?.range
    if (range) await this.askFor(editor.view!, range.chosen ? range : { ...range, to: range.from })
  }

  private async askFor(view: EditorView, selection: { from: number; to: number }): Promise<void> {
    const { path } = editor
    if (path === null) return
    const { state } = view
    const doc = sourceText(state)
    const tree = fullTree(state)
    const asked = askedIn(tree, doc, selection)
    if (!asked) return notify('info', i18n.t('fits.noParagraph'))
    const { chosen, from, to, text, words, around, cited } = asked
    const source = doc.slice(from, to)
    this.asked = {
      chosen,
      opened: project.opened,
      path,
      at: from,
      source,
      searched: source,
      noted: doc.slice(from, noteAt(tree, doc, to)),
      text,
      words: words.slice(0, MOST),
      around: around.slice(0, MOST),
      cited,
    }
    this.open = null
    showRightTab('literature')
    if (this.shown) view.dispatch({ effects: setAsked.of({ chosen, from, to }) })
    await this.search()
  }

  async search(): Promise<void> {
    if (!this.asked) return
    const { words, around, cited } = this.asked
    const run = (this.run += 1)
    this.found = null
    this.state = 'searching'
    const found = await call(window.api.passages.find({ words, around, cited }))
    // The writer asked for another one meanwhile, or closed the list.
    if (run !== this.run) return
    this.found = found ?? null
    this.state = found ? 'done' : 'failed'
  }

  close(): void {
    this.run += 1
    this.mark(null)
    this.asked = null
    this.found = null
    this.open = null
  }

  /** The list is there: the line stands beside what it is for, in whichever sheet is opened. */
  show(): () => void {
    this.shown = true
    return () => {
      this.shown = false
      this.mark(null)
    }
  }

  /** Finds what the list is for in the sheet that was just opened. */
  locate(): void {
    const { asked } = this
    const { view, path } = editor
    if (!asked) return
    if (asked.opened !== project.opened) return this.close()
    if (!view) return
    this.choosing = !view.state.selection.main.empty
    if (path !== asked.path) return
    if (!view.state.field(askedField, false)?.range) {
      const doc = sourceText(view.state)
      const from = nearestOf(doc, asked.source, asked.at)
      if (from >= 0) this.mark({ chosen: asked.chosen, from, to: from + asked.source.length })
    }
    this.follow(view)
  }

  private mark(range: AskedRange | null): void {
    const { view } = editor
    if (!view) return
    const now = view.state.field(askedField, false)
    if (now && (now.range !== null || range !== null))
      view.dispatch({ effects: setAsked.of(range) })
  }

  /** The text or the selection of the open sheet changed. */
  follow(view: EditorView): void {
    const { asked } = this
    if (!asked) return
    this.choosing = !view.state.selection.main.empty
    if (editor.path !== asked.path) return
    const range = view.state.field(askedField, false)?.range
    if (!range) return
    const doc = sourceText(view.state)
    const source = doc.slice(range.from, range.to)
    const noted = doc.slice(range.from, noteAt(syntaxTree(view.state), doc, range.to))
    if (source !== asked.source || noted !== asked.noted || range.from !== asked.at)
      this.asked = { ...asked, source, noted, at: range.from }
  }

  /** Leads to what the list is for. */
  async goBack(): Promise<boolean> {
    const { asked } = this
    if (!asked) return false
    if (editor.path === asked.path && project.mode === 'editor') {
      const range = editor.view?.state.field(askedField, false)?.range
      if (range) {
        editor.view!.dispatch({ selection: { anchor: range.to }, scrollIntoView: true })
        editor.view!.focus()
      }
      return range != null
    }
    if (!(await project.openSheet(asked.path, asked.at, { shown: true }))) return false
    await tick()
    this.locate()
    return editor.view?.state.field(askedField, false)?.range != null
  }

  dismiss(work: FoundWork): void {
    this.dismissed = { ...this.dismissed, [this.place]: [...this.hidden, work.item] }
    if (this.open === work.item) this.open = null
  }

  bringBack(): void {
    this.dismissed = { ...this.dismissed, [this.place]: [] }
  }

  /** Whose the work is and when, as the lists of works say it. */
  nameOf(work: Pick<FoundWork, 'key' | 'names' | 'title' | 'year'>): {
    name: string
    year: string
  } {
    const entry = work.key === null ? undefined : bibliography.lookup(work.key)
    if (entry)
      return {
        name: authorText(entry, i18n.locale),
        year: entry.noEdition ? '' : yearText(entry, i18n.locale),
      }
    return { name: namesText(work.names, work.title, i18n.locale), year: work.year ?? '' }
  }

  /** From how many words on a quotation belongs in a block, by the project's citation style. */
  isLong = (words: string): boolean =>
    words.split(/\s+/).length >= blockQuoteWords(project.snapshot?.citationStyle ?? '')

  /**
   * Puts words of a place into the text where the writer is writing, with the citation. A page
   * that is not sure is no page to cite: it is left out, and that is said.
   */
  insert(work: FoundWork, place: FoundPlace, words: string): void {
    const spot = editor.spot()
    if (!spot || work.key === null) return
    const { view, inline } = spot
    const { from, to } = view.state.selection.main
    const result = insertMark(
      { doc: sourceText(view.state), tree: syntaxTree(view.state), from, to },
      {
        words,
        work: work.key,
        place: place.page === null ? null : `${this.pageWord()} ${place.page}`,
        kind: this.isLong(words) ? 'block' : 'quote',
        inline,
        around: quoteAround(view, from, to),
      },
    )
    view.focus()
    if (result.changes.length === 0) return notify('info', i18n.t('literature.noPlace'))
    view.dispatch({
      changes: result.changes,
      selection: { anchor: result.anchor },
      scrollIntoView: true,
      userEvent: 'input',
      annotations: isolateHistory.of('full'),
    })
    if (place.page === null) notify('info', i18n.t('fits.noPage', { count: place.count }), 7000)
  }

  private pageWord = (): string => kindWord('page', project.snapshot?.language ?? i18n.locale)

  /** A place as the comment that notes it. */
  private noteOf(work: FoundWork, place: FoundPlace): string {
    const { name, year } = this.nameOf(work)
    const page = place.page === null ? `PDF ${place.count}` : `${this.pageWord()} ${place.page}`
    const words = place.text.slice(place.from, place.to)
    return commentSource(`${name}${year ? ` ${year}` : ''}, ${page}: ${words}`)
  }

  isNoted = (work: FoundWork, place: FoundPlace): boolean =>
    this.asked?.noted.includes(this.noteOf(work, place)) ?? false

  /** Writes a place at the end of the paragraph that was asked for, or in which the choice ends, as a comment to come back to. */
  async note(work: FoundWork, place: FoundPlace): Promise<void> {
    if (editor.path !== this.asked?.path && !(await this.goBack())) return
    const { view } = editor
    const range = view?.state.field(askedField, false)?.range
    if (!view || !range) return
    const { anchor, head } = view.state.selection.main
    const at = noteAt(fullTree(view.state), sourceText(view.state), range.to)
    const insert = ` ${this.noteOf(work, place)}`
    const after = (pos: number): number => (pos > at ? pos + insert.length : pos)
    view.dispatch({
      changes: { from: at, insert },
      // The writer goes on where they were, also at the end of the paragraph.
      selection: { anchor: after(anchor), head: after(head) },
      userEvent: 'input',
      annotations: isolateHistory.of('full'),
    })
  }

  async read(place: Pick<FoundPlace, 'file' | 'count'>): Promise<void> {
    const answer = await call(
      window.api.zotero.show({ mark: null, page: { file: place.file, index: place.count - 1 } }),
    )
    if (answer && !answer.shown) notify('info', i18n.t('finds.noZotero'))
  }
}

export const fits = new FitsStore()
