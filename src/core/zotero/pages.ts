import type { ZoteroMark } from './model'
import { REACH, readingsAt, RIVAL } from './numbers'
import type { PageSurvey, PrintedNumber, Reading } from './numbers'
import type { PageFrame } from './picture'

/**
 * Which printed page a mark is on. Zotero names a page by the number the PDF itself has for it,
 * and where the PDF has none, by how many pages of the PDF there are up to it: page 3 of a file
 * may be page 187 of the journal. The two look alike, and a citation with the second is wrong. So
 * a number is taken for a printed one only when something says so, and what stays open is
 * `unknown`: it is never handed on as a page to cite.
 *
 * What can say so: labels that are not a mere count, the numbers printed on the pages (read from
 * the PDF, around each mark, see `numbers.ts`), the pages the work has in its journal or book, and the
 * writer, whose word counts before all of these on the page it was said of.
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

const isCount = (mark: Pick<ZoteroMark, 'page' | 'label'>): boolean =>
  mark.page !== null && mark.label === String(mark.page + 1)
const isNumber = (label: string): boolean => /^\d{1,5}$/.test(label)

/**
 * The page numbers a label names, the likelier first; none in one such as "xiv" or "A 12". Shops
 * and libraries write "p. 129", and "12 [10]" where a print has two counts.
 */
function numbersIn(label: string): number[] {
  const match =
    /^(?:(?:pp?|s|pg|page|seite)\b\.?\s*)?(\d{1,5})(?:\s*[[(]\s*(\d{1,5})\s*[\])])?$/i.exec(
      label.trim(),
    )
  return match ? match.slice(1).flatMap((digits) => (digits ? [Number(digits)] : [])) : []
}

/** What the writer said once: on this page of the PDF (counted from 0), so much is added to the count. */
export interface PageCorrection {
  page: number
  offset: number
  /** Said at a mark on the right half of a wide page. Left out: on the left, or not known. */
  right?: boolean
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
  /** Whether a mark is on the right half of a wide page, where its place on the page is not known. */
  onRight?: (mark: ZoteroMark) => boolean
}

/** Whether a place of the PDF is on the right half of its page. */
const isRight = ([x, y]: readonly [number, number], { matrix, width }: PageFrame): boolean =>
  matrix[0] * x + matrix[2] * y + matrix[4] > width / 2

/** Whether a mark begins on the right half of a page that is wider than high. */
export const isOnRight = (mark: ZoteroMark, survey: PageSurvey | null): boolean => {
  const wide = mark.page === null ? undefined : survey?.wide.get(mark.page)
  return wide !== undefined && !!mark.ends && isRight(mark.ends[0], wide.frame)
}

/** What a page is asked by: where it is in the PDF, and what Zotero calls it. */
type Asked = Pick<ZoteroMark, 'page' | 'label'>

