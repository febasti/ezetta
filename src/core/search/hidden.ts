/**
 * The parts of a sheet's text that are not its words: the names of functions and what they are
 * given that is no text (a picture's path, a link's address, a width), labels, the keys of
 * citations and references, bare addresses, and the marks the app writes itself. The editor hides
 * them or draws something in their place, so a writer who replaces a word everywhere does not mean
 * them: "figure" replaced in `#figure(` leaves raw source where a figure was.
 */
import type { Tree } from '@lezer/common'
import { readExcerpt } from '../excerpts/read'
import { argumentContents } from '../typst/argumentContents'
import { RESERVED } from '../typst/comments'
import { parseTypst } from '../typst/parser'
import type { TextMatch } from './search'

export interface Range {
  from: number
  to: number
}

/** Marks in `paint` what the tree of `text` (which starts at `base` in the sheet) hides. */
function hide(text: string, tree: Tree, base: number, paint: Uint8Array): void {
  const mark = (from: number, to: number): void => {
    paint.fill(1, base + from, base + to)
  }
  tree.iterate({
    enter: (ref) => {
      if (ref.name === 'Expression') {
        // All of the call but the insides of its content blocks, which are text again.
        let at = ref.from
        for (const content of ref.node.getChildren('Content')) {
          const marks = content.getChildren('ContentMark')
          if (marks.length !== 2) continue
          mark(at, marks[0]!.to)
          at = marks[1]!.from
        }
        mark(at, ref.to)
        return undefined
      }
      if (ref.name === 'Label' || ref.name === 'Url') mark(ref.from, ref.to)
      else if (ref.name === 'Ref') {
        // The key; the place in brackets behind it is words.
        const supplement = ref.node.getChild('Supplement')
        mark(ref.from, supplement ? supplement.from : ref.to)
      } else if (ref.name === 'BlockComment') {
        const body = text.slice(ref.from + 2, ref.to - 2)
        if (RESERVED.test(body.trim())) mark(ref.from, ref.to)
      }
      return undefined
    },
  })
}

/** Signs that shape the text and are not read: the marks of emphasis and of a highlight. */
const SIGNS = new Set(['EmphasisMark', 'StrongMark', 'HighlightMark'])

/**
 * A text as it is read, for a line of it in a list: without the names and arguments of functions,
 * labels, the signs of headings and emphasis, backticks and the backslash of an escape. The key of
 * a citation stays, since nothing else there says which work it is. `at` leads from a place in the
 * source to the same place in it, or to null for one that is not read.
 */
export function readText(text: string): { text: string; at: (pos: number) => number | null } {
  const quiet: Range[] = hiddenRanges(text).filter((r) => text[r.from] !== '@')
  const add = (from: number, to: number): void => {
    if (to > from) quiet.push({ from, to })
  }
  parseTypst(text).iterate({
    enter: (ref) => {
      if (SIGNS.has(ref.name)) add(ref.from, ref.to)
      else if (ref.name === 'HeadingMark' || ref.name === 'Label') {
        // A heading's sign with the spaces after it, a label with those before it.
        let { from, to } = ref
        if (ref.name === 'HeadingMark') while (text[to] === ' ' || text[to] === '\t') to += 1
        else while (text[from - 1] === ' ' || text[from - 1] === '\t') from -= 1
        add(from, to)
      } else if (ref.name === 'Escape') add(ref.from, ref.from + 1)
      else if (ref.name === 'Raw') {
        const run = /^`+/.exec(text.slice(ref.from, ref.to))?.[0].length ?? 0
        add(ref.from, ref.from + run)
        add(Math.max(ref.from + run, ref.to - run), ref.to)
      }
    },
  })
  quiet.sort((a, b) => a.from - b.from || b.to - a.to)
  const ranges: Range[] = []
  for (const range of quiet) {
    const last = ranges[ranges.length - 1]
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to)
    else ranges.push({ ...range })
  }
  // A note's words follow the sentence they are in, not its last word.
  const gap = (range: Range): string => (text.startsWith('#footnote', range.from) ? ' ' : '')
  let out = ''
  let from = 0
  for (const range of ranges) {
    out += text.slice(from, range.from) + gap(range)
    from = range.to
  }
  out += text.slice(from)
  return {
    text: out,
    at: (pos) => {
      let gone = 0
      for (const range of ranges) {
        if (range.from >= pos) break
        if (range.to > pos) return null
        gone += range.to - range.from - gap(range).length
      }
      return pos - gone
    },
  }
}

/** What of `text` is not its words, as ranges in the order of the text. */
export function hiddenRanges(text: string): Range[] {
  if (!/[#@<]|:\/\//.test(text)) return []
  const paint = new Uint8Array(text.length)
  const tree = parseTypst(text)
  hide(text, tree, 0, paint)
  // The text inside a function's arguments (a caption, a table's cell) is words again, and holds
  // calls, labels and keys of its own. A piece inside a piece comes after the one around it.
  const pieces = argumentContents(text, tree).sort((a, b) => a.from - b.from || b.to - a.to)
  for (const piece of pieces) {
    if (piece.to <= piece.from) continue
    paint.fill(0, piece.from, piece.to)
    const inner = text.slice(piece.from, piece.to)
    if (/[#@<]|:\/\//.test(inner)) hide(inner, parseTypst(inner), piece.from, paint)
  }
  // A passage that was taken out of an excerpt is nowhere to be seen.
  if (text.includes('/*#out*/'))
    for (const { from, to } of readExcerpt(tree, text).out) paint.fill(1, from, to)
  const out: Range[] = []
  for (let at = 0; at < paint.length; at += 1) {
    if (paint[at] !== 1) continue
    let end = at + 1
    while (end < paint.length && paint[end] === 1) end += 1
    out.push({ from: at, to: end })
    at = end
  }
  return out
}

/**
 * The matches that lie in words only, and how many reach into what is hidden. Both lists are in
 * the order of the text.
 */
export function inWords(
  text: string,
  matches: readonly TextMatch[],
): { kept: TextMatch[]; skipped: number } {
  const hidden = hiddenRanges(text)
  if (hidden.length === 0) return { kept: [...matches], skipped: 0 }
  const kept: TextMatch[] = []
  let skipped = 0
  let at = 0
  for (const match of matches) {
    while (at < hidden.length && hidden[at]!.to <= match.from) at += 1
    const range = hidden[at]
    if (range && range.from < match.to && match.from < range.to) skipped += 1
    else kept.push(match)
  }
  return { kept, skipped }
}
