import { pictureKey } from '../zotero/picture'
import type { Tree } from '@lezer/common'
import { citationOverview, scanCitations } from '../typst/citations'
import { parseTypst } from '../typst/parser'
import { quotedText } from '../typst/quotedText'
import { scanQuotes } from '../typst/quotes'
import { smartQuotes } from '../typst/smartQuotes'
import { pagesOfPlace } from '../zotero/used'
import { foldedWords } from '../zotero/words'
import type { ExcerptPassage, PassagePart } from './read'

/**
 * Which passages of an excerpt stand in the text. A passage is used where its words are quoted, or
 * where its page is cited without a quotation: a quotation belongs to its own passage, and leaves
 * the others on its page open. Sheets are looked through one by one, so that only the one that is
 * written in has to be asked again.
 */
export interface PassageUse {
  /** Its words stand there; false when only its page is cited. */
  words: boolean
  /** Where in the sheet. */
  at: number
}

/** A sheet as it is asked for the passages of excerpts. */
export interface ReadSheet {
  /** The whole text, for the names of pictures. */
  doc: string
  words: string[]
  citations: {
    work: string
    at: number
    pages: [from: number, to: number][]
    /** What it is the source of, each as the words between two gaps; empty without a quotation. */
    quoted: string[][]
    /** The quotation stands right before it, so it is the source of that and nothing else. */
    direct: boolean
  }[]
}

/** So many words in a row are no chance in a text that cites the work. */
const RUN = 6
/** Fewer words than these are no quotation where the page does not say so. */
const FEWEST = 3

/** The words of a quotation, in one piece for each stretch without a gap; "[d]ie" is one word. */
const pieces = (source: string): string[][] =>
  source
    .replace(/\\([[\]])/g, '$1')
    .replace(/\[(\p{L}+)\]/gu, '$1')
    .split(/\[?(?:…|\.\.\.)\]?/)
    .map(foldedWords)
    .filter((words) => words.length > 0)

const EMPTY_LINE = /\n[ \t]*\n/

export function readSheet(doc: string, tree: Tree = parseTypst(doc)): ReadSheet {
  const spans = [...citationOverview(doc, tree).spans].sort((a, b) => a[1] - b[1])
  if (spans.length === 0) return { doc, words: [], citations: [] }
  const blocks = scanQuotes(tree, doc)
  const inline = blocks.flatMap((one) => (one.block ? [] : { from: one.openTo, to: one.closeFrom }))
  const quotations = quotedText(tree, doc, smartQuotes(tree, doc), inline)
  const citations = spans.map(([work, from, to], i) => {
    const source = doc.slice(from, to)
    const place = scanCitations(parseTypst(source), source)[0]?.supplement ?? ''
    const cited = { work, at: from, pages: pagesOfPlace(place) }
    const block = blocks.find(
      ({ attribution }) => attribution && attribution.from <= from && to <= attribution.to,
    )
    if (block)
      return { ...cited, quoted: pieces(doc.slice(block.openTo, block.closeFrom)), direct: true }
    // The quotations of its paragraph, up to the citation before it and the one behind it.
    const before = spans[i - 1]?.[2] ?? 0
    const behind = spans[i + 1]?.[1] ?? doc.length
    const near = quotations.filter(
      (one) =>
        (one.from >= before && one.to <= from && !EMPTY_LINE.test(doc.slice(one.to, from))) ||
        (one.from >= to && one.to <= behind && !EMPTY_LINE.test(doc.slice(to, one.from))),
    )
    const direct = near.some((one) =>
      /^\]?[\s.,;:!?]*(?:#footnote\[)?\s*$/.test(doc.slice(one.to, from)),
    )
    return {
      ...cited,
      quoted: near.flatMap((one) => pieces(doc.slice(one.from, one.to))),
      direct,
    }
  })
  return { doc, words: foldedWords(doc), citations }
}

