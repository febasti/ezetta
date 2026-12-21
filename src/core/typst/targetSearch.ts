import { fold, nearly } from '../bib/search'
import type { TargetKind } from './targets'

/**
 * Finding what a cross-reference points at. The targets are listed as the book has them: the sheets
 * in the order of the export, in each its targets as they stand in the text. A search goes by the
 * words of what the reference prints ("Abbildung 3"), of the heading or the caption, and of the
 * sheet, and takes a slip of the keys in a longer word.
 */

/** What a target is found by. */
export interface Findable {
  kind: TargetKind
  /** What the reference prints: "Abbildung 3", "Abschnitt 2.1", "Gleichung (4)". */
  text: string
  /** The heading's text or the caption. */
  title: string
  /** The name of the sheet it is in. */
  sheet: string
  /** Its label, for a search that writes one ("tbl-wer"). */
  label?: string | null
}

/** The targets in the order of the book: by the sheets' order (`paths`), then by place. */
export function inBookOrder<T extends { path: string; at: number }>(
  targets: readonly T[],
  paths: readonly string[],
): T[] {
  const rank = new Map(paths.map((path, index) => [path, index]))
  const sheet = (t: T): number => rank.get(t.path) ?? paths.length
  return targets
    .map((target, index) => ({ target, index }))
    .sort(
      (a, b) => sheet(a.target) - sheet(b.target) || a.target.at - b.target.at || a.index - b.index,
    )
    .map(({ target }) => target)
}

/**
 * Where the writer is among the targets in book order: the index of the first one after `at` in the
 * sheet `path` (the length of the list when none comes after).
 */
export function placeAmong<T extends { path: string; at: number }>(
  sorted: readonly T[],
  paths: readonly string[],
  path: string,
  at: number,
): number {
  const rank = new Map(paths.map((p, index) => [p, index]))
  const mine = rank.get(path) ?? paths.length
  const found = sorted.findIndex((t) => {
    const sheet = rank.get(t.path) ?? paths.length
    return sheet > mine || (sheet === mine && t.at >= at)
  })
  return found < 0 ? sorted.length : found
}

/** How far each target in book order is from the writer's place among them (`placeAmong`). */
export const distanceFrom =
  (here: number) =>
  (_target: unknown, index: number): number =>
    here < 0 ? index : Math.abs(index - here)

/** The targets nearest to the writer first: those right before and after the place in the book. */
export function nearestFirst<T>(sorted: readonly T[], here: number): T[] {
  const distance = distanceFrom(here)
  return sorted
    .map((target, index) => ({ target, near: distance(target, index) }))
    .sort((a, b) => a.near - b.near)
    .map(({ target }) => target)
}

/** The number of what a reference prints, without its parentheses: "3", "2.1", "4a", "4". */
const numberOf = (text: string): string => text.replace(/^\S+\s+/, '').replace(/[()]/g, '')

const wordsOf = (text: string): string[] =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/** How well a word fits words: 0 at the start of one, 1 inside one, 2 with a slip; -1 not at all. */
function fitIn(word: string, words: readonly string[]): number {
  if (words.some((w) => w.startsWith(word))) return 0
  if (words.some((w) => w.includes(word))) return 1
  return words.some((w) => nearly(word, w)) ? 2 : -1
}

/**
 * How well one typed word fits a target: 0 at the start of one of its words (or the whole number),
 * 1 inside a word (or the start of the number), 2 with a slip of the keys; a word of its sheet's
 * name only counts 3 more, since every target of the sheet has it. -1 not at all.
 */
export function fitWord(typed: string, target: Findable): number {
  const word = fold(typed)
  if (/^\(?\d/.test(word)) {
    const number = numberOf(target.text)
    const asked = word.replace(/[()]/g, '')
    return number === asked ? 0 : number.startsWith(asked) ? 1 : -1
  }
  // The kind as a label names it ("fig"), and a label itself.
  if (word === target.kind) return 0
  if (word.includes('-') && target.label && fold(target.label).startsWith(word)) return 0
  const own = fitIn(word, wordsOf(`${target.text} ${target.title}`))
  if (own >= 0) return own
  const sheet = fitIn(word, wordsOf(target.sheet))
  return sheet < 0 ? -1 : sheet + 3
}

/**
 * The targets a query finds among those of `kind` (or all), the best fits first and, among equal
 * ones, the nearest to the writer (`distance`). Without words it finds nothing.
 */
export function findTargets<T extends Findable>(
  targets: readonly T[],
  query: string,
  kind: TargetKind | 'all',
  distance: (target: T, index: number) => number = (_, index) => index,
): T[] {
  const words = query.split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return targets
    .flatMap((target, index) => {
      if (kind !== 'all' && target.kind !== kind) return []
      let score = 0
      for (const word of words) {
        const fit = fitWord(word, target)
        if (fit < 0) return []
        score += fit
      }
      return [{ target, score, near: distance(target, index) }]
    })
    .sort((a, b) => a.score - b.score || a.near - b.near)
    .map(({ target }) => target)
}
