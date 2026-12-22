import { escapeMarkup } from './paste'
import type { SyntaxNode, Tree } from '@lezer/common'
import { balanced, typstString } from './args'
import { newGridSource } from './figureGrids'
import { figureSource, newFigureId } from './figures'
import { newId } from './ids'
import { formulaSource } from './math'
import { newTable, tableSource } from './tables'
import { findFootnotes, footnoteAt } from './footnotes'
import { DIVIDER_SOURCE } from './dividers'
import { parseTypst } from './parser'

/**
 * Editing commands for the supported elements. Pure functions: they take the text,
 * its syntax tree, and the selection, and return text changes plus the selection afterwards. The
 * editor applies them as one normal transaction, so undo and redo work. They write exactly the
 * syntax the parser reads and use the parser's nodes to find what is already there.
 */

export interface EditInput {
  doc: string
  tree: Tree
  from: number
  to: number
}

/** A change in coordinates of the original text. Changes in a result never overlap. */
export interface TextChange {
  from: number
  to: number
  insert: string
}

export interface EditResult {
  changes: TextChange[]
  /** The selection after the changes, in coordinates of the new text. */
  anchor: number
  head: number
}

export type InlineKind =
  'emphasis' | 'strong' | 'highlight' | 'subscript' | 'superscript' | 'smallcaps'

export type ParagraphStyle =
  | { kind: 'text' }
  | { kind: 'heading'; level: number }
  | { kind: 'bullet' }
  | { kind: 'numbered' }
  | { kind: 'term' }
  | { kind: 'quote' }
  | { kind: 'epigraph' }

/** The deepest heading level the editor offers. */
export const MAX_HEADING_LEVEL = 4

/**
 * What the heading button sets next: heading 1, 2, 3, 4, and then a plain paragraph again. A list
 * item or a quote starts at heading 1.
 */
export function nextHeadingStyle(current: ParagraphStyle): ParagraphStyle {
  if (current.kind !== 'heading') return { kind: 'heading', level: 1 }
  return current.level >= MAX_HEADING_LEVEL
    ? { kind: 'text' }
    : { kind: 'heading', level: Math.max(1, current.level) + 1 }
}

export const QUOTE_OPEN = '#quote(block: true)['

const WORD = /[\p{L}\p{N}]/u
const isWord = (c: string | undefined): boolean => c !== undefined && WORD.test(c)
const isBlank = (c: string | undefined): boolean => c !== undefined && /\s/.test(c)

/** Where `pos` ends up after `changes` (sorted, non-overlapping). `assoc` decides at insertions. */
export function mapThrough(changes: readonly TextChange[], pos: number, assoc: 1 | -1 = 1): number {
  let shift = 0
  for (const change of changes) {
    const delta = change.insert.length - (change.to - change.from)
    if (pos < change.from) break
    if (pos === change.from && change.to === change.from) {
      if (assoc < 0) break // stay in front of an insertion exactly here
      shift += delta
      continue
    }
    if (pos >= change.to) {
      shift += delta
      continue
    }
    // Inside a replaced range: snap to its start or end.
    return change.from + shift + (assoc > 0 ? change.insert.length : 0)
  }
  return pos + shift
}

function result(
  changes: TextChange[],
  from: number,
  to: number,
  fromAssoc: 1 | -1 = 1,
  toAssoc: 1 | -1 = -1,
  caretAssoc: 1 | -1 = 1,
): EditResult {
  const sorted = [...changes].sort((a, b) => a.from - b.from || a.to - b.to)
  if (from === to) {
    const pos = mapThrough(sorted, from, caretAssoc)
    return { changes: sorted, anchor: pos, head: pos }
  }
  return {
    changes: sorted,
    anchor: mapThrough(sorted, from, fromAssoc),
    head: mapThrough(sorted, to, toAssoc),
  }
}

export const noChange = (input: EditInput): EditResult => ({
  changes: [],
  anchor: input.from,
  head: input.to,
})

// --- finding things ----------------------------------------------------------------------------------

/** Nodes around a position, also those that end exactly there (a caret at the end of a line). */
function ancestorsEitherSide(tree: Tree, pos: number): SyntaxNode[] {
  return [...ancestors(tree, pos, 1), ...ancestors(tree, pos, -1)]
}

export function ancestors(tree: Tree, pos: number, side: 1 | -1 = 1): SyntaxNode[] {
  const out: SyntaxNode[] = []
  for (let node: SyntaxNode | null = tree.resolve(pos, side); node; node = node.parent)
    out.push(node)
  return out
}

/** The innermost node with one of `names` that contains the whole range. */
function enclosing(input: EditInput, names: readonly string[]): SyntaxNode | null {
  for (const node of ancestors(input.tree, input.from, 1)) {
    if (names.includes(node.name) && node.from <= input.from && node.to >= input.to) return node
  }
  return null
}

function funcName(doc: string, expression: SyntaxNode): string {
  const name = expression.getChild('FuncName')
  return name ? doc.slice(name.from, name.to) : ''
}

/** The innermost call of one of the functions around the selection; `withContent` leaves out one that has no brackets (yet). */
function enclosingFunction(
  input: EditInput,
  names: readonly string[],
  withContent = false,
): SyntaxNode | null {
  for (const node of ancestors(input.tree, input.from, 1)) {
    if (
      node.name === 'Expression' &&
      node.from <= input.from &&
      node.to >= input.to &&
      names.includes(funcName(input.doc, node)) &&
      (!withContent || node.getChild('Content') !== null)
    ) {
      return node
    }
  }
  return null
}

const isBlockQuote = (doc: string, expression: SyntaxNode): boolean => {
  if (funcName(doc, expression) !== 'quote') return false
  const args = expression.getChild('Args')
  return (
    args !== null &&
    /block\s*:\s*true/.test(doc.slice(args.from, args.to)) &&
    expression.getChild('Content') !== null
  )
}

function enclosingQuote(input: EditInput): SyntaxNode | null {
  for (const node of ancestors(input.tree, input.from, 1)) {
    if (
      node.name === 'Expression' &&
      node.from <= input.from &&
      node.to >= input.to &&
      isBlockQuote(input.doc, node)
    )
      return node
  }
  return null
}

/**
 * The labels that make a block quote an epigraph (motto) or a translation, right behind its closing
 * bracket.
 */
const LABEL_AFTER = /^[ \t]*<(epigraph|translation)>/

/** The label behind a block quote that ends at `to` (its kind and where it ends), or null. */
function quoteLabel(
  doc: string,
  to: number,
): { kind: 'epigraph' | 'translation'; end: number } | null {
  const label = LABEL_AFTER.exec(doc.slice(to, to + 40))
  return label ? { kind: label[1] as 'epigraph' | 'translation', end: to + label[0].length } : null
}

