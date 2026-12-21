import { syntaxTree } from '@codemirror/language'
import { isolateHistory } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import type { LibraryMark, MarkedLibrary, MarkedWork } from '@core/zotero/library'
import { insertMark, insertPicture, placeOfMark, withoutDigits } from '@core/zotero/insert'
import type { InsertKind } from '@core/zotero/insert'
import { suggestIndex } from '@core/zotero/suggest'
import type { SuggestIndex, Suggestion } from '@core/zotero/suggest'
import { markFinder, usedMarks } from '@core/zotero/used'
import type { Found, MarkFinder } from '@core/zotero/used'
import { readText } from '@core/search/hidden'
import { blockQuoteWords } from '@core/typst/quotes'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { notify, ui } from '../../lib/ui.svelte'
import type { FindsFilter } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { quoteAround } from '../editor/citations'
import { focusFigureCaption } from '../../editor/figureWidget'
import { figureField } from '../../editor/figureState'
import { editor } from '../editor/editorSession.svelte'
import { project } from '../sidebar/project.svelte'
import { sheetsInScope } from '../sidebar/scope'
import { pictures } from './pictures.svelte'
import { zotero } from './zotero.svelte'

/** What can be done with a mark: put into the text as words, or as the figure it is a picture of. */
export type MarkAction = InsertKind | 'figure'

/** What is counted under each of the filters. */
export const FINDS_COUNTS = {
  open: 'finds.open',
  pictures: 'finds.pictures',
  all: 'finds.count',
} as const satisfies Record<FindsFilter, string>

/** What the writer is asked before a mark is put in: which number is printed on its page. */
export interface PageQuestion {
  mark: LibraryMark
  kind: MarkAction
  words: string
  back: () => Promise<boolean>
}

const NOTHING: Found = { words: [], pages: [] }
/** While page numbers are being looked up the library changes with every file: it is not asked for each time. */
const REFRESH_MS = 2500
/** A pause in typing, or in going through the text, before the suggestions follow. */
const PAUSE_MS = 250
/** So many suggestions stand over the works. */
const SUGGESTIONS = 3

/** The paragraph the caret is in, as it is read; of a note that is open, its text. */
function paragraphOf(view: EditorView): string {
  const { doc, selection } = view.state
  let from = doc.lineAt(selection.main.head).number
  let to = from
  const empty = (line: number): boolean => doc.line(line).text.trim() === ''
  if (empty(from)) return ''
  while (from > 1 && !empty(from - 1)) from -= 1
  while (to < doc.lines && !empty(to + 1)) to += 1
  const source = doc.sliceString(doc.line(from).from, doc.line(to).to)
  // The key of a citation says who wrote something, and no word of it is one of the paragraph.
  return readText(source).text.replace(/@[\p{L}\p{N}_:.-]+/gu, ' ')
}

/**
 * The marks of the writer's Zotero in the works of the project: which there are, which of them are
 * used in the text, and which fit the paragraph that is being written. It works only while the
 * Literatur tab shows (`follow`).
 */
class FindsStore {
  library = $state.raw<MarkedLibrary | null>(null)
  /** The mark that is open, and whether it is the one among the suggestions. */
  chosen = $state<string | null>(null)
  chosenNear = $state(false)
  /** The work whose book is open on the shelf. */
  shelf = $state<string | null>(null)
  question = $state.raw<PageQuestion | null>(null)
  suggestions = $state.raw<readonly Suggestion[]>([])

  /** What was found in the open sheet, and in all others. */
  private here = $state.raw<Found>(NOTHING)
  private others = $state.raw<Found>(NOTHING)
  private finder: MarkFinder | null = null
  private index: SuggestIndex | null = null
  private paragraph: string | null = null
  private readAt = 0

  readonly on = $derived(zotero.status !== null && zotero.status.state !== 'off')
  private readonly byKey = $derived(
    new Map((this.library?.works ?? []).map((work) => [work.key, work])),
  )
  private readonly marks = $derived(
    new Map(
      (this.library?.works ?? []).flatMap((work) =>
        work.marks.map((mark) => [mark.key, { mark, work: work.key }] as const),
      ),
    ),
  )
  readonly used = $derived(usedMarks(this.library?.works ?? [], [this.here, this.others]))

  /** The marks of a work, or null when it has none (or the marks are not shown). */
  workOf = (key: string): MarkedWork | null => (this.on ? (this.byKey.get(key) ?? null) : null)
  markOf = (key: string): { mark: LibraryMark; work: string } | undefined => this.marks.get(key)
  openOf = (work: MarkedWork): LibraryMark[] =>
    work.marks.filter((mark) => !this.used.has(mark.key))

