import type { EditorView } from '@codemirror/view'
import { placeOf } from '@core/excerpts/make'
import { marksOf, readExcerpt } from '@core/excerpts/read'
import type { Excerpt, ExcerptPassage } from '@core/excerpts/read'
import { firstUses, readSheet, usesIn } from '@core/excerpts/used'
import type { PassageUse, ReadSheet } from '@core/excerpts/used'
import { colorOf } from '@core/excerpts/write'
import { isExcerpt } from '@core/project/paths'
import { parseTypst } from '@core/typst/parser'
import { untrack } from 'svelte'
import type { LibraryMark, MarkedWork } from '@core/zotero/library'
import type { ExcerptBeside, TakeKind } from '../../editor/excerptState'
import { askPrinted } from '../../editor/excerptTools'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { bibliography } from '../bibliography/bibliography.svelte'
import { project } from '../sidebar/project.svelte'
import { sheetsInScope } from '../sidebar/scope'
import { zotero } from '../zotero/zotero.svelte'
import { editor } from './editorSession.svelte'
import { excerptDesk } from './excerptDesk.svelte'
import { sourceOf } from './excerptSettings'
import { putFigure, putQuotation } from './putIn'
import { split } from './split.svelte'

/** A pause before the sheets are asked again, and while Zotero's page numbers are looked up. */
const PAUSE_MS = 250

type Use = PassageUse & { sheet: string }

/**
 * An excerpt that stands beside the sheet being written: where its passages are used already, which
 * of them are shown, and what of them goes into the text. The editor and its caret stay with the
 * sheet all the while.
 */
class ExcerptBesideDesk {
  /** The excerpt that is shown, as its file is. */
  excerpt = $state.raw<Excerpt | null>(null)
  /** The marks of its work in Zotero, while they are known. */
  work = $state.raw<MarkedWork | null>(null)
  /** The number of the chosen passage. */
  chosen = $state<number | null>(null)
  /** Only what is not used yet, and only one colour, by its name in the file. */
  unusedOnly = $state(false)
  color = $state<string | null>(null)
  /** What was open when it was chosen stays in sight until another is chosen. */
  private kept = $state<number | null>(null)

  /** The passages of all excerpts, by path, and the sheets that cite one of their works. */
  private all = $state.raw<ReadonlyMap<string, readonly ExcerptPassage[]>>(new Map())
  private others = $state.raw<readonly { path: string; sheet: ReadSheet }[]>([])
  private here = $state.raw<ReadSheet | null>(null)

  /** The open sheet first, then the others in the order of the project. */
  private readonly sheets = $derived([
    ...(this.here && editor.path ? [{ path: editor.path, sheet: this.here }] : []),
    ...this.others.filter((one) => one.path !== editor.path),
  ])
  private usesOf(passages: readonly ExcerptPassage[]): (Use | null)[] {
    const read = this.sheets.map(({ path, sheet }) => ({
      sheet: path,
      uses: usesIn(sheet, passages),
    }))
    return firstUses(read, passages.length)
  }
  readonly uses = $derived(this.usesOf(this.excerpt?.passages ?? []))
  /** How many passages are not used yet. */
  readonly unused = $derived(this.uses.filter((use) => use === null).length)
  unusedOf = (path: string): number | null => {
    const passages = this.all.get(path)
    return passages ? this.usesOf(passages).filter((use) => use === null).length : null
  }
  /** The marks that stand in the text. */
  readonly usedMarks: ReadonlySet<string> = $derived(
    new Set(this.excerpt?.passages.flatMap((one, i) => (this.uses[i] ? marksOf(one) : []))),
  )

  private colorsOf = (passage: ExcerptPassage): string[] =>
    passage.parts.flatMap((part) => part.mark?.color ?? [])
  /** The colours in it, each once, the most frequent first. */
  readonly colors = $derived.by(() => {
    const each = (this.excerpt?.passages ?? []).map(this.colorsOf)
    const count = (name: string): number => each.filter((names) => names.includes(name)).length
    return [...new Set(each.flat())]
      .sort((a, b) => count(b) - count(a))
      .map((name) => ({ name, value: colorOf(name) }))
  })