export function lineStartOf(doc: string, pos: number): number {
  return doc.lastIndexOf('\n', pos - 1) + 1
}

export function lineEndOf(doc: string, pos: number): number {
  const nl = doc.indexOf('\n', pos)
  const end = nl < 0 ? doc.length : nl
  return end > pos && doc[end - 1] === '\r' ? end - 1 : end
}

// --- paragraph style -----------------------------------------------------------------------------------

/** The paragraph style at a position, for the status bar and the style menu. */
export function paragraphStyleAt(tree: Tree, doc: string, pos: number): ParagraphStyle {
  const input: EditInput = { doc, tree, from: pos, to: pos }
  const enclosing = enclosingQuote(input)
  if (enclosing)
    return { kind: quoteLabel(doc, enclosing.to)?.kind === 'epigraph' ? 'epigraph' : 'quote' }
  const lineStart = lineStartOf(doc, pos)
  let at = pos
  while (
    at < doc.length &&
    at - lineStart < 200 &&
    (doc[at] === ' ' || doc[at] === '\t') &&
    at < lineEndOf(doc, pos)
  )
    at += 1
  const probe = Math.max(pos, at)
  for (const node of ancestorsEitherSide(tree, probe)) {
    if (node.name === 'Heading') {
      const mark = node.getChild('HeadingMark')
      return { kind: 'heading', level: mark ? mark.to - mark.from : 1 }
    }
    if (node.name === 'ListItem') {
      const mark = node.getChild('ListMark')
      return { kind: mark && doc[mark.from] === '+' ? 'numbered' : 'bullet' }
    }
    if (node.name === 'TermItem') return { kind: 'term' }
  }
  return { kind: 'text' }
}

/** The parts of a term list's item on the line it starts. */
export interface TermLine {
  /** The line: its start and its end. */
  start: number
  end: number
  indent: string
  /** The slash. */
  mark: number
  /** Where the term starts, behind the slash and its spaces, and the colon that ends it. */
  termFrom: number
  colon: number
  /** Where the description starts, behind the colon and its spaces. */
  descriptionFrom: number
}

/** The item of a term list that starts on the line of `pos`, or null. */
export function termLineAt(tree: Tree, doc: string, pos: number): TermLine | null {
  const start = lineStartOf(doc, pos)
  const end = lineEndOf(doc, pos)
  const indent = /^[ \t]*/.exec(doc.slice(start, end))![0]
  const mark = start + indent.length
  if (doc[mark] !== '/') return null
  const item = ancestors(tree, mark, 1).find((node) => node.name === 'TermItem')
  const colon = item?.from === mark ? item.getChild('TermColon') : null
  if (!colon) return null
  const skip = (from: number): number => {
    let at = from
    while (at < end && (doc[at] === ' ' || doc[at] === '\t')) at += 1
    return at
  }
  return {
    start,
    end,
    indent,
    mark,
    termFrom: Math.min(skip(mark + 1), colon.from),
    colon: colon.from,
    descriptionFrom: skip(colon.to),
  }
}

/**
 * What makes a line's text the two parts of a term list's item: the term ends at the first colon
 * with a space or the end of the line behind it. A colon before that one would end the term too
 * early (a time, `12:30`), so it gets a backslash (`escapes`, places in `text`); without any, the
 * whole text is the term and a colon is put behind it (`append`).
 */
export function termParts(text: string): { escapes: number[]; append: string } {
  const escapes: number[] = []
  let out = text
  for (let guard = 0; guard <= text.length; guard += 1) {
    let colon = -1
    parseTypst(`/ ${out}`).iterate({
      enter: (node) => void (node.name === 'TermColon' && (colon = node.from - 2)),
    })
    if (colon < 0) return { escapes, append: ': ' }
    const after = out[colon + 1]
    if (after === undefined) return { escapes, append: ' ' }
    if (after === ' ' || after === '\t') return { escapes, append: '' }
    escapes.push(colon - escapes.length)
    out = `${out.slice(0, colon)}\\${out.slice(colon)}`
  }
  return { escapes, append: ': ' }
}

const sameStyle = (a: ParagraphStyle, b: ParagraphStyle): boolean =>
  a.kind === b.kind && (a.kind !== 'heading' || (b.kind === 'heading' && a.level === b.level))

/**
 * Sets the paragraph style of the selected lines. Choosing the style the lines already have turns
 * them back into plain text. A block quote wraps the lines in `#quote(block: true)[…]`.
 */
