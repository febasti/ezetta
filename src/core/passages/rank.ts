/**
 * Which works fit a paragraph, and where in them. A passage is as near as its vector is to the
 * paragraph's and to that of the paragraph's nearest sentence, and a little nearer when it shares
 * rare words with it. A work is as near as its best passages. Some works are near to everything (a
 * handbook, a book in many fields); what they are near to by chance is taken off.
 *
 * The weights come from trials with a real library: of the works cited in 92 paragraphs, 70 % are
 * among the first eight.
 */
import { DIMENSIONS } from './store'
import { rareWords } from './words'
import type { FileWords } from './words'

/** What a search needs of a PDF: its vectors, how long each is, and its words. */
export interface FileVectors {
  vectors: Int8Array
  norms: Float32Array
  words: FileWords
}

export function fileVectors(vectors: Int8Array, words: FileWords): FileVectors {
  const norms = new Float32Array(vectors.length / DIMENSIONS)
  for (let i = 0; i < norms.length; i += 1) {
    let sum = 0
    for (let n = i * DIMENSIONS; n < (i + 1) * DIMENSIONS; n += 1) sum += vectors[n]! ** 2
    // One of zeros has no direction, and is near to nothing.
    norms[i] = sum === 0 ? Infinity : Math.sqrt(sum)
  }
  return { vectors, norms, words }
}

/** How near each passage of a file is to a vector whose length is 1. */
function nearness({ vectors, norms }: FileVectors, to: ArrayLike<number>): Float32Array {
  const out = new Float32Array(norms.length)
  for (let i = 0, start = 0; i < out.length; i += 1, start += DIMENSIONS) {
    let sum = 0
    for (let n = 0; n < DIMENSIONS; n += 1) sum += vectors[start + n]! * to[n]!
    out[i] = sum / norms[i]!
  }
  return out
}

/** So many of a work's passages say how near it is. */
const BEST = 3
/** A work with fewer passages than that loses this for each. */
const MISSING = 0.01
const RARE_WORDS = 0.03
/** So many passages of the library, spread over all of it, say how near a work is to anything. */
const SAMPLE = 50
const BY_CHANCE = 0.5

/** A passage by its file, as a number in the list of files, and its number in that. */
export interface Place {
  file: number
  passage: number
}

/** The nearest passages of a work, the nearest first, and how near they are on average. */
function bestOf(
  files: readonly number[],
  scores: readonly Float32Array[],
): { places: (Place & { score: number })[]; score: number } {
  const best: (Place & { score: number })[] = []
  for (const file of files) {
    const own = scores[file]!
    for (let passage = 0; passage < own.length; passage += 1) {
      const score = own[passage]!
      if (best.length === BEST && score <= best[BEST - 1]!.score) continue
      best.push({ file, passage, score })
      best.sort((a, b) => b.score - a.score)
      if (best.length > BEST) best.pop()
    }
  }
  const sum = best.reduce((all, { score }) => all + score, 0)
  return {
    places: best,
    score: best.length === 0 ? -Infinity : sum / best.length - MISSING * (BEST - best.length),
  }
}

/** How near each work is to anything, for `rankWorks`: it changes only with the files. */
export function chanceOf(
  files: readonly FileVectors[],
  works: ReadonlyMap<string, readonly number[]>,
): Map<string, number> {
  const all: Place[] = []
  const total = files.reduce((sum, { norms }) => sum + norms.length, 0)
  const step = Math.max(1, total / SAMPLE)
  let before = 0
  for (const [file, { norms }] of files.entries()) {
    // The middle one of each stretch.
    for (let n = Math.ceil((before - step / 2) / step); ; n += 1) {
      const at = Math.floor(n * step + step / 2)
      if (at >= before + norms.length) break
      if (at >= before) all.push({ file, passage: at - before })
    }
    before += norms.length
  }
  const sums = new Map<string, { sum: number; count: number }>()
  for (const { file, passage } of all) {
    const { vectors, norms } = files[file]!
    const vector = Float32Array.from(
      vectors.subarray(passage * DIMENSIONS, (passage + 1) * DIMENSIONS),
      (n) => n / norms[passage]!,
    )
    const scores = files.map((one) => nearness(one, vector))
    for (const [work, own] of works) {
      // A passage is near to its own work, which is no chance.
      if (own.includes(file)) continue
      const { score } = bestOf(own, scores)
      if (score === -Infinity) continue
      const known = sums.get(work) ?? { sum: 0, count: 0 }
      sums.set(work, { sum: known.sum + score, count: known.count + 1 })
    }
  }
  return new Map([...sums].map(([work, { sum, count }]) => [work, sum / count]))
}

