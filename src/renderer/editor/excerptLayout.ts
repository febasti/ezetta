import type { Text } from '@codemirror/state'
import type { Excerpt } from '@core/excerpts/read'

/**
 * Where the lines of an excerpt go. A passage is a block of its own, and between two of them there
 * is one line to write a note on, however many empty lines the file has there: the others belong to
 * the block they touch, so they take no room and the caret does not stop on them.
 */
export interface Block {
  /** Which passage it is, or -1 for the head. */
  passage: number
  from: number
  to: number
  /** The whole lines it is drawn over: its own, and empty ones that touch it. */
  coverFrom: number
  coverTo: number
}

export interface ExcerptLayout {
  blocks: Block[]
  /** The lines without a note yet, by where they start; the first of all is for the whole work. */
  slots: { from: number; intro: boolean }[]
}

export function excerptLayout(doc: Text, excerpt: Excerpt, caret: number | null): ExcerptLayout {
  const { head, passages } = excerpt
  const blocks: Block[] = []
  const add = ({ from, to }: { from: number; to: number }, passage: number): void => {
    const [first, last] = [doc.lineAt(from), doc.lineAt(to)]
    // Something else on its lines, by hand: that stays to be seen, and this is no block.
    const alone =
      doc.sliceString(first.from, from).trim() === '' && doc.sliceString(to, last.to).trim() === ''
    if (alone) blocks.push({ passage, from, to, coverFrom: first.from, coverTo: last.to })
  }
  if (head) add(head, -1)
  passages.forEach((passage, i) => add(passage, i))

  const isEmpty = (n: number): boolean => doc.line(n).text.trim() === ''
  const caretLine = caret === null ? 0 : doc.lineAt(caret).number
  const slots: ExcerptLayout['slots'] = []
  blocks.forEach((block, i) => {
    const next = blocks[i + 1]
    /** The lines behind it, up to the next block or the end. */
    const first = doc.lineAt(block.to).number + 1
    const last = next ? doc.lineAt(next.from).number - 1 : doc.lines
    if (first > last) return
    let start = first
    while (start <= last && isEmpty(start)) start += 1
    if (start > last) {
      const slot = caretLine >= first && caretLine <= last ? caretLine : first
      slots.push({ from: doc.line(slot).from, intro: block.passage < 0 })
      if (slot > first) block.coverTo = doc.line(slot - 1).to
      if (next && slot < last) next.coverFrom = doc.line(slot + 1).from
      return
    }
    if (start > first) block.coverTo = doc.line(start - 1).to
    if (!next) return
    let end = last
    while (isEmpty(end)) end -= 1
    // One empty line stays as the gap under the note, and the one the caret is on.
    const covered = Math.max(end + 2, caretLine <= last ? caretLine + 1 : 0)
    if (covered <= last) next.coverFrom = doc.line(covered).from
  })
  return { blocks, slots }
}

/** Where the caret goes from a block: to the note under it or over it, or to the line for one. */
export function besideBlock(
  doc: Text,
  { blocks }: ExcerptLayout,
  block: Block,
  forward: boolean,
): number | null {
  if (forward) return block.coverTo < doc.length ? block.coverTo + 1 : null
  if (block.coverFrom === 0) return null
  const above = doc.lineAt(block.coverFrom - 1)
  const before = blocks[blocks.indexOf(block) - 1]
  if (before && above.from <= before.coverTo) return null
  // Over the gap under a note, to the end of its words.
  if (above.text.trim() === '' && above.number > 1) {
    const words = doc.line(above.number - 1)
    if (words.text.trim() !== '' && !(before && words.from <= before.coverTo)) return words.to
  }
  return above.to
}