export function setParagraphStyle(input: EditInput, style: ParagraphStyle): EditResult {
  const { doc } = input
  const first = lineStartOf(doc, input.from)
  let lastPos = input.to
  if (input.to > input.from && input.to === lineStartOf(doc, input.to)) lastPos = input.to - 1
  const lastEnd = lineEndOf(doc, Math.max(lastPos, first))

  const quote = enclosingQuote(input)

  // A block quote, an epigraph and a translation are the same element, told apart by the label
  // behind it: choosing another of them changes the label, choosing the same one takes the quote off
  // (a translation is a block quote in the style menu).
  const label = quote ? quoteLabel(doc, quote.to) : null
  if (style.kind === 'quote') {
    if (!quote) return wrapQuote(input, first, lastEnd)
    return label === null
      ? unwrapQuote(input, quote)
      : result([{ from: quote.to, to: label.end, insert: '' }], input.from, input.to)
  }
  if (style.kind === 'epigraph') {
    if (!quote) return wrapQuote(input, first, lastEnd, true)
    return label?.kind === 'epigraph'
      ? unwrapQuote(input, quote)
      : result(
          [{ from: quote.to, to: label?.end ?? quote.to, insert: ' <epigraph>' }],
          input.from,
          input.to,
        )
  }
  if (style.kind === 'text' && quote) return unwrapQuote(input, quote)

  const lines: { start: number; end: number }[] = []
  for (let start = first; start <= lastEnd;) {
    const end = lineEndOf(doc, start)
    lines.push({ start, end })
    const next = doc.indexOf('\n', end)
    if (next < 0) break
    start = next + 1
  }
  const single = lines.length === 1
  const counted = lines.filter((l) => single || doc.slice(l.start, l.end).trim() !== '')
  const allHave =
    counted.length > 0 && counted.every((l) => sameStyle(styleOfLine(input, l.start), style))
  const target: ParagraphStyle = allHave ? { kind: 'text' } : style

  const changes: TextChange[] = []
  for (const line of lines) {
    const text = doc.slice(line.start, line.end)
    if (!single && text.trim() === '') continue
    const match = /^([ \t]*)(?:(=+)[ \t]+|([-+])[ \t]+|(=+)$)?/.exec(text)!
    const indent = match[1]!
    const prefix =
      target.kind === 'heading'
        ? `${'='.repeat(target.level)} `
        : target.kind === 'bullet'
          ? `${indent}- `
          : target.kind === 'numbered'
            ? `${indent}+ `
            : target.kind === 'term'
              ? `${indent}/ `
              : ''
    // A heading's label goes with the heading: the editor hides it, and a reference to a line that
    // is no heading any more does not compile. The references show as missing instead.
    const headingLabel =
      target.kind === 'heading' ? null : headingLabelAt(input.tree, doc, line.start + indent.length)
    // An item of a term list has two parts, its term and its description around a colon.
    const term = termLineAt(input.tree, doc, line.start)
    if (term) {
      if (target.kind === 'term') continue
      // The slash goes, and the colon stays as the colon it reads as. An item without a term or
      // without a description keeps only the other part.
      let nameEnd = term.colon
      while (nameEnd > term.termFrom && /[ \t]/.test(doc[nameEnd - 1]!)) nameEnd -= 1
      const noName = nameEnd === term.termFrom
      changes.push({
        from: line.start,
        to: noName ? term.descriptionFrom : term.termFrom,
        insert: prefix,
      })
      if (!noName && doc.slice(term.descriptionFrom, line.end).trim() === '')
        changes.push({ from: nameEnd, to: line.end, insert: '' })
      continue
    }
    if (target.kind === 'term') {
      // A slash that stands there already (an item without its colon) is the item's own.
      const existing =
        match[0].length + /^(?:\/(?:[ \t]+|$))?/.exec(text.slice(match[0].length))![0].length
      const words = text
        .slice(existing, headingLabel ? headingLabel.from - line.start : undefined)
        .trimEnd()
      // In a new item without words the caret stands in the term, in front of the colon.
      if (words === '') {
        changes.push({ from: line.start, to: line.end, insert: `${prefix}: ` })
        if (!single) continue
        const caret = line.start + prefix.length
        return { changes, anchor: caret, head: caret }
      }
      const parts = termParts(words)
      const wordsFrom = line.start + existing
      changes.push({ from: line.start, to: wordsFrom, insert: prefix })
      for (const at of parts.escapes)
        changes.push({ from: wordsFrom + at, to: wordsFrom + at, insert: '\\' })
      const tail = headingLabel?.to ?? line.end
      if (parts.append !== '' || wordsFrom + words.length < tail)
        changes.push({ from: wordsFrom + words.length, to: tail, insert: parts.append })
      continue
    }
    const existing = match[0].length
    if (doc.slice(line.start, line.start + existing) !== prefix) {
      changes.push({ from: line.start, to: line.start + existing, insert: prefix })
    }
    if (headingLabel) changes.push({ from: headingLabel.from, to: headingLabel.to, insert: '' })
  }
  return result(changes, input.from, input.to, -1, 1, 1)
}

/**
 * The label of the heading that starts at `at`, with the spaces before it: the last label of
 * the heading, behind which only comments stand. Null when the line is no heading or has none.
 */
function headingLabelAt(tree: Tree, doc: string, at: number): { from: number; to: number } | null {
  const lineStart = lineStartOf(doc, at)
  let heading: SyntaxNode | null = tree.resolveInner(at, 1)
  while (heading && heading.name !== 'Heading') heading = heading.parent
  if (!heading || lineStartOf(doc, heading.from) !== lineStart) return null
  let label: SyntaxNode | null = heading.lastChild
  while (label && (label.name === 'LineComment' || label.name === 'BlockComment'))
    label = label.prevSibling
  if (label?.name !== 'Label') return null
  if (doc.slice(label.to, label.nextSibling?.from ?? heading.to).trim() !== '') return null
  let from = label.from
  while (from > lineStart && (doc[from - 1] === ' ' || doc[from - 1] === '\t')) from -= 1
  return { from, to: label.to }
}

function styleOfLine(input: EditInput, lineStart: number): ParagraphStyle {
  const style = paragraphStyleAt(input.tree, input.doc, lineStart)
  return style.kind === 'quote' || style.kind === 'epigraph' ? { kind: 'text' } : style
}

function wrapQuote(input: EditInput, first: number, lastEnd: number, epigraph = false): EditResult {
  const changes = [
    { from: first, to: first, insert: QUOTE_OPEN },
    { from: lastEnd, to: lastEnd, insert: epigraph ? '] <epigraph>' : ']' },
  ]
  return result(changes, input.from, input.to, 1, -1, input.from === lastEnd ? -1 : 1)
}

function unwrapQuote(input: EditInput, quote: SyntaxNode): EditResult {
  const content = quote.getChild('Content')!
  const marks = content.getChildren('ContentMark')
  const open = marks[0]!
  const close = marks[marks.length - 1]!
  const { doc } = input
  const openEnd = open.to + (doc[open.to] === '\n' ? 1 : 0)
  const closeStart = close.from - (close.from > openEnd && doc[close.from - 1] === '\n' ? 1 : 0)
  // An epigraph or a translation takes its label with it.
  const closeEnd = quoteLabel(doc, quote.to)?.end ?? close.to
  const changes = [
    { from: quote.from, to: openEnd, insert: '' },
    { from: closeStart, to: closeEnd, insert: '' },
  ]
  return result(changes, input.from, input.to)
}

// --- list editing ---------------------------------------------------------------------------------------

/** One nesting level of a list: Typst nests an item that is indented deeper than its parent's marker. */
const LIST_INDENT = '  '
const LIST_LINE = /^([ \t]*)([-+])([ \t]+)/

interface ListLine {
  start: number
  end: number
  /** The leading whitespace, the marker character, and the offset of the item text in the line. */
  indent: string
  marker: string
  contentOffset: number
}

function listLine(input: EditInput, pos: number): ListLine | null {
  const start = lineStartOf(input.doc, pos)
  const end = lineEndOf(input.doc, pos)
  const match = LIST_LINE.exec(input.doc.slice(start, end))
  if (!match || insideOpaque(input.tree, start + match[1]!.length + 1)) return null
  return {
    start,
    end,
    indent: match[1]!,
    marker: match[2]!,
    contentOffset: match[0].length,
  }
}

const indentWidth = (indent: string): number => indent.replace(/\t/g, '    ').length

/** How much of a leading indent one outdent step removes. */
const outdentLength = (indent: string): number =>
  indent.startsWith('\t') ? 1 : Math.min(LIST_INDENT.length, indent.length)

/**
 * Enter in a list item starts the next item at the same level, and the text after the caret moves
 * into it. Enter in an empty item ends the list, or moves the item out one level when it is nested.
 * Returns null where Enter is not a list matter (no list item, a selection, or a caret in the marker).
 */
