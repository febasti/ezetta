/**
 * The words that stand in the passages of a PDF, to find those that share a rare word with a
 * paragraph: a name, a place, a term. The vectors know what a text is about and pass over these.
 * Words are kept as numbers made of their letters, each with the passages it stands in.
 */
import { fold } from '../zotero/words'
import { copyOf } from './store'

/** Words that say nothing about a text, in German and English, folded. */
const COMMON = new Set(
  `der die das und ist nicht ein eine einer eines einem einen zu den von mit sich des auf fur im dem
als auch wird werden wurde wurden es an in so wie aber oder dass sie er wir ich man nur noch nach
bei aus um uber unter durch vor zur zum hat haben war waren sind sein seine seiner ihre ihrer ihren
ihrem diese dieser dieses diesem diesen kann konnen mehr sehr schon wenn dann doch also bis ohne
gegen zwischen sowie jedoch dabei damit wobei the of and to in is that a it as for was with be by
on are this which an or from at not but have has had were been their its they he she his her we our
you can will would there these those than then also into more such one may when who what all if so
no only other some any`.split(/\s+/),
)
const ENDING = /(?:ungen|ung|ischen|ische|isch|lichen|liche|ern|en|er|es|em|e|s|n|ing|ed|al)$/

/** The words of a text without their endings, so that "Pilgern" is "Pilger". */
export function stems(text: string): string[] {
  const words = fold(text).match(/\p{L}{3,}/gu) ?? []
  return words
    .filter((word) => !COMMON.has(word))
    .map((word) => (word.length > 5 ? word.replace(ENDING, '') : word))
}

/** A word as a number of 32 bits (FNV-1a). Two that share one are too few to matter. */
export function signOf(word: string): number {
  let sign = 0x811c9dc5
  for (let i = 0; i < word.length; i += 1)
    sign = Math.imul(sign ^ word.charCodeAt(i), 0x01000193) >>> 0
  return sign
}

/** A passage is named by two bytes. No PDF has this many. */
const MOST = 0xffff

/** The words of one PDF. `starts[i]` to `starts[i + 1]` are the places of the word `signs[i]`. */
export interface FileWords {
  signs: Uint32Array
  starts: Uint32Array
  /** The passages, and how often the word stands in each. */
  passages: Uint16Array
  times: Uint8Array
  /** How many words each passage has. */
  lengths: Uint16Array
}

export function packWords(texts: readonly string[]): Uint8Array {
  const places = new Map<number, number[]>()
  const lengths = new Uint16Array(Math.min(texts.length, MOST))
  let count = 0
  for (const [passage, text] of texts.slice(0, MOST).entries()) {
    const own = new Map<number, number>()
    const words = stems(text)
    for (const word of words) {
      const sign = signOf(word)
      own.set(sign, (own.get(sign) ?? 0) + 1)
    }
    lengths[passage] = Math.min(words.length, 0xffff)
    count += own.size
    for (const [sign, times] of own) {
      const known = places.get(sign)
      if (known) known.push(passage, times)
      else places.set(sign, [passage, times])
    }
  }
  const signs = Uint32Array.from(places.keys()).sort()
  const starts = new Uint32Array(signs.length + 1)
  const passages = new Uint16Array(count)
  const times = new Uint8Array(count)
  let at = 0
  for (const [i, sign] of signs.entries()) {
    const list = places.get(sign)!
    for (let n = 0; n < list.length; n += 2) {
      passages[at] = list[n]!
      times[at] = Math.min(255, list[n + 1]!)
      at += 1
    }
    starts[i + 1] = at
  }
  const head = Uint32Array.of(signs.length, count, lengths.length)
  const parts = [head, signs, starts, passages, lengths, times]
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let from = 0
  for (const part of parts) {
    out.set(new Uint8Array(part.buffer), from)
    from += part.byteLength
  }
  return out
}

