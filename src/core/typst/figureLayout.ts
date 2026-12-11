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

/** What a figure, a table or a listing carries: the layout its comment names, or null. */
export const layoutBehind = (doc: string, to: number): FigureLayout | null =>
  layoutOf(doc, to).comment?.layout ?? null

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
 * template's show rule sets. Invisible to a template that has no such rule. Without a layout the
 * role is "standard": a grid of figures is put into the marker in every case. For a grid the marker
 * also says whether the pictures of a row are equally high (`level`).
 */
export function placedMarker(
  layout: FigureLayout | null,
  grid?: { level: boolean },
): { open: string; close: string } {
  const [x, y] = layout?.focus ?? [50, 50]
  // What the template cannot read from a grid itself: to the compiler a number of columns and as
  // many `auto` columns are the same.
  const more = grid ? `level: ${grid.level}, ` : ''
  return {
    open: `#metadata((role: "${layout?.role ?? 'standard'}", focus: (${x}%, ${y}%), ${more}body: [`,
    close: '])) <ezetta-placed>',
  }
}

// --- writing --------------------------------------------------------------------------------------

/** A percentage as the comment writes it: within the picture, with one decimal at most. */
const percentOf = (value: number): string =>
  `${Number(Math.min(100, Math.max(0, Number.isFinite(value) ? value : 50)).toFixed(1))}%`

/**
 * The comment that names a layout: `/* #layout: full-page 30% 60% *\/`. The part of the picture
 * that stays is left out when it is the middle.
 */
export function layoutSource(layout: FigureLayout): string {
  const [x, y] = layout.focus.map(percentOf) as [string, string]
  const focus = x === '50%' && y === '50%' ? '' : ` ${x} ${y}`
  return `/* #layout: ${layout.role}${focus} */`
}

/**
 * The edit that gives the figure which ends with its label at `labelEnd` a layout, changes the one
 * it has, or (for null) takes it away: the comment stands one space behind the figure, and goes
 * with the spaces before it. A comment with a role this version does not know is replaced by a
 * layout but never taken away: only a choice of the writer's writes over it. Null when nothing
 * changes.
 */
export function setLayout(
  doc: string,
  labelEnd: number,
  layout: FigureLayout | null,
): { from: number; to: number; insert: string } | null {
  const comment = layoutAt(doc, labelEnd)
  if (layout === null) {
    if (!comment?.layout) return null
    return { from: labelEnd, to: comment.to, insert: '' }
  }
  const insert = ` ${layoutSource(layout)}`
  const to = comment?.to ?? labelEnd
  return doc.slice(labelEnd, to) === insert ? null : { from: labelEnd, to, insert }
}

/** The same for a figure whose expression ends at `to`, behind the label if it has one. */
export const setLayoutBehind = (
  doc: string,
  to: number,
  layout: FigureLayout | null,
): { from: number; to: number; insert: string } | null =>
  setLayout(doc, layoutOf(doc, to).labelEnd, layout)

/**
 * The roles a table and a listing take: over the text and the notes' column, and a page of its own.
 * A picture takes every role.
 */
export const BLOCK_ROLES = ['text-and-margin', 'own-page'] as const satisfies readonly FigureRole[]

/** The layout of a role chosen for a figure: the part that stays is kept only for a full page. */
export function withRole(
  current: FigureLayout | null,
  role: FigureRole | null,
): FigureLayout | null {
  if (role === null) return null
  return { role, focus: role === 'full-page' && current ? current.focus : [50, 50] }
}

/**
 * The part of a picture that stays after it was dragged by `delta` in a frame it covers: the
 * picture fills the frame in one direction and is cut in the other, and moves only as far as it
 * reaches over the frame. `picture` and `frame` are widths and heights in any unit (only their
 * shapes count, and the frame's size for the way dragged); the result is in whole percent.
 */
export function draggedFocus(
  focus: readonly [number, number],
  delta: readonly [number, number],
  picture: readonly [number, number],
  frame: readonly [number, number],
): [number, number] {
  if (!(picture[0] > 0 && picture[1] > 0 && frame[0] > 0 && frame[1] > 0)) return [...focus]
  const scale = Math.max(frame[0] / picture[0], frame[1] / picture[1])
  const moved = (axis: 0 | 1): number => {
    const over = picture[axis] * scale - frame[axis]
    // Less than a pixel of the picture is cut on this side: nothing to move.
    if (over < 1) return focus[axis]
    return Math.round(Math.min(100, Math.max(0, focus[axis] - (delta[axis] / over) * 100)))
  }
  return [moved(0), moved(1)]
}
