/**
 * What the index keeps of a PDF: its passages with their places, what is printed on its pages (so
 * that the printed page of a passage can be told as that of a mark), and a vector for each passage.
 */
import type { PageSurvey, PrintedNumber, WidePage } from '../zotero/numbers'
import type { Passage } from './cut'

/** How many numbers a vector of the model has. */
export const DIMENSIONS = 384

export interface IndexedText {
  passages: Passage[]
  survey: PageSurvey
  /** The names the PDF itself has for its pages; null when it has none. */
  labels: string[] | null
}

const FORMAT = 1

export const writeIndexed = ({ passages, survey, labels }: IndexedText): string =>
  JSON.stringify({
    format: FORMAT,
    passages: passages.map(({ text, from, to }) => [from, to, text]),
    printed: [survey.total, [...survey.numbers], [...survey.wide]],
    labels,
  })

/** Reads it back; null when it is none of this version's. */
export function readIndexed(text: string): IndexedText | null {
  try {
    const data = JSON.parse(text) as {
      format: number
      passages: [from: number, to: number, text: string][]
      printed: [total: number, numbers: [number, PrintedNumber[]][], wide: [number, WidePage][]]
      labels: string[] | null
    }
    if (data.format !== FORMAT) return null
    const [total, numbers, wide] = data.printed
    return {
      passages: data.passages.map(([from, to, words]) => ({ from, to, text: words })),
      survey: { total, numbers: new Map(numbers), wide: new Map(wide) },
      labels: data.labels,
    }
  } catch {
    return null
  }
}

/**
 * Vectors with one byte for a number in place of four. Each is spread over the whole byte by its
 * own largest number: only its direction counts, so that need not be kept.
 */
export function toBytes(vectors: Float32Array): Int8Array {
  const bytes = new Int8Array(vectors.length)
  for (let start = 0; start < vectors.length; start += DIMENSIONS) {
    let largest = 0
    for (let i = start; i < start + DIMENSIONS; i += 1)
      largest = Math.max(largest, Math.abs(vectors[i]!))
    if (largest === 0) continue
    for (let i = start; i < start + DIMENSIONS; i += 1)
      bytes[i] = Math.round((vectors[i]! / largest) * 127)
  }
  return bytes
}

/** How alike two vectors are: 1 when they point the same way. */
export function likeness(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!
    aa += a[i]! ** 2
    bb += b[i]! ** 2
  }
  return aa === 0 || bb === 0 ? 0 : dot / Math.sqrt(aa * bb)
}
