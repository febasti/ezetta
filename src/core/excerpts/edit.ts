import { kindWord, readSupplement } from '../cite/locator'
import { citationSource } from '../typst/citations'
import type { TextChange } from '../typst/edit'
import { escapeMarkup } from '../typst/paste'
import { sentencesOf } from '../zotero/sentences'
import { marksOf, read, startOf } from './read'
import type { Excerpt, ExcerptPassage, PassagePart } from './read'
import { HAND, headSource, wordsSource } from './write'
import type { NewPart } from './write'

/**
 * What a passage's own tools do. They are the only ones that change the words of a source, and
 * each gives the change of the sheet, which leaves everything outside the passage as it is.
 */

const asWritten = (doc: string, part: PassagePart): NewPart => ({
  text: part.text,
  source: doc.slice(part.from, part.to),
  ...(part.around ? { around: true } : {}),
  ...(part.mark ? { mark: part.mark } : {}),
  ...(part.picture ? { picture: part.picture } : {}),
})

const written = (
  doc: string,
  { inner }: ExcerptPassage,
  parts: readonly NewPart[],
): TextChange[] => {
  const insert = wordsSource(parts)
  return insert === doc.slice(inner.from, inner.to) ? [] : [{ ...inner, insert }]
}

/* ---- a sentence more or less ---- */

export type Side = 'before' | 'after'

/** How far into a source its text is read up to a place, with the backslashes and lines it has there. */
function sourceAt(source: string, place: number): number {
  let low = 0
  let high = source.length
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (read(source.slice(0, middle)).length <= place) low = middle
    else high = middle - 1
  }
  return low
}

/**
 * The places the edge of what stands around can go to on one side: a sentence more, a sentence
 * less, or null. The sentences with a mark in them are never left out.
 */
function edges(
  passage: ExcerptPassage,
  side: Side,
): { region: PassagePart[]; start: number; more: number | null; less: number | null } {
  const { parts } = passage
  const first = parts.findIndex((part) => part.mark)
  const last = parts.findLastIndex((part) => part.mark)
  const starts: number[] = []
  let text = ''
  for (const part of parts) {
    starts.push(text.length)
    text += part.text
  }
  const sentences = sentencesOf(text)
  const length = (i: number): number => (starts[i + 1] ?? text.length) - starts[i]!
  if (side === 'before') {
    const region = parts.slice(0, first)
    const to = starts[first]!
    const around = region.findLastIndex((part) => part.around)
    let edge = around < 0 ? 0 : starts[around]! + length(around)
    if (text.slice(0, edge).trim() === '') edge = 0
    const shown = edge + /^\s*/.exec(text.slice(edge))![0].length
    const own = sentences.findLast((one) => one.from <= to)?.from ?? 0
    const more = sentences.findLast((one) => one.from < edge)?.from ?? (edge > 0 ? 0 : null)
    const less = sentences.find((one) => one.from > shown && one.from <= own)?.from ?? null
    return { region, start: 0, more, less }
  }
  const region = parts.slice(last + 1)
  const from = starts[last]! + length(last)
  const around = region.findIndex((part) => part.around)
  let edge = around < 0 ? text.length : starts[last + 1 + around]!
  if (text.slice(edge).trim() === '') edge = text.length
  const shown = text.slice(0, edge).trimEnd().length
  const own = sentences.find((one) => one.to >= from)?.to ?? text.length
  const more =
    sentences.find((one) => one.to > edge)?.to ?? (edge < text.length ? text.length : null)
  const less = sentences.findLast((one) => one.to < shown && one.to >= own)?.to ?? null
  return { region, start: from, more, less }
}

/** What can still be taken in at each side of a passage, and what can be left out again. */
export function sentenceSteps(
  passage: ExcerptPassage,
): Record<Side, { more: boolean; less: boolean }> {
  const step = (side: Side): { more: boolean; less: boolean } => {
    const { more, less } = edges(passage, side)
    return { more: more !== null, less: less !== null }
  }
  return { before: step('before'), after: step('after') }
}

/** Takes the next sentence at a side in, or leaves the outermost one out again. */
export function moveEdge(
  doc: string,
  passage: ExcerptPassage,
  side: Side,
  more: boolean,
): TextChange[] {
  const found = edges(passage, side)
  const to = more ? found.more : found.less
  if (to === null) return []
  const { region, start } = found
  // The place in the text becomes one in the source of these parts.
  let left = to - start
  let cut = 0
  let source = ''
  for (const part of region) {
    const own = doc.slice(part.from, part.to)
    if (left > 0) cut = source.length + sourceAt(own, Math.min(left, part.text.length))
    left -= part.text.length
    source += own
  }
  const piece = (words: string, around: boolean): NewPart => ({
    text: words,
    source: words,
    // Space alone is not left out.
    ...(around && words.trim() !== '' ? { around: true } : {}),
  })
  const pieces = [
    piece(source.slice(0, cut), side === 'before'),
    piece(source.slice(cut), side === 'after'),
  ]
  const { parts } = passage
  const kept = (some: readonly PassagePart[]): NewPart[] => some.map((part) => asWritten(doc, part))
  return written(
    doc,
    passage,
    side === 'before'
      ? [...pieces, ...kept(parts.slice(region.length))]
      : [...kept(parts.slice(0, parts.length - region.length)), ...pieces],
  )
}