export function continueList(input: EditInput): EditResult | null {
  if (input.from !== input.to) return null
  const line = listLine(input, input.from)
  if (!line || input.from < line.start + line.contentOffset) return null
  if (input.from === line.end && line.end === line.start + line.contentOffset) {
    const keep = line.indent.length - outdentLength(line.indent)
    // Out of the list at the top level: a paragraph of its own, behind an empty line.
    const insert = line.indent.length > 0 ? `${line.indent.slice(0, keep)}${line.marker} ` : '\n'
    return result([{ from: line.start, to: line.end, insert }], input.from, input.to, 1, -1, 1)
  }
  const insert = `\n${line.indent}${line.marker} `
  return result([{ from: input.from, to: input.from, insert }], input.from, input.to)
}

/**
 * Tab and Shift-Tab on the list items of the selection. An item moves in one level at most below
 * the item above it, so it never floats without a parent. Returns null when no selected line is a
 * list item, and no change when the move is not possible (the key still counts as handled).
 */
export function indentListItems(input: EditInput, direction: 1 | -1): EditResult | null {
  const { doc } = input
  let lastPos = input.to
  if (input.to > input.from && input.to === lineStartOf(doc, input.to)) lastPos = input.to - 1
  const lines: ListLine[] = []
  for (let start = lineStartOf(doc, input.from); start <= lastPos;) {
    const line = listLine(input, start)
    if (line) lines.push(line)
    const next = doc.indexOf('\n', start)
    if (next < 0) break
    start = next + 1
  }
  if (lines.length === 0) return null

  if (direction > 0) {
    const first = lines[0]!
    const parent = previousListLine(input, first)
    if (!parent || indentWidth(first.indent) > indentWidth(parent.indent)) return noChange(input)
    const changes = lines.map((l) => ({ from: l.start, to: l.start, insert: LIST_INDENT }))
    return result(changes, input.from, input.to, 1, -1, 1)
  }
  const changes = lines
    .filter((l) => l.indent.length > 0)
    .map((l) => ({ from: l.start, to: l.start + outdentLength(l.indent), insert: '' }))
  if (changes.length === 0) return noChange(input)
  return result(changes, input.from, input.to, 1, -1, 1)
}

/** The list item above `line` that it could nest under. Blank lines and unrelated text end the search. */
function previousListLine(input: EditInput, line: ListLine): ListLine | null {
  const { doc } = input
  let start = line.start
  while (start > 0) {
    start = lineStartOf(doc, start - 1)
    const text = doc.slice(start, lineEndOf(doc, start))
    if (text.trim() === '') return null
    const above = listLine(input, start)
    if (above) return above
    // A line of text belongs to the item above only when it is indented deeper than this item.
    if (indentWidth(/^[ \t]*/.exec(text)![0]) <= indentWidth(line.indent)) return null
  }
  return null
}

// --- emphasis, strong, highlight, subscript, superscript, small caps ----------------------------------------

/** Kinds with a short form in the markup. The others are only written as a function. */
const DELIMITER: Partial<Record<InlineKind, string>> = {
  emphasis: '_',
  strong: '*',
  highlight: '::',
}
const NODE: Partial<Record<InlineKind, string>> = {
  emphasis: 'Emphasis',
  strong: 'Strong',
  highlight: 'Highlight',
}
const FUNCTION: Partial<Record<InlineKind, string>> = {
  emphasis: 'emph',
  strong: 'strong',
  subscript: 'sub',
  superscript: 'super',
  smallcaps: 'smallcaps',
}

/** Splits [from, to) into the non-blank paragraphs inside it, with surrounding whitespace trimmed. */
function paragraphChunks(doc: string, from: number, to: number): { from: number; to: number }[] {
  const chunks: { from: number; to: number }[] = []
  const text = doc.slice(from, to)
  const blank = /\n[ \t\r]*\n/g
  let start = 0
  const push = (a: number, b: number): void => {
    let s = a
    let e = b
    while (s < e && isBlank(text[s])) s += 1
    while (e > s && isBlank(text[e - 1])) e -= 1
    if (e > s) chunks.push({ from: from + s, to: from + e })
  }
  for (let m = blank.exec(text); m; m = blank.exec(text)) {
    push(start, m.index)
    start = m.index + m[0].length
  }
  push(start, text.length)
  return chunks
}

/** Functions that stand on lines of their own and hold no words a format could go around. */
const BLOCK_FUNCTIONS = new Set([
  'figure',
  'table',
  'image',
  'grid',
  'divider',
  'pagebreak',
  'outline',
  'bibliography',
])

/**
 * The stretches of words in [from, to) that a format can go around: the paragraphs between empty
 * lines, each cut where a line starts something else (a heading, a list item, a term) and without
 * what is not its words: the marker of a heading, of a list item or of a term, a heading's label,
 * the colon between a term and its description. A block on lines of its own (a figure, a table, a
 * divider, a code block, a formula) has no such words; of a block quote, its text is one stretch.
 * So a format over a heading, or over the whole sheet, leaves every one of them what it is.
 */
function textChunks(input: EditInput, from: number, to: number): { from: number; to: number }[] {
  const { doc, tree } = input
  /** What is left out, as ranges. */
  const cuts: { from: number; to: number }[] = []
  const cut = (a: number, b: number): void => {
    if (b > a) cuts.push({ from: a, to: b })
  }
  /** The line breaks around an item: what stands above and below it is another stretch. */
  const apart = (node: SyntaxNode): void => {
    if (doc[node.from - 1] === '\n') cut(node.from - 1, node.from)
    if (doc[node.to] === '\n') cut(node.to, node.to + 1)
  }
  const alone = (node: SyntaxNode): boolean =>
    doc.slice(lineStartOf(doc, node.from), node.from).trim() === ''
  tree.iterate({
    from,
    to,
    enter: (ref) => {
      const node = ref.node
      if (ref.name === 'Heading' || ref.name === 'ListItem' || ref.name === 'TermItem') {
        apart(node)
        const mark = node.getChild(`${ref.name.replace('Item', '')}Mark`)
        if (mark) cut(lineStartOf(doc, mark.from), mark.to)
        if (ref.name === 'Heading')
          for (const label of node.getChildren('Label')) cut(label.from, label.to)
        const colon = ref.name === 'TermItem' ? node.getChild('TermColon') : null
        if (colon) cut(colon.from, colon.to)
        return undefined
      }
      if (ref.name === 'CodeBlock' || ref.name === 'CodeLine') {
        cut(ref.from, ref.to)
        return false
      }
      if ((ref.name === 'Math' || ref.name === 'Raw') && alone(node)) {
        // A formula or code on lines of its own, perhaps with its label behind it.
        const end = lineEndOf(doc, ref.to)
        if (/^\s*(<[^<>\s]+>)?\s*$/.test(doc.slice(ref.to, end))) {
          cut(ref.from, end)
          return false
        }
        return undefined
      }
      if (ref.name !== 'Expression' || !alone(node)) return undefined
      const name = funcName(doc, node)
      if (BLOCK_FUNCTIONS.has(name)) {
        // With its label and the comment that says where it stands.
        cut(ref.from, lineEndOf(doc, ref.to))
        return false
      }
      if (name === 'quote' && /\bblock\s*:\s*true\b/.test(doc.slice(ref.from, ref.to))) {
        const inner = innerParts(node).at(-1)
        if (!inner) return undefined
        cut(ref.from, inner.from)
        cut(inner.to, lineEndOf(doc, ref.to))
      }
      return undefined
    },
  })
  cuts.sort((a, b) => a.from - b.from)
  const out: { from: number; to: number }[] = []
  const push = (a: number, b: number): void => {
    while (a < b && isBlank(doc[a])) a += 1
    while (b > a && isBlank(doc[b - 1])) b -= 1
    if (b > a) out.push({ from: a, to: b })
  }
  for (const chunk of paragraphChunks(doc, from, to)) {
    let at = chunk.from
    for (const piece of cuts) {
      if (piece.to <= at) continue
      if (piece.from >= chunk.to) break
      push(at, Math.min(piece.from, chunk.to))
      at = Math.max(at, piece.to)
    }
    push(at, chunk.to)
  }
  return out
}