/** Reads them back; null when the bytes do not add up. */
export function readWords(bytes: Uint8Array): FileWords | null {
  if (bytes.length < 12) return null
  const buffer = copyOf(bytes).buffer
  const [words, count, passages] = new Uint32Array(buffer, 0, 3) as unknown as [
    number,
    number,
    number,
  ]
  if (bytes.length !== 12 + 4 * words + 4 * (words + 1) + 2 * count + 2 * passages + count)
    return null
  const starts = 12 + 4 * words
  const places = starts + 4 * (words + 1)
  const lengths = places + 2 * count
  return {
    signs: new Uint32Array(buffer, 12, words),
    starts: new Uint32Array(buffer, starts, words + 1),
    passages: new Uint16Array(buffer, places, count),
    lengths: new Uint16Array(buffer, lengths, passages),
    times: new Uint8Array(buffer, lengths + 2 * passages, count),
  }
}

/** Where a word is among those of a file; -1 when it has not got it. */
function find(signs: Uint32Array, sign: number): number {
  let low = 0
  let high = signs.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (signs[middle]! < sign) low = middle + 1
    else if (signs[middle]! > sign) high = middle - 1
    else return middle
  }
  return -1
}

/** Where the places of a word are in a file's list, from the first to behind the last. */
export function placesOf({ signs, starts }: FileWords, sign: number): [start: number, end: number] {
  const at = find(signs, sign)
  return at < 0 ? [0, 0] : [starts[at]!, starts[at + 1]!]
}

/** A word that stands in more of the passages than this is not rare. */
const RARE = 0.01

/** So much a word that stands `often` in a passage says of it (BM25), before its own weight. */
const saturated = (often: number, length: number, average: number): number =>
  (often * 2.2) / (often + 1.2 * (0.25 + (0.75 * length) / average))
/** A word of few passages says more than one of many. */
const weightOf = (having: number, total: number): number =>
  Math.log(1 + (total - having + 0.5) / (having + 0.5))

/** The weight of all words a text shares with each passage. One list for each file. */
function sharedWords(files: readonly FileWords[], text: string, rare: number): Float32Array[] {
  const scores = files.map((file) => new Float32Array(file.lengths.length))
  let total = 0
  let sum = 0
  for (const { lengths } of files) {
    total += lengths.length
    for (const length of lengths) sum += length
  }
  const average = sum / Math.max(1, total)
  for (const sign of new Set(stems(text).map(signOf))) {
    const places = files.map((file) => placesOf(file, sign))
    const having = places.reduce((all, [start, end]) => all + end - start, 0)
    if (having === 0 || having > Math.max(1, rare * total)) continue
    const weight = weightOf(having, total)
    for (const [i, { passages, times, lengths }] of files.entries()) {
      const own = scores[i]!
      for (let n = places[i]![0]; n < places[i]![1]; n += 1) {
        const passage = passages[n]!
        own[passage]! += weight * saturated(times[n]!, lengths[passage]!, average)
      }
    }
  }
  return scores
}

/** The passages that share the most words with a text, the best first; none that shares nothing. */
export function byWords(
  files: readonly FileWords[],
  text: string,
  most: number,
): { file: number; passage: number }[] {
  const best: { file: number; passage: number; score: number }[] = []
  for (const [file, own] of sharedWords(files, text, 1).entries())
    for (let passage = 0; passage < own.length; passage += 1) {
      const score = own[passage]!
      if (score === 0 || (best.length === most && score <= best[most - 1]!.score)) continue
      best.push({ file, passage, score })
      best.sort((a, b) => b.score - a.score)
      if (best.length > most) best.pop()
    }
  return best.map(({ file, passage }) => ({ file, passage }))
}

/**
 * How much each passage shares of the rare words of a text, from 0 to 1 for the one that shares the
 * most (BM25). One list for each file, in the order of `files`.
 */
export function rareWords(files: readonly FileWords[], text: string): Float32Array[] {
  const scores = sharedWords(files, text, RARE)
  let best = 0
  for (const own of scores) for (const score of own) if (score > best) best = score
  if (best > 0) for (const own of scores) for (let i = 0; i < own.length; i += 1) own[i]! /= best
  return scores
}
