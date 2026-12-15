import type { SyntaxNode, Tree } from '@lezer/common'
import { codeBlockOf } from './code'
import { insideOpaque } from './edit'
import type { EditInput, EditResult } from './edit'
import { isLayoutComment, layoutOf } from './figureLayout'

/**
 * Paragraphs as Typst reads them: an empty line ends a paragraph, a single line break is a space
 * inside it, and a backslash at the end of a line is a line break the reader sees. Enter writes a
 * new paragraph (an empty line), Shift+Enter a line break; Backspace at the start of a paragraph and
 * Delete at its end take the empty line between two paragraphs away in one press, so the two become
 * one, as in a word processor. In code, math, raw text and comments each key is left to the editor.
 */

const blankLine = (text: string): boolean => text.trim() === ''

interface Line {
  from: number
  to: number
  text: string
}

function lineAt(doc: string, pos: number): Line {
  const from = doc.lastIndexOf('\n', pos - 1) + 1
  const nl = doc.indexOf('\n', pos)
  const to = nl < 0 ? doc.length : nl
  return { from, to, text: doc.slice(from, to) }
}

/** The line before the one starting at `lineFrom`, or null at the top. */
const lineBefore = (doc: string, lineFrom: number): Line | null =>
  lineFrom === 0 ? null : lineAt(doc, lineFrom - 1)

/** The line after the one ending at `lineTo`, or null at the end. */
const lineAfter = (doc: string, lineTo: number): Line | null =>
  lineTo >= doc.length ? null : lineAt(doc, lineTo + 1)

const caretAt = (pos: number): Pick<EditResult, 'anchor' | 'head'> => ({ anchor: pos, head: pos })

/**
 * Enter: a new paragraph. In the middle or at the end of a paragraph the text after the caret moves
 * to a paragraph of its own, behind an empty line; at the start of a paragraph (after an empty line,
 * or at the top) one line break pushes it down, since the empty line is there already. Trailing
 * spaces before the caret go, so no paragraph ends in a space. A selection is replaced.
 */
export function newParagraph(input: EditInput): EditResult | null {
  const { doc, tree, from, to } = input
  if (insideOpaque(tree, from) || insideOpaque(tree, to)) return null
  const line = lineAt(doc, from)
  const before = doc.slice(line.from, from)
  if (blankLine(before)) {
    const above = lineBefore(doc, line.from)
    if (!above || blankLine(above.text))
      return { changes: [{ from, to, insert: '\n' }], ...caretAt(from + 1) }
  }
  let cut = from
  while (cut > line.from && (doc[cut - 1] === ' ' || doc[cut - 1] === '\t')) cut -= 1
  return { changes: [{ from: cut, to, insert: '\n\n' }], ...caretAt(cut + 2) }
}

/**
 * Shift+Enter: a line break inside the paragraph, Typst's backslash at the end of the line. In a
 * list item the next line is indented under the item's text, so it stays in the item; a heading
 * holds no line break, so there it is a new paragraph.
 */
export function lineBreak(input: EditInput): EditResult | null {
  const { doc, tree, from, to } = input
  if (insideOpaque(tree, from) || insideOpaque(tree, to)) return null
  const line = lineAt(doc, from)
  if (/^\s*=+ /.test(line.text)) return newParagraph(input)
  const item = /^\s*(?:[-+/]|\d+\.)\s+/.exec(line.text)
  const indent = item && from >= line.from + item[0].length ? ' '.repeat(item[0].length) : ''
  // A backslash needs a space or the end of the line after it, and reads best after a space too.
  const space = from > 0 && !/[ \t\n]/.test(doc[from - 1]!) ? ' ' : ''
  const insert = `${space}\\\n${indent}`
  return { changes: [{ from, to, insert }], ...caretAt(from + insert.length) }
}

/**
 * A line break asked for at the start of a paragraph that follows another behind one empty line (the
 * slash menu opens there): the empty line becomes a line break, so this paragraph goes on as the next
 * line of the one above. Everywhere else it is `lineBreak` at the caret. Null where neither applies
 * (code, math, raw text, comments).
 */
export function lineBreakHere(input: EditInput): EditResult | null {
  const { doc, tree, from, to } = input
  if (from === to && !insideOpaque(tree, from)) {
    const line = lineAt(doc, from)
    const gap = from === line.from ? lineBefore(doc, line.from) : null
    const above = gap && blankLine(gap.text) ? lineBefore(doc, gap.from) : null
    // A heading holds no line break, and a list item would need its indent: those stay apart.
    const plain = above && !blankLine(above.text) && !/^\s*(?:=+|[-+/]|\d+\.)\s/.test(above.text)
    if (gap && above && plain && joinable(tree, doc, above, line)) {
      // Behind a `//` comment the backslash would be one of its words: it goes in front of it.
      const comment = lineComment(tree, doc, above)
      let end = comment ? comment.from : above.to
      while (end > above.from && (doc[end - 1] === ' ' || doc[end - 1] === '\t')) end -= 1
      if (comment) {
        if (end === above.from) return lineBreak(input)
        const changes = [
          { from: end, to: end, insert: ' \\' },
          { from: above.to, to: gap.to, insert: '' },
        ]
        return { changes, ...caretAt(from + 2 - (gap.to - above.to)) }
      }
      const insert = ' \\\n'
      return { changes: [{ from: end, to: from, insert }], ...caretAt(end + insert.length) }
    }
  }
  return lineBreak(input)
}