  isHidden = (number: number): boolean => {
    const passage = this.excerpt?.passages[number]
    if (!passage) return false
    if (this.color !== null && !this.colorsOf(passage).includes(this.color)) return true
    return this.unusedOnly && Boolean(this.uses[number]) && number !== this.kept
  }

  private onChoose = (number: number | null): void => {
    this.chosen = number
    this.kept = number !== null && !this.uses[number] ? number : null
  }

  /** Shows another excerpt from its file, or the same one again. */
  read(text: string): void {
    this.excerpt = readExcerpt(parseTypst(text), text)
  }

  /** Begins with an excerpt: everything of it is shown. */
  begin(): void {
    this.excerpt = null
    this.work = null
    this.chosen = null
    this.kept = null
    this.unusedOnly = false
    this.color = null
  }

  /** What its view needs to know, made anew when something of it changes. */
  config(): ExcerptBeside {
    return {
      use: (number) => {
        const use = this.uses[number]
        if (!use) return null
        const said = i18n.t(use.words ? 'finds.quotedIn' : 'finds.pageIn')
        const isHere = use.sheet === editor.path
        return { said, name: isHere ? i18n.t('finds.thisSheet') : project.sheetLabel(use.sheet) }
      },
      openUse: (number) => {
        const use = this.uses[number]
        // A place in the open sheet was counted in the text as the editor has it.
        if (use) void project.openSheet(use.sheet, use.at, { shown: use.sheet === editor.path })
      },
      isHidden: this.isHidden,
      narrowed: this.unusedOnly || this.color !== null,
      showAll: () => {
        this.unusedOnly = false
        this.color = null
      },
      onChoose: this.onChoose,
      take: (view, number, kind, words) => this.take(view, number, kind, words),
      correct: (number) => void this.edit(number, true),
      leave: () => editor.view?.focus(),
      labels: {
        quote: i18n.t('excerpt.insert.quote'),
        block: i18n.t('excerpt.insert.block'),
        cite: i18n.t('excerpt.insert.cite'),
        figure: i18n.t('excerpt.insert.figure'),
        hidden: (count) => i18n.t('excerpt.hidden', { count }),
        showAll: i18n.t('excerpt.showAll'),
      },
    }
  }

  /* ---- into the text ---- */

  private marksIn = (passage: ExcerptPassage): LibraryMark[] =>
    marksOf(passage).flatMap((key) => this.work?.marks.find((mark) => mark.key === key) ?? [])

  /**
   * Puts something of a passage into the text where the writer is writing. Where only the page of
   * the PDF is known the writer is asked for the printed number first, once for a file.
   */
  private take(view: EditorView, number: number, kind: TakeKind, words: string): void {
    const passage = this.excerpt?.passages[number]
    if (!passage) return
    const place = this.placeNow(passage)
    const mark = this.marksIn(passage).find((one) => one.page.state === 'unknown')
    const count = mark?.page.state === 'unknown' ? mark.page.count : null
    if (place !== null || !mark || count === null) return this.put(passage, kind, words, place)
    const back = editor.holdSpot()
    askPrinted(view, passage, { mark, count }, (printed) => {
      void (async () => {
        if (printed !== null) await this.setPrinted(mark, printed)
        if (await back()) this.put(passage, kind, words, this.placeNow(passage))
      })()
    })
  }

  private placeNow = (passage: ExcerptPassage): string | null =>
    passage.place ?? placeOf(this.marksIn(passage), project.snapshot?.language ?? i18n.locale)

