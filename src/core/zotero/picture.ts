import type { Rect, Strokes } from './model'

/**
 * A picture in a PDF: a rectangle the writer drew around a figure, a heading or a passage, or what
 * they drew by hand. Zotero keeps only where it is, so the app cuts it out of the page itself.
 */

/**
 * A page as it is looked at: its size in points, and how a place in the PDF's own coordinates
 * becomes one on it, counted from the corner at the top left. A page may begin elsewhere than at
 * 0, show only a part of itself, be turned, or be measured in another unit: all that is in here.
 */
export interface PageFrame {
  width: number
  height: number
  matrix: readonly [a: number, b: number, c: number, d: number, e: number, f: number]
}

/** What was read at a picture's place: the page's frame, and the words under it ('' without any). */
export interface PictureArea {
  frame: PageFrame
  text: string
}

/** A part of a page: where it begins, seen from the top left, and how large it is, in points. */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export const onPage = ({ matrix: [a, b, c, d, e, f] }: PageFrame, x: number, y: number) =>
  [a * x + c * y + e, b * x + d * y + f] as const

/** Where a rectangle of the PDF is on the page as it is looked at; null when it lies beside it. */
export function boxOf(rect: Rect, frame: PageFrame): Box | null {
  const one = onPage(frame, rect[0], rect[1])
  const two = onPage(frame, rect[2], rect[3])
  const within = (value: number, most: number): number => Math.min(most, Math.max(0, value))
  const x = within(Math.min(one[0], two[0]), frame.width)
  const y = within(Math.min(one[1], two[1]), frame.height)
  const width = within(Math.max(one[0], two[0]), frame.width) - x
  const height = within(Math.max(one[1], two[1]), frame.height) - y
  return width >= 1 && height >= 1 ? { x, y, width, height } : null
}

const pt = (value: number): string => `${Number(value.toFixed(3))}pt`

/**
 * A Typst document of one page that holds nothing but the box: the PDF's page is laid under it at
 * its full size, and moved so that the box is what shows. `file` lies in the compiler's root.
 * Both the width and the height have to be said; without the height the page came out blank.
 */
export function pictureDocument(options: {
  file: string
  /** The page of the PDF, counted from 0. */
  page: number
  frame: PageFrame
  box: Box
  /** What was drawn by hand is not in the PDF: it is drawn over it, as in Zotero. */
  strokes: (Strokes & { color: string }) | null
}): string {
  const { frame, box, strokes } = options
  const lines = [
    `#set page(width: ${pt(box.width)}, height: ${pt(box.height)}, margin: 0pt, fill: white)`,
    `#place(dx: ${pt(-box.x)}, dy: ${pt(-box.y)}, image(${JSON.stringify(options.file)}, ` +
      `page: ${options.page + 1}, width: ${pt(frame.width)}, height: ${pt(frame.height)}, fit: "stretch"))`,
  ]
  if (strokes) {
    const [a, b, c, d] = frame.matrix
    const thickness = strokes.width * Math.sqrt(Math.abs(a * d - b * c))
    for (const path of strokes.paths) {
      const points: string[] = []
      for (let i = 0; i + 1 < path.length; i += 2) {
        const [x, y] = onPage(frame, path[i]!, path[i + 1]!)
        points.push(`(${pt(x - box.x)}, ${pt(y - box.y)})`)
      }
      if (points.length === 0) continue
      // A dot is a line to where it began.
      const [first, ...rest] = points.length === 1 ? [points[0]!, points[0]!] : points
      lines.push(
        `#place(curve(stroke: (paint: rgb(${JSON.stringify(strokes.color)}), thickness: ${pt(thickness)}, cap: "round", join: "round"), ` +
          `curve.move(${first}), ${rest.map((point) => `curve.line(${point})`).join(', ')}))`,
      )
    }
  }
  return `${lines.join('\n')}\n`
}

/** What a picture is made for: a row in the sidebar, an excerpt, the printed page, or a whole page to be read. */
export type PictureUse = 'row' | 'excerpt' | 'print' | 'page'

/** The widest row there is, on a screen with two dots to a point. */
const ROW_DOTS = 720
/** In an excerpt a picture has the width of the text at most, and is one of many. */
const EXCERPT_DOTS = 1080
/** A page is laid under a passage in the text's width, on such a screen. */
const PAGE_DOTS = 1440
/** A figure is put in at three quarters of the text's width, about 12 cm: that at 300 dots to the inch. */
const PRINT_DOTS = 1500
const MOST_DOTS = 30_000_000

/** How many dots to the inch a box is drawn with, for what it is made for. */
export function dotsFor(box: Box, use: PictureUse): number {
  const toWidth = (dots: number): number => (dots / box.width) * 72
  const wanted =
    use === 'row'
      ? Math.min(300, Math.max(48, toWidth(ROW_DOTS)))
      : use === 'excerpt'
        ? Math.min(300, toWidth(EXCERPT_DOTS))
        : use === 'page'
          ? toWidth(PAGE_DOTS)
          : Math.min(600, Math.max(300, toWidth(PRINT_DOTS)))
  // However large the page is, the picture stays one that can be handled.
  const most = Math.sqrt(MOST_DOTS / (box.width * box.height)) * 72
  return Math.max(1, Math.round(Math.min(wanted, most)))
}

/**
 * The file name of a picture that is put into the project: whose it is, its page, and its key in
 * Zotero, by which it is known again (`picturesIn`).
 */
export const pictureName = (work: string, page: string | null, key: string): string =>
  `${work.slice(0, 35)}${page === null ? '' : `-${page.slice(0, 10)}`}-${key}.png`

/** The keys of the pictures from Zotero whose files a sheet names. */
export const picturesIn = (sheet: string): string[] =>
  [...sheet.matchAll(/-([A-Z0-9]{8})(?:-\d+)?\.(?:png|jpg)"/g)].map((match) => match[1]!)

/** The key in the name of such a file; null when it has none. */
export const pictureKey = (path: string): string | null => picturesIn(`${path}"`)[0] ?? null
