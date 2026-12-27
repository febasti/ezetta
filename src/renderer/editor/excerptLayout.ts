import type { Text } from '@codemirror/state'
import type { Excerpt } from '@core/excerpts/read'

/**
 * Where the lines of an excerpt go. A passage is a block of its own, and between two of them there
 * is one line to write a note on, however many empty lines the file has there: the others belong to
 * the block they touch, so they take no room and the caret does not stop on them. The lines of a
 * passage that was taken out count as empty ones, and are never the line for a note.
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
  /** The lines of taken-out passages that no block covers: they are not drawn. */
  hidden: { from: number; to: number }[]
}

export function excerptLayout(doc: Text, excerpt: Excerpt, caret: number | null): ExcerptLayout {
  const { head, passages } = excerpt
  const blocks: Block[] = []
  /** Something else on its lines, by hand: that stays to be seen, and this is no block. */
  const linesOf = ({ from, to }: { from: number; to: number }) => {
    const [first, last] = [doc.lineAt(from), doc.lineAt(to)]
    const alone =
      doc.sliceString(first.from, from).trim() === '' && doc.sliceString(to, last.to).trim() === ''
    return alone ? { first, last } : null
  }
  const add = ({ from, to }: { from: number; to: number }, passage: number): void => {
    const lines = linesOf({ from, to })
    if (!lines) return
    const { first, last } = lines
    blocks.push({ passage, from, to, coverFrom: first.from, coverTo: last.to })
  }
  if (head) add(head, -1)
  passages.forEach((passage, i) => add(passage, i))

  const gone = new Set<number>()
  for (const passage of excerpt.out) {
    const lines = linesOf(passage)
    if (lines) for (let n = lines.first.number; n <= lines.last.number; n += 1) gone.add(n)
  }
  const isEmpty = (n: number): boolean => gone.has(n) || doc.line(n).text.trim() === ''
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
      let slot = caretLine >= first && caretLine <= last && !gone.has(caretLine) ? caretLine : first
      while (slot <= last && gone.has(slot)) slot += 1
      if (slot > last) {
        block.coverTo = doc.line(last).to
        return
      }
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

  // Between two notes, or under the last one: with the empty lines behind it, of which one before
  // it is there already.
  const hidden: ExcerptLayout['hidden'] = []
  let done = 0
  for (const n of [...gone].sort((a, b) => a - b)) {
    const { from } = doc.line(n)
    if (n <= done || blocks.some((one) => one.coverFrom <= from && from <= one.coverTo)) continue
    const hasGap = n === 1 || doc.line(n - 1).text.trim() === ''
    const isGone = (line: number): boolean =>
      gone.has(line) || (hasGap && line !== caretLine && isEmpty(line))
    done = n
    while (done < doc.lines && isGone(done + 1)) done += 1
    hidden.push({ from, to: doc.line(done).to })
  }
  return { blocks, slots, hidden }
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