  private put(passage: ExcerptPassage, kind: TakeKind, words: string, place: string | null): void {
    const { work, picture } = sourceOf(passage)
    if (kind !== 'figure') putQuotation({ words, work, place }, kind)
    else if (picture !== null) {
      const comment = this.marksIn(passage)[0]?.comment ?? ''
      putFigure({ path: picture, comment, work, place })
    }
    this.readHere()
  }

  async setPrinted(mark: LibraryMark, printed: number): Promise<MarkedWork | null> {
    if (mark.page.state !== 'unknown' || mark.page.count === null) return null
    const page = { count: mark.page.count, printed }
    const said = await call(window.api.zotero.setPage({ file: mark.file, mark: mark.key, page }))
    const key = this.excerpt?.work
    return said && key ? this.loadWork(key) : null
  }

  /** Moves the editor over into the excerpt, at a passage, whose wording can be put right at once. */
  async edit(number = this.chosen, correct = false): Promise<void> {
    const { excerpt } = this
    if (!excerpt) return
    const passage = excerpt.passages[number ?? -1]
    if (passage && correct) excerptDesk.correctAt = passage.from
    const at = passage?.from ?? (excerpt.head ? excerpt.head.to + 1 : 0)
    const moved = await split.activate(at, (path, cursor, options) =>
      project.openSheet(path, cursor, options),
    )
    if (!moved) excerptDesk.correctAt = null
  }

  /* ---- what it follows ---- */

  private async loadWork(key: string): Promise<MarkedWork | null> {
    const answer = await call(window.api.zotero.work({ work: key }))
    if (answer && this.excerpt?.work === key) this.work = answer.work
    return answer?.work ?? null
  }

  private readHere(): void {
    const text = editor.view && !isExcerpt(editor.path ?? '') ? editor.view.state.doc : null
    this.here = text && readSheet(text.toString())
  }

  /** The effects that keep all this up to date; called by the pane while it is there. */
  follow(): void {
    void zotero.refresh()
    const key = $derived(this.excerpt?.work ?? null)
    $effect(() => {
      void zotero.status?.revision
      void bibliography.version
      const work = key
      if (work === null) return
      const timer = setTimeout(
        () => void this.loadWork(work),
        untrack(() => this.work) ? PAUSE_MS : 0,
      )
      return () => clearTimeout(timer)
    })
    // The open sheet, a moment after typing: `liveCitations` comes then.
    $effect(() => {
      void editor.liveCitations
      this.readHere()
    })
    // The other sheets that cite one of the works, as they are on disk, and all excerpts.
    const works = $derived(new Set(project.excerpts.flatMap((one) => one.work ?? [])))
    const citing = $derived(
      sheetsInScope('project').filter(
        (node) => node.path !== editor.path && node.citations.some(([work]) => works.has(work)),
      ),
    )
    const sheetSign = $derived(
      citing.map((node) => `${node.path} ${node.words} ${node.citations.join(' ')}`).join('\n'),
    )
    const excerptSign = $derived(
      project.excerpts.map((one) => `${one.path} ${one.passages}`).join('\n'),
    )
    $effect(() => {
      void sheetSign
      void project.contentStamp
      const paths = citing.map((node) => node.path)
      const timer = setTimeout(() => {
        void call(window.api.project.readSheets({ paths })).then((read) => {
          if (read)
            this.others = read.sheets.map(({ path, content }) => ({
              path,
              sheet: readSheet(content),
            }))
        })
      }, PAUSE_MS)
      return () => clearTimeout(timer)
    })
    $effect(() => {
      void excerptSign
      void project.contentStamp
      const paths = project.excerpts.map((one) => one.path)
      void call(window.api.project.readSheets({ paths })).then((read) => {
        if (!read) return
        const passagesOf = (text: string) => readExcerpt(parseTypst(text), text).passages
        this.all = new Map(read.sheets.map(({ path, content }) => [path, passagesOf(content)]))
      })
    })
  }
}

export const besideDesk = new ExcerptBesideDesk()