/** Says of the pages of one file what is printed on them. */
function pageReader({ survey, range, corrections = [] }: Omit<PageQuestion, 'marks'>): {
  pageOf: (mark: Asked, half: number) => MarkPage
  readingsOf: (half: number) => { readings: Reading[]; open: boolean }
} {
  const inRange = (page: number): boolean =>
    range === null || (page >= range.from && page <= range.to)

  // An open book scanned as one page is two: its left half is 2n, its right one 2n + 1.
  const numbersOfPage = (page: number): readonly PrintedNumber[] => survey?.numbers.get(page) ?? []
  const numbersOfHalf = (half: number): readonly PrintedNumber[] =>
    survey?.wide.get(half >> 1)?.halves[(half & 1) as 0 | 1] ?? []
  const isWide = (page: number): boolean => survey?.wide.has(page) ?? false

  const total = survey?.total ?? 0

  const known = new Map<number, { readings: Reading[]; open: boolean }>()
  /** What the pages say is printed at a half; `open`: as one of two pages of an open book. */
  const readingsOf = (half: number): { readings: Reading[]; open: boolean } => {
    const held = known.get(half)
    if (held) return held
    const page = half >> 1
    const single = readingsAt(numbersOfPage, page, { total })
    const halved = isWide(page)
      ? readingsAt(numbersOfHalf, half, { total: 2 * total, reach: 2 * REACH })
      : []
    const votes = (readings: Reading[]): number => Math.max(0, ...readings.map((one) => one.votes))
    const open = votes(halved) > votes(single)
    const found = { readings: open ? halved : single, open }
    known.set(half, found)
    return found
  }
  /** The one there is, or the one of two that is in the work's pages. */
  const oneOf = (readings: readonly Reading[], count: number): Reading | null => {
    if (readings.length < 2) return readings[0] ?? null
    const fitting = range === null ? [] : readings.filter((one) => inRange(one.number))
    if (fitting.length === 1) return fitting[0]!
    // One on the page itself that many more pages agree on.
    const [first, second] = [...readings].sort((a, b) => b.votes - a.votes)
    if (first!.sure && second!.votes <= first!.votes * RIVAL) return first!
    // A number that is only the count of the PDF's pages is that, or a note on each page.
    const others = readings.filter((one) => one.number !== count)
    const [other] = others
    return others.length === 1 && other!.sure && readings.every((one) => one.votes <= other!.votes)
      ? other!
      : null
  }

  /** What follows from the writer's word, when the pages do not say it themselves. */
  const bySaying = (said: PageCorrection, half: number): number | null => {
    const page = half >> 1
    const printed = said.page + 1 + said.offset
    const from = 2 * said.page + (said.right ? 1 : 0)
    if (!isWide(page) || !isWide(said.page)) return page + 1 + said.offset
    if (half === from) return printed
    // One page or two on each? Only a second word tells, and until then this one holds for its page.
    const others = corrections.filter((other) => other.page !== said.page && isWide(other.page))
    const between = (other: PageCorrection): number => other.page + 1 + other.offset - printed
    if (others.some((other) => between(other) === 2 * other.page + (other.right ? 1 : 0) - from))
      return printed + half - from
    if (others.some((other) => between(other) === other.page - said.page))
      return page + 1 + said.offset
    return page === said.page ? printed : null
  }

  const pageOf = (mark: Asked, half: number): MarkPage => {
    const count = mark.page === null ? null : mark.page + 1
    const unknown: MarkPage = { state: 'unknown', count }
    // Only a PDF has pages that can be asked.
    if (count === null || mark.page === null) return unknown
    const corrected = (page: number, by: 'text' | 'range' | 'writer'): MarkPage => ({
      state: 'corrected',
      page: String(page),
      offset: page - count,
      by,
    })
    const { readings } = readingsOf(half)
    const said = correctionAt(corrections, mark.page)
    if (said !== undefined) {
      // On another page, what is printed there comes first, when it is the count the writer read
      // from: the numbers may have shifted between the two, or there are two pages on each.
      const printed = said.page + 1 + said.offset
      const from = 2 * said.page
      if (half >> 1 !== said.page || isWide(said.page)) {
        const agree = [from, from + 1].some((at) =>
          readingsOf(at).readings.some((one) => one.number === printed),
        )
        const read = agree ? oneOf(readings, count) : null
        if (read) return corrected(read.number, 'text')
      }
      const page = bySaying(said, half)
      return page !== null && page >= 1 ? corrected(page, 'writer') : unknown
    }

    // Each label is asked by itself: a file can hold both kinds, when its marks came at different times.
    if (mark.label !== null && !isCount(mark)) {
      const labels = numbersIn(mark.label)
      if (labels.length === 0) return { state: 'printed', page: mark.label }
      const named = labels.find((label) => readings.some((one) => one.number === label))
      if (named !== undefined) return { state: 'printed', page: String(named) }
      const label = labels.find(inRange)
      const read = oneOf(readings, count)
      if (!read)
        return label !== undefined && readings.length === 0
          ? { state: 'printed', page: String(label) }
          : unknown
      // The label says one thing, the page another. The work's own pages decide, and without them
      // what is printed: many a PDF is labelled wrongly, by a cover sheet that was counted.
      if (!inRange(read.number))
        return label !== undefined && range !== null
          ? { state: 'printed', page: String(label) }
          : unknown
      return read.sure || (range !== null && label === undefined)
        ? corrected(read.number, 'text')
        : unknown
    }

    const read = oneOf(readings, count)
    if (read && inRange(read.number)) {
      return read.number === count
        ? { state: 'printed', page: String(count) }
        : corrected(read.number, 'text')
    }
    // A PDF with just as many pages as the work has: its first page is the work's first. Not where
    // most of its pages bear other numbers: it is another print then.
    const others = readings.some((one) => one.votes * 2 >= total)
    if (!others && range !== null && total === range.to - range.from + 1) {
      const page = count + range.from - 1
      return page === count ? { state: 'printed', page: String(count) } : corrected(page, 'range')
    }
    return unknown
  }
  return { pageOf, readingsOf }
}

