import { el } from './dom'

/** Where the words of a query stand in a text, as pairs of from and to. Single letters are not marked. */
export function rangesOf(text: string, query: string): number[] {
  const words = query
    .split(/\s+/)
    .filter((word) => word.length > 1)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (words.length === 0) return []
  return [...text.matchAll(new RegExp(words.join('|'), 'giu'))].flatMap((found) => [
    found.index,
    found.index + found[0].length,
  ])
}

/** A text with the words of the query marked in it. */
export function marked(text: string, query: string, className: string): HTMLElement {
  const out = el('span', className)
  const ranges = rangesOf(text, query)
  let at = 0
  for (let i = 0; i < ranges.length; i += 2) {
    const [from, to] = [ranges[i]!, ranges[i + 1]!]
    out.append(text.slice(at, from), el('mark', '', text.slice(from, to)))
    at = to
  }
  out.append(text.slice(at))
  return out
}