/** Elements of the text whose syntax a change must not cut into. */
const ELEMENTS = new Set([
  'Emphasis',
  'Strong',
  'Highlight',
  'Expression',
  'Math',
  'Raw',
  'Label',
  'Ref',
  'Url',
  'Escape',
  'LineComment',
  'BlockComment',
  'CodeLine',
  'CodeBlock',
])

/**
 * Where a range may start and end inside an element without cutting its syntax: between the
 * marks of emphasis, strong text and a highlight, and inside each content block of a function.
 * Code, math, raw text, a label or a reference has no such place.
 */
function innerParts(node: SyntaxNode): { from: number; to: number }[] {
  if (node.name === 'Expression') {
    return node.getChildren('Content').flatMap((content) => {
      const marks = content.getChildren('ContentMark')
      return marks.length === 2 ? [{ from: marks[0]!.to, to: marks[1]!.from }] : []
    })
  }
  if (node.name === 'Emphasis' || node.name === 'Strong' || node.name === 'Highlight') {
    const marks = node.getChildren(`${node.name}Mark`)
    return marks.length === 2 ? [{ from: marks[0]!.to, to: marks[1]!.from }] : []
  }
  return []
}

/**
 * The range grown over every element it cuts into: one end inside the element and the other
 * outside it, or both inside but not in one of its inner parts (the address of a link and its
 * words). The new range holds such elements whole, so markup put around it stays balanced.
 */
function wholeElements(tree: Tree, from: number, to: number): { from: number; to: number } {
  for (let again = true; again;) {
    again = false
    tree.iterate({
      from,
      to,
      enter: (ref) => {
        if (again) return false
        if (!ELEMENTS.has(ref.name)) return undefined
        if (ref.to <= from || ref.from >= to) return false
        if (ref.from >= from && ref.to <= to) return false
        if (innerParts(ref.node).some((part) => part.from <= from && to <= part.to))
          return undefined
        from = Math.min(from, ref.from)
        to = Math.max(to, ref.to)
        again = true
        return false
      },
    })
  }
  return { from, to }
}

/** Paragraph chunks, each grown over the elements it cuts into; chunks that then overlap are one. */
function wholeChunks(input: EditInput, from: number, to: number): { from: number; to: number }[] {
  const chunks: { from: number; to: number }[] = []
  for (const chunk of textChunks(input, from, to)) {
    const grown = wholeElements(input.tree, chunk.from, chunk.to)
    const last = chunks[chunks.length - 1]
    if (last && grown.from < last.to) last.to = Math.max(last.to, grown.to)
    else chunks.push(grown)
  }
  return chunks
}

/**
 * Wraps chunks in the delimiter of `kind`, or in `#emph[…]` where a delimiter inside a word would
 * not work. Kinds without a delimiter (subscript, superscript, small caps) are always a function.
 */
function wrapChunks(
  input: EditInput,
  kind: InlineKind,
  chunks: { from: number; to: number }[],
): TextChange[] {
  const { doc } = input
  const changes: TextChange[] = []
  for (const chunk of chunks) {
    const fn = FUNCTION[kind]
    const delimiter = DELIMITER[kind]
    const intraWord = isWord(doc[chunk.from - 1]) || isWord(doc[chunk.to])
    const [open, close] =
      fn && (intraWord || !delimiter) ? [`#${fn}[`, ']'] : [delimiter!, delimiter!]
    changes.push(
      { from: chunk.from, to: chunk.from, insert: open },
      { from: chunk.to, to: chunk.to, insert: close },
    )
  }
  return changes
}

function findInline(input: EditInput, kind: InlineKind): SyntaxNode | null {
  const nodeName = NODE[kind]
  const node = nodeName ? enclosing(input, [nodeName]) : null
  if (node) return node
  const fn = FUNCTION[kind]
  return fn ? enclosingFunction(input, [fn], true) : null
}

function unwrapInline(input: EditInput, node: SyntaxNode): EditResult {
  if (node.name === 'Expression') {
    const content = node.getChild('Content')!
    const marks = content.getChildren('ContentMark')
    const changes = [
      { from: node.from, to: marks[0]!.to, insert: '' },
      { from: marks[marks.length - 1]!.from, to: marks[marks.length - 1]!.to, insert: '' },
    ]
    return result(changes, input.from, input.to)
  }
  const first = node.firstChild!
  const last = node.lastChild!
  const changes = [
    { from: first.from, to: first.to, insert: '' },
    { from: last.from, to: last.to, insert: '' },
  ]
  return result(changes, input.from, input.to)
}

/** Which inline formats the caret or selection is inside, for the toolbar's pressed states. */
export function formatsAt(input: EditInput): Record<InlineKind, boolean> {
  return {
    emphasis: findInline(input, 'emphasis') !== null,
    strong: findInline(input, 'strong') !== null,
    highlight: findInline(input, 'highlight') !== null,
    subscript: findInline(input, 'subscript') !== null,
    superscript: findInline(input, 'superscript') !== null,
    smallcaps: findInline(input, 'smallcaps') !== null,
  }
}

/**
 * Subscript and superscript exclude each other, and small caps excludes itself: none of these is
 * ever inside one of its own group. Small caps combines with both of the others. Inside one of the
 * group, choosing another switches it and choosing the same one takes it off. Over a selection
 * that holds or touches some of the group, those are taken off first, so the new one wraps text
 * without its own kind in it.
 */
const EXCLUSIVE_GROUPS: readonly (readonly InlineKind[])[] = [
  ['subscript', 'superscript'],
  ['smallcaps'],
]
const EXCLUSIVE: readonly InlineKind[] = EXCLUSIVE_GROUPS.flat()
const EXCLUSIVE_FUNCTIONS = EXCLUSIVE.map((kind) => FUNCTION[kind]!)

