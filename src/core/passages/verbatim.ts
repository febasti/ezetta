/**
 * Passages that hold words of a text as they stand in it: the source of a quotation, or another
 * work that quotes the same. Vectors know what a text is about and pass over this.
 */
import { fold, wordsAt } from '../zotero/words'
import type { FileWords } from './words'
import { placesOf, signOf, stems } from './words'

/** So many words in a row are no chance, or all of a shorter text. */
const IN_A_ROW = 7
const FEWEST = 4
/** So many of them say something: "on the other hand it is the" is in every book. */
const TELLING = 3

/**
 * How many telling words of a text, one behind the other in it, stand in each passage, in whatever
 * order. A passage that holds a quotation has a long row of them; most have two or three.
 */
export function rowsIn(files: readonly FileWords[], text: string): Uint16Array[] {
  const signs = stems(text).map(signOf)
  return files.map((file) => {
    const best = new Uint16Array(file.lengths.length)
    const row = new Uint16Array(best.length)
    const last = new Int32Array(best.length).fill(-2)
    for (const [i, sign] of signs.entries()) {
      const [start, end] = placesOf(file, sign)
      for (let n = start; n < end; n += 1) {
        const passage = file.passages[n]!
        row[passage] = last[passage] === i - 1 ? row[passage]! + 1 : 1
        last[passage] = i
        if (row[passage]! > best[passage]!) best[passage] = row[passage]!
      }
    }
    return best
  })
}

/** A row that short is not looked at in the texts. */
export const SHORTEST_ROW = 2

/**
 * The longest stretch of a passage that stands in the text word for word, or null when there is
 * none that says something.
 */
export function sameWords(
  text: string,
  passage: string,
): { from: number; to: number; words: number } | null {
  const wanted = wordsAt(text).map(({ word }) => fold(word))
  const where = new Map<string, number[]>()
  for (const [i, word] of wanted.entries()) {
    const known = where.get(word)
    if (known) known.push(i)
    else where.set(word, [i])
  }
  const own = wordsAt(passage)
  let before = new Map<number, number>()
  let length = 0
  let end = 0
  for (const [i, { word }] of own.entries()) {
    const here = new Map<number, number>()
    for (const at of where.get(fold(word)) ?? []) {
      const row = (before.get(at - 1) ?? 0) + 1
      here.set(at, row)
      if (row > length) {
        length = row
        end = i
      }
    }
    before = here
  }
  if (length < Math.max(FEWEST, Math.min(IN_A_ROW, wanted.length))) return null
  const from = own[end - length + 1]!.from
  const { to } = own[end]!
  const telling = new Set(stems(passage.slice(from, to))).size
  return telling < Math.min(TELLING, length - 2) ? null : { from, to, words: length }
}
