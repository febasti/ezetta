import { asTyped, composeSupplement, gapTexts, worksFromGaps } from './compose'
import { kindOfWord, kindWord, leadingKind, typedPlace } from './locator'
import type { LocatorKind } from './locator'

/**
 * The line a citation is composed in: words, and the works among them, all of it text.
 *
 *   vgl. ⟦Kant 1998⟧S. 7⟨⟩ dort mehr; anders ⟦Arendt 1960⟧⟨⟩
 *
 * A work is one sign (a character no writer types, a different one for every work) and is ended by
 * another. What stands between the two is its place, whatever it is: the place ends where the
 * writer leaves it, not where it stops looking like one. Everything else is words: those between two works are the words before the second, with
 * a semicolon among them those before it are the words after the first, and behind the last work
 * they are its words after (`worksFromGaps`).
 *
 * Nothing in the line is a work because of what it says: words become one only when the writer
 * takes a work for them.
 */

const FIRST = 0xe000
const SIGNS = 0x18ff
const END = '\uf8ff'

/** The sign of the nth work of a line. */
export const workSign = (n: number): string => String.fromCharCode(FIRST + (n % SIGNS))
export const isWorkSign = (char: string | undefined): boolean =>
  char !== undefined && char >= '\ue000' && char < END

/** True for the sign a work ends with. */
export const isWorkEnd = (char: string | undefined): boolean => char === END

/** Typed or pasted text as it may stand in the line: on one line, and without the line's signs. */
export const plainText = (text: string): string =>
  text.replace(/[\ue000-\uf8ff]/g, '').replace(/\s+/g, ' ')

/** A work in the line, with where it starts and ends and what its place says. */
export interface LineWork {
  sign: string
  from: number
  to: number
  /** The place as it is written, with the word of its kind: "S. 7". */
  place: string
  /** The kind its word names; null for a bare number, for words, and without a place. */
  kind: LocatorKind | null
  /** Where the place goes on behind that word: what the writer types. */
  number: number
}

/** `plain` tells the works whose place has no kind: passages, cited by a short form. */
export function worksIn(line: string, plain: (sign: string) => boolean = () => false): LineWork[] {
  const out: LineWork[] = []
  for (let from = 0; from < line.length; from += 1) {
    const sign = line[from]!
    if (!isWorkSign(sign)) continue
    const end = line.indexOf(END, from)
    if (end < 0) break
    const place = line.slice(from + 1, end)
    const lead = plain(sign) ? null : leadingKind(place)
    const behind = lead ? place.slice(lead.length) : place
    out.push({
      sign,
      from,
      to: end + 1,
      place,
      kind: lead?.kind ?? null,
      number: from + 1 + place.length - behind.trimStart().length,
    })
    from = end
  }
  return out
}

/** True for a line in which every work has its end, and nothing else has one. */
export function isLine(line: string): boolean {
  let open = false
  for (const char of line) {
    if (char === '\n') return false
    const sign = isWorkSign(char)
    if (!sign && char !== END) continue
    if (sign === open) return false
    open = sign
  }
  return !open
}

/** A work as the line writes it. */
export const workText = (sign: string, place = ''): string => `${sign}${place}${END}`

/** A work of a line with its words: what is read from the sheet, and what is written there. */
export interface LinePart {
  sign: string
  /** What the citation's brackets hold, or null. */
  supplement: string | null
  before: string
}

/** The place and the words after it, which the brackets hold together. */
interface Split {
  place: string
  after: string
}

/** The line for the works of a citation. `split` reads what their brackets hold. */
export function lineOf(
  parts: readonly LinePart[],
  split: (sign: string, supplement: string | null) => Split,
): string {
  const held = parts.map((part) => split(part.sign, part.supplement))
  const gaps = gapTexts(
    parts.map((part, i) => ({ before: part.before, after: asTyped(held[i]!.after) })),
  )
  return gaps
    .map((words, i) => {
      const part = parts[i]
      const lead = i > 0 && words !== '' ? ' ' : ''
      const tail = part && words !== '' ? ' ' : ''
      return lead + words + tail + (part ? workText(part.sign, asTyped(held[i]!.place)) : '')
    })
    .join('')
}

/** The works of a line with their words, as the sheet is to have them. */
export function partsOf(line: string, plain?: (sign: string) => boolean): LinePart[] {
  const works = worksIn(line, plain)
  const gaps = [...works, null].map((work, i) =>
    line.slice(i > 0 ? works[i - 1]!.to : 0, work ? work.from : line.length),
  )
  const words = worksFromGaps(gaps)
  return works.map((work, i) => {
    // A kind without its place is none, and what would go on is not there yet ("12–", "12,").
    const typed = line.slice(work.number, work.to - 1).trim() === '' ? '' : work.place
    const place = typed.replace(/[\s,;–-]+$/, '')
    return {
      sign: work.sign,
      supplement: composeSupplement(place, words[i]!.after),
      before: words[i]!.before,
    }
  })
}

/** An edit of the line, and where the caret goes. */
export interface LineEdit {
  from: number
  to: number
  insert: string
  caret: number
}

/**
 * The spaces of the line with nothing typed in them yet, where the caret can go: before the first
 * work, between two that stand side by side, and behind the last.
 */
export function gapsIn(line: string): { at: number; where: 'first' | 'between' | 'last' }[] {
  const works = worksIn(line)
  const out: { at: number; where: 'first' | 'between' | 'last' }[] = []
  works.forEach((work, i) => {
    if (line.slice(i > 0 ? works[i - 1]!.to : 0, work.from).trim() === '')
      out.push({ at: work.from, where: i > 0 ? 'between' : 'first' })
  })
  const last = works.at(-1)
  if (last && line.slice(last.to).trim() === '') out.push({ at: last.to, where: 'last' })
  return out
}