/**
 * Backspace at the start of a paragraph that follows another behind one empty line: the empty line
 * and both line breaks go, so the caret stands at the end of the paragraph above, joined to this
 * one. Null everywhere else (a selection, inside a line, more than one empty line, a list item, where
 * the line above is not text), so the editor's own Backspace runs.
 */
export function joinBackward(input: EditInput): EditResult | null {
  const { doc, tree, from, to } = input
  if (from !== to || insideOpaque(tree, from)) return null
  const line = lineAt(doc, from)
  if (from !== line.from) return null
  const gap = lineBefore(doc, line.from)
  if (!gap || !blankLine(gap.text)) return null
  const above = lineBefore(doc, gap.from)
  if (!above || !joinable(tree, doc, above, line)) return null
  // Behind a `//` comment the text would be one of its words: one line break stays, which Typst
  // reads as a space, so the two are one paragraph and the comment still ends at its line.
  if (lineComment(tree, doc, above))
    return { changes: [{ from: above.to, to: gap.to, insert: '' }], ...caretAt(above.to + 1) }
  const label = headingLabel(tree, doc, above)
  if (label) return joinBeforeLabel(doc, label, line)
  return { changes: [{ from: above.to, to: from, insert: '' }], ...caretAt(above.to) }
}

/** Delete at the end of a paragraph that has another behind one empty line: the same join, forward. */
export function joinForward(input: EditInput): EditResult | null {
  const { doc, tree, from, to } = input
  if (from !== to || insideOpaque(tree, from)) return null
  const line = lineAt(doc, from)
  const label = headingLabel(tree, doc, line)
  // The end of a heading's words is in front of its label.
  if ((from !== line.to && from !== label?.from) || blankLine(line.text)) return null
  const gap = lineAfter(doc, line.to)
  if (!gap || !blankLine(gap.text)) return null
  const below = lineAfter(doc, gap.to)
  if (!below || !joinable(tree, doc, line, below)) return null
  if (lineComment(tree, doc, line))
    return { changes: [{ from: line.to, to: gap.to, insert: '' }], ...caretAt(from) }
  if (label) return joinBeforeLabel(doc, label, below)
  return { changes: [{ from, to: below.from, insert: '' }], ...caretAt(from) }
}

/**
 * The label that ends a heading's line, with the spaces before it: `= Titel <sec-…>`. A paragraph
 * that joins the heading goes in front of it: behind it the label would be the words' and no
 * longer the heading's, and every reference to the heading would point at nothing.
 */
function headingLabel(tree: Tree, doc: string, line: Line): { from: number; to: number } | null {
  if (!/^\s*=+ /.test(line.text)) return null
  const end = line.from + line.text.trimEnd().length
  const node = tree.resolveInner(end, -1)
  if (node.name !== 'Label' || node.to !== end || node.parent?.name !== 'Heading') return null
  let from = node.from
  while (from > line.from && (doc[from - 1] === ' ' || doc[from - 1] === '\t')) from -= 1
  return { from, to: line.to }
}

/**
 * The `//` comment that ends `line`, which runs to the end of the line: text joined behind it would
 * be one of its words and no longer print.
 */
function lineComment(tree: Tree, doc: string, line: Line): SyntaxNode | null {
  const end = line.from + line.text.replace(/\r$/, '').length
  for (let node: SyntaxNode | null = tree.resolveInner(end, -1); node; node = node.parent)
    if (node.name === 'LineComment') return node.to >= end ? node : null
  return null
}

/** Joins the line `lower` to a heading in front of the heading's label; the caret is between the two. */
function joinBeforeLabel(
  doc: string,
  label: { from: number; to: number },
  lower: Line,
): EditResult {
  const insert = lower.text + doc.slice(label.from, label.to)
  return { changes: [{ from: label.from, to: lower.to, insert }], ...caretAt(label.from) }
}

/**
 * Whether the paragraph ending on `upper` and the one starting on `lower` can become one: both are
 * text (or `lower` is still empty), not a list item (whose marker would run into the text), not a heading below (whose marks
 * would), and not a block (a figure, a table, a block quote, a formula), which stops being one in
 * the middle of a line.
 */
function joinable(tree: Tree, doc: string, upper: Line, lower: Line): boolean {
  if (blankLine(upper.text)) return false
  // An empty paragraph (just made with Enter) goes with the empty line before it.
  if (blankLine(lower.text)) return !endsBlock(tree, doc, upper)
  if (isListLine(upper.text) || isListLine(lower.text) || /^\s*=+ /.test(lower.text)) return false
  return !endsBlock(tree, doc, upper) && !startsBlock(tree, doc, lower)
}