/** Where some words stand in a row in a text; -1 without. */
function rowAt(text: readonly string[], row: readonly string[]): number {
  for (let at = text.indexOf(row[0]!); at >= 0; at = text.indexOf(row[0]!, at + 1))
    if (row.every((word, i) => text[at + i] === word)) return at
  return -1
}

/** The words of a passage: those that are marked, with their sentences, and with all that stands around. */
const circlesOf = ({ parts }: ExcerptPassage): string[][] => {
  const wordsOf = (isIn: (part: PassagePart) => boolean): string[] =>
    foldedWords(parts.map((part) => (isIn(part) ? part.text : ' ')).join(''))
  return [
    wordsOf((part) => part.mark !== null),
    wordsOf((part) => !part.around),
    wordsOf(() => true),
  ]
}

const overlap = (a: readonly [number, number][], b: readonly [number, number][]): boolean =>
  a.some(([from, to]) => b.some((other) => from <= other[1] && to >= other[0]))

/** What of an excerpt stands in a sheet: one answer for each passage, in their order. */
export function usesIn(
  sheet: ReadSheet,
  passages: readonly ExcerptPassage[],
): (PassageUse | null)[] {
  const uses: (PassageUse | null)[] = passages.map(({ parts }) => {
    const picture = parts.find((part) => part.picture)?.picture
    if (!picture) return null
    // In the text it is a larger file of its own: the same picture is known by its key.
    const key = pictureKey(picture)
    const at = key
      ? sheet.doc.search(new RegExp(`-${key}(?:-\\d+)?\\.(?:png|jpg)"`))
      : Math.max(sheet.doc.indexOf(`"${picture}"`), sheet.doc.indexOf(`"/${picture}"`))
    return at < 0 ? null : { words: true, at }
  })
  const known = passages.map((passage) => ({
    work: passage.work,
    pages: pagesOfPlace(passage.place ?? ''),
    circles: circlesOf(passage),
  }))
  const use = (i: number, words: boolean, at: number): void => {
    if (!uses[i]?.words) uses[i] = words || !uses[i] ? { words, at } : uses[i]
  }
  for (const { work, at, pages, quoted, direct } of sheet.citations) {
    const of = known.flatMap((one, i) => (one.work === work ? [{ ...one, i }] : []))
    if (of.length === 0) continue
    let isKnown = false
    for (const words of quoted) {
      const could = of.filter(
        (one) =>
          overlap(one.pages, pages) ||
          (words.length >= FEWEST && (one.pages.length === 0 || pages.length === 0)) ||
          words.length >= RUN,
      )
      // A sentence can stand around another passage too: it belongs to the one that has it marked.
      const circle = [0, 1, 2].find((n) => could.some((one) => rowAt(one.circles[n]!, words) >= 0))
      if (circle === undefined) continue
      isKnown = true
      for (const one of could) if (rowAt(one.circles[circle]!, words) >= 0) use(one.i, true, at)
    }
    if (isKnown || direct) continue
    for (const one of of) if (overlap(one.pages, pages)) use(one.i, false, at)
  }
  // Words that stand in the text without a citation at them, in a sheet that cites the work.
  known.forEach(({ work, circles: [marked = []] }, i) => {
    const cited = sheet.citations.find((one) => one.work === work)
    if (!cited || uses[i]?.words) return
    for (let at = 0; at + RUN <= marked.length; at += 1)
      if (rowAt(sheet.words, marked.slice(at, at + RUN)) >= 0) return use(i, true, cited.at)
  })
  return uses
}

/** Where each passage is used: its words in the first sheet that has them, or else its page. */
export function firstUses<T>(
  sheets: readonly { sheet: T; uses: readonly (PassageUse | null)[] }[],
  count: number,
): ((PassageUse & { sheet: T }) | null)[] {
  return Array.from({ length: count }, (_, i) => {
    const all = sheets.flatMap(({ sheet, uses }) => (uses[i] ? [{ ...uses[i], sheet }] : []))
    return all.find((one) => one.words) ?? all[0] ?? null
  })
}
