/**
 * Where a figure stands on the page: its role. A sheet names the role in a comment right behind the
 * figure and its label, on the same line:
 *
 *   `#figure(image("a.png"), caption: [Text]) <fig-a> /* #layout: full-page 30% 60% *\/`
 *
 * To Typst it is a comment, so the sheet compiles anywhere, as an ordinary figure. The export reads
 * it and tells the template, which sets the figure (`templates/engine.typ`). A figure without the
 * comment is a standard one. The roles:
 *
 *   `text-width`       as wide as the text
 *   `text-and-margin`  over the text and the column of the margin notes (as wide as the text in a
 *                      template without that column)
 *   `page-width`       from edge to edge of the paper
 *   `margin`           in the column of the margin notes (standard without that column)
 *   `own-page`         alone on the next page, while the text runs on
 *   `full-page`        over the whole next page, cut where it is larger; two percentages say which
 *                      part of the picture stays (from the left, from the top; the middle without them)
 *
 * A comment with a word this version does not know is still the figure's own and is kept: such a
 * figure is a standard one.
 */

export const FIGURE_ROLES = [
  'text-width',
  'text-and-margin',
  'page-width',
  'margin',
  'own-page',
  'full-page',
] as const

export type FigureRole = (typeof FIGURE_ROLES)[number]

export interface FigureLayout {
  role: FigureRole
  /** The part of a picture that stays where it is cut, in percent from the left and from the top. */
  focus: readonly [number, number]
}

export interface LayoutComment {
  /** The extent of the comment, and where the label before it ends (or the figure, without one). */
  from: number
  to: number
  /** What it says, or null for a role this version does not know. */
  layout: FigureLayout | null
}

const LABEL = /^[ \t]*<[\p{L}\p{N}_:.-]+>/u
const COMMENT = /^([ \t]*)\/\*\s*#\s*layout:([^]*?)\*\//
const PERCENT = /^(\d+(?:\.\d+)?)%$/

const isRole = (word: string): word is FigureRole =>
  (FIGURE_ROLES as readonly string[]).includes(word)

/** What the words of a layout comment say, or null for a role that is not known. */
function readLayout(words: string): FigureLayout | null {
  const [role, ...rest] = words.trim().split(/\s+/)
  if (role === undefined || !isRole(role)) return null
  const [x, y] = rest.slice(0, 2).map((word) => PERCENT.exec(word))
  const percent = (match: RegExpExecArray): number => Math.min(100, Number(match[1]))
  return { role, focus: x && y ? [percent(x), percent(y)] : [50, 50] }
}

/** True for the source of a layout comment (`/* #layout: … *\/`), whatever stands before it. */
export const isLayoutComment = (source: string): boolean => COMMENT.test(source)

/**
 * The layout comment right behind `at`, with nothing but spaces before it. `at` is where a figure
 * ends with its label (the text there is markup, so `/*` opens a comment).
 */
export function layoutAt(doc: string, at: number): LayoutComment | null {
  const match = COMMENT.exec(doc.slice(at, at + 200))
  if (!match) return null
  return {
    from: at + match[1]!.length,
    to: at + match[0].length,
    layout: readLayout(match[2]!),
  }
}

/** Where a figure ends with its layout comment: `end` is where it ends with its label. */
export const endWithLayout = (doc: string, end: number): number => layoutAt(doc, end)?.to ?? end

/**
 * The layout comment of the figure whose expression ends at `to`, behind the label if it has one,
 * and where the figure ends with its label.
 */
export function layoutOf(
  doc: string,
  to: number,
): { labelEnd: number; comment: LayoutComment | null } {
  const label = LABEL.exec(doc.slice(to, to + 120))
  const labelEnd = to + (label ? label[0].length : 0)
  return { labelEnd, comment: layoutAt(doc, labelEnd) }
}

/**
 * What the export writes around a figure with a role: a marker that holds the figure, which the
 * template's show rule sets. Invisible to a template that has no such rule.
 */
export function placedMarker(layout: FigureLayout): { open: string; close: string } {
  const [x, y] = layout.focus
  return {
    open: `#metadata((role: "${layout.role}", focus: (${x}%, ${y}%), body: [`,
    close: '])) <ezetta-placed>',
  }
}
