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
