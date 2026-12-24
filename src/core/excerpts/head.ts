import type { BibEntry } from '../bib/bibtex'
import { referenceParts } from '../bib/reference'
import type { Piece } from '../bib/reference'

/**
 * What stands over an excerpt: the title of its work, and under it the rest of the reference
 * ("Simmel, G. (1903). Jahrbuch der Gehe-Stiftung, 9, 185–206."), without the title said again.
 */
export function excerptHead(
  entry: BibEntry,
  language: string,
): { title: string; reference: Piece[] } {
  const { name, year, rest } = referenceParts(entry, language)
  const title = entry.title?.trim() ?? ''
  const who = year === '' ? name : `${name} (${year})`
  // A work that names no one is called by its title already.
  if (title === '' || name === title) return { title: title || who, reference: rest }
  const pieces = rest.map((piece) => ({ ...piece }))
  const first = pieces[0]
  if (first?.text.startsWith(title)) {
    first.text = first.text.slice(title.length)
    if (first.text === '') pieces.shift()
    const next = pieces[0]
    if (next) next.text = next.text.replace(/^[.?!]?\s*/, '')
  }
  const left = pieces.filter((piece) => piece.text !== '')
  const lead = `${who}${/\.$/.test(who) || left[0]?.text.startsWith('(') ? '' : '.'}`
  return { title, reference: [{ text: left.length > 0 ? `${lead} ` : lead }, ...left] }
}