/**
 * The spaces that are only room: before everything, between two works with no word between them, and
 * behind the last. The line draws its own, so they are taken out as they come.
 */
export function idleSpaces(line: string): { from: number; to: number }[] {
  const works = worksIn(line)
  const out: { from: number; to: number }[] = []
  for (let i = 0; i <= works.length; i += 1) {
    const from = i > 0 ? works[i - 1]!.to : 0
    const to = works[i]?.from ?? line.length
    const words = line.slice(from, to)
    if (words !== '' && words.trim() === '') out.push({ from, to })
  }
  return out
}

/** Takes a work out with the words that are its own: those before it, and those after it. */
export function withoutWork(line: string, work: LineWork): LineEdit {
  const works = worksIn(line)
  const at = works.findIndex((other) => other.from === work.from)
  const next = works[at + 1]
  const start = works[at - 1]?.to ?? 0
  const semicolon = line.slice(start, work.from).lastIndexOf(';')
  // The words before a semicolon belong to the work before it, and need it as long as one follows.
  const from = semicolon < 0 ? start : start + semicolon + (next ? 1 : 0)
  const behind = next ? line.slice(work.to, next.from).indexOf(';') : -1
  const to = next ? work.to + behind + 1 : line.length
  return { from, to, insert: '', caret: from }
}

/** Puts a work in the place of the words that looked for it; the caret goes into its place. */
export const withWork = (
  found: { from: number; to: number },
  sign: string,
  place = '',
): LineEdit => ({
  from: found.from,
  to: found.to,
  insert: workText(sign, place),
  caret: found.from + 1 + place.length,
})

/** Words that stand before a work in many citations, in German and English: no names to look for. */
const LEADING = new Set(
  (
    'vgl. vergl. siehe s. auch anders dazu so etwa ebenso ebd. hierzu ähnlich bei nach zu zur zum und ' +
    'oder aber mit aus von im in am der die das den dem des ein eine z. b. zit. ders. dies. ' +
    'see cf. also e.g. i.e. but contrast compare for on and or of the by with similarly'
  ).split(' '),
)

/** What of the line looks for a work: where it stands, and the query. */
export interface Seek {
  from: number
  to: number
  query: string
}

/**
 * What is being looked for at the caret: the words right before it, whatever stands behind it.
 *
 * - After an `@` everything is the query, however many words.
 * - Otherwise it is the last words that find a work: in `vgl. kant` it is "kant". Words that may
 *   still become a common one ("sie" for "siehe") do not look for anything, unless somebody is
 *   called so (`named`); nor does what is too short to say much.
 *
 * `from` is set while a work is being replaced: where the typing began.
 */
export function seekAt(
  line: string,
  at: number,
  options: { finds: (query: string) => boolean; named: (word: string) => boolean; from?: number },
): Seek | null {
  const works = worksIn(line)
  const before = works.filter((work) => work.from < at).at(-1)
  if (options.from === undefined && before && at < before.to) return null
  const start = options.from ?? Math.max(before?.to ?? 0, line.lastIndexOf(';', at - 1) + 1)
  const run = line.slice(start, at)
  const sign = run.lastIndexOf('@')
  if (sign >= 0) return { from: start + sign, to: at, query: run.slice(sign + 1).trim() }
  // Right behind a work, a number or a kind's word is that work's place and looks for no other:
  // nearly every number is some work's year.
  if (options.from === undefined && before && typedPlace(run)) return null
  for (const word of run.matchAll(/\S+/g)) {
    const typed = word[0].toLowerCase()
    if (options.from === undefined && isCommon(typed) && !options.named(typed)) continue
    const query = run.slice(word.index).trim()
    if (query.length < (options.from === undefined ? 3 : 2)) continue
    if (options.finds(query)) return { from: start + word.index, to: at, query }
  }
  return null
}

/** True for a word that is a common one, or may still become one. */
const isCommon = (typed: string): boolean => [...LEADING].some((word) => word.startsWith(typed))

/**
 * A character typed in the place of a work, where it means more than itself; null where it is only
 * typed. A number alone is a page ("7" is "S. 7"), a kind's word before a number is written as the
 * language cites it ("kap" is "Kap."), and a hyphen between numbers is a dash.
 */
export function typedInPlace(
  line: string,
  work: LineWork,
  typed: string,
  range: { from: number; to: number },
  language: string,
): LineEdit | null {
  const before = line.slice(work.from + 1, range.from)
  const write = (from: number, insert: string): LineEdit => ({
    from,
    to: range.to,
    insert,
    caret: from + insert.length,
  })
  if (/^\d/.test(typed)) {
    if (before.trim() === '' && line.slice(range.to, work.to - 1).trim() === '')
      return write(work.from + 1, `${kindWord('page', language)} ${typed}`)
    // A kind's word and nothing else yet: the number is its place.
    const named = kindOfWord(before)
    const word = named ? kindWord(named, language) : ''
    if (named && before !== `${word} `) return write(work.from + 1, `${word} ${typed}`)
  }
  if (typed === '-' && /\d\s?$/.test(before)) return write(range.from, '–')
  return null
}

/** Gives a work's place another kind; the caret goes behind the place. */
export function withKind(work: LineWork, kind: LocatorKind, language: string): LineEdit {
  const insert = `${kindWord(kind, language)} `
  const rest = work.to - 1 - work.number
  return {
    from: work.from + 1,
    to: work.number,
    insert,
    caret: work.from + 1 + insert.length + rest,
  }
}
