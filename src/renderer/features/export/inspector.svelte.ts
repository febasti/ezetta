import { elementById } from '@core/export/elements'
import { lengthFrom, lengthParts, lengthPt } from '@core/export/lengths'
import { bandLength, bandPlace, bandsOf } from '@core/export/measures'
import type { Band } from '@core/export/measures'
import { spotsOf } from '@core/export/spots'
import type { Spot } from '@core/export/spots'
import { i18n } from '../../i18n/i18n.svelte'
import { ownerOf } from '../templates/elementTree'
import { ALL, PALETTE, exporting } from './export.svelte'
import { preview } from './preview.svelte'

/** A value that is pointed at, in the column or on the page. */
interface Hot {
  element: string
  prop: string
  /** The part of the column it stands in, which a value nothing on the page is measured by lights up. */
  key: string
}

const MM = 25.4 / 72
/** A number in the interface's language, with no more places than it needs. */
const localized = (n: number, places: number): string =>
  new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: places }).format(n)

/** Lengths that are read in points: the size of type and the weight of a line. */
const IN_POINTS = /^size$|thickness|rule_(strong_)?width|frame_width|letter_spacing|radius/

/** The step a length is dragged in, by its unit. */
const DRAG_STEP: Readonly<Record<string, number>> = {
  em: 0.01,
  '%': 0.1,
  cm: 0.01,
  mm: 0.1,
  pt: 0.5,
  in: 0.01,
}

/**
 * What the design half of the dialog is about: the element or the part of one that was chosen, in
 * the list, in the column or with a click on the page; which of its places the pages show; and the
 * value that is pointed at. The column and the pages both read it, so each shows what the other is at.
 */
class Inspector {
  /** The part that was chosen (`figure_caption`, `table/head`), or null for the element itself. */
  part = $state<string | null>(null)
  /** Which place of it the pages are at, from 0. */
  index = $state(0)
  hot = $state.raw<Hot | null>(null)
  /** A distance is being dragged on the page: what the pointer passes over meanwhile is nothing. */
  dragging = $state(false)
  /** What is under the pointer on the pages. */
  hover = $state.raw<Spot | null>(null)
  /** The sample is shown because the text has nothing of what was chosen. */
  private borrowed = false
  /** The column is to bring this part to its top; `serial` tells one wish from the next. */
  reveal = $state.raw<{ key: string; serial: number } | null>(null)
  private serial = 0

  /** The element whose column is open, or null. */
  element = $derived(
    exporting.open &&
      exporting.half === 'design' &&
      !exporting.isTypst &&
      elementById(exporting.elementId)
      ? exporting.elementId
      : null,
  )
  key = $derived(this.part ?? this.element)
  /** The places of what is chosen on the pages shown. */
  places = $derived.by(() => {
    if (!preview.spots || this.key === null || this.key === PALETTE) return []
    const all = spotsOf(preview.spots, this.key)
    // The rows of one table are one place.
    if (!this.key.includes('/')) return all
    return all.filter((s, i) => all[i - 1]?.order !== s.order)
  })
  spot = $derived(this.places[Math.min(this.index, this.places.length - 1)] ?? null)
  /** The bands of the value that is pointed at, where they are shown. */
  hotBands = $derived.by((): Band[] => {
    const hot = this.hot
    return hot ? this.bands(hot.element, hot.prop) : []
  })

  /** A value is pointed at, or none; nothing changes while a distance is dragged. */
  point(hot: Hot | null): void {
    if (!this.dragging) this.hot = hot
  }

  /** How often the text has an element or a part; null while that is not known. */
  countIn(key: string): number | null {
    return preview.textSpots ? spotsOf(preview.textSpots, key).length : null
  }

  /** The bands of a value at the chosen place, or at the nearest of its element that shows it. */
  bands(element: string, prop: string): Band[] {
    const spots = preview.spots
    if (!spots) return []
    const style = exporting.printed
    const near = this.spot?.element === element ? this.spot : null
    const at = bandPlace(spots, style, element, prop, near ?? this.spot)
    return at ? bandsOf(spots, style, element, prop, at) : []
  }

  /** The place a value is counted at: the chosen one, or the first of its element. */
  private placeOf(element: string): Spot | null {
    if (this.spot?.element === element) return this.spot
    return (preview.spots && spotsOf(preview.spots, element)[0]) ?? null
  }

