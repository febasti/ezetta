import type { Tree } from '@lezer/common'
import type { SheetPassage, SheetTarget } from '../project/tree'
import type { TextChange } from '../typst/edit'
import { parseTypst } from '../typst/parser'
import { escapeMarkup } from '../typst/paste'
import { scanTargets, TITLE_LIMIT } from '../typst/targets'
import { isApart, removal } from './lock'
import { litWords } from './quote'
import { HEADING_LINE, marksOf, mayHoldPassages, ownText, readPassages, startOf } from './read'
import type { Excerpt, ExcerptPassage } from './read'

/**
 * Passages in a sheet of the writer's own: a scrapsheet in which those of several works are
 * brought together under its headings, each with a description. There a passage can be moved and
 * removed; its words are the source's as in an excerpt (`lock.ts`).
 */

/* ---- what is printed ---- */

const GAP = ' […] '
const WORDS = /[\p{L}\p{N}]/u
const blank = (text: string): string => text.replace(/[^\n]/g, ' ')
const lines = (text: string): number => text.split('\n').length - 1

/** The marked words of a passage as they are written, and "[…]" for words between two of them. */
function markedSource(doc: string, { parts }: ExcerptPassage): string {
  let out = ''
  let between = ''
  for (const part of parts) {
    const source = doc.slice(part.from, part.to)
    if (!part.mark) between += source
    else {
      if (out !== '') out += WORDS.test(between) ? GAP : between
      out += source
      between = ''
    }
  }
  return out
}

/**
 * The text as it is printed and counted: a passage is a block quote of its marked words like any
 * other. Nothing else moves: what is left out is made up with spaces behind the quote, and the
 * text has the same length and the same lines.
 */
export function printedText(doc: string, { passages, out }: Excerpt): string {
  const all = [...passages, ...out].sort((a, b) => a.from - b.from)
  let text = ''
  let at = 0
  for (const passage of all) {
    const from = passage.out ? startOf(passage) : passage.from
    const whole = doc.slice(from, passage.to)
    text += doc.slice(at, from)
    at = passage.to
    if (passage.out) {
      text += blank(whole)
      continue
    }
    const words = markedSource(doc, passage)
    // Words that began within a line begin the quote now: a dash there makes no list of them.
    const start = /^\s*(?:[-+/=]|\d+\.)/.test(words) ? '#[]' : ''
    const quote = `${doc.slice(from, passage.inner.from)}${start}${words}]`
    const breaks = lines(whole) - lines(quote)
    const left = whole.length - quote.length - breaks
    text += left < 0 || breaks < 0 ? whole : quote + ' '.repeat(left) + '\n'.repeat(breaks)
  }
  return text + doc.slice(at)
}

/** A sheet as it counts in the document: exported, as it is printed, else the writer's words alone. */
export function textInDocument(doc: string, inExport = true): string {
  if (!mayHoldPassages(doc)) return doc
  const held = readPassages(parseTypst(doc), doc)
  return inExport ? printedText(doc, held) : ownText(doc, held)
}

/* ---- the same passage in several sheets ---- */

/**
 * What a passage is known by in any sheet: its marks in Zotero, or, typed in by hand, its work, its
 * place and its first words. Two are the same when they share one of these.
 */
export function namesOf(passage: ExcerptPassage): string[] {
  const keys = marksOf(passage)
  if (keys.length > 0) return keys
  const words = litWords(passage).replace(/\s+/g, ' ').slice(0, 60)
  return [`${passage.work ?? ''} ${passage.place ?? ''} ${words}`]
}

export const isSame = (names: readonly string[], others: readonly string[]): boolean =>
  names.some((name) => others.includes(name))

/* ---- the sections of a sheet ---- */

export interface Section {
  title: string
  level: number
  at: number
}

/**
 * The headings a passage can be sorted under. The one a sheet begins with is its title, when all
 * others stand below it: what stands under that is in no section.
 */
export function sectionsOf(headings: readonly Section[], startsWithOne: boolean): Section[] {
  const [first, ...rest] = headings
  return first && startsWithOne && rest.every((one) => one.level > first.level)
    ? rest
    : [...headings]
}

