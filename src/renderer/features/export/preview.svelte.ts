import { ASSET_ORIGIN } from '@shared/system'
import type { z } from 'zod'
import type { Spot, Spots } from '@core/export/spots'
import type {
  diagnosticSchema,
  exportSelectionSchema,
  outlineEntrySchema,
  pageSizeSchema,
  profileSchema,
} from '@shared/export'
import { call } from '../../lib/api'

export type Diagnostic = z.infer<typeof diagnosticSchema>
type Profile = z.infer<typeof profileSchema>
type Selection = z.infer<typeof exportSelectionSchema>
export type PageSize = z.infer<typeof pageSizeSchema>
export type OutlineEntry = z.infer<typeof outlineEntrySchema>
/** The sample with every element in place of the text: its title on a page of its own, or above the text. */
export type Sample = 'page' | 'head'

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
  /** Where every element of the template stands on the pages shown; null when that is not known. */
  spots = $state.raw<Spots | null>(null)
  /** The same of the text alone, as it was last shown: what the document has of each element. */
  textSpots = $state.raw<Spots | null>(null)
  /** What the pages show: the text (null), or the sample. */
  sample = $state<Sample | null>(null)
  /** What the pages that are there show, which follows `sample` when they are made. */
  made = $state<Sample | null>(null)
  /** The thing the pages are to bring into view; `serial` changes with every wish, so the same one can be asked for again. */
  target = $state.raw<{ spot: Spot; serial: number } | null>(null)
  /** The top of what the pages show (page from 1, points down it), as the pane says it. */
  view = { page: 1, y: 0 }
  diagnostics = $state.raw<Diagnostic[]>([])
  noCompiler = $state(false)
  /** A refresh is running (the pages shown may be of the text before). */
  busy = $state(false)
  /** The profile as it is being edited in the dialog, instead of the saved one. */
  profile = $state.raw<Profile | null>(null)
  /** Only these sheets, when the dialog exports a selection. */
  selection = $state.raw<Selection | null>(null)
  /** How long the pages took the last time, in milliseconds: a document that is set in a moment is set again at once. */
  took = 0

  private running = 0
  /** The places asked for so far: the number of each wish, which no later one has again. */
  private wishes = 0

  async refresh(): Promise<void> {
    const mine = ++this.running
    this.busy = true
    if (this.status === 'idle') this.status = 'loading'
    const sample = this.sample
    const started = performance.now()
    const result = await call(
      window.api.export.preview({
        ...(this.profile ? { profile: this.profile } : {}),
        ...(this.selection ? { selection: this.selection } : {}),
        ...(sample ? { sample } : {}),
      }),
    )
    if (mine !== this.running) return // a newer refresh is on its way
    this.busy = false
    if (result === null) {
      this.status = 'error'
      return
    }
    if (result.ok) {
      this.took = performance.now() - started
      this.pages = result.pages
      this.sizes = result.sizes
      this.outline = result.outline
      this.spots = result.spots
      this.made = sample
      if (sample === null) this.textSpots = result.spots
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

  /** Brings a thing on the pages into view. */
  show(spot: Spot): void {
    this.wishes += 1
    this.target = { spot, serial: this.wishes }
  }

  private forgetPlaces(): void {
    this.spots = null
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
    this.textSpots = null
    this.sample = null
    this.made = null
    this.diagnostics = []
  }
}

export const preview = new PreviewStore()

/**
 * The picture of a page, counted from 1, as the project's image protocol serves it. Its address
 * changes with the picture, so one that did not change is not loaded again.
 */
export const pageSrc = (n: number): string =>
  `${ASSET_ORIGIN}/_build/preview/p-${n}.svg?v=${preview.sizes[n - 1]?.hash ?? ''}`
