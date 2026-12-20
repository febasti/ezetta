import { checkPageSize, PAPERS } from './paper'
import type { ExportProfile } from './profile'
import type { ResolvedStyle, StyleValue } from './style'

const HEADING_LEVELS = ['heading_1', 'heading_2', 'heading_3', 'heading_4'] as const

/**
 * The page of a document: its paper, and where the text stands on it.
 *
 * The paper belongs to the document, not to the template: a template says which paper it was drawn
 * for (`page.paper` and the values beside it in its style), and the document's setup may name
 * another (`paper`, `orientation`, `pageWidth`, `pageHeight`, `facing` of the export profile).
 * Every template of the app is drawn for A4. A template says where the text stands in
 * relationships: a margin is a share of the page (a percentage: of its width for the sides, of its
 * height for the top and the bottom), so the text keeps its place on another paper; the text's size
 * does not follow the paper.
 * `pageGeometry` is what the engine (`templates/engine.typ`) computes, for the drawings of the
 * editor.
 */

const CM_PER_PT = 2.54 / 72
const UNIT_CM: Readonly<Record<string, number>> = { cm: 1, mm: 0.1, in: 2.54, pt: CM_PER_PT }

/** What a document's setup can say about its page. */
export type PageChoice = Pick<
  ExportProfile,
  'paper' | 'orientation' | 'pageWidth' | 'pageHeight' | 'facing'
>

/**
 * The style with the page the document's setup names in place of the template's own: a named paper
 * (upright unless the setup says across), or a paper of its own size when both its width and its
 * height are lengths a page can have; and single or facing pages. What the setup does not say is
 * the template's.
 */
export function withPage(style: ResolvedStyle, choice: PageChoice): ResolvedStyle {
  const page: Record<string, StyleValue> = { ...style['page'] }
  if (choice.paper !== undefined && choice.paper in PAPERS) {
    page['paper'] = choice.paper
    page['orientation'] = choice.orientation === 'landscape' ? 'landscape' : 'portrait'
  } else if (choice.paper === 'custom') {
    const width = checkPageSize(choice.pageWidth ?? '')
    const height = checkPageSize(choice.pageHeight ?? '')
    if (width !== null && height !== null) {
      page['paper'] = 'custom'
      page['page_width'] = width
      page['page_height'] = height
    }
  }
  if (choice.facing === 'facing' || choice.facing === 'single') page['facing'] = choice.facing
  return { ...style, page }
}

/**
 * The style as the document prints it: the template's, with the document's own page and its own
 * hyphenation (the body text's, which the engine sets for the whole text).
 */
export function documentStyle(
  style: ResolvedStyle,
  profile: PageChoice & Pick<ExportProfile, 'hyphenate'>,
): ResolvedStyle {
  const out = withPage(style, profile)
  if (profile.hyphenate !== undefined && out['body'])
    out['body'] = { ...out['body'], hyphenate: profile.hyphenate }
  return out
}

/** The width and the height of the paper a style names, in centimetres. */
export function paperCm(page: Readonly<Record<string, unknown>>): [number, number] {
  const [w, h] = PAPERS[String(page['paper'])] ?? PAPERS['a4']!
  if (page['paper'] === 'custom')
    return [absolute(page['page_width']) ?? w, absolute(page['page_height']) ?? h]
  return page['orientation'] === 'landscape' ? [h, w] : [w, h]
}

/** An absolute length in centimetres, or null. */
function absolute(value: unknown): number | null {
  const match = /^\s*(-?\d*\.?\d+)\s*(cm|mm|in|pt)\s*$/.exec(String(value ?? ''))
  return match ? Number(match[1]) * UNIT_CM[match[2]!]! : null
}

/**
 * A length in centimetres: an absolute one, one in em of the text's size (`emCm`), or a percentage
 * of `whole`. Null for what is no length.
 */
export function lengthIn(value: unknown, whole: number, emCm: number): number | null {
  const text = String(value ?? '').trim()
  if (text === '0') return 0
  const relative = /^(-?\d*\.?\d+)(em|%)$/.exec(text)
  if (relative) return Number(relative[1]) * (relative[2] === 'em' ? emCm : whole / 100)
  return absolute(text)
}

export interface PageGeometry {
  /** The paper, in centimetres. */
  width: number
  height: number
  top: number
  bottom: number
  /** The margins at the sides as they are set, without the binding. */
  inside: number
  outside: number
  /** What the binding takes at the inner edge. */
  binding: number
  /** The column of notes beside the text with its gap; 0 with the notes at the foot. */
  notes: number
  /** The column of headings beside the text with its gap; 0 with every heading above it. */
  headings: number
  /** That column is at the outer edge: on facing pages, unless the notes stand there. */
  headingsOutside: boolean
  columns: number
  /** The space between two columns. */
  gap: number
  /** The width of the text: all its columns and the gaps between them. */
  text: number
  /** The width of one column, which is the length of a line. */
  line: number
}

