import type { SyntaxNode, SyntaxNodeRef, Tree } from '@lezer/common'
import { parseTypst } from './parser'
import { scanTables } from './tables'

/**
 * Footnotes. A note is stored inline, as `#footnote[…]`, at its marker. Their extents
 * come from the parser, never from regular expressions, so notes with nested brackets, code, and
 * citations are found correctly. Notes inside comments, raw text, or math are not notes at all (the
 * parser does not look inside those), and a note inside another note is part of the outer one. A
 * note in a cell of a table or in its caption is a note of the sheet like any other; the sheet's
 * syntax does not go into the arguments of a call, so those texts are parsed on their own.
 */

export interface Footnote {
  /** Extent of the whole `#footnote[…]`. */
  from: number
  to: number
  /** The note's text between the brackets. */
  contentFrom: number
  contentTo: number
  /** Level-1 headings before the note in this text. Used when numbering restarts per chapter. */
  chapters: number
}

export interface FootnoteScan {
  notes: Footnote[]
  /** Level-1 headings in the text. */
  chapters: number
}

function noteOf(node: SyntaxNode, doc: string): Omit<Footnote, 'chapters'> | null {
  const name = node.getChild('FuncName')
  if (!name || doc.slice(name.from, name.to) !== 'footnote') return null
  const marks = node.getChild('Content')?.getChildren('ContentMark') ?? []
  const open = marks[0]
  const close = marks.length > 1 ? marks[marks.length - 1] : undefined
  return open && close
    ? { from: node.from, to: node.to, contentFrom: open.to, contentTo: close.from }
    : null
}

/** All footnotes of a text in order, and how many level-1 headings it has. */
export function scanFootnotes(tree: Tree, doc: string): FootnoteScan {
  const notes: Footnote[] = []
  let chapters = 0
  /** Where the level-1 headings start, for the notes that are found afterwards. */
  const headings: number[] = []
  tree.iterate({
    enter: (ref) => {
      if (ref.name === 'Heading') {
        const mark = ref.node.getChild('HeadingMark')
        if (mark && mark.to - mark.from === 1) {
          chapters += 1
          headings.push(ref.from)
        }
      } else if (ref.name === 'Expression') {
        const note = noteOf(ref.node, doc)
        if (note) {
          notes.push({ ...note, chapters })
          return false // a note inside a note belongs to the outer one
        }
      }
      return undefined
    },
  })
  if (doc.includes('#footnote') && doc.includes('table(')) {
    const before = notes.length
    for (const table of scanTables(tree, doc)) {
      const pieces = table.rows.flat().filter((cell) => cell !== null)
      if (table.caption) pieces.push(table.caption)
      for (const piece of pieces) {
        if (!piece.text.includes('#footnote')) continue
        parseTypst(piece.text).iterate({
          enter: (ref) => {
            const note = ref.name === 'Expression' ? noteOf(ref.node, piece.text) : null
            if (!note) return undefined
            notes.push({
              from: piece.from + note.from,
              to: piece.from + note.to,
              contentFrom: piece.from + note.contentFrom,
              contentTo: piece.from + note.contentTo,
              chapters: headings.filter((at) => at < table.from).length,
            })
            return false
          },
        })
      }
    }
    if (notes.length > before) notes.sort((a, b) => a.from - b.from)
  }
  return { notes, chapters }
}

export const findFootnotes = (tree: Tree, doc: string): Footnote[] => scanFootnotes(tree, doc).notes

/** The note around the range, if any: the caret strictly inside it, or a selection within it. */
export function footnoteAt(notes: readonly Footnote[], from: number, to = from): Footnote | null {
  // A caret at either edge of a note is outside it; a selection may cover the note.
  return (
    notes.find((note) =>
      from === to ? note.from < from && from < note.to : note.from <= from && note.to >= to,
    ) ?? null
  )
}

const REMOVED = new Set([
  'Hash',
  'FuncName',
  'Args',
  'ContentMark',
  'EmphasisMark',
  'StrongMark',
  'HighlightMark',
  'LineComment',
  'BlockComment',
])

/**
 * The text of a range without markup: delimiters, function names and arguments, and comments
 * are left out, the words stay. For margin cards, the notes panel, and the titles of headings.
 *
 * `scope` is the tree of the whole text, or a node that holds the range (a heading, say). Given the
 * node, only its part of the tree is looked at; from the whole tree, finding the range means passing
 * the nodes of everything before it, which for each of many headings in a long sheet adds up.
 *
 * `leaveOut` are parts of the text that are left out as well (citations, where only words are wanted).
 */
