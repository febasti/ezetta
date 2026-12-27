import { EditorView } from '@codemirror/view'
import { takeIn } from '@core/excerpts/edit'
import { inOrder } from '@core/excerpts/make'
import { marksOf } from '@core/excerpts/read'
import type { LibraryMark, MarkedWork } from '@core/zotero/library'
import { excerptField } from '../../editor/excerptState'
import { byHand, putIn } from '../../editor/excerptTools'
import { sourceText } from '../../editor/source'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { notify } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { zotero } from '../zotero/zotero.svelte'

/** While page numbers are looked up the marks change with every file: they are not asked for each time. */
const PAUSE_MS = 400

/**
 * What the open excerpt has to do with Zotero: the marks of its work as they are there now, and
 * which of them it has. Nothing is taken in from here that the writer did not ask for.
 */
class ExcerptDesk {
  /** The work of the open excerpt, by its citation key; null while none is open. */
  private key = $state<string | null>(null)
  work = $state.raw<MarkedWork | null>(null)
  /** The marks that stand in a passage, and those that were left out. */
  private taken = $state.raw<ReadonlySet<string>>(new Set())
  private without = $state.raw<ReadonlySet<string>>(new Set())
  /** An excerpt that was just made of a work without marks: it opens with the fields for a passage. */
  firstByHand: string | null = null

  /** Follows the open excerpt's text. */
  readonly listener = EditorView.updateListener.of(({ state, startState }) => {
    const excerpt = state.field(excerptField)
    if (excerpt !== startState.field(excerptField)) this.read(excerpt)
  })
  private read(excerpt: ReturnType<typeof this.excerptOf>): void {
    const key = excerpt?.work ?? null
    if (key !== this.key) this.work = null
    this.key = key
    this.taken = new Set(excerpt?.passages.flatMap(marksOf))
    this.without = new Set(excerpt?.without)
  }
  private excerptOf = (view: EditorView) => view.state.field(excerptField)

  /** The editor of an excerpt is there. */
  attach(view: EditorView, path: string): void {
    this.read(this.excerptOf(view))
    if (this.firstByHand === path) byHand(view)
    this.firstByHand = null
  }
  detach(): void {
    this.key = null
    this.work = null
  }

  /** Follows the marks in Zotero while an excerpt is open; called by its editor. */
  follow(): void {
    void zotero.refresh()
    $effect(() => {
      void zotero.status?.revision
      void bibliography.version
      const { key } = this
      if (key === null) return
      const timer = setTimeout(() => void this.load(key), this.work ? PAUSE_MS : 0)
      return () => clearTimeout(timer)
    })
  }

  private async load(key: string): Promise<MarkedWork | null> {
    const answer = await call(window.api.zotero.work({ work: key }))
    if (answer && this.key === key) this.work = answer.work
    return answer?.work ?? null
  }

  /** Whether the open excerpt is of this work and could take the mark. */
  canTake = (work: string, mark: LibraryMark): boolean =>
    this.key === work &&
    !this.taken.has(mark.key) &&
    // The words of a note on a page are the writer's own since it was taken in.
    !(mark.text === '' && !mark.picture && this.without.has(mark.key))

  /** Puts marks into the excerpt, each at its place among the others. */
  async take(view: EditorView, keys: readonly string[]): Promise<void> {
    const work = this.excerptOf(view)?.work
    if (!work) return
    const made = await call(window.api.zotero.passages({ work, keys: [...keys] }))
    // It took a moment: the text may have changed, or the sheet was left.
    const excerpt = view.dom.isConnected ? this.excerptOf(view) : null
    if (!made || !excerpt) return
    const order = this.work ? inOrder(this.work).map((mark) => mark.key) : []
    putIn(view, takeIn(sourceText(view.state), excerpt, made.blocks, order, made.notes))
    if (made.left > 0) notify('info', i18n.t('excerpt.withoutPictures', { count: made.left }), 8000)
  }

  async setPrinted(mark: LibraryMark, printed: number): Promise<MarkedWork | null> {
    if (mark.page.state !== 'unknown' || mark.page.count === null || this.key === null) return null
    const page = { count: mark.page.count, printed }
    const said = await call(window.api.zotero.setPage({ file: mark.file, mark: mark.key, page }))
    return said ? this.load(this.key) : null
  }
}

export const excerptDesk = new ExcerptDesk()
