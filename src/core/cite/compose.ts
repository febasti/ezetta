import { readSupplement, wordsAfter } from './locator'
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

/** Such words as they were typed: a bracket that had to be escaped is shown as the bracket it is. */
export function asTyped(written: string): string {
  const plain = written.replace(/\\([[\]])/g, '$1')
  return balanced(plain) ? written : plain
}

/** What the brackets hold, from the place as it is typed and the words after it; null for nothing. */
export function composeSupplement(place: string, after: string): string | null {
  const [p, a] = [closedWords(place.trim()), closedWords(after.trim())]
  // Without a place there is nothing for a comma to part the words from.
  if (p === '') return a.replace(/^[,;]\s*/, '') || null
  if (a === '') return p
  return /^[(,;]/.test(a) ? `${p}${a.startsWith('(') ? ' ' : ''}${a}` : `${p}, ${a}`
}
