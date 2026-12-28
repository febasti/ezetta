import type { LibraryMark, MarkedLibrary, MarkedWork } from '@core/zotero/library'
import { placeOfMark, withoutDigits } from '@core/zotero/insert'
import type { InsertKind } from '@core/zotero/insert'
import { markFinder, usedMarks } from '@core/zotero/used'
import type { Found } from '@core/zotero/used'
import type { Excerpt } from '@core/excerpts/read'
import { withWording, wordingIn } from '@core/excerpts/wording'
import { blockQuoteWords } from '@core/typst/quotes'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { notify, ui } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { excerptDesk } from '../editor/excerptDesk.svelte'
import { readExcerpts } from '../editor/excerptFiles'
import { putFigure, putQuotation } from '../editor/putIn'
import { isExcerpt } from '@core/project/paths'
import { editor } from '../editor/editorSession.svelte'
import { project } from '../sidebar/project.svelte'
import { sheetsInScope } from '../sidebar/scope'
import { pictures } from './pictures.svelte'
import { zotero } from './zotero.svelte'

/** What can be done with a mark: put into the text as words, or as the figure it is a picture of. */
export type MarkAction = InsertKind | 'figure'

/** Where a mark is used: in which sheet, whether its words stand there or only its page, and where. */
export interface UsedAt {
  path: string
  words: boolean
  at: number
}

/** What the writer is asked before a mark is put in: which number is printed on its page. */
export interface PageQuestion {
  mark: LibraryMark
  kind: MarkAction
  words: string
  back: () => Promise<boolean>
}

const NOTHING: Found = { words: [], pages: [], at: {}, cited: [] }
/** While page numbers are being looked up the library changes with every file: it is not asked for each time. */
const REFRESH_MS = 2500
/** A pause in typing before the other sheets are asked again. */
const PAUSE_MS = 250

/**
 * The marks of the writer's Zotero in the works of the project: which there are, which of them are
 * used in the text, and which collections of the library they are kept in. It works only while
 * the Literatur tab shows (`follow`).
 */
class FindsStore {
  /** The library as Zotero has it. */
  private read = $state.raw<MarkedLibrary | null>(null)
  /** The excerpts, by path, as they are on disk. */
  private excerpts = $state.raw<ReadonlyMap<string, Excerpt>>(new Map())
  /**
   * What the writer put right of the marks' words in an excerpt, also in the one that is open.
   * As a text, so that a note that is typed there does not make all this anew.
   */
  private readonly wordingSign = $derived.by(() => {
    const open = isExcerpt(editor.path ?? '') ? excerptDesk.excerpt : null
    const excerpts = [...this.excerpts]
      .filter(([path]) => !open || path !== editor.path)
      .map(([, one]) => one)
    return JSON.stringify([...wordingIn(open ? [open, ...excerpts] : excerpts)])
  })
  private readonly wording = $derived(
    new Map(JSON.parse(this.wordingSign) as [key: string, words: string][]),
  )
  /** The library with these words in place of Zotero's: what is shown, searched and put in. */
  readonly library = $derived<MarkedLibrary | null>(
    this.read && { ...this.read, works: withWording(this.read.works, this.wording) },
  )
  /**
   * The mark that is open, and where: the same mark stands in each collection its work is in, in
   * the search, and among what is cited (`at`, the place of its row).
   */
  chosen = $state<string | null>(null)
  chosenAt = $state('')
  /** The work that is open in the Bibliothek, by its place: the collection it stands under, and its key. */
  shelf = $state<string | null>(null)
  /**
   * Whether an opened work shows its marks or only the line that counts them, in each half: as
   * the writer left it last.
   */
  unfolded = $state({ cited: false, library: true })
  /**
   * The collection each group of the project shows, by the group's path ('' for all sheets, and
   * the Titelei's own); a group without one shows all.
   */
  collections = $state.raw<Readonly<Record<string, string>>>({})
  question = $state.raw<PageQuestion | null>(null)

  /** What was found in the open sheet, and in each of the others. */
  private here = $state.raw<Found>(NOTHING)
  private others = $state.raw<readonly { path: string; found: Found }[]>([])
  private readonly finder = $derived(this.read && markFinder(this.read.works, this.wording))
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
  /** The open sheet first, then the others in the order of the project. */
  private readonly sheets = $derived([
    ...(editor.path ? [{ path: editor.path, found: this.here }] : []),
    ...this.others.filter((one) => one.path !== editor.path),
  ])
  readonly used = $derived(
    usedMarks(
      this.library?.works ?? [],
      this.sheets.map((one) => one.found),
    ),
  )
  /**
   * Where each used mark is: the first sheet its words stand in, or else the first that cites its
   * page. The open sheet comes first.
   */
  private readonly places = $derived.by(() => {
    const places: Record<string, UsedAt> = {}
    for (const words of [true, false])
      for (const { path, found } of this.sheets)
        for (const key of words ? found.words : found.pages)
          if (this.used.has(key)) places[key] ??= { path, words, at: found.at[key] ?? 0 }
    return places
  })
  /** The pages the project cites of each work, as ranges. */
  private readonly pagesCited = $derived.by(() => {
    const cited: Record<string, [number, number][]> = {}
    for (const { found } of this.sheets)
      for (const [key, from, to] of found.cited) (cited[key] ??= []).push([from, to])
    return cited
  })
  citedPages = (key: string): readonly [number, number][] => this.pagesCited[key] ?? []
  usedAt = (key: string): UsedAt | null => this.places[key] ?? null

