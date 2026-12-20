import { diffWords } from './diff'
import type { DiffPiece } from './diff'

/**
 * Two texts compared paragraph by paragraph, and word by word only inside a paragraph that is still
 * the same one. A paragraph that was written anew stands whole, the one of now and then the earlier
 * one: matched word by word, the two would be a mix of struck and marked words that reads as
 * neither. For a file that is no text of paragraphs (the project file, a bibliography) the parts
 * are its lines.
 */
export interface ComparedParagraph {
  pieces: DiffPiece[]
  /** Something in it is not the same in both texts. */
  changed: boolean
}

/** A pair of paragraphs that shares this much of its words is one paragraph that was changed. */
const SAME_PARAGRAPH = 0.6
/** Beyond this many pairs only equal paragraphs are matched. */
const MAX_PAIRS = 200_000

const split = (text: string, by: 'paragraph' | 'line'): string[] =>
  by === 'line'
    ? text.replace(/\n$/, '').split('\n')
    : text
        .split(/\n[^\S\n]*\n\s*/)
        .map((part) => part.trim())
        .filter((part) => part !== '')

const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []

/** How much of the words of the longer of two texts the other one has too, 0 to 1. */
function likeness(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  let shared = 0
  let [inA, inB] = [0, 0]
  for (const [word, count] of a) {
    inA += count
    shared += Math.min(count, b.get(word) ?? 0)
  }
  for (const count of b.values()) inB += count
  const most = Math.max(inA, inB)
  return most === 0 ? 0 : shared / most
}

const tally = (text: string): Map<string, number> => {
  const out = new Map<string, number>()
  for (const word of wordsOf(text)) out.set(word, (out.get(word) ?? 0) + 1)
  return out
}

/** `current` against `earlier`, as `diffWords`: what is `lost` is only in the current text. */
export function compareParagraphs(
  current: string,
  earlier: string,
  by: 'paragraph' | 'line' = 'paragraph',
): ComparedParagraph[] {
  const a = current === '' ? [] : split(current, by)
  const b = earlier === '' ? [] : split(earlier, by)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let [endA, endB] = [a.length, b.length]
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1
    endB -= 1
  }
  const same = (text: string): ComparedParagraph => ({
    pieces: [{ kind: 'same', text }],
    changed: false,
  })
  const whole = (kind: 'lost' | 'back', text: string): ComparedParagraph => ({
    pieces: text === '' ? [] : [{ kind, text }],
    changed: true,
  })

  const middleA = a.slice(start, endA)
  const middleB = b.slice(start, endB)
  const out = a.slice(0, start).map(same)
  const close = middleA.length * middleB.length <= MAX_PAIRS
  const [talliesA, talliesB] = close ? [middleA.map(tally), middleB.map(tally)] : [[], []]
  /** What matching a pair is worth: equal paragraphs most, two that are nothing alike nothing. */
  const worth = (i: number, j: number): number => {
    if (middleA[i] === middleB[j]) return 2
    if (!close) return 0
    const alike = likeness(talliesA[i]!, talliesB[j]!)
    return alike >= SAME_PARAGRAPH ? alike : 0
  }
  // The matching worth most, by dynamic programming over the ends of both texts.
  const width = middleB.length + 1
  const table = new Float64Array((middleA.length + 1) * width)
  const pair = new Float64Array(middleA.length * middleB.length)
  for (let i = middleA.length - 1; i >= 0; i -= 1)
    for (let j = middleB.length - 1; j >= 0; j -= 1) {
      const value = worth(i, j)
      pair[i * middleB.length + j] = value
      table[i * width + j] = Math.max(
        value > 0 ? table[(i + 1) * width + j + 1]! + value : 0,
        table[(i + 1) * width + j]!,
        table[i * width + j + 1]!,
      )
    }
  let [i, j] = [0, 0]
  while (i < middleA.length || j < middleB.length) {
    const value = i < middleA.length && j < middleB.length ? pair[i * middleB.length + j]! : 0
    if (value > 0 && table[i * width + j] === table[(i + 1) * width + j + 1]! + value) {
      out.push(
        middleA[i] === middleB[j]
          ? same(middleA[i]!)
          : { pieces: diffWords(middleA[i]!, middleB[j]!), changed: true },
      )
      i += 1
      j += 1
    } else if (
      j >= middleB.length ||
      (i < middleA.length && table[(i + 1) * width + j]! >= table[i * width + j + 1]!)
    ) {
      out.push(whole('lost', middleA[i]!))
      i += 1
    } else {
      out.push(whole('back', middleB[j]!))
      j += 1
    }
  }
  return [...out, ...a.slice(endA).map(same)]
}

/** A run of paragraphs that is shown, or one that did not change and is folded away. */
export interface ParagraphRun {
  from: number
  /** The first paragraph behind it. */
  to: number
  folded: boolean
}

/**
 * Which paragraphs to show: those that changed with one at each side to tell where they are, and
 * the first one (a sheet's heading). A run of at least two others is folded away.
 */
export function foldUnchanged(paragraphs: readonly ComparedParagraph[]): ParagraphRun[] {
  const near = (at: number): boolean =>
    at === 0 || [at - 1, at, at + 1].some((k) => paragraphs[k]?.changed === true)
  const runs: ParagraphRun[] = []
  for (let at = 0; at < paragraphs.length;) {
    const shown = near(at)
    let to = at + 1
    while (to < paragraphs.length && near(to) === shown) to += 1
    const folded = !shown && to - at >= 2
    const last = runs[runs.length - 1]
    if (last && !last.folded && !folded) last.to = to
    else runs.push({ from: at, to, folded })
    at = to
  }
  return runs
}

/** Where the changes begin: paragraphs that changed one after the other are one place. */
export const changedPlaces = (paragraphs: readonly ComparedParagraph[]): number[] =>
  paragraphs.flatMap((p, at) => (p.changed && !paragraphs[at - 1]?.changed ? [at] : []))
