import type { z } from 'zod'
import type {
  diagnosticSchema,
  exportSelectionSchema,
  outlineEntrySchema,
  pageSizeSchema,
  placeSchema,
  profileSchema,
} from '@shared/export'
import { call } from '../../lib/api'
import { stepPlace } from './previewZoom'

export type Diagnostic = z.infer<typeof diagnosticSchema>
type Profile = z.infer<typeof profileSchema>
type Selection = z.infer<typeof exportSelectionSchema>
export type PageSize = z.infer<typeof pageSizeSchema>
export type OutlineEntry = z.infer<typeof outlineEntrySchema>
export type Place = z.infer<typeof placeSchema>
/** Elements that are on the first page. */
const FIRST_PAGE: ReadonlySet<string> = new Set(['title_page', 'title_head'])
/** Elements every page of the text shows. */
const ON_TEXT: ReadonlySet<string> = new Set(['body', 'page', 'header', 'footer', 'page_number'])

/**
 * The pages of the export dialog's preview: the project as the profile being edited sets
 * it, as images that the main process makes with the compiler. Asking again while one is being made
 * supersedes it, so a burst of edits costs one compile.
 */
class PreviewStore {
  status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle')
  pages = $state(0)
  /** The size of each page in points, so the column has its length before a picture is loaded. */
  sizes = $state.raw<PageSize[]>([])
  /** The headings the contents list, with the page they are on. */
  outline = $state.raw<OutlineEntry[]>([])
  /** Where each element of the template stands on the pages; an element that was not counted has no entry. */
  places = $state.raw<Record<string, Place[]>>({})
  /** The place the template editor went to last: of which element, and which of its places (from 0). */
  stop = $state.raw<{ element: string; index: number } | null>(null)
  /** The place the pages are to show; `serial` changes with every wish, so the same place can be asked for again. */
  target = $state.raw<(Place & { serial: number; marked: boolean }) | null>(null)
  /** The top of what the pages show (page from 1, points down it), as the pane says it: where a first step starts from. */
  view = { page: 1, y: 0 }
  /** Changes with every refresh, so an image is not taken from the cache. */
  stamp = $state('')
  diagnostics = $state.raw<Diagnostic[]>([])
  noCompiler = $state(false)
  /** A refresh is running (the pages shown may be of the text before). */
  busy = $state(false)
  /** The profile as it is being edited in the dialog, instead of the saved one. */
  profile = $state.raw<Profile | null>(null)
  /** Only these sheets, when the dialog exports a selection. */
  selection = $state.raw<Selection | null>(null)

  private running = 0
  /** The places asked for so far: the number of each wish, which no later one has again. */
  private wishes = 0

  async refresh(): Promise<void> {
    const mine = ++this.running
    this.busy = true
    if (this.status === 'idle') this.status = 'loading'
    const result = await call(
      window.api.export.preview({
        ...(this.profile ? { profile: this.profile } : {}),
        ...(this.selection ? { selection: this.selection } : {}),
      }),
    )
    if (mine !== this.running) return // a newer refresh is on its way
    this.busy = false
    if (result === null) {
      this.status = 'error'
      return
    }
    if (result.ok) {
      this.pages = result.pages
      this.sizes = result.sizes
      this.outline = result.outline
      this.places = result.places
      // A place that is gone with the new pages is no place to go on from.
      if (this.stop && this.stop.index >= (result.places[this.stop.element]?.length ?? 0))
        this.stop = null
      this.stamp = result.stamp
      this.diagnostics = result.diagnostics
      this.noCompiler = false
      this.status = 'ready'
      return
    }
    if (result.reason === 'superseded') {
      // No newer refresh took its place (that one would have answered above), so an export stopped
      // it. The pages are asked for again, and come when the export is through.
      void this.refresh()
      return
    }
    this.noCompiler = result.reason === 'no_compiler'
    this.diagnostics = result.diagnostics
    this.pages = 0
    this.sizes = []
    this.outline = []
    this.forgetPlaces()
    this.status = 'error'
  }

  /**
   * Shows the next place of an element (1) or the one before (-1): from the place shown last of
   * that element, else from where the pages are.
   */
  step(element: string, direction: 1 | -1): void {
    const places = this.places[element] ?? []
    const from = this.stop?.element === element ? this.stop.index : null
    const index = stepPlace(places, from, direction, this.view)
    const place = places[index]
    if (!place) return
    this.lead(element, index, place)
  }

  /**
   * Shows an element that was chosen: the first place it stands at. What has no place of its own
   * (the text, a header, the margins) is shown on the first page of the text, the title page on the
   * first of all; nothing is marked there. The pages stay where they are for an element the
   * document does not have.
   */
  showElement(element: string): void {
    const first = this.places[element]?.[0]
    if (first) return this.lead(element, 0, first)
    if (this.places[element] !== undefined) return
    const page = FIRST_PAGE.has(element)
      ? 1
      : ON_TEXT.has(element)
        ? ((this.outline.find((entry) => entry.number) ?? this.outline[0])?.page ?? null)
        : null
    if (page === null) return
    this.stop = null
    this.wishes += 1
    this.target = { page, x: 0, y: 0, inline: false, serial: this.wishes, marked: false }
  }

  private lead(element: string, index: number, place: Place): void {
    this.stop = { element, index }
    this.wishes += 1
    this.target = { ...place, serial: this.wishes, marked: true }
  }

  private forgetPlaces(): void {
    this.places = {}
    this.stop = null
    this.target = null
    this.view = { page: 1, y: 0 }
  }

  /** Forgets the pages (the dialog closed, or the project). */
  reset(): void {
    this.running += 1
    this.busy = false
    this.status = 'idle'
    this.pages = 0
    this.sizes = []
    this.outline = []
    this.forgetPlaces()
    this.diagnostics = []
  }
}

export const preview = new PreviewStore()

/** The picture of a page, counted from 1, as the project's image protocol serves it. */
export const pageSrc = (n: number): string =>
  `project-asset://project/_build/preview/p-${n}.svg?v=${preview.stamp}`
