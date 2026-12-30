import { readSupplement } from '../cite/locator'
import type { PrintedPages } from './pages'
import { pagesOfPlace } from './used'

/**
 * Finds the page of a PDF a citation names, the other way round than `pages.ts`: from the printed
 * number to the page that bears it. A PDF has hundreds of pages and reading one takes its time, so
 * only those around a guess are read, and what is printed there says how far it is to the page.
 */

/** Which page a citation names: by its number, or, in front matter, as it is written ("xiv"). */
export interface CitedPage {
  number: number | null
  label: string | null
}

/** The first page a place names; neither for a chapter, a verse, or no place at all. */
export function citedPage(place: string | null): CitedPage {
  const [first] = pagesOfPlace(place ?? '')
  if (first) return { number: first[0], label: null }
  const { label, locator } = readSupplement(place ?? '')
  return {
    number: null,
    label: label === 'page' ? (/^\w+/.exec(locator ?? '')?.[0] ?? null) : null,
  }
}

/** So many guesses are followed, and each of them so far. */
const MOST = { guesses: 8, steps: 6 }

/**
 * The page (counted from 0) that bears the number. `known`: whether any page said what is printed
 * on it; where one did and the number is not found, it is not in this PDF.
 */
export async function findPage({
  number,
  total,
  guesses,
  read,
  printed,
}: {
  number: number
  total: number
  /** Where it may be, the likeliest first; they may lie outside the PDF. */
  guesses: readonly number[]
  /** Reads what is printed around a page. */
  read: (page: number) => Promise<void>
  /** What is printed on a page, as far as it was read. */
  printed: (page: number) => PrintedPages | null
}): Promise<{ page: number | null; known: boolean }> {
  const inside = (page: number): number => Math.min(total - 1, Math.max(0, page))
  const asked = new Set<number>()
  let known = false
  // Where the guesses say nothing (plates, a part without numbers), the PDF is asked here and there.
  const others = [1 / 2, 1 / 4, 3 / 4].map((share) => Math.floor(total * share))
  const all = [...new Set([...guesses, ...others].map(inside))].slice(0, MOST.guesses)
  for (const guess of all) {
    let page = guess
    for (let step = 0; step < MOST.steps && !asked.has(page); step += 1) {
      asked.add(page)
      await read(page)
      const there = printed(page)
      if (!there) break
      known = true
      if (number >= there.from && number <= there.to) return { page, known }
      page = inside(page + Math.floor((number - there.from) / (there.to - there.from + 1)))
    }
  }
  return { page: null, known }
}
