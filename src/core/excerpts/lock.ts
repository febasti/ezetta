import type { TextChange } from '../typst/edit'
import { marksOf } from './read'
import type { Excerpt, ExcerptPassage } from './read'
import { addWithout } from './write'

/**
 * The words of a source are not the writer's to change by typing. Every change of an excerpt goes
 * through here, whatever made it (a key, a paste, a replacement, a correction of the checker): what
 * would touch a passage is left out of it, and the rest is done. Two things a writer does at a
 * chosen passage mean something else: typing writes a note under it, and deleting takes it out.
 */
export interface Guarded {
  changes: TextChange[]
  /** Where the caret stands afterwards, in the changed text; null leaves it to be mapped. */
  caret: number | null
}

/** The passage a range covers, and nothing else but the space around it. */
export const passageAt = (
  { passages }: Excerpt,
  doc: string,
  from: number,
  to: number,
): ExcerptPassage | null =>
  passages.find(
    (one) =>
      from <= one.from &&
      to >= one.to &&
      doc.slice(from, one.from).trim() === '' &&
      doc.slice(one.to, to).trim() === '',
  ) ?? null

/** The change that takes a passage out, with the empty line it leaves, and names its marks. */
export function takeOut(excerpt: Excerpt, doc: string, passage: ExcerptPassage): TextChange[] {
  let { from, to } = passage
  while (/\s/.test(doc[to] ?? '')) to += 1
  if (to >= doc.length) {
    while (/\s/.test(doc[from - 1] ?? '')) from -= 1
    to = Math.max(passage.to, doc.trimEnd().length)
  }
  const named = addWithout(excerpt, marksOf(passage))
  const gone = { from, to, insert: '' }
  return named ? [named, gone] : [gone]
}

/** Null when the changes touch nothing that is locked: they are done as they are. */
export function guard(
  excerpt: Excerpt,
  doc: string,
  changes: readonly TextChange[],
): Guarded | null {
  const { head, passages } = excerpt
  const locks = [...(head ? [head] : []), ...passages]
  /** The line breaks that keep a passage on lines of its own are not taken either. */
  const kept = locks.map(({ from, to }) => ({
    from: doc[from - 1] === '\n' ? from - 1 : from,
    to: doc[to] === '\n' ? to + 1 : to,
  }))
  const isFree = ({ from, to }: TextChange): boolean =>
    from === to
      ? !locks.some((lock) => lock.from <= from && from <= lock.to)
      : !kept.some((lock) => from < lock.to && to > lock.from)
  if (changes.every(isFree)) return null

  const out: TextChange[] = []
  let shift = 0
  let caret: number | null = null
  /** `at`: how much of the insertion stands before the caret. */
  const add = (change: TextChange, at = change.insert.length): void => {
    out.push(change)
    caret = change.from + shift + at
    shift += change.insert.length - (change.to - change.from)
  }
  /** Enter beside a passage is a new line to write on, like a letter typed there. */
  const written = (insert: string): string => (insert.trim() === '' ? '' : insert)
  const behind = (at: number, insert: string): void =>
    add({ from: at, to: at, insert: `\n\n${written(insert)}` })

  for (const change of changes) {
    const { from, to, insert } = change
    if (isFree(change)) {
      add(change)
      continue
    }
    if (from === to) {
      const lock = locks.find((one) => one.from <= from && from <= one.to)!
      if (from === lock.to || lock === head) behind(lock.to, insert)
      else if (from === lock.from)
        add({ from, to, insert: `${written(insert)}\n\n` }, written(insert).length)
      continue
    }
    const chosen = passageAt(excerpt, doc, from, to)
    if (chosen) {
      if (insert === '') for (const one of takeOut(excerpt, doc, chosen)) add(one)
      else behind(chosen.to, insert)
      continue
    }
    // Of a longer change what lies between the passages is done.
    let at = from
    let text = insert
    for (const lock of [...kept, { from: to, to }]) {
      if (lock.to < at || lock.from > to) continue
      const end = Math.min(lock.from, to)
      if (end > at) {
        add({ from: at, to: end, insert: text })
        text = ''
      }
      at = Math.max(at, lock.to)
    }
  }
  return { changes: out, caret }
}
