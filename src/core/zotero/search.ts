import { fold } from './words'

/**
 * Looks for words as they are typed into the search. What parts them is not compared: a mark may
 * run over two paragraphs, and what is typed or pasted into the field has a space there.
 * Gives null for a search of nothing.
 */
export function wordSearch(query: string): {
  has(text: string): boolean
  /** Where the words stand; none when the folded text is not as long as the written one. */
  places(text: string): { from: number; to: number }[]
} | null {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return null
  const source = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
  return {
    has: (text) => new RegExp(source).test(fold(text)),
    places(text) {
      const folded = fold(text)
      if (folded.length !== text.length) return []
      return [...folded.matchAll(new RegExp(source, 'g'))].map((match) => ({
        from: match.index,
        to: match.index + match[0].length,
      }))
    },
  }
}

/** How much of a text is shown around the words that were found in it. */
const BEFORE = 40
const SHOWN = 130

/**
 * The piece of a text around the first of some places, with the places in it: for a picture, whose
 * words are to be read in the picture and only those that count are shown beside it.
 */
export function excerptOf(
  text: string,
  places: readonly { from: number; to: number }[],
): { text: string; places: { from: number; to: number }[] } {
  const first = places[0]
  if (!first) return { text: '', places: [] }
  const space = first.from <= BEFORE ? -1 : text.lastIndexOf(' ', first.from - BEFORE)
  const from = space + 1
  const end = Math.max(first.to, from + SHOWN)
  const next = end >= text.length ? -1 : text.indexOf(' ', end)
  const to = next < 0 ? text.length : next
  const lead = from > 0 ? '… ' : ''
  return {
    text: `${lead}${text.slice(from, to)}${to < text.length ? ' …' : ''}`,
    places: places
      .filter((place) => place.from >= from && place.to <= to)
      .map((place) => ({
        from: place.from - from + lead.length,
        to: place.to - from + lead.length,
      })),
  }
}
