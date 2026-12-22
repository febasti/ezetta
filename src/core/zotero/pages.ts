import type { ZoteroMark } from './model'

/**
 * Which printed page a mark is on. Zotero names a page by the number the PDF itself has for it,
 * and where the PDF has none, by how many pages of the PDF there are up to it: page 3 of a file
 * may be page 187 of the journal. The two look alike, and a citation with the second is wrong. So
 * a number is taken for a printed one only when something says so, and what stays open is
 * `unknown`: it is never handed on as a page to cite.
 *
 * What can say so: labels that are not a mere count, the numbers printed at the edges of the pages
 * (read from the PDF, around each mark), the pages the work has in its journal or book, and the
 * writer, whose word counts before all of these.
 *
 * Zotero's own text of a PDF would be nearer at hand, and was tried: it ends after a hundred
 * pages, and many have no ends of pages in it. What holds up to there does not hold on: with the
 * first plate that is not counted the numbers shift, in one book of four.
 */

export type MarkPage =
  /** The label is what is printed on the page. */
  | { state: 'printed'; page: string; to?: string }
  /**
   * The label is a count; this is what is printed. `offset`: what is added to the count. `to`: the
   * page the marked words run on to.
   */
  | {
      state: 'corrected'
      page: string
      to?: string
      offset: number
      by: 'text' | 'range' | 'writer'
    }
  /** `count`: the page of the PDF, counted from 1, to find it by. Not a page to cite. */
  | { state: 'unknown'; count: number | null }

/** What is printed on the pages of a PDF, as far as they were read. */
export interface PageSurvey {
  /** How many pages the PDF has. */
  total: number
  /** The numbers at the edges of each page that was read, by the page, counted from 0. */
  numbers: ReadonlyMap<number, readonly number[]>
}

/** So many lines at the head and at the foot of a page are looked at: a running head has two at times. */
const EDGE = 2

/** A number up to four digits; also one whose digits are set apart ("1 8 7" in a spaced running head). */
const NUMBER = '\\d(?:[ \\u2009\\u00a0]\\d){1,3}(?![ \\u2009\\u00a0]?\\d)|\\d{1,4}'
const AT_START = new RegExp(`^[^\\p{L}\\p{N}]*(${NUMBER})(?![\\p{L}\\p{N}])`, 'u')
const AT_END = new RegExp(
  `(?<![\\p{L}\\p{N}]|\\d[ \\u2009\\u00a0])(${NUMBER})[^\\p{L}\\p{N}]*$`,
  'u',
)

/** The numbers that may be a page's: those that begin or end the first and the last lines of it. */
export function edgeNumbers(lines: readonly string[]): number[] {
  const found = new Set<number>()
  for (const line of new Set([...lines.slice(0, EDGE), ...lines.slice(-EDGE)]))
    for (const match of [AT_START.exec(line), AT_END.exec(line)])
      if (match) found.add(Number(match[1]!.replace(/\D/g, '')))
  return [...found].sort((a, b) => a - b)
}

/** Pages on each side of a page that are asked, first widely, then closely. */
const REACHES = [12, 5]
/** So many pages on each side of a mark have to be read. */
export const REACH = REACHES[0]!
/** So many pages have to say the same, and twice as many as say anything else. */
const VOTES = 4

/**
 * What has to be added to a page's count to get the number printed on it, by the pages around it;
 * null when they do not agree. One page alone says little (a year, a note, a table), so none is
 * believed by itself.
 */
function offsetNear({ numbers }: PageSurvey, page: number): number | null {
  for (const reach of REACHES) {
    const votes = new Map<number, number>()
    for (let i = page - reach; i <= page + reach; i += 1)
      for (const number of numbers.get(i) ?? [])
        votes.set(number - (i + 1), (votes.get(number - (i + 1)) ?? 0) + 1)
    const [best, second] = [...votes].sort((a, b) => b[1] - a[1])
    if (best && best[1] >= VOTES && best[1] >= 2 * (second?.[1] ?? 0)) return best[0]
  }
  return null
}

export interface PageRange {
  from: number
  to: number
}

