/**
 * The parts of a sheet's text that are not its words: the names of functions and what they are
 * given that is no text (a picture's path, a link's address, a width), labels, the keys of
 * citations and references, bare addresses, and the marks the app writes itself. The editor hides
 * them or draws something in their place, so a writer who replaces a word everywhere does not mean
 * them: "figure" replaced in `#figure(` leaves raw source where a figure was.
 */
import type { Tree } from '@lezer/common'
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