/** The size of the body text in centimetres (11 pt for a size that is none). */
export function bodyEmCm(style: ResolvedStyle): number {
  return absolute(style['body']?.['size']) ?? 11 * CM_PER_PT
}

/** Whether a level of heading stands beside the text, for which there is a column of its own. */
export const headingsBeside = (style: ResolvedStyle): boolean =>
  HEADING_LEVELS.some((level) => style[level]?.['heading_place'] === 'beside')

/** The share of the page the text keeps in each direction, whatever the margins say. */
const LEAST_TEXT = 0.1

/** How much of what takes room from the text is kept, so that together it takes no more than `most`. */
const kept = (taken: number, most: number): number => (taken > most ? most / taken : 1)

/**
 * Where the text stands on the page of a style, as the engine sets it: the margins a share of the
 * page or a length, and the columns of notes and of headings beside the text. The text keeps a tenth of the page in
 * each direction: margins that would leave it less (two halves of the page leave none) give way in
 * proportion, at the sides with these columns; the binding is the document's and stays. And
 * the columns keep half of the text's width: a gap that would take more is that half.
 */
export function pageGeometry(style: ResolvedStyle, binding: string | null = null): PageGeometry {
  const page = style['page'] ?? {}
  const note = style['footnote'] ?? {}
  const em = bodyEmCm(style)
  const [width, height] = paperCm(page)
  const columns = Math.max(1, Number(page['columns']) || 1)
  const margin = (side: string, whole: number): number =>
    lengthIn(page[`margin_${side}`], whole, em) ?? 0
  const bind = absolute(binding) ?? 0
  const column =
    note['placement'] === 'margin' && columns === 1
      ? (lengthIn(note['margin_width'], width, em) ?? 0) +
        (lengthIn(note['margin_gap'], width, em) ?? 0)
      : 0
  const heading = style['heading'] ?? {}
  const beside =
    columns === 1 && headingsBeside(style)
      ? (lengthIn(heading['heading_column'], width, em) ?? 0) +
        (lengthIn(heading['heading_column_gap'], width, em) ?? 0)
      : 0
  const high = kept(margin('top', height) + margin('bottom', height), height * (1 - LEAST_TEXT))
  const wide = kept(
    margin('inside', width) + margin('outside', width) + column + beside,
    Math.max(0, width * (1 - LEAST_TEXT) - bind),
  )
  const inside = margin('inside', width) * wide
  const outside = margin('outside', width) * wide
  const notes = column * wide
  const headings = beside * wide
  const text = width - inside - outside - bind - notes - headings
  // The gaps between the columns take half of the text's width at most, so each column has a width.
  const gap =
    columns > 1
      ? Math.min(lengthIn(page['column_gap'], text, em) ?? 0, text / (2 * (columns - 1)))
      : 0
  return {
    width,
    height,
    top: margin('top', height) * high,
    bottom: margin('bottom', height) * high,
    inside,
    outside,
    binding: bind,
    notes,
    headings,
    headingsOutside: page['facing'] === 'facing' && notes === 0,
    columns,
    gap,
    text,
    line: (text - gap * (columns - 1)) / columns,
  }
}

/**
 * The box of the title page as the engine sets it, in the shape of a page's geometry: everything on
 * the title page stands in a box whose edges are counted from the page's edges (`title_page`'s
 * distances, which are the page's margins where the template sets none, so the box is the text
 * area). The binding takes its strip at the inner edge as on every page. A distance below nothing
 * is nothing, and a box that would leave less than a fifth of the page in a direction is the text
 * area in that direction.
 */
export function titleBoxGeometry(
  style: ResolvedStyle,
  binding: string | null = null,
): PageGeometry {
  const page = pageGeometry(style, binding)
  const box = style['title_page'] ?? {}
  const em = bodyEmCm(style)
  const edge = (prop: string, whole: number): number =>
    Math.max(0, lengthIn(box[prop], whole, em) ?? 0)
  let [top, bottom] = [edge('margin_top', page.height), edge('margin_bottom', page.height)]
  let [inside, outside] = [edge('margin_inside', page.width), edge('margin_outside', page.width)]
  if (top + bottom > page.height * 0.8) [top, bottom] = [page.top, page.bottom]
  if (inside + page.binding + outside > page.width * 0.8)
    [inside, outside] = [page.inside, page.outside]
  const text = page.width - inside - outside - page.binding
  return {
    ...page,
    top,
    bottom,
    inside,
    outside,
    notes: 0,
    headings: 0,
    columns: 1,
    gap: 0,
    text,
    line: text,
  }
}