/** Blocks that stand on lines of their own when they start a line. */
const BLOCKS = ['Expression', 'CodeLine', 'CodeBlock', 'Math']

/**
 * Whether `line` starts with a block: a call or a formula at the start of the line that fills it
 * (perhaps with a label behind it, and the comment that says where a figure stands) or goes on
 * over the next lines.
 */
function startsBlock(tree: Tree, doc: string, line: Line): boolean {
  const start = line.from + (line.text.length - line.text.trimStart().length)
  let node: SyntaxNode | null = tree.resolve(start, 1)
  while (node?.parent && node.parent.name !== 'Document') node = node.parent
  if (!node || node.from !== start) return false
  if (node.name === 'Raw') return isCodeBlock(doc, node)
  if (!BLOCKS.includes(node.name)) return false
  if (node.to >= line.to) return true
  const layout = layoutOf(doc, node.to).comment
  return /^\s*(<[^<>\s]+>\s*)?$/.test(doc.slice(layout ? layout.to : node.to, line.to))
}

/** Whether raw text is a code block: fenced, on lines of its own. */
const isCodeBlock = (doc: string, node: SyntaxNode): boolean =>
  codeBlockOf(
    node,
    (from, to) => doc.slice(from, to),
    lineAt(doc, node.from).from,
    lineAt(doc, node.to).to,
  ) !== null

/** A line of a list item or of a term list's item: its text after a marker, which a join would run into the paragraph. */
const isListLine = (text: string): boolean => /^\s*([-+/]|\d+\.)\s/.test(text)

/**
 * Typing on the empty line after a paragraph (the gap to the next one, or the last line of a sheet
 * that ends in a line break): what is typed would join the paragraph above, as Typst reads a single
 * line break, so it starts a paragraph of its own instead, behind the empty line and in front of an
 * empty line to the text below. `text` is what is about to be typed or pasted at `pos`; null
 * where this is not such a line.
 */
export function typeOnGap(input: EditInput, text: string): EditResult | null {
  const { doc, tree, from, to } = input
  if (from !== to || insideOpaque(tree, from)) return null
  const line = lineAt(doc, from)
  if (line.text !== '') return null
  const above = lineBefore(doc, line.from)
  // After a line break the reader sees (a backslash), the line belongs to the paragraph.
  if (!above || blankLine(above.text) || /(^|[^\\])\\\s*$/.test(above.text)) return null
  const below = lineAfter(doc, line.to)
  const after = below && !blankLine(below.text) ? '\n' : ''
  // After a block (a figure, a table, a block quote, a formula) a paragraph starts anyway, so no
  // empty line is needed above; towards text right below one is, or the two would be one paragraph.
  const before = endsBlock(tree, doc, above) ? '' : '\n'
  if (before === '' && after === '') return null
  const insert = `${before}${text}${after}`
  return { changes: [{ from, to, insert }], ...caretAt(from + before.length + text.length) }
}

/**
 * Whether `line` ends with a block that stands on lines of its own: a call (`#figure(…)`,
 * `#quote(block: true)[…]`, a table) or a formula that starts at the start of a line and closes on
 * this one, perhaps with its label behind it and the comment that says where a figure stands. Typst
 * starts a paragraph after such a block without an empty line, and the editor draws the line after
 * it in full.
 */
function endsBlock(tree: Tree, doc: string, line: Line): boolean {
  let end = line.to
  while (end > line.from && /\s/.test(doc[end - 1]!)) end -= 1
  let node: SyntaxNode | null = tree.resolve(end, -1)
  while (node?.parent && node.parent.name !== 'Document') node = node.parent
  if (!node || node.name === 'Document') return false
  if (node.name === 'BlockComment' && isLayoutComment(doc.slice(node.from, node.to)))
    node = node.prevSibling
  if (node?.name === 'Label') node = node.prevSibling
  if (node?.name === 'Raw' && node.to <= end) return isCodeBlock(doc, node)
  if (
    !node ||
    node.to > end ||
    !['Expression', 'CodeLine', 'CodeBlock', 'Math'].includes(node.name)
  )
    return false
  return doc.slice(doc.lastIndexOf('\n', node.from - 1) + 1, node.from).trim() === ''
}

/**
 * The empty line between two paragraphs that holds `pos`, as the ends the caret goes to instead:
 * `before` is the end of the paragraph above, `after` the start of the line below. The caret never
 * rests on such a line: nothing typed there would belong to it. Null for any other line, and for
 * the last line of a sheet (the place to go on writing at the end) and the line after a block.
 */
export function gapAt(
  input: Pick<EditInput, 'doc' | 'tree'>,
  pos: number,
): {
  before: number
  after: number
} | null {
  const { doc, tree } = input
  const line = lineAt(doc, pos)
  if (!blankLine(line.text) || insideOpaque(tree, pos)) return null
  const above = lineBefore(doc, line.from)
  const below = lineAfter(doc, line.to)
  if (!above || !below || blankLine(above.text)) return null
  if (/(^|[^\\])\\\s*$/.test(above.text) || endsBlock(tree, doc, above)) return null
  return { before: above.to, after: below.from }
}
