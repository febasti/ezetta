import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'
import { tick } from 'svelte'
import { namesText, yearText, authorText } from '@core/bib/cite'
import { kindWord } from '@core/cite/locator'
import { askedParagraph } from '@core/passages/query'
import { commentSource } from '@core/typst/comments'
import { blockQuoteWords } from '@core/typst/quotes'
import { insertMark } from '@core/zotero/insert'
import type { FoundWorks } from '@shared/passages'
import { askedField, setAsked } from '../../editor/asked'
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

/** The paragraph the list is for. */
interface Asked {
  /** The project it is in (`project.opened`): another one has none of it. */
  opened: number
  path: string
  /** Where it was last, as the pane shows the text. */
  at: number
  /** Its source as it is now, by which it is found again in a sheet that is opened anew. */
  source: string
  /** Its source as it was searched for. */
  searched: string
  text: string
  words: string
  cited: string[]
}

const withoutNotes = (source: string): string => source.replace(/\s*\/\*[^]*?\*\//g, '')

/**
 * The works that fit a paragraph. They are searched for when the writer asks, and stay as they
 * are while the text is written on.
 */
class FitsStore {
  asked = $state.raw<Asked | null>(null)
  found = $state.raw<FoundWorks | null>(null)
  state = $state<'searching' | 'done' | 'failed'>('done')
  /** The work that is open, by its key in Zotero. */
  open = $state<string | null>(null)
  /** Whether the caret is in the paragraph the list is for. */
  inside = $state(true)
  /** What the writer said does not fit, by paragraph; for as long as the app is open. */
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
  /** Whether something else stands in the paragraph now; what was noted at it does not count. */
  readonly changed = $derived(
    this.asked !== null && withoutNotes(this.asked.source) !== withoutNotes(this.asked.searched),
  )

  /** Searches for the paragraph the writer is in, and shows the list. */
  async ask(): Promise<void> {
    const { view, path } = editor
    if (!view || path === null) return
    const { state } = view
    const doc = sourceText(state)
    const asked = askedParagraph(fullTree(state), doc, state.selection.main.head)
    if (!asked) return notify('info', i18n.t('fits.noParagraph'))
    const { from, to, text, words, cited } = asked
    const source = doc.slice(from, to)
    const { opened } = project
    this.asked = { opened, path, at: from, source, searched: source, text, words, cited }
    this.inside = true
    this.open = null
    showRightTab('literature')
    if (this.shown) view.dispatch({ effects: setAsked.of({ from, to }) })
    await this.search()
  }

  async search(): Promise<void> {
    if (!this.asked) return
    const { words, cited } = this.asked
    const run = (this.run += 1)
    this.found = null
    this.state = 'searching'
    const found = await call(window.api.passages.find({ words, cited }))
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

  /** The list is there: the line stands beside its paragraph, in whichever sheet is opened. */
  show(): () => void {
    this.shown = true
    return () => {
      this.shown = false
      this.mark(null)
    }
  }

  /** Finds the paragraph in the sheet that was just opened. */
  locate(): void {
    const { asked } = this
    const { view, path } = editor
    if (!asked) return
    if (asked.opened !== project.opened) return this.close()
    if (!view) return
    this.inside = false
    if (path !== asked.path) return
    if (!view.state.field(askedField, false)?.range) {
      const doc = sourceText(view.state)
      const from = asked.source === '' ? -1 : doc.indexOf(asked.source)
      if (from >= 0) this.mark({ from, to: from + asked.source.length })
    }
    this.follow(view)
  }

  private mark(range: { from: number; to: number } | null): void {
    const { view } = editor
    if (!view) return
    const now = view.state.field(askedField, false)
    if (now && (now.range !== null || range !== null))
      view.dispatch({ effects: setAsked.of(range) })
  }

  /** The text or the caret of the open sheet changed. */
  follow(view: EditorView): void {
    const { asked } = this
    if (!asked || editor.path !== asked.path) return
    const range = view.state.field(askedField, false)?.range
    const { head } = view.state.selection.main
    this.inside = !!range && range.from <= head && head <= range.to
    if (!range) return
    const source = sourceText(view.state).slice(range.from, range.to)
    if (source !== asked.source || range.from !== asked.at)
      this.asked = { ...asked, source, at: range.from }
  }

  /** Leads to the paragraph the list is for. */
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
  nameOf(work: FoundWork): { name: string; year: string } {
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
    this.asked?.source.includes(this.noteOf(work, place)) ?? false

  /** Writes a place at the end of the paragraph, as a comment to come back to. */
  async note(work: FoundWork, place: FoundPlace): Promise<void> {
    if (editor.path !== this.asked?.path && !(await this.goBack())) return
    const { view } = editor
    const range = view?.state.field(askedField, false)?.range
    if (!view || !range) return
    const { head } = view.state.selection.main
    view.dispatch({
      changes: { from: range.to, insert: ` ${this.noteOf(work, place)}` },
      // The writer goes on where they were, also at the end of the paragraph.
      selection: { anchor: head },
      userEvent: 'input',
      annotations: isolateHistory.of('full'),
    })
  }

  async read(place: FoundPlace): Promise<void> {
    const answer = await call(
      window.api.zotero.show({ mark: null, page: { file: place.file, count: place.count } }),
    )
    if (answer && !answer.shown) notify('info', i18n.t('finds.noZotero'))
  }
}

export const fits = new FitsStore()
