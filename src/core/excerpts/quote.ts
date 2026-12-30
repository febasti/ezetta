import { insertMark, insertPicture } from '../zotero/insert'
import { parseTypst } from '../typst/parser'
import type { EditInput, EditResult } from '../typst/edit'
import type { QuoteMarks } from '../typst/quotes'
import type { ExcerptPassage, PassageRun } from './read'

/**
 * A passage on its way into the text: which of its words are quoted, how they are put in, and what
 * a copy of them says in another program.
 */

/** Stands for words that are left out between two others. */
const GAP = ' […] '

/** The words of a passage as they are shown, one after the other: a place in them is counted in this text. */
export const shownText = (runs: readonly PassageRun[]): string =>
  runs.map((run) => ('gap' in run ? GAP : run.text)).join('')

/** How long a run is in `shownText`. */
export const runLength = (run: PassageRun): number => ('gap' in run ? GAP : run.text).length

const WORDS = /[\p{L}\p{N}]/u

/**
 * The marked words of a passage. What stands between two marks is left out with "[…]", unless it is
 * only a space or a comma; a picture has the words that were typed off it, or none.
 */
export function litWords({ parts }: ExcerptPassage): string {
  let out = ''
  let between = ''
  for (const part of parts) {
    if (part.picture) continue
    if (!part.mark) {
      between += part.text
      continue
    }
    if (out !== '') out += WORDS.test(between) ? GAP : between
    out = WORDS.test(between)
      ? out.trimEnd().replace(/ \[…\]$/, GAP) + part.text.trimStart()
      : out + part.text
    between = ''
  }
  return out.trim()
}

const JOINED = /[\p{L}\p{N}\p{M}'’\-\u2010\u2011]/u

/** Whole words: a stretch of a text without the space at its ends, out to the ends of its words. */
export function wholeWords(
  text: string,
  from: number,
  to: number,
): { from: number; to: number } | null {
  let [start, end] = from < to ? [from, to] : [to, from]
  while (start < end && /\s/.test(text[start]!)) start += 1
  while (end > start && /\s/.test(text[end - 1]!)) end -= 1
  if (start === end) return null
  const inWord = (at: number): boolean =>
    at > 0 && at < text.length && JOINED.test(text[at - 1]!) && JOINED.test(text[at]!)
  while (inWord(start)) start -= 1
  while (inWord(end)) end += 1
  // The sign for what is left out is one word too.
  if (text.slice(start - 1, start + 1) === '[…') start -= 1
  if (text.slice(end - 1, end + 1) === '…]') end += 1
  return { from: start, to: end }
}

/** What is quoted: some words of a work and their place, or a picture out of it. */
export interface Quotation {
  words: string
  work: string
  place: string | null
  /** The file of a picture of the project, which goes in as a figure where there are no words. */
  picture: string | null
}

/** A copy of a quotation for another program: „Die Minute“ (Simmel 1903, S. 190). */
export function quotationText(
  { words }: Quotation,
  { cited, marks }: { cited: string; marks: QuoteMarks },
): string {
  if (words === '') return `(${cited})`
  const inside = words.replace(/\s+/g, ' ').trim()
  const count = inside.match(/[„“”«»"]/g)?.length ?? 0
  let nth = 0
  // A quotation in the quotation has the inner marks; a mark without its partner stays.
  const nested =
    count % 2 === 0
      ? inside.replace(/[„“”«»"]/g, () => ((nth += 1) % 2 ? marks.open[1] : marks.close[1]))
      : inside
  return `${marks.open[0]}${nested}${marks.close[0]} (${cited})`
}

/**
 * Pastes a quotation as if it had been put in from its passage, in place of what is selected. In a
 * note or a cell (`inline`) a picture leaves only its citation. Changes nothing where nothing can
 * be written.
 */
export function pasteQuotation(
  { doc, tree, from, to }: EditInput,
  { words, work, place, picture }: Quotation,
  inline: boolean,
): EditResult {
  const rest = from === to ? doc : doc.slice(0, from) + doc.slice(to)
  const input = { doc: rest, tree: from === to ? tree : parseTypst(rest), from, to: from }
  const figure =
    picture && words === '' && !inline
      ? insertPicture(input, { path: picture, comment: '', work, place })
      : null
  const result =
    figure?.edit ??
    insertMark(input, { words, work, place, kind: words === '' ? 'cite' : 'quote', inline })
  if (from === to || result.changes.length === 0) return result
  // Counted in the text without the selection: what stands behind it moves back.
  const changes = result.changes.map((change) =>
    change.from < from
      ? change
      : { ...change, from: change.from + (to - from), to: change.to + (to - from) },
  )
  const [first] = changes
  if (changes.length === 1 && first!.from === to && first!.to === to)
    return { ...result, changes: [{ ...first!, from }] }
  return {
    ...result,
    changes: [{ from, to, insert: '' }, ...changes].sort((a, b) => a.from - b.from),
  }
}