  /** Whether the filter lets a mark through. */
  isListed = (mark: LibraryMark): boolean =>
    ui.findsFilter === 'all' ||
    (ui.findsFilter === 'pictures' ? mark.picture !== null : !this.used.has(mark.key))

  /** The effects that keep all this up to date; called by the tab while it is there. */
  follow(): void {
    $effect(() => {
      void zotero.status?.revision
      void bibliography.version
      if (!this.on || !project.snapshot) {
        this.library = null
        return
      }
      const wait = zotero.status?.pages ? Math.max(0, this.readAt + REFRESH_MS - Date.now()) : 0
      const timer = setTimeout(() => void this.refresh(), wait)
      return () => clearTimeout(timer)
    })
    // The other sheets, as they are on disk: asked again when one of them cites something else.
    const sheets = $derived(sheetsInScope('project').filter((node) => node.path !== editor.path))
    const sign = $derived(
      sheets.map((node) => `${node.path} ${node.words} ${node.citations.join(' ')}`).join('\n'),
    )
    $effect(() => {
      void sign
      const { library } = this
      if (!library) return
      const timer = setTimeout(() => {
        void call(window.api.zotero.used({ paths: sheets.map((node) => node.path) })).then(
          (found) => {
            if (found && this.library === library) this.others = found
          },
        )
      }, PAUSE_MS)
      return () => clearTimeout(timer)
    })
    // The open sheet, a moment after typing: `liveCitations` comes then.
    $effect(() => {
      void editor.liveCitations
      const { library } = this
      if (!library) return
      this.finder ??= markFinder(library.works)
      this.here = editor.view ? this.finder.find(editor.view.state.doc.toString()) : NOTHING
    })
    $effect(() => {
      void editor.caretMoves
      void editor.path
      const { used, library } = this
      const filter = ui.findsFilter
      if (!library || ui.literatureView !== 'finds') return
      const timer = setTimeout(() => this.suggest(library, used, filter), PAUSE_MS)
      return () => clearTimeout(timer)
    })
    const connected = $derived(zotero.status?.state === 'connected')
    $effect(() => {
      if (connected) pictures.again()
    })
    // A question belongs to the place it was asked at.
    $effect(() => {
      void editor.path
      return () => (this.question = null)
    })
  }

  private async refresh(): Promise<void> {
    const library = await call(window.api.zotero.library({}))
    if (!library) return
    this.readAt = Date.now()
    this.finder = null
    // The words of the marks change far less often than their pages.
    if (!sameWords(this.library, library)) this.index = null
    this.paragraph = null
    this.library = library
  }

  private suggest(library: MarkedLibrary, used: ReadonlySet<string>, filter: FindsFilter): void {
    const view = editor.spot()?.view
    const paragraph = view ? paragraphOf(view) : ''
    const sign = `${paragraph}\n${used.size} ${filter}`
    if (sign === this.paragraph) return
    this.paragraph = sign
    this.index ??= suggestIndex(library.works)
    const except =
      filter === 'pictures'
        ? new Set(
            [...this.marks]
              .flatMap(([key, { mark }]) => (mark.picture ? [] : key))
              .concat([...used]),
          )
        : used
    const next =
      paragraph === '' ? [] : this.index.suggest(paragraph, { most: SUGGESTIONS, except })
    // The one that is open stays while the writer looks at it.
    const open = this.chosenNear ? this.suggestions.find((s) => s.key === this.chosen) : undefined
    this.suggestions =
      open && !next.some((s) => s.key === open.key) ? [open, ...next].slice(0, SUGGESTIONS) : next
  }

  choose(key: string | null, near = false): void {
    this.question = null
    const again = key === this.chosen && near === this.chosenNear
    this.chosen = again ? null : key
    this.chosenNear = near
  }

  /**
   * A press in the lists does not take the focus from the text: what is put in goes where the
   * writer is writing, and a note that loses the focus closes. A field is pressed to be typed in.
   */
  keepWriting = (event: MouseEvent): void => {
    if (!(event.target as Element).closest('input')) event.preventDefault()
  }

  /** From how many words on a quotation belongs in a block, by the project's citation style. */
  isLong = (mark: LibraryMark): boolean =>
    mark.text.split(/\s+/).length >= blockQuoteWords(project.snapshot?.citationStyle ?? '')

  /**
   * Puts a mark into the text where the writer is writing. Where the page is not known, the
   * writer is asked first, once for a file, in the mark's row (`near`: the one among the
   * suggestions); the place is held meanwhile.
   */
  insert(mark: LibraryMark, kind: MarkAction, { bare = false, near = false } = {}): void {
    const words = bare ? withoutDigits(mark) : mark.text
    if (mark.page.state === 'unknown' && mark.page.count !== null) {
      this.chosen = mark.key
      this.chosenNear = near
      this.question = { mark, kind, words, back: editor.holdSpot() }
      return
    }
    this.put(mark, kind, words)
  }