/** The same of a sheet as the project knows it. */
export function sectionsIn(targets: readonly SheetTarget[]): Section[] {
  const headings = targets
    .filter(([kind]) => kind === 'sec')
    .map(([, , level, title, at]) => ({ title, level, at }))
  return sectionsOf(headings, headings[0]?.at === 0)
}

const headingsOf = (tree: Tree, doc: string, titleLimit?: number): Section[] =>
  scanTargets(tree, doc, {}, titleLimit)
    .filter((one) => one.kind === 'sec')
    .map(({ title, level, at }) => ({ title, level, at }))

/** The passages a sheet holds, and the title of the section each stands in. */
export function passagesIn(tree: Tree, doc: string, { passages }: Excerpt): SheetPassage[] {
  const headings = headingsOf(tree, doc)
  const sections = sectionsOf(headings, headings[0]?.at === 0)
  return passages.map((passage) => ({
    names: namesOf(passage),
    section: sections.findLast((one) => one.at < passage.from)?.title ?? '',
    at: passage.from,
  }))
}

/* ---- moving ---- */

/** Where a passage can stand: before each paragraph, heading and passage, and at the end. */
export interface Place {
  at: number
  /** Over the title of the sheet nothing is put. */
  free: boolean
}

export function placesIn(tree: Tree, doc: string, { passages, out }: Excerpt): Place[] {
  const all = [...passages, ...out].sort((a, b) => a.from - b.from)
  const places: Place[] = []
  let starts = true
  let from = 0
  while (from < doc.length) {
    const passage = all.find((one) => startOf(one) === from + leading(doc, from))
    if (passage) {
      // One that was taken out is not to be seen: nothing is put before it.
      if (!passage.out) places.push({ at: from, free: true })
      from = lineEnd(doc, passage.to) + 1
      starts = true
      continue
    }
    const to = lineEnd(doc, from)
    const isHeading = HEADING_LINE.test(doc.slice(from, to))
    if (doc.slice(from, to).trim() === '') starts = !isInside(tree, from)
    else {
      if (starts || isHeading) places.push({ at: from, free: from > 0 || !isHeading })
      starts = isHeading
    }
    from = to + 1
  }
  return [...places, { at: doc.length, free: true }]
}

const leading = (doc: string, from: number): number =>
  /^[ \t]*/.exec(doc.slice(from, from + 80))![0].length
function lineEnd(doc: string, from: number): number {
  const at = doc.indexOf('\n', from)
  return at < 0 ? doc.length : at
}

/** Whether an empty line stands in something that goes over it, as a figure or code. */
function isInside(tree: Tree, at: number): boolean {
  let node = tree.resolveInner(at, 0)
  while (node.parent?.parent) node = node.parent
  return node.parent !== null && node.from < at && at < node.to
}

/** A change of a sheet, and where the passage begins that it was made for. */
export interface Placed {
  changes: TextChange[]
  at: number
}

/** A passage with its description as a paragraph of its own at a place of a text. */
function pieceAt(doc: string, at: number, piece: string): { change: TextChange; before: number } {
  if (doc.slice(at).trim() !== '') {
    const gap = isApart(doc, at) ? '' : '\n'
    return {
      change: { from: at, to: at, insert: `${gap}${piece}\n\n` },
      before: at + gap.length,
    }
  }
  const end = doc.slice(0, at).trimEnd().length
  const gap = end > 0 ? '\n\n' : ''
  return {
    change: { from: end, to: doc.length, insert: `${gap}${piece}\n` },
    before: end + gap.length,
  }
}

/** Puts a passage before another place of its sheet; null where it stands there already. */
export function moveTo(doc: string, passage: ExcerptPassage, at: number): Placed | null {
  const start = startOf(passage)
  const gone = removal(doc, passage)
  if (at >= Math.min(start, gone.from) && at <= Math.max(passage.to, gone.to)) return null
  const { change, before } = pieceAt(doc, at, doc.slice(start, passage.to))
  const shift = gone.from < change.from ? gone.insert.length - (gone.to - gone.from) : 0
  return {
    changes: [gone, change].sort((a, b) => a.from - b.from),
    at: before + shift + (passage.from - start),
  }
}