/** The page of each mark of a file, by the mark's key. */
export function pagesOfMarks(question: PageQuestion): Map<string, MarkPage> {
  const { marks, survey, onRight = (mark) => isOnRight(mark, survey) } = question
  const { pageOf, readingsOf } = pageReader(question)
  /** Words that run on to the next page are on two: "190–191". */
  const withEnd = (mark: ZoteroMark, page: MarkPage, half: number): MarkPage => {
    if (page.state === 'unknown' || mark.page === null || !isNumber(page.page)) return page
    const wide = survey?.wide.get(mark.page)
    const open = wide !== undefined && readingsOf(half).open
    const over =
      open && mark.ends
        ? (mark.runsOn
            ? 2 * mark.page + 2
            : 2 * mark.page + (isRight(mark.ends[1], wide.frame) ? 1 : 0)) - half
        : mark.runsOn
          ? 1
          : 0
    return over > 0 ? { ...page, to: String(Number(page.page) + over) } : page
  }
  return new Map(
    marks.map((mark) => {
      const half = 2 * (mark.page ?? 0) + (onRight(mark) ? 1 : 0)
      return [mark.key, withEnd(mark, pageOf(mark, half), half)]
    }),
  )
}

/**
 * The printed pages of half pages of a file (2n: page n of the PDF, or the left one of an open book
 * scanned as one; 2n + 1: its right one), by the same rules as for marks. `labels`: the names the
 * PDF itself has for its pages.
 */
export function pagesOfHalves(
  halves: readonly number[],
  labels: readonly string[] | null,
  question: Pick<PageQuestion, 'survey' | 'range' | 'corrections'>,
): Map<number, MarkPage> {
  const marks = halves.map((half): ZoteroMark => {
    const page = half >> 1
    return {
      key: String(half),
      version: 0,
      file: '',
      kind: 'highlight',
      text: '',
      comment: '',
      color: '',
      label: labels?.[page] ?? String(page + 1),
      page,
      runsOn: false,
      ends: null,
      rect: null,
      strokes: null,
      sort: '',
    }
  })
  const pages = pagesOfMarks({
    ...question,
    marks,
    onRight: ({ key }) => (Number(key) & 1) === 1,
  })
  return new Map(halves.map((half) => [half, pages.get(String(half))!]))
}

/** The numbers printed on one page of a PDF; two where an open book was scanned as one. */
export interface PrintedPages {
  from: number
  to: number
}

/**
 * What is printed on the pages of a PDF, by the page, counted from 0, also where nothing is
 * marked; null where nobody knows. The marks help where the pages themselves say nothing (a scan
 * without words): what is known of one holds on its page, and between two that count alike.
 */
export function printedOn(question: PageQuestion): (page: number) => PrintedPages | null {
  const { pageOf } = pageReader(question)
  const { marks, survey } = question
  const numberOf = (page: MarkPage): number | null =>
    page.state !== 'unknown' && isNumber(page.page) ? Number(page.page) : null
  const known = offsetsOfMarks(marks, pagesOfMarks(question)).filter(
    ({ page }) => !survey?.wide.has(page),
  )
  return (page) => {
    const asked = { page, label: null }
    const left = numberOf(pageOf(asked, 2 * page))
    const right = survey?.wide.has(page) ? numberOf(pageOf(asked, 2 * page + 1)) : left
    const [from, to] = [left ?? right, right ?? left]
    if (from !== null && to !== null) return { from, to: Math.max(from, to) }
    if (survey?.wide.has(page)) return null
    const before = known.filter((one) => one.page <= page).at(-1)
    const behind = known.find((one) => one.page >= page)
    if (!before || before.offset !== behind?.offset) return null
    const number = page + 1 + before.offset
    return { from: number, to: number }
  }
}

/** How much is added to the count of a page to get its number, where the marks say it, page by page. */
export function offsetsOfMarks(
  marks: readonly ZoteroMark[],
  pages: ReadonlyMap<string, MarkPage>,
): { page: number; offset: number }[] {
  return marks
    .flatMap((mark) => {
      const page = pages.get(mark.key)
      return mark.page !== null && page && page.state !== 'unknown' && isNumber(page.page)
        ? [{ page: mark.page, offset: Number(page.page) - mark.page - 1 }]
        : []
    })
    .sort((a, b) => a.page - b.page)
}
