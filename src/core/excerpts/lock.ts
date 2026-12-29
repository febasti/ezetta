import type { TextChange } from '../typst/edit'
import { HEADING_LINE, lockedParts, startOf } from './read'
import type { Excerpt, ExcerptPassage } from './read'

/**
 * The words of a source are not the writer's to change by typing. Every change of an excerpt goes
 * through here, whatever made it (a key, a paste, a replacement, a correction of the checker): what
 * would touch a passage is left out of it, and the rest is done. Two things a writer does at a
 * chosen passage mean something else: what is typed is its description, and deleting takes it out.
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

/** Takes a passage out: it stays where it is, with a sign behind it that says so. */
export const takeOut = ({ to }: ExcerptPassage): TextChange => ({
  from: to,
  to,
  insert: ' /*#out*/',
})

/** Brings a passage back that was taken out: it is there again as it was. */
export const bringBack = ({ out }: ExcerptPassage): TextChange[] =>
  out ? [{ ...out, insert: '' }] : []

/**
 * Where the caret goes when a passage is taken out: to what is written under it, or to the line
 * there is for that, or, at the end of the file, to the line above.
 */
function besideGone(excerpt: Excerpt, doc: string, passage: ExcerptPassage): number {
  const { to } = passage
  const next = lockedParts(excerpt).find((one) => one.from >= to)?.from ?? doc.length
  const note = /\S/.exec(doc.slice(to, next))
  if (note) return to + note.index
  return doc[to] === '\n' ? to + 1 : Math.max(0, startOf(passage) - 1)
}

/** Whether words written at a place would be a paragraph of their own: nothing touches them above. */
export function isApart(doc: string, at: number): boolean {
  const start = doc.lastIndexOf('\n', at - 1) + 1
  if (doc.slice(start, at).trim() !== '') return false
  if (start === 0) return true
  const above = doc.slice(doc.lastIndexOf('\n', start - 2) + 1, start - 1)
  return above.trim() === '' || HEADING_LINE.test(above)
}

/** Words written at a passage: they go into its description, or are one. `caret`: behind them. */
export function describe(
  doc: string,
  { from, note }: ExcerptPassage,
  words: string,
): { change: TextChange; caret: number } {
  if (note) {
    const space = /^[\s.,;:!?)\]]/.test(words) ? '' : ' '
    const insert = space + words
    return { change: { from: note.to, to: note.to, insert }, caret: insert.length }
  }
  const gap = isApart(doc, from) ? '' : '\n'
  return {
    change: { from, to: from, insert: `${gap}${words}\n` },
    caret: gap.length + words.length,
  }
}

/**
 * A passage out of a sheet, with its description and the empty lines that parted it from what
 * follows; its line is where the caret stands then.
 */
export function removal(doc: string, passage: ExcerptPassage): TextChange {
  const from = startOf(passage)
  const to = passage.to + /^(?:[ \t]*(?:\n|$))*/.exec(doc.slice(passage.to))![0].length
  if (to < doc.length) return { from, to, insert: '' }
  const end = doc.slice(0, from).trimEnd().length
  return { from: end, to, insert: end > 0 && doc.endsWith('\n') ? '\n' : '' }
}

/** Words typed on the free line between passages, which is no paragraph yet. */
function onFreeLine(
  excerpt: Excerpt,
  doc: string,
  { from, insert }: TextChange,
): TextChange | null {
  const start = doc.lastIndexOf('\n', from - 1) + 1
  const nl = doc.indexOf('\n', from)
  if (nl < 0 || insert.trim() === '' || doc.slice(start, nl).trim() !== '') return null
  const next = excerpt.passages.find((one) => one.from >= from)
  if (!next) return null
  // The line under the first ones of the file is for the whole work, and stays apart from what follows.
  if (next.note) return next.note.from === nl + 1 ? { from, to: from, insert: `${insert}\n` } : null
  const before = lockedParts(excerpt).findLast((one) => one.to <= from)
  if (!before || before === excerpt.head) return null
  return doc.slice(before.to, next.from).trim() === '' ? describe(doc, next, insert).change : null
}

/**
 * Null when the changes touch nothing that is locked: they are done as they are. `inSheet`: the
 * passages stand in a sheet of the writer's, from which one can be removed as a whole.
 */
export function guard(
  excerpt: Excerpt,
  doc: string,
  changes: readonly TextChange[],
  inSheet = false,
): Guarded | null {
  const { head } = excerpt
  const locks = lockedParts(excerpt)
  const notes = new Set([...excerpt.passages, ...excerpt.out].map((one) => one.note?.from))
  /**
   * The line breaks that keep a passage on lines of its own are not taken either, nor the empty
   * line that says to which of two passages a description belongs.
   */
  const kept = locks.map(({ from, to }) => ({
    from: doc[from - 1] === '\n' ? from - 1 : from,
    to: doc[to] !== '\n' ? to : doc[to + 1] === '\n' && notes.has(to + 2) ? to + 2 : to + 1,
  }))
  const covers = (change: TextChange, lock: { from: number; to: number }): boolean =>
    inSheet && change.from <= lock.from && lock.to <= change.to
  const line = !inSheet && changes.length === 1 ? changes[0]! : null
  const onLine = line && line.from === line.to ? onFreeLine(excerpt, doc, line) : null
  if (onLine) {
    const words = onLine.insert.replace(/\n$/, '')
    return { changes: [onLine], caret: onLine.from + words.length }
  }
  const isFree = (change: TextChange): boolean => {
    const { from, to } = change
    return from === to
      ? !locks.some((lock) => lock.from <= from && from <= lock.to)
      : !kept.some((lock, i) => from < lock.to && to > lock.from && !covers(change, locks[i]!))
  }
  const chosenBy = ({ from, to }: TextChange): ExcerptPassage | null =>
    from === to ? null : passageAt(excerpt, doc, from, to)
  if (changes.every((change) => isFree(change) && !chosenBy(change))) return null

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

  for (const change of changes) {
    const { from, to, insert } = change
    const chosen = chosenBy(change)
    if (chosen) {
      if (insert !== '') {
        if (insert.trim() === '') continue
        const { change: words, caret: at } = describe(doc, chosen, insert)
        add(words, at)
      } else if (inSheet) add(removal(doc, chosen))
      else {
        const beside = besideGone(excerpt, doc, chosen)
        const above = beside <= chosen.to ? shift : null
        add(takeOut(chosen))
        caret = beside + (above ?? shift)
      }
      continue
    }
    if (isFree(change)) {
      add(change)
      continue
    }
    if (from === to) {
      const lock = locks.find((one) => one.from <= from && from <= one.to)!
      if (from === lock.to || lock === head)
        add({ from: lock.to, to: lock.to, insert: `\n\n${written(insert)}` })
      else if (from === lock.from)
        add({ from, to, insert: `${written(insert)}\n\n` }, written(insert).length)
      continue
    }
    // Of a longer change what lies between the passages is done.
    let at = from
    let text = insert
    const inWay = kept.filter((_, i) => !covers(change, locks[i]!))
    for (const lock of [...inWay, { from: to, to }]) {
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
