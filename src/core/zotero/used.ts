import { readSupplement } from '../cite/locator'
import { citationOverview, scanCitations } from '../typst/citations'
import { parseTypst } from '../typst/parser'
import type { LibraryMark, MarkedWork } from './library'
import { foldedWords } from './words'

/**
 * Which marks are used in the text: those whose words stand in a sheet that cites their work, the
 * pictures whose files it names, and those on a page that is cited. A sheet is looked through by itself, so that only the one that
 * is written in has to be asked again.
 */
export interface Found {
  /** Marks whose words, or whose picture, stand in the sheet, by their keys. */
  words: string[]
  /** Marks on a page that a citation in the sheet names. */
  pages: string[]
  /**
   * Where each of these stands in the sheet: a picture where its file is named, any other mark at
   * the citation of its work that names its page, or else at the first citation of its work.
   */
  at: Record<string, number>
  /** The pages the sheet cites, by work: its citation key, the first page and the last. */
  cited: [key: string, from: number, to: number][]
}

export interface MarkFinder {
  find(sheet: string): Found
}

/** So many words in a row are no chance in a text that cites the work. */
const RUN = 6
/** A mark of fewer words than these is known by its page alone. */
const FEWEST = 3

/** The pages a place names: "S. 12", "12–14", "12 f.", "12, 15". Empty for a place that is no page. */
export function pagesOfPlace(supplement: string): [from: number, to: number][] {
  const { label, locator } = readSupplement(supplement)
  if (label !== 'page' || locator === null) return []
  return [...locator.matchAll(/(\d+)(?:\s*[-\u2010-\u2015]+\s*(\d+)|\s*(ff?)\b)?/g)].map(
    ([, from, to, following]) => {
      const first = Number(from)
      const last = to === undefined ? first + (following?.length ?? 0) : Number(to)
      return [first, Math.max(first, last)]
    },
  )
}

const pagesOfMark = ({ page }: LibraryMark): [from: number, to: number] | null => {
  if (page.state === 'unknown' || !/^\d+$/.test(page.page)) return null
  return [Number(page.page), Number(page.to ?? page.page)]
}

/** The runs of words of a work's marks, in either wording, each with the marks that have it. */
function runsOf(
  marks: readonly LibraryMark[],
  wording: ReadonlyMap<string, string>,
): Map<string, string[]> {
  const runs = new Map<string, string[]>()
  for (const mark of marks) {
    const seen = new Set<string>()
    for (const text of new Set([mark.text, wording.get(mark.key) ?? ''])) {
      const words = foldedWords(text)
      if (words.length < FEWEST) continue
      const length = Math.min(RUN, words.length)
      for (let i = 0; i + length <= words.length; i += 1)
        seen.add(words.slice(i, i + length).join(' '))
    }
    for (const run of seen) {
      const known = runs.get(run)
      if (known) known.push(mark.key)
      else runs.set(run, [mark.key])
    }
  }
  return runs
}

/**
 * `wording`: what the writer put right of the marks' words, by their keys. What was quoted before
 * that has the words as Zotero has them, so both count.
 */
export function markFinder(
  works: readonly MarkedWork[],
  wording: ReadonlyMap<string, string> = new Map(),
): MarkFinder {
  const byKey = new Map(works.map((work) => [work.key, work]))
  const pictures = new Set(
    works.flatMap((work) => work.marks.flatMap((mark) => (mark.picture ? mark.key : []))),
  )
  // Made for a work when the first sheet cites it: most works of a library are in no text.
  const runs = new Map<string, Map<string, string[]>>()
  return {
    find(sheet) {
      const cited = new Map<string, { at: number; pages: [number, number][] }[]>()
      for (const [key, from, to] of citationOverview(sheet).spans) {
        if (!byKey.has(key)) continue
        const source = sheet.slice(from, to)
        const place = scanCitations(parseTypst(source), source)[0]?.supplement ?? ''
        cited.set(key, [...(cited.get(key) ?? []), { at: from, pages: pagesOfPlace(place) }])
      }
      const at: Record<string, number> = {}
      for (const match of sheet.matchAll(/-([A-Z0-9]{8})(?:-\d+)?\.png"/g))
        if (pictures.has(match[1]!)) at[match[1]!] ??= match.index
      const byWords = new Set(Object.keys(at))
      const pagesCited = [...cited].flatMap(([key, places]) =>
        places.flatMap((place) => place.pages.map(([from, to]) => [key, from, to] as const)),
      )
      if (cited.size === 0) return { words: [...byWords], pages: [], at, cited: [] }
      const words = foldedWords(sheet)
      // The runs of the sheet, made once for each length: a mark is asked for in them, and not the
      // whole sheet gone through for each work.
      const sheetRuns = new Map<number, Set<string>>()
      const sheetHas = (run: string): boolean => {
        const length = run.split(' ').length
        let all = sheetRuns.get(length)
        if (!all) {
          all = new Set()
          for (let at = 0; at + length <= words.length; at += 1)
            all.add(words.slice(at, at + length).join(' '))
          sheetRuns.set(length, all)
        }
        return all.has(run)
      }
      const byPages = new Set<string>()
      for (const [key, places] of cited) {
        const { marks } = byKey.get(key)!
        let known = runs.get(key)
        if (!known) runs.set(key, (known = runsOf(marks, wording)))
        const found = new Set<string>()
        for (const [run, keys] of known) if (sheetHas(run)) for (const mark of keys) found.add(mark)
        for (const mark of marks) {
          const on = pagesOfMark(mark)
          const naming = on
            ? places.find((place) => place.pages.some(([from, to]) => on[0] <= to && on[1] >= from))
            : undefined
          if (naming) byPages.add(mark.key)
          if ((naming || found.has(mark.key)) && !(mark.key in at))
            at[mark.key] = (naming ?? places[0]!).at
          if (found.has(mark.key)) byWords.add(mark.key)
        }
      }
      return {
        words: [...byWords],
        pages: [...byPages],
        at,
        cited: pagesCited.map(([key, from, to]) => [key, from, to]),
      }
    },
  }
}

/**
 * The marks that are used, from what was found in the sheets. A page that is cited counts for the
 * marks on it, unless the words of one of them stand in the text: then the citation is that
 * one's, and its neighbours on the page are still open.
 */
export function usedMarks(works: readonly MarkedWork[], found: readonly Found[]): Set<string> {
  const used = new Set(found.flatMap((one) => one.words))
  const cited = new Set(found.flatMap((one) => one.pages))
  if (cited.size === 0) return used
  for (const work of works) {
    const taken = new Set(
      work.marks.flatMap((mark) =>
        used.has(mark.key) && mark.page.state !== 'unknown' ? [mark.page.page] : [],
      ),
    )
    for (const mark of work.marks)
      if (cited.has(mark.key) && mark.page.state !== 'unknown' && !taken.has(mark.page.page))
        used.add(mark.key)
  }
  return used
}