  /** The marks of a work, or null when it has none (or the marks are not shown). */
  workOf = (key: string): MarkedWork | null => (this.on ? (this.byKey.get(key) ?? null) : null)
  markOf = (key: string): { mark: LibraryMark; work: string } | undefined => this.marks.get(key)
  openOf = (work: MarkedWork): LibraryMark[] =>
    work.marks.filter((mark) => !this.used.has(mark.key))

  /** Whether the Bibliothek's filter lets a mark through, in an opened work. */
  isListed = (mark: LibraryMark): boolean =>
    ui.libraryFilter === 'pictures'
      ? mark.picture !== null
      : ui.libraryFilter !== 'open' || !this.used.has(mark.key)

  /** The effects that keep all this up to date; called by the tab while it is there. */
  follow(): void {
    $effect(() => {
      void zotero.status?.revision
      void bibliography.version
      if (!this.on || !project.snapshot) {
        this.read = null
        this.here = NOTHING
        this.others = []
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
      const { read, wording } = this
      if (!read) return
      const timer = setTimeout(() => {
        const paths = sheets.map((node) => node.path)
        void call(window.api.zotero.used({ paths, wording: [...wording] })).then((found) => {
          if (found && this.read === read && this.wording === wording) this.others = found
        })
      }, PAUSE_MS)
      return () => clearTimeout(timer)
    })
    // The excerpts: asked again when one was left, which may have been written in.
    const excerpts = $derived(project.excerpts.map((one) => one.path).join('\n'))
    const isOn = $derived(this.read !== null)
    $effect(() => {
      void editor.path
      void project.contentStamp
      const paths = excerpts === '' ? [] : excerpts.split('\n')
      if (!isOn) return
      void readExcerpts(paths).then((read) => {
        if (read) this.excerpts = read
      })
    })
    // The open sheet, a moment after typing: `liveCitations` comes then.
    $effect(() => {
      void editor.liveCitations
      const { finder } = this
      if (!finder) return
      // The passages of an excerpt are not used by standing there.
      const text = editor.view && !isExcerpt(editor.path ?? '') ? editor.view.state.doc : null
      this.here = text ? finder.find(text.toString()) : NOTHING
    })
    // The collections the groups of this project show: asked again with each project.
    const open = $derived(project.snapshot !== null)
    $effect(() => {
      void project.opened
      if (!open) return
      void call(window.api.zotero.collections({})).then((answer) => {
        if (answer) this.collections = answer.groups
      })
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
    this.read = library
  }

  /** Opens a mark's row at a place, or closes it when it is the open one. */
  choose(key: string | null, at = ''): void {
    this.question = null
    const again = key === this.chosen && at === this.chosenAt
    this.chosen = again ? null : key
    this.chosenAt = at
  }

  /** Has the group show a collection, or all of them (null). */
  async setCollection(group: string, collection: string | null): Promise<void> {
    const chosen = { ...this.collections }
    if (collection === null) delete chosen[group]
    else chosen[group] = collection
    this.collections = chosen
    this.shelf = null
    await call(window.api.zotero.setCollection({ group, collection }))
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
   * writer is asked first, once for a file, in the mark's row (`at`: where that row is); the
   * place is held meanwhile.
   */
  insert(mark: LibraryMark, kind: MarkAction, { bare = false, at = '' } = {}): void {
    const words = bare ? withoutDigits(mark) : mark.text
    if (mark.page.state === 'unknown' && mark.page.count !== null) {
      this.chosen = mark.key
      this.chosenAt = at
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
      if (!(await call(window.api.zotero.setPage({ file: mark.file, mark: mark.key, page }))))
        return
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
    if (editor.path !== path || !editor.view) return
    putFigure({ path: added.path, comment: mark.comment, work, place: this.placeOf(mark) })
  }

  private placeOf = (mark: LibraryMark): string | null =>
    placeOfMark(mark, project.snapshot?.language ?? i18n.locale)

  private write(mark: LibraryMark, kind: InsertKind, words: string): void {
    const work = this.markOf(mark.key)?.work
    if (work !== undefined) putQuotation({ words, work, place: this.placeOf(mark) }, kind)
  }

  /** Brings Zotero to the front, with a mark in its file, or a work, or as it is. */
  async show(mark: LibraryMark | null, work: MarkedWork | null = null): Promise<void> {
    const answer = await call(
      window.api.zotero.show({
        mark: mark ? { file: mark.file, key: mark.key } : null,
        ...(work ? { work: work.item } : {}),
      }),
    )
    if (answer && !answer.shown) notify('info', i18n.t('finds.noZotero'))
  }
}

export const finds = new FindsStore()