export function plainText(
  scope: Tree | SyntaxNode,
  doc: string,
  from: number,
  to: number,
  leaveOut: readonly { from: number; to: number }[] = [],
): string {
  const removed: [number, number][] = []
  for (const part of leaveOut)
    if (part.from < to && part.to > from)
      removed.push([Math.max(part.from, from), Math.min(part.to, to)])
  const enter = (ref: SyntaxNodeRef): false | undefined => {
    if (REMOVED.has(ref.name)) {
      removed.push([Math.max(ref.from, from), Math.min(ref.to, to)])
      return false
    }
    // Raw text keeps its words and loses its backticks (and the language tag of a ```block).
    if (ref.name === 'Raw') {
      const run = /^`+/.exec(doc.slice(ref.from, ref.to))![0].length
      const tag =
        run >= 3 ? (/^[^\s`]*/.exec(doc.slice(ref.from + run, ref.to))?.[0].length ?? 0) : 0
      const opened = Math.min(ref.from + run + tag, ref.to)
      const closed = Math.max(ref.to - run, opened)
      if (opened > from) removed.push([Math.max(ref.from, from), Math.min(opened, to)])
      if (ref.to > closed && closed < to)
        removed.push([Math.max(closed, from), Math.min(ref.to, to)])
      return false
    }
    // Only a note that starts inside the range is a nested one; the outer note encloses it.
    if (ref.name === 'Expression' && ref.from >= from && noteOf(ref.node, doc)) {
      removed.push([Math.max(ref.from, from), Math.min(ref.to, to)])
      return false
    }
    return undefined
  }
  // Only what overlaps the range is entered, as `Tree.iterate` does with `from` and `to`.
  scope.cursor().iterate((ref) => (ref.from <= to && ref.to >= from ? enter(ref) : false))
  removed.sort((a, b) => a[0] - b[0])
  let out = ''
  let at = from
  for (const [start, end] of removed) {
    if (start > at) out += doc.slice(at, start)
    at = Math.max(at, end)
  }
  out += doc.slice(at, to)
  return out.replace(/\s+/g, ' ').trim()
}

// --- numbering ---------------------------------------------------------------------------------------

export type FootnoteRestart = 'continuous' | 'chapter'

/** What a sheet contributes to the numbering of the sheets after it. */
export interface FootnoteSummary {
  count: number
  /** Notes after the sheet's last level-1 heading, or null when the sheet has none. */
  afterLastChapter: number | null
}

export function summarizeFootnotes(scan: FootnoteScan): FootnoteSummary {
  return {
    count: scan.notes.length,
    afterLastChapter:
      scan.chapters > 0 ? scan.notes.filter((n) => n.chapters === scan.chapters).length : null,
  }
}

export interface FootnoteOffsets {
  /** Notes in all earlier sheets, for continuous numbering. */
  offset: number
  /** Notes since the last level-1 heading in earlier sheets, for numbering per chapter. */
  chapterOffset: number
}

/** The numbering state at the start of a sheet, from the summaries of the sheets before it. */
export function offsetsAfter(earlier: readonly FootnoteSummary[]): FootnoteOffsets {
  let offset = 0
  let chapterOffset = 0
  for (const sheet of earlier) {
    offset += sheet.count
    chapterOffset =
      sheet.afterLastChapter === null ? chapterOffset + sheet.count : sheet.afterLastChapter
  }
  return { offset, chapterOffset }
}

/** The number of every note of a sheet. Continuous numbering counts on from the earlier sheets.
 * Numbering per chapter restarts at each level-1 heading, and notes before the first heading carry
 * on from the earlier sheets' last chapter. */
export function numberFootnotes(
  notes: readonly Footnote[],
  restart: FootnoteRestart,
  offsets: FootnoteOffsets,
): number[] {
  if (restart === 'continuous') return notes.map((_, index) => offsets.offset + index + 1)
  const seen = new Map<number, number>()
  return notes.map((note) => {
    const before = seen.get(note.chapters) ?? 0
    seen.set(note.chapters, before + 1)
    return (note.chapters === 0 ? offsets.chapterOffset : 0) + before + 1
  })
}