  /** The writer says what is printed on the page, or that the citation has none (null). */
  async answer(printed: number | null): Promise<void> {
    const { question } = this
    if (!question) return
    const { mark, kind, words, back } = question
    if (printed !== null && mark.page.state === 'unknown' && mark.page.count !== null) {
      const page = { count: mark.page.count, printed }
      if (!(await call(window.api.zotero.setPage({ file: mark.file, page })))) return
      await this.refresh()
    }
    this.question = null
    const now = this.markOf(mark.key)?.mark ?? mark
    if (await back()) this.put(printed === null ? mark : now, kind, words)
  }

  /** Closes the question, and goes back to where the writer was. */
  async leaveQuestion(): Promise<void> {
    const { question } = this
    this.question = null
    await question?.back()
  }

  private put(mark: LibraryMark, kind: MarkAction, words: string): void {
    if (kind === 'figure') void this.writeFigure(mark)
    else this.write(mark, kind, words)
  }

  /**
   * Puts a picture into the project and, as a figure, behind the paragraph the writer is in. What
   * they noted at it in Zotero is its caption, and is chosen, so that it can be written anew.
   */
  private async writeFigure(mark: LibraryMark): Promise<void> {
    const { path } = editor
    const work = this.markOf(mark.key)?.work
    if (!editor.view || work === undefined) return
    const page = mark.page.state === 'unknown' ? null : mark.page.page
    const added = await call(window.api.zotero.addPicture({ key: mark.key, work, page }))
    if (!added) return
    if (added.path === null) {
      notify('error', i18n.t('finds.noPicture'))
      return
    }
    // It took a moment: the writer may have gone to another sheet.
    const view = editor.path === path ? editor.view : null
    if (!view) return
    const at = editor.blockPlace()
    const made = insertPicture(
      { doc: view.state.doc.toString(), tree: syntaxTree(view.state), from: at, to: at },
      {
        path: added.path,
        comment: mark.comment,
        work,
        place: placeOfMark(mark, project.snapshot?.language ?? i18n.locale),
      },
    )
    if (!made) {
      notify('info', i18n.t('literature.noPlace'))
      return
    }
    const { edit, caption } = made
    view.focus()
    view.dispatch({
      changes: edit.changes,
      selection: { anchor: edit.anchor },
      scrollIntoView: true,
      userEvent: 'input',
      annotations: isolateHistory.of('full'),
    })
    const figure = view.state
      .field(figureField)
      .find((one) => one.caption !== null && one.caption.from === caption.from)
    if (figure) focusFigureCaption(view, figure.from, caption.to - caption.from)
  }

  private write(mark: LibraryMark, kind: InsertKind, words: string): void {
    const spot = editor.spot()
    const work = this.markOf(mark.key)?.work
    if (!spot || work === undefined) return
    const { view, inline } = spot
    const { state } = view
    const { from, to } = state.selection.main
    const result = insertMark(
      { doc: state.doc.toString(), tree: syntaxTree(state), from, to },
      {
        words,
        work,
        place: placeOfMark(mark, project.snapshot?.language ?? i18n.locale),
        kind,
        inline,
        around: quoteAround(view, from, to),
      },
    )
    view.focus()
    if (result.changes.length === 0) {
      notify('info', i18n.t('literature.noPlace'))
      return
    }
    view.dispatch({
      changes: result.changes,
      selection: { anchor: result.anchor },
      scrollIntoView: true,
      userEvent: 'input',
      // One step back takes out what one press put in, whatever was typed before.
      annotations: isolateHistory.of('full'),
    })
  }

  async show(mark: LibraryMark | null): Promise<void> {
    const answer = await call(
      window.api.zotero.show({ mark: mark ? { file: mark.file, key: mark.key } : null }),
    )
    if (answer && !answer.shown) notify('info', i18n.t('finds.noZotero'))
  }
}

/** Whether two libraries have the same marks with the same words. */
function sameWords(a: MarkedLibrary | null, b: MarkedLibrary): boolean {
  if (a?.works.length !== b.works.length) return false
  return a.works.every((work, i) => {
    const other = b.works[i]!
    return (
      work.marks.length === other.marks.length &&
      work.marks.every((mark, j) => {
        const same = other.marks[j]!
        return mark.key === same.key && mark.text === same.text && mark.comment === same.comment
      })
    )
  })
}

export const finds = new FindsStore()
