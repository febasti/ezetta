import type { Tree } from '@lezer/common'
import { parseArgs, skipGroup } from './args'
import { parseTypst } from './parser'

/** The inside of a content block that stands in the arguments of a function. */
export interface Piece {
  from: number
  to: number
}

/** A function called where a value stands: `table(…)`, `table.header[…][…]`, `table.cell(…)[…]`. */
const CALL = /^[\p{L}_][\p{L}\p{N}_.-]*(?=[([])/u
const DEEPEST = 6

/**
 * The text that stands in the arguments of functions: a caption, the cells of a table, the source
 * of a quote. The syntax tree of a sheet does not read into arguments, so what looks at every
 * reference or mark of a sheet reads these pieces on their own: each is the inside of one content
 * block, by its place in `text`. A piece inside a piece (a cell of a table in a figure's caption)
 * comes as a piece of its own, and no place is in two of them at the top level of both.
 */
export function argumentContents(text: string, tree: Tree = parseTypst(text)): Piece[] {
  const pieces: Piece[] = []
  collect(text, tree, 0, 0, pieces)
  return pieces
}

function collect(text: string, tree: Tree, base: number, depth: number, pieces: Piece[]): void {
  tree.iterate({
    enter: (ref) => {
      if (ref.name !== 'Expression') return undefined
      const args = ref.node.getChild('Args')
      if (args)
        for (const arg of parseArgs(text, args.from, args.to - 1))
          inValue(text, arg.valueFrom, arg.valueTo, base, depth, pieces)
      return undefined
    },
  })
}

/** A content block is a piece, and is read for the pieces in it. */
function block(
  text: string,
  from: number,
  to: number,
  base: number,
  depth: number,
  pieces: Piece[],
): void {
  pieces.push({ from: base + from + 1, to: base + to - 1 })
  const inner = text.slice(from + 1, to - 1)
  if (depth < DEEPEST && inner.includes('('))
    collect(inner, parseTypst(inner), base + from + 1, depth + 1, pieces)
}

/** What a value holds: a content block, or a function called there with its arguments and blocks. */
function inValue(
  text: string,
  from: number,
  to: number,
  base: number,
  depth: number,
  pieces: Piece[],
): void {
  if (depth >= DEEPEST) return
  if (text[from] === '[') {
    if (text[to - 1] === ']' && skipGroup(text, from, to) === to)
      block(text, from, to, base, depth, pieces)
    return
  }
  const call = CALL.exec(text.slice(from, to))
  if (!call) return
  let at = from + call[0].length
  if (text[at] === '(') {
    const end = skipGroup(text, at, to)
    if (end < 0) return
    for (const arg of parseArgs(text, at, end - 1))
      inValue(text, arg.valueFrom, arg.valueTo, base, depth + 1, pieces)
    at = end
  }
  while (text[at] === '[') {
    const end = skipGroup(text, at, to)
    if (end < 0) return
    block(text, at, end, base, depth, pieces)
    at = end
  }
}
