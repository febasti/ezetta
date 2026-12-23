/**
 * The text of a page of a PDF, in the order the file has it: one column after the other, where
 * the lines from top to bottom would mix them. An open book scanned as one page is read as two.
 */
import type { PageText } from './cut'

/** A piece of text as the PDF has it: where it begins, how wide it is, and whether a line ends with it. */
export interface TextRun {
  text: string
  x: number
  width: number
  ends: boolean
}

/** Of the pieces of an open book, fewer than this share lie across its middle; of a slide, more. */
const ACROSS = 0.05

const joined = (runs: readonly TextRun[]): string =>
  runs.map(({ text, ends }) => (ends ? `${text}\n` : text)).join('')

export function pageText(
  runs: readonly TextRun[],
  page: number,
  size: { width: number; height: number },
): PageText[] {
  const middle = size.width / 2
  const drawn = runs.filter(({ text }) => text.trim() !== '')
  const across = drawn.filter(({ x, width }) => x < middle && x + width > middle).length
  const isLeft = ({ x, width }: TextRun): boolean => x + width / 2 < middle
  if (
    size.width <= size.height ||
    across >= drawn.length * ACROSS ||
    drawn.every(isLeft) ||
    !drawn.some(isLeft)
  )
    return [{ half: 2 * page, text: joined(runs) }]
  return [
    { half: 2 * page, text: joined(runs.filter(isLeft)) },
    { half: 2 * page + 1, text: joined(runs.filter((run) => !isLeft(run))) },
  ]
}
