/**
 * Cuts the text of a PDF into passages of about 200 words, which is as much as the model weighs as one
 * thought. Lists of works, indexes and tables are left out: they are near to everything and say
 * nothing.
 */
import { cleanText } from '../zotero/clean'

/**
 * A page's text and where it is. `half` counts half pages from 0, as `zotero/pages.ts` does: 2n is
 * page n of the PDF, or the left page of an open book scanned as one; 2n + 1 its right page.
 */
export interface PageText {
  half: number
  text: string
}

export interface Passage {
  text: string
  /** Where its first and its last word stand, in half pages. */
  from: number
  to: number
  /** Where in the text another half page begins, and which: nothing where it stands on one. */
  turns: [at: number, half: number][]
}

/** Counts up when passages are cut in another way: an index from before is made anew. */
export const CUT = 2

const WORDS = 200
/** A passage ends with a sentence, when one ends within so many words before its full length. */
const SLACK = 40
/** Fewer words than this are no passage of their own. */
const FEWEST = 40
/** A PDF with fewer words on a page is a scan nobody has read the letters of. */
const FEWEST_ON_PAGE = 40

const SENTENCE_END = /[.!?]["”“»«’)\]]*$/
/** Signs that are no text: what a PDF has in place of a hyphen, or for nothing at all. */
// eslint-disable-next-line no-control-regex
const NO_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g

/** Four letters and more, each on its own: "H o m e r i c". */
const SPACED = /(?<![\p{L}\p{N}'’-])\p{L}(?: \p{L}){3,}(?![\p{L}\p{N}'’-])/gu

/**
 * Words set with wide spaces between their letters, which a PDF gives as single letters. A capital
 * behind a small letter begins the next word; where one ends in capitals alone cannot be known.
 */
export const closeUp = (text: string): string =>
  text.replace(SPACED, (letters) =>
    letters.replace(/ /g, '').replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' '),
  )

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0

/** Whether words are a list of works, an index, a table or captions rather than sentences. */
export function isList(words: readonly string[]): boolean {
  const text = words.join(' ')
  const share = (fits: (word: string) => boolean): number =>
    words.filter(fits).length / words.length
  const years = count(text, /\(?\b(?:1[89]|20)\d\d[a-z]?\)?[.:,]/g)
  const places = count(text, /\bpp?\.|\bS\.\s?\d|\b(?:Press|Verlag|eds?\.|Hrsg|Journal)\b/g)
  return (
    years + places > 9 ||
    count(text, /\b(?:Fig|Abb|Photo|Figure|Plate)\b\.?/g) > 3 ||
    count(text, /\.{4}/g) > 2 ||
    share((word) => /\d/.test(word)) > 0.18 ||
    share((word) => /^\p{Lu}/u.test(word)) > 0.62 ||
    share((word) => word.length < 3) > 0.5
  )
}

/** The passages of a PDF, in their order; null when it has no text to speak of. */
export function cutPassages(pages: readonly PageText[]): Passage[] | null {
  const words: { word: string; half: number }[] = []
  for (const { half, text } of pages)
    for (const word of cleanText(closeUp(text.replace(NO_TEXT, ''))).text.split(/\s+/))
      if (word !== '') words.push({ word, half })
  const count = new Set(pages.map(({ half }) => half >> 1)).size
  if (count === 0 || words.length / count < FEWEST_ON_PAGE) return null

  const passages: Passage[] = []
  for (let start = 0; start < words.length;) {
    let end = Math.min(words.length, start + WORDS)
    // A few words that would be left over belong to the last passage.
    if (words.length - end < FEWEST) end = words.length
    else
      for (let at = end; at > end - SLACK; at -= 1)
        if (SENTENCE_END.test(words[at - 1]!.word)) {
          end = at
          break
        }
    const part = words.slice(start, end)
    const own = part.map(({ word }) => word)
    if (part.length >= FEWEST && !isList(own)) {
      const turns: Passage['turns'] = []
      let at = 0
      for (const [i, { word, half }] of part.entries()) {
        if (i > 0 && half !== part[i - 1]!.half) turns.push([at, half])
        at += word.length + 1
      }
      passages.push({ text: own.join(' '), from: part[0]!.half, to: part.at(-1)!.half, turns })
    }
    start = end
  }
  return passages
}