/* ---- the wording ---- */

/** The parts of a passage that are shown when its wording is put right, with nothing left out between them. */
export function partsToCorrect(
  { parts }: ExcerptPassage,
  isShown: (part: PassagePart) => boolean,
): { from: number; to: number } {
  const words = (part: PassagePart): boolean => part.picture === null
  const from = parts.findIndex((part) => words(part) && isShown(part))
  const to = parts.findLastIndex((part) => words(part) && isShown(part))
  return { from, to: to + 1 }
}

/** Words as they are typed or pasted, on one line for each paragraph. */
export const tidy = (text: string): string =>
  text
    .replace(/\s*\n\s*\n\s*/g, '\n\n')
    .replace(/[^\S\n]*(?<!\n)\n(?!\n)[^\S\n]*/g, ' ')
    .replace(/[^\S\n]+/g, ' ')

/**
 * Puts the wording of a passage right: `texts` are the parts from `from` on as they shall be. A
 * mark that has lost its words goes over to the next one, or, when no other has any, to all there
 * is, so that no mark of Zotero is forgotten. Null when nothing would be left.
 */
export function correctWording(
  doc: string,
  passage: ExcerptPassage,
  from: number,
  texts: readonly string[],
): TextChange[] | null {
  const { parts } = passage
  const isNew = (part: PassagePart, i: number): boolean =>
    i >= from && i < from + texts.length && texts[i - from] !== part.text
  if (!parts.some(isNew)) return []
  const next = parts.map((part, i): NewPart => {
    const text = texts[i - from]!
    return isNew(part, i)
      ? {
          text,
          ...(part.around ? { around: true } : {}),
          ...(part.mark ? { mark: part.mark } : {}),
        }
      : asWritten(doc, part)
  })
  const isMarked = (part: NewPart): boolean =>
    part.mark !== undefined && (part.picture !== undefined || part.text.trim() !== '')
  const lost = next.flatMap((part) => (part.mark && !isMarked(part) ? [part.mark] : []))
  const own = lost.flatMap((mark) => mark.keys)
  const heir = next.findIndex(isMarked)
  const shown = next.filter((part) => part.text.trim() !== '' && !part.around)
  if (heir >= 0) {
    const { mark, ...rest } = next[heir]!
    next[heir] = {
      ...rest,
      mark: { color: mark!.color, keys: [...new Set([...mark!.keys, ...own])] },
    }
  } else {
    if (shown.length === 0) return null
    const at = next.indexOf(shown[0]!)
    const end = next.indexOf(shown.at(-1)!) + 1
    const text = next
      .slice(at, end)
      .map((part) => part.text)
      .join('')
    next.splice(at, end - at, { text: text.trim(), mark: { color: lost[0]!.color, keys: own } })
  }
  const changes = written(
    doc,
    passage,
    next.filter((part) => part.picture !== undefined || part.text !== ''),
  )
  // What the writer typed in by hand is theirs to put right without a word about it.
  const byHand = parts.every((part) => !part.mark || part.mark.color === HAND)
  if (!passage.corrected && !byHand)
    changes.push({ from: passage.to, to: passage.to, insert: ' /*#corrected*/' })
  return changes
}

/** The picture of a passage and what was typed off it: the words behind the picture, or none yet. */
export function typedOff(
  passage: ExcerptPassage,
): { picture: PassagePart; words: PassagePart | null } | null {
  const at = passage.parts.findIndex((part) => part.picture !== null)
  const picture = passage.parts[at]
  if (!picture) return null
  const words = passage.parts.slice(at + 1).find((part) => part.mark && !part.picture)
  return { picture, words: words ?? null }
}

/** Writes what is to be read on a picture behind it, marked as the picture is; '' takes it out again. */
export function typeOff(doc: string, passage: ExcerptPassage, text: string): TextChange[] {
  const found = typedOff(passage)
  if (!found?.picture.mark) return []
  const words = text.trim()
  const parts: NewPart[] = [asWritten(doc, found.picture)]
  if (words !== '') parts.push({ text: '\n\n' }, { text: words, mark: found.picture.mark })
  if (words === (found.words?.text ?? '')) return []
  return written(doc, passage, parts)
}

/* ---- the page ---- */

/** The page as it stands beside a passage: a page without its word, anything else as it is written. */
export const pageOf = (place: string): string => place.replace(/^(S|pp?)\.\s*/, '')