/** The pages of a work, from the field of the library: "185–206", "S. 185-206", "1021–34". */
export function readRange(pages: string | null): PageRange | null {
  const match = /^[^\d]*(\d{1,5})\s*[-\u2010-\u2015]+\s*(\d{1,5})(?!\d)/.exec(pages ?? '')
  if (!match) return null
  const from = match[1]!
  let to = match[2]!
  // "1021–34" is 1021 to 1034.
  if (to.length < from.length) to = from.slice(0, from.length - to.length) + to
  return Number(to) >= Number(from) ? { from: Number(from), to: Number(to) } : null
}

const isCount = (mark: ZoteroMark): boolean =>
  mark.page !== null && mark.label === String(mark.page + 1)
const isNumber = (label: string): boolean => /^\d{1,5}$/.test(label)

/** What the writer said once: from this page of the PDF on (counted from 0), so much is added to the count. */
export interface PageCorrection {
  page: number
  offset: number
}

/** The one that holds at a page: the last said before it, or the first there is. */
const correctionAt = (
  corrections: readonly PageCorrection[],
  page: number,
): PageCorrection | undefined =>
  corrections.reduce<PageCorrection | undefined>(
    (held, next) =>
      held === undefined ||
      (next.page <= page ? held.page > page || next.page >= held.page : next.page < held.page)
        ? next
        : held,
    undefined,
  )

export interface PageQuestion {
  /** The marks of one file. */
  marks: readonly ZoteroMark[]
  survey: PageSurvey | null
  /** The pages of the work, where it is a part of something. */
  range: PageRange | null
  /** What the writer said of this file. A second one takes over where the numbers shift. */
  corrections?: readonly PageCorrection[]
}

/** The page of each mark of a file, by the mark's key. */
export function pagesOfMarks({
  marks,
  survey,
  range,
  corrections = [],
}: PageQuestion): Map<string, MarkPage> {
  const inRange = (page: number): boolean =>
    range === null || (page >= range.from && page <= range.to)

  const pageOf = (mark: ZoteroMark): MarkPage => {
    const count = mark.page === null ? null : mark.page + 1
    const unknown: MarkPage = { state: 'unknown', count }
    // Only a PDF has pages that can be asked.
    if (count === null || mark.page === null) return unknown
    const said = correctionAt(corrections, mark.page)
    if (said !== undefined) {
      const page = count + said.offset
      return page >= 1
        ? { state: 'corrected', page: String(page), offset: said.offset, by: 'writer' }
        : unknown
    }

    const offset = survey ? offsetNear(survey, mark.page) : null
    const read = offset === null || count + offset < 1 ? null : count + offset

    // Each label is asked by itself: a file can hold both kinds, when its marks came at different times.
    if (mark.label !== null && !isCount(mark)) {
      if (!isNumber(mark.label)) return { state: 'printed', page: mark.label }
      const label = Number(mark.label)
      // The label says one thing; the pages, or the work's own range, may say another. With two
      // against one the two are right; one against one is open.
      if (read === label) return { state: 'printed', page: mark.label }
      if (read === null) return inRange(label) ? { state: 'printed', page: mark.label } : unknown
      if (range === null) return unknown
      if (inRange(label) && !inRange(read)) return { state: 'printed', page: mark.label }
      return inRange(read) && !inRange(label)
        ? { state: 'corrected', page: String(read), offset: read - count, by: 'text' }
        : unknown
    }

    if (read !== null) {
      if (!inRange(read)) return unknown
      return read === count
        ? { state: 'printed', page: String(read) }
        : { state: 'corrected', page: String(read), offset: read - count, by: 'text' }
    }
    // A PDF with just as many pages as the work has: its first page is the work's first.
    if (range !== null && survey?.total === range.to - range.from + 1) {
      const shift = range.from - 1
      return shift === 0
        ? { state: 'printed', page: String(count) }
        : { state: 'corrected', page: String(count + shift), offset: shift, by: 'range' }
    }
    return unknown
  }
  /** Words that run on to the next page are on two: "190–191". */
  const withEnd = (mark: ZoteroMark, page: MarkPage): MarkPage =>
    mark.runsOn && page.state !== 'unknown' && isNumber(page.page)
      ? { ...page, to: String(Number(page.page) + 1) }
      : page
  return new Map(marks.map((mark) => [mark.key, withEnd(mark, pageOf(mark))]))
}
