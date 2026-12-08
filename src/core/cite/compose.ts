import { kindWord, LOCATOR_KINDS, readSupplement, wordsAfter } from './locator'
import type { LocatorKind } from './locator'
import { balanced } from '../typst/args'

/**
 * A citation as it is composed in one line, the way a footnote is written: words, a work, its
 * place, more words, the next work.
 *
 *   vgl. ⟦Kant 1998, S. 7⟧ dort mehr; anders ⟦Arendt 1960⟧
 *
 * A citation style gives every work three things of its own: words before it, the place, and words
 * after it. In the line, the place is written in the work's chip, and the words stand between the
 * chips. Words between two chips are the words before the second; with a semicolon among them, what
 * stands before it are the words after the first. Words behind the last chip are its words after.
 */

export interface ComposedWork {
  before: string
  after: string
}

/** The texts between the chips of a line, one more than there are works. */
export function gapTexts(works: readonly ComposedWork[]): string[] {
  if (works.length === 0) return ['']
  const gaps = [works[0]!.before]
  for (let i = 1; i < works.length; i += 1) {
    const after = works[i - 1]!.after
    const before = works[i]!.before
    gaps.push(after === '' ? before : before === '' ? `${after};` : `${after}; ${before}`)
  }
  gaps.push(works[works.length - 1]!.after)
  return gaps
}

/** The words of each work from the texts between the chips (`gapTexts`, the other way). */
export function worksFromGaps(gaps: readonly string[]): ComposedWork[] {
  const count = Math.max(gaps.length - 1, 0)
  const works: ComposedWork[] = Array.from({ length: count }, () => ({ before: '', after: '' }))
  const clean = (text: string): string => text.replace(/\s+/g, ' ').trim()
  gaps.forEach((text, index) => {
    if (index === 0) {
      if (works[0]) works[0].before = clean(text.replaceAll(';', ' '))
      return
    }
    if (index === count) {
      works[count - 1]!.after = clean(text)
      return
    }
    const cut = text.indexOf(';')
    if (cut < 0) works[index]!.before = clean(text)
    else {
      works[index - 1]!.after = clean(text.slice(0, cut))
      works[index]!.before = clean(text.slice(cut + 1).replaceAll(';', ' '))
    }
  })
  return works
}

/**
 * What of a typed text searches for a work, and what stays words before it.
 *
 * - After an `@`, everything is the search, however many words: `vgl. @kant kritik`.
 * - Without one, the search is the last words that find a work: in `vgl. kant` it is "kant", and
 *   "vgl." stays; in `weitere Belege bei` nothing finds a work, and all of it stays words.
 *
 * `finds` tells whether a search finds any work. Null when nothing searches.
 */
export function searchIn(
  text: string,
  finds: (query: string) => boolean,
): { query: string; lead: string } | null {
  const at = text.lastIndexOf('@')
  if (at >= 0) return { query: text.slice(at + 1).trim(), lead: text.slice(0, at) }
  // Only the words of this work: what stands before a semicolon belongs to the work before.
  const start = text.lastIndexOf(';') + 1
  const words = [...text.slice(start).matchAll(/\S+/g)]
  for (const word of words) {
    const from = start + word.index
    const query = text.slice(from).trim()
    if (finds(query)) return { query, lead: text.slice(0, from) }
  }
  return null
}

/**
 * The place of a citation as its chip shows it: with the word of its kind, as written ("S. 7").
 * Here and below, `whole` is for a passage (a work cited by a short form): all the brackets hold
 * is its place, as it is written, with no kind and no words after it.
 */
export function placeText(supplement: string | null, whole = false): string {
  if (whole) return (supplement ?? '').trim()
  const located = readSupplement(supplement ?? '')
  if (located.locator === null) return ''
  return located.word ? `${located.word} ${located.locator}` : located.locator
}

/**
 * The place of a citation in its parts, as the chip shows them: the kind, the kind's word as it is
 * written (empty for a bare number, which is a page), and the place itself. The place is empty
 * when the brackets name none.
 */
export function placeParts(
  supplement: string | null,
  whole = false,
): {
  kind: LocatorKind
  word: string
  place: string
} {
  if (whole) return { kind: 'page', word: '', place: (supplement ?? '').trim() }
  const located = readSupplement(supplement ?? '')
  const kind = LOCATOR_KINDS.find((k) => k === located.label) ?? 'page'
  return { kind, word: located.word ?? '', place: located.locator ?? '' }
}

/**
 * A place typed under a kind, as the brackets hold it: with the kind's word before it. A place
 * without a word (a bare number) gets the page's word when it is no number, so that it is still
 * read as a place and not as words after the work.
 */
export function placeUnder(word: string, place: string, language: string, whole = false): string {
  const text = place.trim()
  if (text === '' || whole) return text
  const lead =
    word !== '' || readSupplement(text).locator === text ? word : kindWord('page', language)
  return lead === '' ? text : `${lead} ${text}`
}

/** The words after the place, from what the brackets hold. */
export const afterText = (supplement: string | null, whole = false): string =>
  whole ? '' : wordsAfter(readSupplement(supplement ?? ''))

/**
 * Words as they can stand in a citation's brackets. A square bracket without its partner would end
 * the brackets early or never, so the citation could not be written and the words would be lost:
 * it is a character the writer typed, and is written as one.
 */
const closedWords = (words: string): string =>
  balanced(words) ? words : words.replace(/\\?[[\]]/g, (found) => `\\${found.slice(-1)}`)

/** What the brackets hold, from the place as it is typed and the words after it; null for nothing. */
export function composeSupplement(place: string, after: string): string | null {
  const [p, a] = [place.trim(), closedWords(after.trim())]
  if (p === '') return a === '' ? null : a
  if (a === '') return p
  return /^[(,;]/.test(a) ? `${p}${a.startsWith('(') ? ' ' : ''}${a}` : `${p}, ${a}`
}