function toggleExclusive(input: EditInput, kind: InlineKind): EditResult {
  const { doc } = input
  const group = EXCLUSIVE_GROUPS.find((g) => g.includes(kind))!.map((k) => FUNCTION[k]!)
  const around = enclosingFunction(input, group, true)
  if (around) {
    if (funcName(doc, around) === FUNCTION[kind]) return unwrapInline(input, around)
    const name = around.getChild('FuncName')!
    return result([{ from: name.from, to: name.to, insert: FUNCTION[kind]! }], input.from, input.to)
  }

  let { from, to } = input
  if (from === to) {
    while (isWord(doc[from - 1])) from -= 1
    while (isWord(doc[to])) to += 1
  }
  // Elements the range overlaps. A range that starts or ends inside the syntax of one grows to
  // cover it, so no change cuts into the syntax.
  let touching = exclusiveWithin(input.tree, doc, from, to)
  for (let again = true; again;) {
    again = false
    for (const element of touching) {
      const open = element.getChild('Content')!.getChildren('ContentMark')[0]!
      if (from > element.from && from < open.to) from = element.from
      if (to > element.from && to < open.to) to = element.to
    }
    const grown = exclusiveWithin(input.tree, doc, from, to)
    if (grown.length !== touching.length) again = true
    touching = grown
  }
  const own = touching.filter((e) => group.includes(funcName(doc, e)))
  const others = touching.filter((e) => !group.includes(funcName(doc, e)))
  const unwrap: TextChange[] = own.flatMap((element) => {
    const marks = element.getChild('Content')!.getChildren('ContentMark')
    const close = marks[marks.length - 1]!
    return [
      { from: element.from, to: marks[0]!.to, insert: '' },
      { from: close.from, to: close.to, insert: '' },
    ]
  })

  const chunks = textChunks(input, from, to).flatMap((chunk) => splitAround(doc, chunk, others))
  if (chunks.length === 0) {
    // A selection without words (a figure, an empty line) gets no format.
    if (input.from !== input.to) return noChange(input)
    const open = `#${FUNCTION[kind]!}[`
    const pos = input.from + open.length
    return {
      changes: [{ from: input.from, to: input.from, insert: `${open}]` }],
      anchor: pos,
      head: pos,
    }
  }
  const changes = [...unwrap, ...wrapChunks(input, kind, chunks)]
  if (input.from === input.to) {
    // The caret stays where it was in the word, inside the new function.
    const pos = mapThrough(unwrap, input.from) + `#${FUNCTION[kind]!}[`.length
    return {
      changes: changes.sort((a, b) => a.from - b.from || a.to - b.to),
      anchor: pos,
      head: pos,
    }
  }
  return result(changes, chunks[0]!.from, chunks[chunks.length - 1]!.to, 1, -1)
}

/**
 * Cuts a chunk where it crosses the edge of an element that stays, so each piece lies wholly
 * inside or wholly outside it and the new wrappers stay balanced: `#super[a#smallcaps[b]]` and
 * `#smallcaps[ c]` instead of one wrapper that opens inside and closes outside.
 */
function splitAround(
  doc: string,
  chunk: { from: number; to: number },
  others: SyntaxNode[],
): { from: number; to: number }[] {
  let pieces = [chunk]
  for (const element of others) {
    const marks = element.getChild('Content')!.getChildren('ContentMark')
    const open = marks[0]!
    const close = marks[marks.length - 1]!
    pieces = pieces.flatMap((p) => {
      if (element.from < p.from && element.to > p.from && element.to < p.to)
        return [
          { from: p.from, to: close.from },
          { from: element.to, to: p.to },
        ]
      if (element.from > p.from && element.from < p.to && element.to > p.to)
        return [
          { from: p.from, to: element.from },
          { from: open.to, to: p.to },
        ]
      return [p]
    })
  }
  // A piece never starts or ends with the whitespace around the element it was cut at.
  return pieces
    .map((p) => {
      let { from, to } = p
      while (from < to && isBlank(doc[from])) from += 1
      while (to > from && isBlank(doc[to - 1])) to -= 1
      return { from, to }
    })
    .filter((p) => p.to > p.from)
}

/** The subscript, superscript, and small caps elements that overlap [from, to]. */
function exclusiveWithin(tree: Tree, doc: string, from: number, to: number): SyntaxNode[] {
  const found: SyntaxNode[] = []
  tree.iterate({
    from,
    to,
    enter: (ref) => {
      if (ref.name !== 'Expression' || ref.to <= from || ref.from >= to) return undefined
      const node = ref.node
      const marks = node.getChild('Content')?.getChildren('ContentMark') ?? []
      if (EXCLUSIVE_FUNCTIONS.includes(funcName(doc, node)) && marks.length > 1) found.push(node)
      return undefined
    },
  })
  return found
}

/**
 * The format key pressed again while writing in a format, with a caret and no selection. At the
 * end of the formatted words it ends the format: the caret steps out behind the closing mark, and
 * the words keep their format (as a word processor does; taking the format off would undo what
 * was just typed in it). In a pair that is still empty it takes the pair away. Null anywhere else.
 */
function closeAtCaret(input: EditInput, kind: InlineKind): EditResult | null {
  const { doc, from } = input
  const node = findInline(input, kind)
  const inner = node ? innerParts(node).at(-1) : undefined
  if (node && inner) {
    if (inner.from === inner.to)
      return {
        changes: [{ from: node.from, to: node.to, insert: '' }],
        anchor: node.from,
        head: node.from,
      }
    if (from === inner.to) return { changes: [], anchor: node.to, head: node.to }
    return null
  }
  // An empty pair that is not read as the format (`::::` is no highlight, `__` no emphasis).
  const mark = DELIMITER[kind]
  if (
    mark &&
    doc.slice(from - mark.length, from) === mark &&
    doc.slice(from, from + mark.length) === mark
  ) {
    // Only the pair itself: a mark more on either side belongs to something else.
    if (doc[from - mark.length - 1] !== mark[0] && doc[from + mark.length] !== mark[0])
      return {
        changes: [{ from: from - mark.length, to: from + mark.length, insert: '' }],
        anchor: from - mark.length,
        head: from - mark.length,
      }
  }
  return null
}

/**
 * Toggles an inline format. Inside an existing one it is removed, except at its end, where the
 * key ends the format and the words keep it (`closeAtCaret`). On a selection it wraps each stretch
 * of words in it (`textChunks`). With a caret in or next to a word it wraps the word. On an empty
 * spot it inserts an empty pair with the caret inside, which the key pressed again takes away.
 */
