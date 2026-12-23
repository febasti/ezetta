import { placedLines } from './lines'
import type { TextPiece } from './lines'
import type { PageFrame } from './picture'

/**
 * The numbers printed on the pages of a PDF, and which of them count its pages. A page has many
 * numbers: years, notes, items of a list. The page's own is known by its company: it stands at the
 * same place on the pages around it (or at the mirrored one, in a book), and is one more on each.
 */

/** A number, and where it stands: shares of the page's width and height, from the top left. */
export type PrintedNumber = readonly [number: number, x: number, y: number]

/**
 * A page wider than it is high: often a scan of an open book, two pages at once. `halves`: the
 * numbers of each half, placed by the half's own width.
 */
export interface WidePage {
  frame: PageFrame
  halves: readonly [readonly PrintedNumber[], readonly PrintedNumber[]]
}

/** What is printed on the pages of a PDF, as far as they were read. */
export interface PageSurvey {
  /** How many pages the PDF has. */
  total: number
  /** The numbers that may be a page's, for each page that was read, by the page, counted from 0. */
  numbers: ReadonlyMap<number, readonly PrintedNumber[]>
  wide: ReadonlyMap<number, WidePage>
}

/**
 * So many lines at the head and at the foot are looked at: a running head has two at times, and a
 * library or a shop sets lines of its own under the page's number.
 */
const EDGE = 5
/** So much of the page's width at each side is its margin, where a number may stand at any height. */
const MARGIN = 0.12

/** A number up to four digits; also one whose digits are set apart ("1 8 7" in a spaced running head). */
const NUMBER = '\\d(?:[ \\u2009\\u00a0]\\d){1,3}(?![ \\u2009\\u00a0]?\\d)|\\d{1,4}'
const AT_START = new RegExp(`^[^\\p{L}\\p{N}]*(${NUMBER})(?![\\p{L}\\p{N}])`, 'u')
const AT_END = new RegExp(
  `(?<![\\p{L}\\p{N}]|\\d[ \\u2009\\u00a0])(${NUMBER})[^\\p{L}\\p{N}]*$`,
  'u',
)
/** "16/34", "16 of 34": the page of a print from the web, and how many there are. */
const OF_ALL = /(?<![\p{L}\p{N}/.])(\d{1,4})\s*(?:\/|of|von)\s*\d{1,4}[^\p{L}\p{N}]*$/u
const ALONE = /^[^\p{L}\p{N}]*(\d{1,4})[^\p{L}\p{N}]*$/u

/** The numbers of a page that may be its own: those that begin or end a line, or stand by themselves. */
export function numbersOn(
  pieces: readonly TextPiece[],
  page: { width: number; height: number },
): PrintedNumber[] {
  const found = new Map<string, PrintedNumber>()
  const lines = placedLines(pieces)
  for (const [i, line] of lines.entries()) {
    const atEdge = i < EDGE || i >= lines.length - EDGE
    // A number is placed by its outer side, so that 9 and 10 stand at the same place.
    const add = (digits: string, from: number, to: number): void => {
      const left = from / page.width
      const right = to / page.width
      if (!atEdge && left > MARGIN && right < 1 - MARGIN) return
      const x = Math.round((left + right < 1 ? left : right) * 1000) / 1000
      const y = Math.round((line.y / page.height) * 1000) / 1000
      const number = Number(digits.replace(/\D/g, ''))
      found.set(`${number} ${x}`, [number, x, y])
    }
    const start = AT_START.exec(line.text)
    const end = AT_END.exec(line.text)
    // About as wide as its digits are.
    const width = (digits: string): number => digits.length * line.height * 0.5
    if (start) add(start[1]!, line.start, Math.min(line.end, line.start + width(start[1]!)))
    if (end) add(end[1]!, Math.max(line.start, line.end - width(end[1]!)), line.end)
    const ofAll = OF_ALL.exec(line.text)
    if (ofAll) add(ofAll[1]!, line.end, line.end)
    for (const piece of line.pieces) {
      const alone = ALONE.exec(piece.text)
      if (alone) add(alone[1]!, piece.x, piece.x + piece.width)
    }
  }
  return [...found.values()]
}

/** What is to be kept of a page that is wider than high; null for any other. */
export function widePage(pieces: readonly TextPiece[], frame: PageFrame): WidePage | null {
  if (frame.width <= frame.height) return null
  const width = frame.width / 2
  const half = { width, height: frame.height }
  const isLeft = (piece: TextPiece): boolean => piece.x + piece.width / 2 < width
  return {
    frame,
    halves: [
      numbersOn(pieces.filter(isLeft), half),
      numbersOn(
        pieces.filter((piece) => !isLeft(piece)).map((piece) => ({ ...piece, x: piece.x - width })),
        half,
      ),
    ],
  }
}

