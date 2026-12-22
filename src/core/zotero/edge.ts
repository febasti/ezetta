import type { LibraryMark } from './library'

/**
 * The edge of a book with a flag at each page that is marked. A page of a book with two hundred
 * marks has no room for two hundred flags, so the edge has places of a fixed width, and marks that
 * come to stand in one place share a flag: pressed it leads from one to the next.
 */
export interface Flag {
  /** Its place on the edge, from 0. */
  place: number
  /** The marks it stands for, in the order of the pages. */
  marks: { key: string; color: string; used: boolean; picture: boolean }[]
}

/** The place on an edge of a page of the PDF, counted from 0, as a flag's. */
const placeOf = (at: number, pages: number, places: number): number =>
  Math.min(places - 1, Math.floor(((at + 0.5) / Math.max(pages, at + 1)) * places))

export function flagsOf(
  marks: readonly LibraryMark[],
  options: { pages: number; places: number; used: ReadonlySet<string> },
): Flag[] {
  const flags = new Map<number, Flag>()
  for (const mark of marks) {
    if (mark.at === null) continue
    const place = placeOf(mark.at, options.pages, options.places)
    const flag = flags.get(place) ?? { place, marks: [] }
    flags.set(place, flag)
    flag.marks.push({
      key: mark.key,
      color: mark.color,
      used: options.used.has(mark.key),
      picture: mark.picture !== null,
    })
  }
  return [...flags.values()].sort((a, b) => a.place - b.place)
}

/** The colour of a flag: the one most of its marks have, of those that are still open if any is. */
export function colorOf(flag: Flag): string {
  const open = flag.marks.filter((mark) => !mark.used)
  const counts = new Map<string, number>()
  for (const { color } of open.length > 0 ? open : flag.marks)
    counts.set(color, (counts.get(color) ?? 0) + 1)
  return [...counts].reduce((most, next) => (next[1] > most[1] ? next : most))[0]
}

/** The mark a press on a flag leads to: the next after the one that is chosen, the open ones first. */
export function nextOf(flag: Flag, chosen: string | null): string {
  const order = [
    ...flag.marks.filter((mark) => !mark.used),
    ...flag.marks.filter((mark) => mark.used),
  ]
  const at = order.findIndex((mark) => mark.key === chosen)
  return order[(at + 1) % order.length]!.key
}

/**
 * What is printed on the first and the last page of a file, for the ends of its edge: counted from
 * the marks whose page is sure, since a book's number of pages is seldom in the library. Null
 * where no page is sure.
 */
export function endsOf(
  marks: readonly LibraryMark[],
  pages: number,
): { first: number; last: number } | null {
  const sure = surePages(marks)
  const low = sure.reduce<(typeof sure)[number] | null>((a, b) => (a && a.at <= b.at ? a : b), null)
  const high = sure.reduce<(typeof sure)[number] | null>(
    (a, b) => (a && a.at >= b.at ? a : b),
    null,
  )
  if (!low || !high) return null
  return {
    first: Math.max(1, low.printed - low.at),
    last: Math.max(high.printed, high.printed + (pages - 1 - high.at)),
  }
}

/** The pages printed on the marks whose page is sure, with the page of the PDF each is on. */
const surePages = (marks: readonly LibraryMark[]): { at: number; printed: number }[] =>
  marks.flatMap((mark) =>
    mark.at !== null && mark.page.state !== 'unknown' && /^\d+$/.test(mark.page.page)
      ? [{ at: mark.at, printed: Number(mark.page.page) }]
      : [],
  )

/** A range wider than this is no place in a book but most of it: it is not drawn page by page. */
const WIDEST = 60

/**
 * A tick under the edge for each page the text cites, as far as the file has it. A printed page
 * is found in the PDF by the mark of a sure page that is nearest to it, as the flags stand by
 * the pages of the PDF; where no page is sure there is no tick.
 */
export function ticksOf(
  marks: readonly LibraryMark[],
  options: { pages: number; places: number; cited: readonly [number, number][] },
): { place: number; page: number }[] {
  const sure = surePages(marks)
  const ends = endsOf(marks, options.pages)
  if (sure.length === 0 || !ends) return []
  const ticks = new Map<number, { place: number; page: number }>()
  for (const [from, to] of options.cited) {
    if (to - from > WIDEST) continue
    for (let page = Math.max(from, ends.first); page <= Math.min(to, ends.last); page += 1) {
      const near = sure.reduce((a, b) =>
        Math.abs(b.printed - page) < Math.abs(a.printed - page) ? b : a,
      )
      const at = page - near.printed + near.at
      if (at < 0 || at >= Math.max(options.pages, 1)) continue
      ticks.set(page, { place: placeOf(at, options.pages, options.places), page })
    }
  }
  return [...ticks.values()].sort((a, b) => a.page - b.page)
}