export function toggleInline(input: EditInput, kind: InlineKind): EditResult {
  const closed = input.from === input.to ? closeAtCaret(input, kind) : null
  if (closed) return closed
  if (EXCLUSIVE.includes(kind)) return toggleExclusive(input, kind)
  const existing = findInline(input, kind)
  if (existing) return unwrapInline(input, existing)

  let { from, to } = input
  if (from === to) {
    while (isWord(input.doc[from - 1])) from -= 1
    while (isWord(input.doc[to])) to += 1
  }
  // A range that cuts into an element (half of a link, the end of strong text) grows to hold it.
  const chunks = wholeChunks(input, from, to)
  if (chunks.length === 0) {
    // A selection without words (a figure, an empty line) gets no format.
    if (input.from !== input.to) return noChange(input)
    const d = DELIMITER[kind]
    const [open, close] = d ? [d, d] : [`#${FUNCTION[kind]!}[`, ']']
    return {
      changes: [{ from: input.from, to: input.from, insert: open + close }],
      anchor: input.from + open.length,
      head: input.from + open.length,
    }
  }
  const changes = wrapChunks(input, kind, chunks)
  const first = chunks[0]!
  const last = chunks[chunks.length - 1]!
  const keepsCaret = input.from === input.to
  if (keepsCaret) {
    // The caret stays where it was in the word, inside the new delimiters.
    const pos = input.from + changes[0]!.insert.length
    return { changes, anchor: pos, head: pos }
  }
  return result(changes, first.from, last.to, 1, -1)
}

// --- link ----------------------------------------------------------------------------------------------------

/** The URL of the `#link("…")` around the range, with the extent of the quoted string. */
export function linkAt(input: EditInput): { url: string; from: number; to: number } | null {
  const link = enclosingFunction(input, ['link'])
  const args = link?.getChild('Args')
  if (!args) return null
  const match = /^\(\s*"((?:[^"\\]|\\.)*)"/.exec(input.doc.slice(args.from, args.to))
  if (!match) return null
  const start = args.from + match[0].indexOf('"')
  return { url: match[1]!.replace(/\\(.)/g, '$1'), from: start, to: start + match[1]!.length + 2 }
}

/** The web address under the caret: a bare URL or the target of a `#link("…")`. */
export function urlAt(input: EditInput): string | null {
  for (const node of ancestors(input.tree, input.from, 1)) {
    if (node.name === 'Url') return input.doc.slice(node.from, node.to)
  }
  return linkAt(input)?.url ?? null
}

/**
 * Cleans an address typed into the link dialog: adds https:// to a bare domain and mailto: to an
 * e-mail address. Returns null for an empty address.
 */
export function normalizeUrl(input: string): string | null {
  const url = input.trim()
  if (url === '' || url === 'https://' || /\s/.test(url)) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url
  if (url.includes('@') && !url.includes('/')) return `mailto:${url}`
  return `https://${url}`
}

/** Makes the selection a link, or changes the URL of the link the caret is in. */
export function setLink(input: EditInput, url: string): EditResult {
  const existing = linkAt(input)
  if (existing) {
    const changes = [{ from: existing.from, to: existing.to, insert: typstString(url) }]
    return result(changes, input.from, input.to)
  }
  const selected = input.doc.slice(input.from, input.to)
  // Without words of its own the link shows its address, as text: the `@` of a mail address
  // would be a reference there.
  const label =
    selected.trim() !== '' && balanced(selected) && !selected.includes('\n\n')
      ? selected
      : escapeMarkup(url, false)
  const insert = `#link(${typstString(url)})[${label}]`
  const labelStart = input.from + insert.length - label.length - 1
  return {
    changes: [{ from: input.from, to: input.to, insert }],
    anchor: labelStart,
    head: labelStart + label.length,
  }
}

/** Takes the link off the range: the words stay, `#link("…")[` and `]` go. */
export function removeLink(input: EditInput): EditResult {
  const link = enclosingFunction(input, ['link'])
  if (!link?.getChild('Content')) return noChange(input)
  return unwrapInline(input, link)
}

// --- comment -----------------------------------------------------------------------------------------------------

/**
 * Adds a comment. A selection turns into the comment (a block comment holding its text, one for
 * each paragraph of it), with the caret after it. In a highlight, with a caret or a selection, the
 * comment goes right after the highlight so it belongs to it, and a comment that is already there
 * is reused: the caret moves into it. With a caret elsewhere it inserts an empty comment.
 */