/** Moves a passage past the next thing over or under it. */
export function moveBy(
  tree: Tree,
  doc: string,
  excerpt: Excerpt,
  passage: ExcerptPassage,
  down: boolean,
): Placed | null {
  const places = placesIn(tree, doc, excerpt)
  const start = startOf(passage)
  const now = places.findIndex((one) => one.at + leading(doc, one.at) === start)
  const to = places[now + (down ? 2 : -1)]
  return now < 0 || !to?.free ? null : moveTo(doc, passage, to.at)
}

/**
 * Puts a text with passages in it in the place of a stretch of a sheet, with an empty line over and
 * under it. `at`: behind it.
 */
export function putBetween(
  doc: string,
  from: number,
  to: number,
  source: string,
): { changes: TextChange[]; at: number } {
  const before = doc.slice(0, from)
  const start = before.trimEnd().length
  const above = before.trim() === '' ? 0 : start
  const rest = doc.slice(to)
  const under = rest.trim() === '' ? doc.length : to + rest.length - rest.trimStart().length
  const piece = source.trim()
  const lead = above === 0 ? '' : '\n\n'
  const insert = `${lead}${piece}${under === doc.length ? '\n' : '\n\n'}`
  return { changes: [{ from: above, to: under, insert }], at: above + lead.length + piece.length }
}

/* ---- sorting in ---- */

/** Under which heading: one of the sheet, a new one, or none. */
export type SortSection = { title: string; at: number } | { heading: string } | null

/**
 * Puts a passage at the end of a section of a sheet. One the sheet holds already is moved there,
 * with the description it has in this sheet. Null when the source is not one passage alone.
 */
export function sortIn(
  doc: string,
  source: string,
  section: SortSection,
): { text: string; at: number } | null {
  const given = source.trim()
  const [passage, ...more] = readPassages(parseTypst(given), given).passages
  if (!passage || more.length > 0) return null
  if (startOf(passage) !== 0 || passage.to !== given.length || passage.work === null) return null

  let text = doc
  let piece = given
  const names = namesOf(passage)
  const there = readPassages(parseTypst(doc), doc).passages.find((one) =>
    isSame(namesOf(one), names),
  )
  if (there) {
    piece = doc.slice(startOf(there), there.to)
    const removed = removal(doc, there)
    text = doc.slice(0, removed.from) + removed.insert + doc.slice(removed.to)
  }
  const all = headingsOf(parseTypst(text), text)
  const sections = sectionsOf(all, all[0]?.at === 0)

  if (section && 'heading' in section) {
    const title = section.heading.replace(/\s+/g, ' ').trim()
    const level = sections[0]?.level ?? (all[0] ? all[0].level + 1 : 1)
    // The project knows a long title only by its beginning.
    const short = title.length > TITLE_LIMIT ? `${title.slice(0, TITLE_LIMIT - 1)}…` : title
    const known = sections.find((one) => one.title === short)
    if (known) return sortIn(doc, source, { title: short, at: known.at })
    piece = `${'='.repeat(Math.min(level, 6))} ${escapeMarkup(title, false)}\n\n${piece}`
  }
  let end = text.length
  if (!section) end = sections[0]?.at ?? text.length
  else if ('title' in section) {
    // The sheet may have been written in since it was looked at: the nearest one of this title.
    const near = (one: Section): number => Math.abs(one.at - section.at)
    const own = sections
      .filter((one) => one.title === section.title)
      .sort((a, b) => near(a) - near(b))[0]
    if (!own) return null
    end = all.find((one) => one.at > own.at)?.at ?? text.length
  }
  const { change } = pieceAt(text, end, piece)
  text = text.slice(0, change.from) + change.insert + text.slice(change.to)
  const at = readPassages(parseTypst(text), text).passages.find((one) =>
    isSame(namesOf(one), names),
  )
  return at ? { text, at: at.from } : null
}

/** All of a heading's words, which the project keeps only the beginning of. */
export const headingAt = (doc: string, at: number): string | null =>
  headingsOf(parseTypst(doc), doc, Infinity).find((one) => one.at === at)?.title ?? null