  /** How long a value is on the paper, in words ("5,7 mm"); '' for one that says it itself, or that no page shows. */
  real(element: string, prop: string): string {
    const spots = preview.spots
    if (!spots) return ''
    const length = lengthParts(exporting.printed[element]?.[prop])
    const points = IN_POINTS.test(prop)
    // A size in points and a margin in millimetres say it already.
    if (length && (points ? length.unit === 'pt' : length.unit === 'mm' || length.unit === 'cm'))
      return ''
    const at = this.placeOf(element)
    if (prop === 'size' && at && !element.startsWith('title_')) return this.inWords(at.em, prop)
    const pt = length
      ? lengthPt(exporting.printed, spots.page, element, prop, at?.em)
      : this.measured(element, prop)
    return pt === null ? '' : this.inWords(pt, prop)
  }
  private measured(element: string, prop: string): number | null {
    const band = this.bands(element, prop).find((b) => !b.quiet)
    return band && bandLength(band) > 0.3 ? bandLength(band) : null
  }
  inWords(points: number, prop: string): string {
    if (IN_POINTS.test(prop)) return `${localized(points, points < 2 ? 2 : 1)} pt`
    const mm = points * MM
    return mm >= 10 ? `${localized(mm / 10, 2)} cm` : `${localized(mm, 1)} mm`
  }

  /** What an unset length is now, in em: what its field steps on from. */
  startOf(element: string, prop: string): string | null {
    const spots = preview.spots
    const points = this.measured(element, prop)
    if (!spots || points === null) return null
    const em = this.placeOf(element)?.em
    const n = lengthFrom(exporting.printed, spots.page, element, prop, 'em', points, em)
    return Number.isFinite(n) ? `${Math.round(n * 100) / 100}em` : null
  }

  /** The length a band has after its edge was dragged by `points`, in the unit the value has. */
  draggedTo(element: string, prop: string, from: number, by: number): string | null {
    const spots = preview.spots
    if (!spots) return null
    const unit = lengthParts(exporting.printed[element]?.[prop])?.unit ?? 'em'
    const em = this.placeOf(element)?.em
    const points = Math.max(0, from + by)
    const n = lengthFrom(exporting.printed, spots.page, element, prop, unit, points, em)
    const step = DRAG_STEP[unit] ?? 0.01
    return `${Number((Math.round(n / step) * step).toFixed(3))}${unit}`
  }

  /**
   * Chooses an element or a part of one: its column opens, the column brings the part to its top
   * and the pages its place. What the text has nothing of is shown on the sample.
   */
  choose(key: string, at?: Spot): void {
    const element = ownerOf(key)
    this.part = key === element ? null : key
    this.hover = null
    this.hot = null
    this.index = 0
    exporting.elementId = element
    this.serial += 1
    this.reveal = { key, serial: this.serial }
    if (at) {
      // Clicked on the page: it is there already.
      const same = this.places.findIndex((s) => s.page === at.page && s.order === at.order)
      const onPage = this.places.findIndex((s) => s.page === at.page)
      this.index = Math.max(0, same >= 0 ? same : onPage)
      return
    }
    this.lend(key)
    this.index = this.firstIndex(element)
    this.bring()
  }

  /** The part the column is read at, as it scrolls: the pages go with it. */
  readAt(key: string): void {
    const part = key === this.element ? null : key
    if (part === this.part) return
    this.part = part
    this.index = 0
  }

  /** Closes the column: the list of all elements again. */
  close(): void {
    this.part = null
    this.hot = null
    exporting.elementId = ALL
  }

  step(direction: 1 | -1): void {
    const count = this.places.length
    if (count === 0) return
    this.index = (Math.min(this.index, count - 1) + direction + count) % count
    this.bring()
  }

  /** What the writer asked the pages to show. */
  showSample(on: boolean): void {
    this.borrowed = false
    this.index = 0
    exporting.showSample(on ? (this.element === 'title_head' ? 'head' : 'page') : null)
  }

  /** The sample while the text has nothing of what is chosen, and the text again afterwards. */
  private lend(key: string): void {
    const element = ownerOf(key)
    const count = this.countIn(key)
    const wanted = element === 'title_head' ? 'head' : 'page'
    if (count === 0 && element !== PALETTE && element !== 'page') {
      if (preview.sample === null) this.borrowed = true
      if (preview.sample === null || this.borrowed || element.startsWith('title_'))
        exporting.showSample(wanted)
    } else if (this.borrowed) {
      this.borrowed = false
      exporting.showSample(null)
    }
  }

  /** The place to begin with: the first, but for the margins a page of the text with something on it. */
  private firstIndex(element: string): number {
    if (element !== 'page' || !preview.spots) return 0
    const { list } = preview.spots
    const full = this.places.findIndex(
      (page) => list.filter((s) => s.element === 'body' && s.page === page.page).length > 3,
    )
    return Math.max(0, full)
  }

  private bring(): void {
    if (this.spot && preview.made === preview.sample) preview.show(this.spot)
    else this.waiting = true
  }
  /** Something was chosen whose pages are still being made. */
  waiting = false
  /** New pages are there: what was waited for is brought into view. */
  arrived(): void {
    if (!this.waiting || preview.made !== preview.sample) return
    this.waiting = false
    this.index = this.firstIndex(this.element ?? '')
    if (this.spot) preview.show(this.spot)
  }
  /** The dialog closed. */
  forget(): void {
    this.part = null
    this.index = 0
    this.hot = null
    this.hover = null
    this.borrowed = false
    this.waiting = false
    this.reveal = null
  }
}

export const inspector = new Inspector()