/** What the writer typed as the page, as a citation names it: "188", "190-191", "Kap. 3"; null without. */
export function placeFrom(typed: string, language: string): string | null {
  const text = typed.trim().replace(/\s+/g, ' ')
  if (text === '') return null
  const isPage = /^[\divxlc]+(?:\s*(?:-|–|—|ff?\.?|,\s*\d+)\s*[\divxlc]*)*$/i.test(text)
  if (!isPage) return escapeMarkup(text, false)
  return `${kindWord('page', language)} ${text.replace(/(\w)\s*[-—–]\s*(\w)/g, '$1–$2')}`
}

/** Writes another place into the citation of a passage. */
export function withPlace(passage: ExcerptPassage, place: string | null): TextChange[] {
  const { cite, work } = passage
  if (!cite || work === null || place === passage.place) return []
  return [{ ...cite, insert: citationSource({ key: work, supplement: place, following: ']' }) }]
}

/* ---- where a passage goes ---- */

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }

/** The first page a place names, as a number; the Roman ones of a preface come before all others. */
export function firstPage(place: string | null): number | null {
  const { label, locator } = readSupplement(place ?? '')
  if (label !== 'page' || locator === null) return null
  const number = /^\d+/.exec(locator)?.[0]
  if (number !== undefined) return Number(number)
  const letters = /^[ivxlcdm]+/i.exec(locator)?.[0].toLowerCase()
  if (letters === undefined) return null
  const values = [...letters].map((letter) => ROMAN[letter]!)
  const value = values.reduce((sum, one, i) => sum + (one < (values[i + 1] ?? 0) ? -one : one), 0)
  return value - 10_000
}

/** A passage that is to be put into an excerpt. */
export interface NewBlock {
  /** As it is written, with its description. */
  source: string
  /** Its marks in Zotero; none for one that was typed in. */
  keys: string[]
  place: string | null
}

/**
 * The passage a new one goes behind, by its number; -1 puts it before the first. Marks have an
 * order of their own (`order`: all marks of the work as they stand in its files), which is finer
 * than the pages and there also where no page is known; everything else goes by its page, behind
 * what is on the same one.
 */
export function placeAmong(
  { passages }: Pick<Excerpt, 'passages'>,
  { keys, place }: { keys: readonly string[]; place: string | null },
  order: readonly string[] = [],
): number {
  const at = order.findIndex((key) => keys.includes(key))
  if (at >= 0) {
    const places = passages.map((passage) => {
      const own = marksOf(passage)
      return order.findIndex((key) => own.includes(key))
    })
    let behind = -1
    let before = -1
    for (const [i, one] of places.entries()) {
      if (one < 0) continue
      if (one < at && (behind < 0 || one >= places[behind]!)) behind = i
      if (one > at && (before < 0 || one < places[before]!)) before = i
    }
    if (behind >= 0) return behind
    if (before >= 0) return before - 1
  }
  const page = firstPage(place)
  if (page === null) return passages.length - 1
  const next = passages.findIndex((passage) => (firstPage(passage.place) ?? -Infinity) > page)
  return next < 0 ? passages.length - 1 : next - 1
}

/**
 * Puts new passages into an excerpt, each at its place, and takes their marks off the list of
 * those that stand in none. `notes` are marks without a passage, whose words are among the new
 * ones as the writer's own. A passage keeps its description, and what stands under it.
 */
export function takeIn(
  doc: string,
  excerpt: Excerpt,
  blocks: readonly NewBlock[],
  order: readonly string[] = [],
  notes: readonly string[] = [],
): TextChange[] {
  const { head, passages, work, without } = excerpt
  const behind = new Map<number, string[]>()
  for (const block of blocks) {
    const at = placeAmong(excerpt, block, order)
    behind.set(at, [...(behind.get(at) ?? []), block.source])
  }
  const changes: TextChange[] = []
  const taken = new Set(blocks.flatMap((block) => block.keys))
  const left = [...new Set([...without.filter((key) => !taken.has(key)), ...notes])]
  if (head && work !== null && left.join() !== without.join())
    changes.push({ ...head, insert: headSource(work, left) })
  for (const [number, sources] of [...behind].sort(([a], [b]) => a - b)) {
    const next = passages[number + 1]
    if (next) {
      const at = startOf(next)
      // On a line of its own: under words it would take them for a description.
      const gap = at === 0 || /\n[ \t]*\n[ \t]*$/.test(doc.slice(0, at)) ? '' : '\n'
      changes.push({ from: at, to: at, insert: `${gap}${sources.join('\n\n')}\n\n` })
      continue
    }
    // Behind the last word there is, whatever empty lines the file ends with.
    const end = Math.max(doc.trimEnd().length, head?.to ?? 0, passages.at(-1)?.to ?? 0)
    changes.push({ from: end, to: doc.length, insert: `\n\n${sources.join('\n\n')}\n` })
  }
  return changes
}
