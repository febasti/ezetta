import { checkPageSize, PAPERS } from './paper'
import type { ExportProfile } from './profile'
import type { ResolvedStyle, StyleValue } from './style'

/**
 * The page of a document: its paper, and where the text stands on it.
 *
 * The paper belongs to the document, not to the template: a template says which paper it was drawn
 * for (`page.paper` and the values beside it in its style), and the document's setup may name
 * another (`paper`, `orientation`, `pageWidth`, `pageHeight`, `facing` of the export profile). So
 * that a template holds on another paper, it can say where the text stands in relationships: a
 * margin as a share of the page (a percentage: of its width for the sides, of its height for the
 * top and the bottom), and the longest line the text may have (`page.measure`, in em of the text's
 * size), beyond which the margins take what is left, each its share. `pageGeometry` is what the
 * engine (`templates/engine.typ`) computes, for the drawings of the editor.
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
  /** The margins at the sides as they are set: with what a longest line gave them, without the binding. */
  inside: number
  outside: number
  /** What the binding takes at the inner edge. */
  binding: number
  /** The column of notes beside the text with its gap; 0 with the notes at the foot. */
  notes: number
  columns: number
  /** The space between two columns. */
  gap: number
  /** The width of the text: all its columns and the gaps between them. */
  text: number
  /** The width of one column, which is the length of a line. */
  line: number
  /** Whether the longest line the template allows is what set the margins at the sides. */
  capped: boolean
}

/** The size of the body text in centimetres (11 pt for a size that is none). */
export function bodyEmCm(style: ResolvedStyle): number {
  return absolute(style['body']?.['size']) ?? 11 * CM_PER_PT
}

/**
 * Where the text stands on the page of a style, as the engine sets it: the margins a share of the
 * page or a length, the column of notes beside the text, and the margins at the sides widened, each
 * by its share, where a line would be longer than the template allows.
 */
export function pageGeometry(style: ResolvedStyle, binding: string | null = null): PageGeometry {
  const page = style['page'] ?? {}
  const note = style['footnote'] ?? {}
  const em = bodyEmCm(style)
  const [width, height] = paperCm(page)
  const columns = Math.max(1, Number(page['columns']) || 1)
  let inside = lengthIn(page['margin_inside'], width, em) ?? 0
  let outside = lengthIn(page['margin_outside'], width, em) ?? 0
  const bind = absolute(binding) ?? 0
  const notes =
    note['placement'] === 'margin' && columns === 1
      ? (lengthIn(note['margin_width'], width, em) ?? 0) +
        (lengthIn(note['margin_gap'], width, em) ?? 0)
      : 0
  let text = width - inside - outside - bind - notes
  const gap = columns > 1 ? (lengthIn(page['column_gap'], text, em) ?? 0) : 0
  const longest = lengthIn(page['measure'], width, em)
  const widest = longest === null ? null : columns * longest + (columns - 1) * gap
  const capped = widest !== null && widest > 0 && text > widest
  if (capped) {
    const extra = text - widest
    const share = inside + outside > 0 ? inside / (inside + outside) : 0.5
    inside += extra * share
    outside += extra * (1 - share)
    text = widest
  }
  return {
    width,
    height,
    top: lengthIn(page['margin_top'], height, em) ?? 0,
    bottom: lengthIn(page['margin_bottom'], height, em) ?? 0,
    inside,
    outside,
    binding: bind,
    notes,
    columns,
    gap,
    text,
    line: (text - gap * (columns - 1)) / columns,
    capped,
  }
}
