import { fold } from '../bib/search'
import type { BibEntry } from '../bib/bibtex'

/**
 * The menu that `@` opens in the text: which words of the line it looks for, which of its two
 * groups (works, cross-references) comes first, and how many rows a group has.
 */

/** The most words and characters after the `@` that still are one search. */
const MOST_WORDS = 5
const MOST_LENGTH = 48

/** The `@` last written before the caret, with the words after it, a space apart. */
const AT = /@((?:[\p{L}\p{N}_:.-]+(?: [\p{L}\p{N}_:.()-]+)* ?)?)$/u
/** What a reference's label begins with. */
const LABEL = /^(?:fig|tbl|eq|sec|lst)-/i

/** What is looked for: the words, and where in the line their `@` stands. */
export interface AtQuery {
  at: number
  query: string
}

/**
 * What the `@` menu looks for, from the text of the line up to the caret; null where no menu opens.
 *
 * - The search goes on over spaces ("@tab mittel"), as long as something is found.
 * - A whole key or label (`isWhole`) with a space or a point behind it is a citation or a reference
 *   somebody wrote by hand, and what follows is the sentence.
 * - An `@` right behind a letter or a digit is an address, one behind a backslash only a sign.
 */
export function atQuery(before: string, isWhole: (name: string) => boolean): AtQuery | null {
  const found = AT.exec(before)
  if (!found) return null
  const at = found.index
  if (/[\p{L}\p{N}\\]/u.test(before[at - 1] ?? '')) return null
  const typed = found[1]!
  const words = typed.split(' ')
  if (typed.length > MOST_LENGTH || words.length > MOST_WORDS) return null
  const name = words[0]!.replace(/[.:]+$/, '')
  if ((words.length > 1 || name !== words[0]) && (LABEL.test(name) || isWhole(name))) return null
  // The point of an abbreviation ("Abb. 3") is none of the words.
  const query = words.map((word) => word.replace(/[.:]+$/, '')).join(' ')
  return { at, query: query.trim() }
}

/**
 * True for words that ask for a cross-reference: a number, a label, or the beginning of what a
 * reference prints (`names`: "Abbildung", "Tabelle"), unless somebody in the library is called so.
 */
export function asksForTarget(
  query: string,
  names: readonly string[],
  entries: readonly BibEntry[],
): boolean {
  const first = fold(query).split(' ')[0]!
  if (/^\(?\d/.test(first) || LABEL.test(first)) return true
  if (first.length < 2) return false
  const kind = /^(?:fig|tbl|eq|sec|lst)$/.test(first)
  if (!kind && !names.some((name) => fold(name).startsWith(first))) return false
  return !entries.some((entry) =>
    [...entry.authors, ...entry.editors].some((person) => fold(person.family).startsWith(first)),
  )
}

/** The rows of a group: the first four, or all where only one more is left. */
export const GROUP_ROWS = 4
export const firstRows = <T>(all: readonly T[]): T[] =>
  all.slice(0, all.length === GROUP_ROWS + 1 ? GROUP_ROWS + 1 : GROUP_ROWS)