export interface Query {
  /** The vector of the paragraph, and those of its sentences, one behind the other. */
  paragraph: Float32Array
  sentences: Float32Array
  words: string
}

export interface RankedWork {
  work: string
  places: Place[]
}

/** The works that fit, the best first. `works`: the files of each, as numbers in `files`. */
export function rankWorks(
  files: readonly FileVectors[],
  works: ReadonlyMap<string, readonly number[]>,
  chance: ReadonlyMap<string, number>,
  { paragraph, sentences, words }: Query,
  most: number,
): RankedWork[] {
  const rare = rareWords(
    files.map((file) => file.words),
    words,
  )
  const parts: Float32Array[] = []
  for (let start = 0; start < sentences.length; start += DIMENSIONS)
    parts.push(sentences.subarray(start, start + DIMENSIONS))
  const scores = files.map((file, i) => {
    const whole = nearness(file, paragraph)
    const nearest = parts.length === 0 ? whole : new Float32Array(whole.length).fill(-1)
    for (const part of parts) {
      const own = nearness(file, part)
      for (let n = 0; n < own.length; n += 1) if (own[n]! > nearest[n]!) nearest[n] = own[n]!
    }
    return whole.map((score, n) => (2 * score + nearest[n]!) / 3 + RARE_WORDS * (rare[i]![n] ?? 0))
  })
  return [...works]
    .flatMap(([work, own]) => {
      const { places, score } = bestOf(own, scores)
      if (places.length === 0) return []
      return [{ work, places, score: score - BY_CHANCE * (chance.get(work) ?? 0) }]
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map(({ work, places }) => ({
      work,
      places: places.map(({ file, passage }) => ({ file, passage })),
    }))
}

/** The most words that are shown as what fits, and how much less near a further sentence may be. */
const SHOWN = 62
const FALL = 0.09
/** Two more sentences at the most. */
const SENTENCES = 3

/**
 * The sentences of a passage that are nearest to the paragraph: the nearest one, and those beside
 * it that are nearly as near, as the first and the last of them. A sentence that is cut off, a very
 * short one, and one a note has run into are chosen only when there is nothing better.
 */
export function nearestSentences(
  sentences: readonly string[],
  near: readonly number[],
): [first: number, last: number] {
  const words = sentences.map((text) => text.split(/\s+/).length)
  const scores = sentences.map((text, i) => {
    const edge = i === 0 || i === sentences.length - 1
    return (
      near[i]! -
      (words[i]! < 7 ? 0.08 : 0) -
      (edge && !/^["“„«(]?\p{Lu}/u.test(text) ? 0.05 : 0) -
      (/[\p{Ll},] \d{1,3} (?:\p{Lu}\p{Ll}+,|See |Vgl|Siehe|Cf)/u.test(text) ? 0.08 : 0)
    )
  })
  const best = Math.max(...scores)
  let first = scores.indexOf(best)
  let last = first
  let length = words[first]!
  while (last - first + 1 < SENTENCES) {
    const next = [first - 1, last + 1]
      .filter((i) => i in scores && length + words[i]! <= SHOWN && scores[i]! >= best - FALL)
      .sort((a, b) => scores[b]! - scores[a]!)[0]
    if (next === undefined) break
    length += words[next]!
    first = Math.min(first, next)
    last = Math.max(last, next)
  }
  return [first, last]
}
