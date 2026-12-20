import type { ResolvedStyle } from './style'

/**
 * The page of a compiled document as the engine counted it out, and the lengths of a style on it in
 * points: what an `em` is at each element, and what a percentage is a share of.
 */

/** A page's size in points, as the compiler set it. */
export interface PageSize {
  width: number
  height: number
}

/** The page as the engine counted it out, in points. */
export interface SpotPage {
  width: number
  height: number
  facing: boolean
  /** The size of the body text. */
  em: number
  top: number
  bottom: number
  /** The margin at the inner edge, with the binding. */
  inside: number
  outside: number
  /** The notes stand in a column beside the text, this wide and this far from it. */
  hasNotes: boolean
  notes: number
  notesGap: number
  /** Headings stand in a column beside the text: how wide it is (0 for none), how far from it, and whether at the outer edge. */
  headings: number
  headingsGap: number
  headingsOutside: boolean
  columns: number
  columnGap: number
  /** The space between two lines of the text. */
  leading: number
  /** The first page of the text, after the title page and the contents. */
  textFrom: number
}

/** Whether a page is a left one of a book. */
export const isLeftPage = (page: SpotPage, at: number): boolean => page.facing && at % 2 === 0

/** Where the lines of the text start and end on a page: of the column, or of the notes, `x` is in. */
export function linesAt(
  g: SpotPage,
  page: number,
  x?: number,
): { x0: number; x1: number; note?: true } {
  const left = isLeftPage(g, page)
  const column = g.headings > 0 ? g.headings + g.headingsGap : 0
  const outer = (g.hasNotes ? g.notes + g.notesGap : 0) + (g.headingsOutside ? column : 0)
  const inner = g.headingsOutside ? 0 : column
  const front = page < g.textFrom
  // Before the text neither the notes nor the headings have a column.
  if ((g.hasNotes || column > 0) && front)
    return left
      ? { x0: g.outside, x1: g.width - g.inside }
      : { x0: g.inside, x1: g.width - g.outside }
  const x0 = left ? g.outside + outer : g.inside + inner
  const x1 = g.width - (left ? g.inside + inner : g.outside + outer)
  if (x === undefined) return { x0, x1 }
  // A heading beside the text has the width of its column.
  if (column > 0 && (x < x0 - 2 || x > x1 + 1)) {
    const start = left === g.headingsOutside ? x0 - column : x1 + g.headingsGap
    if (x > start - 2 && x < start + g.headings + 2) return { x0: start, x1: start + g.headings }
  }
  if (g.hasNotes && (x < x0 - 2 || x > x1 + 1))
    return left
      ? { x0: g.outside, x1: g.outside + g.notes, note: true }
      : { x0: g.width - g.outside - g.notes, x1: g.width - g.outside, note: true }
  if (g.columns > 1 && !front) {
    const wide = (x1 - x0 - (g.columns - 1) * g.columnGap) / g.columns
    const at = Math.floor((x - x0 + 1) / (wide + g.columnGap))
    const start = x0 + Math.max(0, Math.min(g.columns - 1, at)) * (wide + g.columnGap)
    return { x0: start, x1: start + wide }
  }
  return { x0, x1 }
}

const PT: Readonly<Record<string, number>> = { pt: 1, mm: 72 / 25.4, cm: 720 / 25.4, in: 72 }

/** A length of a style as a number and its unit, or null for what is none. */
export function lengthParts(value: unknown): { n: number; unit: string } | null {
  const match = /^\s*(-?\d*\.?\d+)\s*(pt|mm|cm|in|em|%)\s*$/.exec(
    typeof value === 'string' ? value : '',
  )
  return match ? { n: Number(match[1]), unit: match[2]! } : null
}

/**
 * The lengths whose `em` is the text's around the element, not the element's own: the engine sets
 * them outside of the element's type.
 */
const AROUND: ReadonlySet<string> = new Set([
  'above',
  'below',
  'caption_gap',
  'grid_gap',
  'frame_distance',
  'frame_radius',
  'indent_left',
  'indent_right',
  'distance',
  'divider_gap',
  'list_indent',
  'level_indent',
  'item_spacing',
  'marker_gap',
  'column_gap',
  'width',
  'hanging_indent',
  'space_above',
  'space_below',
])

/** The size the type of an element has by its style, in points. */
function typeSize(style: ResolvedStyle, g: SpotPage, element: string): number {
  const size = lengthParts(style[element]?.['size'])
  if (!size) return g.em
  return size.unit === 'em' ? size.n * g.em : size.n * (PT[size.unit] ?? 1)
}

/** What one `em` of a value is, in points. `em` is the real size of the type where the element stands. */
function emOf(
  style: ResolvedStyle,
  g: SpotPage,
  element: string,
  prop: string,
  em?: number,
): number {
  const author = (): number => typeSize(style, g, 'title_page_author')
  if (prop === 'size') return element === 'title_page_affiliation' ? author() : g.em
  if (/^title_(page|head)_/.test(element))
    return prop === 'letter_spacing' ? (em ?? typeSize(style, g, element)) : g.em
  if (/^heading_[1-4]$/.test(element) || element === 'terms' || element === 'bibliography')
    return em ?? typeSize(style, g, element)
  return AROUND.has(prop) ? g.em : (em ?? typeSize(style, g, element))
}

/** What a percentage of a value is a share of, in points. */
function wholeOf(g: SpotPage, element: string, prop: string): number {
  if (/^margin_(top|bottom)$/.test(prop)) return g.height
  if (/^(margin_(inside|outside|width|gap)|heading_column(_gap)?)$/.test(prop)) return g.width
  if (element === 'title_page' && prop === 'padding') return g.width
  if (prop === 'distance') return element === 'header' ? g.top : g.bottom
  if (/^(above|below|line_(above|below)_distance|space_(above|below))$/.test(prop))
    return g.height - g.top - g.bottom
  return (
    g.width -
    g.inside -
    g.outside -
    (g.hasNotes ? g.notes + g.notesGap : 0) -
    (g.headings > 0 ? g.headings + g.headingsGap : 0)
  )
}

/** How long a value is on the page, in points; null for one that is not set. */
export function lengthPt(
  style: ResolvedStyle,
  g: SpotPage,
  element: string,
  prop: string,
  em?: number,
): number | null {
  const length = lengthParts(style[element]?.[prop])
  if (!length) return null
  if (length.unit === '%') return (length.n / 100) * wholeOf(g, element, prop)
  if (length.unit === 'em') return length.n * emOf(style, g, element, prop, em)
  return length.n * PT[length.unit]!
}

/** The length that is `points` long on the page, in a unit. */
export function lengthFrom(
  style: ResolvedStyle,
  g: SpotPage,
  element: string,
  prop: string,
  unit: string,
  points: number,
  em?: number,
): number {
  if (unit === '%') return (points / wholeOf(g, element, prop)) * 100
  if (unit === 'em') return points / emOf(style, g, element, prop, em)
  return points / (PT[unit] ?? 1)
}

/** The space between two paragraphs, in points. */
export const spaceAfter = (style: ResolvedStyle, g: SpotPage): number =>
  lengthPt(style, g, 'body', 'paragraph_spacing') ?? 0
