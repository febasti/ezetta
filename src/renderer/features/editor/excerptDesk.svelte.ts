import type { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { takeIn } from '@core/excerpts/edit'
import { inOrder } from '@core/excerpts/make'
import { marksOf } from '@core/excerpts/read'
import type { Excerpt, ExcerptPassage } from '@core/excerpts/read'
import type { LibraryMark, MarkedWork } from '@core/zotero/library'
import { chosenBlock, excerptField } from '../../editor/excerptState'
import { untrack } from 'svelte'
import { byHand, correct, putBack, putIn } from '../../editor/excerptTools'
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
  /** What the open excerpt holds, and the passage of it that is chosen. */
  excerpt = $state.raw<Excerpt | null>(null)
  chosen = $state.raw<ExcerptPassage | null>(null)
  /** Its editor. */
  view: EditorView | null = null
  /** The marks that stand in a passage. */
  readonly taken: ReadonlySet<string> = $derived(new Set(this.excerpt?.passages.flatMap(marksOf)))
  /** An excerpt that was just made of a work without marks: it opens with the fields for a passage. */
  firstByHand: string | null = null
  /** Where the passage begins whose wording is to be put right as soon as the excerpt is open. */
  correctAt: number | null = null

  /** Follows the open excerpt's text. */
  readonly listener = EditorView.updateListener.of(({ state, startState }) => {
    if (
      state.field(excerptField) !== startState.field(excerptField) ||
      state.selection !== startState.selection
    )
      this.read(state)
  })
  private read(state: EditorState): void {
    const excerpt = state.field(excerptField)
    const key = excerpt?.work ?? null
    if (key !== this.key) this.work = null
    this.key = key
    this.excerpt = excerpt
    this.chosen = excerpt?.passages[chosenBlock(state)?.passage ?? -1] ?? null
  }
  private excerptOf = (view: EditorView) => view.state.field(excerptField)

  /** The editor of an excerpt is there. */
  attach(view: EditorView, path: string): void {
    this.view = view
    this.read(view.state)
    if (this.firstByHand === path) byHand(view)
    this.firstByHand = null
    const wanted = this.excerpt?.passages.find((one) => one.from === this.correctAt)
    this.correctAt = null
    if (wanted) correct(view, wanted)
  }
  detach(): void {
    this.view = null
    this.key = null
    this.work = null
    this.excerpt = null
    this.chosen = null
  }

  /** Follows the marks in Zotero while an excerpt is open; called by its editor. */
  follow(): void {
    void zotero.refresh()
    $effect(() => {
      void zotero.status?.revision
      void bibliography.version
      const { key } = this
      if (key === null) return
      // What it loads must not make it load again.
      const timer = setTimeout(() => void this.load(key), untrack(() => this.work) ? PAUSE_MS : 0)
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
    !(mark.text === '' && !mark.picture && this.excerpt?.without.includes(mark.key))

  /**
   * Puts marks into the excerpt, each at its place among the others. A passage that was taken out is
   * in the file still: it comes back as it was, and the others are fetched.
   */
  async take(view: EditorView, wanted: readonly string[]): Promise<void> {
    const before = this.excerptOf(view)
    const work = before?.work
    if (!work) return
    const out = before.out.filter((one) => marksOf(one).some((key) => wanted.includes(key)))
    if (out.length > 0) putBack(view, out)
    const back = new Set(out.flatMap(marksOf))
    const keys = wanted.filter((key) => !back.has(key))
    if (keys.length === 0) return
    const made = await call(window.api.zotero.passages({ work, keys }))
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