export function insertComment(input: EditInput): EditResult {
  const { doc } = input
  if (enclosing(input, ['BlockComment', 'LineComment'])) return noChange(input)

  const highlight = enclosing(input, ['Highlight'])
  if (!highlight && input.from !== input.to) {
    const chunks = paragraphChunks(doc, input.from, input.to)
    // A comment in the text would end the new one early, or leave it open; one that takes half of
    // an element (the opening of strong text, a link's words without its bracket) would leave the
    // rest of its syntax unbalanced.
    if (
      chunks.length === 0 ||
      chunks.some((c) => /\/\*|\*\//.test(doc.slice(c.from, c.to))) ||
      chunks.some((c) => {
        const whole = wholeElements(input.tree, c.from, c.to)
        return whole.from !== c.from || whole.to !== c.to
      })
    )
      return noChange(input)
    const changes = chunks.map((c) => ({
      from: c.from,
      to: c.to,
      insert: `/* ${doc.slice(c.from, c.to)} */`,
    }))
    const caret =
      chunks[chunks.length - 1]!.to +
      changes.reduce((n, c) => n + c.insert.length - (c.to - c.from), 0)
    return { changes, anchor: caret, head: caret }
  }

  if (!highlight) {
    return {
      changes: [{ from: input.from, to: input.from, insert: '/*  */' }],
      anchor: input.from + 3,
      head: input.from + 3,
    }
  }

  // A comment that already follows the highlight is reused: the caret moves into it.
  const end = highlight.to
  let next = end
  while (next < doc.length && (doc[next] === ' ' || doc[next] === '\t')) next += 1
  if (doc.startsWith('/*', next) || doc.startsWith('//', next)) {
    const caret = next + 2 + (doc[next + 2] === ' ' ? 1 : 0)
    return { changes: [], anchor: caret, head: caret }
  }
  return {
    changes: [{ from: end, to: end, insert: ' /*  */' }],
    anchor: end + 4,
    head: end + 4,
  }
}

/** Width given to a new figure, and height to a new inline image. */
export const DEFAULT_FIGURE_WIDTH = '75%'
export const DEFAULT_INLINE_HEIGHT = '1em'

/**
 * Inserts an image. A figure goes after the current paragraph with a blank line on both
 * sides, so it stands alone; an inline image goes at the end of the selection. The caret ends up
 * after what was inserted. Does nothing in code, math, raw text, or comments.
 */
export function insertFigure(
  input: EditInput,
  options: {
    kind: 'figure' | 'inline'
    path: string
    /** The source of a figure's caption. */
    caption?: string
    random?: () => number
  },
): EditResult {
  const { doc } = input
  if (insideOpaque(input.tree, input.to)) return noChange(input)
  if (options.kind === 'inline') {
    const source = figureSource('inline', { path: options.path, height: DEFAULT_INLINE_HEIGHT })
    const at = input.to
    return {
      changes: [{ from: at, to: at, insert: source }],
      anchor: at + source.length,
      head: at + source.length,
    }
  }
  // An empty path makes a placeholder: a figure whose image is chosen later.
  const source = figureSource('figure', {
    path: options.path,
    width: DEFAULT_FIGURE_WIDTH,
    caption: options.caption ?? null,
    label: newFigureId(doc, options.random),
  })
  return insertBlock(input, source)
}

/**
 * Puts a block (a figure or a formula) on its own lines: here when the line is empty (with a blank
 * line after it when text follows), otherwise after the paragraph the caret is in. The caret ends
 * up after what was inserted.
 */
export function insertBlock(input: EditInput, source: string): EditResult {
  const { doc } = input
  const lineStart = lineStartOf(doc, input.to)
  const lineEnd = lineEndOf(doc, input.to)
  if (doc.slice(lineStart, lineEnd).trim() === '') {
    // On an empty line: put the figure here, with a blank line after it when text follows.
    const nextLineEnd = lineEnd < doc.length ? lineEndOf(doc, lineEnd + 1) : lineEnd
    const followed = lineEnd < doc.length && doc.slice(lineEnd + 1, nextLineEnd).trim() !== ''
    const insert = followed ? `${source}\n` : source
    return {
      changes: [{ from: lineStart, to: lineStart, insert }],
      anchor: lineStart + source.length,
      head: lineStart + source.length,
    }
  }
  // After the paragraph the caret is in: up to the next blank line or the end of the text.
  let end = lineEnd
  for (;;) {
    const next = doc.indexOf('\n', end)
    if (next < 0) break
    const nextEnd = lineEndOf(doc, next + 1)
    if (doc.slice(next + 1, nextEnd).trim() === '') break
    end = nextEnd
  }
  const insert = `\n\n${source}`
  return {
    changes: [{ from: end, to: end, insert }],
    anchor: end + insert.length,
    head: end + insert.length,
  }
}

const OPAQUE = ['Raw', 'Math', 'BlockComment', 'LineComment', 'CodeLine', 'CodeBlock', 'Args']

/** True where the parser sees code, math, raw text, or a comment: nothing can be inserted there. */
export function insideOpaque(tree: Tree, pos: number): boolean {
  return ancestors(tree, pos, 1).some((n) => OPAQUE.includes(n.name) && n.from < pos && n.to > pos)
}

/**
 * Inserts an empty table of `rows` by `columns`, with a header row, as a paragraph of its own (like a
 * figure). The caret ends up after it. Does nothing in code, math, raw text, or comments.
 */
export function insertTable(
  input: EditInput,
  options: { rows: number; columns: number; random?: () => number },
): EditResult {
  if (insideOpaque(input.tree, input.to)) return noChange(input)
  const rows = Math.max(1, Math.min(options.rows, 100))
  const columns = Math.max(1, Math.min(options.columns, 30))
  const label = newId('tbl', input.doc, options.random)
  return insertBlock(input, `${tableSource(newTable(rows, columns, label))} <${label}>`)
}

/**
 * Inserts a grid of figures of `rows` by `columns` frames, each to choose a picture in, as a
 * paragraph of its own. The caret ends up after it. Does nothing in code, math, raw text, or comments.
 */
export function insertFigureGrid(
  input: EditInput,
  options: { rows: number; columns: number; random?: () => number },
): EditResult {
  if (insideOpaque(input.tree, input.to)) return noChange(input)
  return insertBlock(input, newGridSource(input.doc, options.rows, options.columns, options.random))
}

/**
 * Inserts a divider (`#divider()`), a paragraph of its own like a figure: on the empty line the caret
 * is on, or after its paragraph. The caret ends up after it. Does nothing in code, math, raw text, or
 * comments.
 */
export function insertDivider(input: EditInput): EditResult {
  if (insideOpaque(input.tree, input.to)) return noChange(input)
  return insertBlock(input, DIVIDER_SOURCE)
}

/** What a new formula holds, so that something is there to see and to replace. */
export const NEW_FORMULA = 'x'

/**
 * Inserts a formula. Inline: a selection of plain text becomes its source, otherwise
 * `$x$` goes at the caret. Block: a `$ x $` paragraph of its own, as for figures. Does nothing in
 * code, math, raw text, or comments.
 */
export function insertFormula(
  input: EditInput,
  options: { display: boolean; random?: () => number },
): EditResult {
  const { doc } = input
  if (insideOpaque(input.tree, input.to) || insideOpaque(input.tree, input.from))
    return noChange(input)
  // A block formula is numbered, so it gets its id at once.
  if (options.display) {
    const label = newId('eq', doc, options.random)
    return insertBlock(input, `${formulaSource(NEW_FORMULA, true)} <${label}>`)
  }
  const selected = doc.slice(input.from, input.to)
  const wrap = selected.trim() !== '' && !/[$\n]/.test(selected)
  const source = formulaSource(wrap ? selected : NEW_FORMULA, false)
  const from = wrap ? input.from : input.to
  return {
    changes: [{ from, to: input.to, insert: source }],
    anchor: from + source.length,
    head: from + source.length,
  }
}

export const FOOTNOTE_OPEN = '#footnote['

/**
 * Inserts an empty footnote after the selection, with the caret inside the brackets.
 * Does nothing where a note is already (the editor opens it instead) and in code, math, raw text,
 * or comments.
 */
export function insertFootnote(input: EditInput): EditResult {
  if (insideOpaque(input.tree, input.to)) return noChange(input)
  if (footnoteAt(findFootnotes(input.tree, input.doc), input.from, input.to)) return noChange(input)
  const at = input.to
  const caret = at + FOOTNOTE_OPEN.length
  return {
    changes: [{ from: at, to: at, insert: `${FOOTNOTE_OPEN}]` }],
    anchor: caret,
    head: caret,
  }
}

/**
 * The input rule for comments: typing the closing `==` of `==text==` turns it into
 * a block comment with the same text. `typed` is the character about to be inserted at `pos`. Returns null when the rule
 * does not apply, or when the spot is code, math, raw text, or already a comment.
 */
export function commentInputRule(
  doc: string,
  pos: number,
  typed: string,
  tree?: Tree,
): TextChange | null {
  if (typed !== '=') return null
  const before = doc.slice(lineStartOf(doc, pos), pos)
  const match = /(^|[^=])==([^\s=](?:[^=\n]*[^\s=])?)=$/.exec(before)
  if (!match) return null
  const start = pos - (match[2]!.length + 3)
  if (tree && insideOpaque(tree, start)) return null
  return { from: start, to: pos, insert: `/* ${match[2]} */` }
}