/** So many pages on each side of a mark are asked. */
export const REACH = 12
/** So many pages have to agree: one alone says little (a year, a note, a table). */
const VOTES = 4
/** In a PDF of a few pages there are not as many. */
const SHORT = { pages: 12, votes: 3 }
/** So near are two numbers at one place. */
const NEAR = { x: 0.1, y: 0.04 }
/** Of the pages from the first to the last of a count, so many have to bear it. */
const DENSE = 0.25
/** Beside a count on so many pages, one on less than this share of them is a chance (a note on each page). */
export const RIVAL = 0.6

/** Numbers that go up with the pages: so much is added to a page's count to get its number. */
interface Run {
  offset: number
  /** The pages that bear it, in their order. */
  pages: number[]
}

type NumbersAt = (page: number) => readonly PrintedNumber[]

const samePlace = (one: PrintedNumber, other: PrintedNumber): boolean =>
  Math.abs(one[2] - other[2]) <= NEAR.y &&
  (Math.abs(one[1] - other[1]) <= NEAR.x || Math.abs(1 - one[1] - other[1]) <= NEAR.x)

function runsNear(
  numbersAt: NumbersAt,
  page: number,
  { reach, votes }: { reach: number; votes: number },
): Run[] {
  const byOffset = new Map<number, { page: number; number: PrintedNumber }[]>()
  for (let at = page - reach; at <= page + reach; at += 1)
    for (const number of numbersAt(at)) {
      const offset = number[0] - (at + 1)
      const list = byOffset.get(offset)
      if (list) list.push({ page: at, number })
      else byOffset.set(offset, [{ page: at, number }])
    }
  const runs: Run[] = []
  for (const [offset, list] of byOffset) {
    if (list.length < votes) continue
    let best: number[] = []
    for (const seed of list) {
      const pages = [
        ...new Set(list.filter((one) => samePlace(seed.number, one.number)).map((one) => one.page)),
      ]
      if (pages.length > best.length) best = pages
    }
    best.sort((a, b) => a - b)
    const span = (best.at(-1) ?? 0) - (best[0] ?? 0) + 1
    if (best.length >= votes && best.length >= span * DENSE) runs.push({ offset, pages: best })
  }
  return runs.sort((a, b) => b.pages.length - a.pages.length)
}

export interface Reading {
  number: number
  /** On how many pages around it the count was found. */
  votes: number
  /** The number is on the page itself, or the pages before it and behind it agree on it. */
  sure: boolean
}

/**
 * What the pages around a page (and itself) say is printed on it. More than one answer where two
 * counts run side by side: an offprint has the journal's pages and its own.
 */
export function readingsAt(
  numbersAt: NumbersAt,
  page: number,
  { total, reach = REACH }: { total: number; reach?: number },
): Reading[] {
  const votes = total <= SHORT.pages ? SHORT.votes : VOTES
  const all = runsNear(numbersAt, page, { reach, votes })
  // Each is weighed against the others on its own pages: where the count changes, the short piece
  // before that is as good as the long one behind it.
  const runs = all.filter((run) =>
    all.every((other) => {
      const beside = other.pages.filter((at) => at >= run.pages[0]! && at <= run.pages.at(-1)!)
      return run.pages.length >= beside.length * RIVAL
    }),
  )
  const read = (run: Run, sure: boolean): Reading[] => {
    const number = page + 1 + run.offset
    return number < 1 ? [] : [{ number, votes: run.pages.length, sure }]
  }
  const own = runs.filter((run) => run.pages.includes(page))
  // Counts that go on over this page without being on it: a number may not have been read here, and
  // the one that was may refer to something else.
  const over = runs.filter(
    (run) => !own.includes(run) && run.pages[0]! < page && run.pages.at(-1)! > page,
  )
  if (own.length > 0)
    return [...own.flatMap((run) => read(run, true)), ...over.flatMap((run) => read(run, false))]
  // The page itself says nothing (a chapter begins, a plate): its neighbours are asked. Where the
  // count is another before it than behind it, a page is missing or was scanned twice, and nobody
  // knows on which side of that this one is.
  const nearest = (gapOf: (run: Run) => number): Run | undefined =>
    runs
      .map((run) => ({ run, gap: gapOf(run) }))
      .filter(({ gap }) => Number.isFinite(gap))
      .sort((a, b) => a.gap - b.gap)[0]?.run
  const before = nearest((run) => page - Math.max(...run.pages.filter((at) => at < page)))
  const behind = nearest((run) => Math.min(...run.pages.filter((at) => at > page)) - page)
  if (before && behind)
    return over.includes(before) && over.includes(behind)
      ? over.flatMap((run) => read(run, over.length === 1))
      : []
  const only = before ?? behind
  return only ? read(only, false) : []
}
