import type { SyntaxNode, Tree } from '@lezer/common'
import { citationGroups, groupExtent, scanCitations } from './citations'
import { parseTypst } from './parser'
import type { QuoteMarks } from './quoteStyle'
import { smartGlyph, smartQuotes } from './smartQuotes'
import { scanCrossRefs } from './targets'

/**
 * The last lines of a sheet before a place in it, as they read: what the welcome screen shows of
 * the project left last. It is the end of the paragraph the caret stands in, or of the last one
 * above it; headings, figures, tables, comments and notes are passed over. Words, with their
 * emphasis; a citation or a reference is a piece of its own, named by whoever draws it.
 */

/** A work in a citation: its key, what its brackets hold, its form, and the words before it. */
export interface CitedWork {
  key: string
  supplement: string | null
  form: string | null
  before: string
}

export type LinePiece =
  | { kind: 'text'; text: string; italic?: boolean; bold?: boolean }
  | { kind: 'cite'; works: CitedWork[] }
  | { kind: 'ref'; label: string }

/** About as many characters as the screen has room for: what is further up is not seen. */
const MOST_CHARS = 600
/** Content in calls (`#smallcaps[…]`) is read this deep. */
const MAX_DEPTH = 6

/** Calls that print nothing in the line, or something that is no words of it. */
const LEFT_OUT = new Set(['footnote', 'figure', 'table', 'grid', 'image', 'box', 'metadata'])

interface Span {
  from: number
  to: number
}

/**
 * The paragraphs and list items of `text` between `from` and `to`, in their order. A block quote
 * gives those of its own content.
 */
function paragraphs(tree: Tree, text: string, from: number, to: number, depth = 0): Span[] {
  const out: Span[] = []
  let open: Span | null = null
  const close = (): void => {
    if (open) out.push(open)
    open = null
  }
  let at = from
  while (at < to) {
    const next = text.indexOf('\n', at)
    let end = next < 0 || next > to ? to : next
    const start = at + /^[ \t]*/.exec(text.slice(at, end))![0].length
    at = end + 1
    if (start >= end) {
      close()
      continue
    }
    const node = nodeAt(tree, start)
    // What begins in this line and ends in a later one takes the lines between along.
    const whole = node && node.to > end ? lineEnd(text, node.to, to) : end
    const alone = node !== null && text.slice(node.to, whole).trim() === ''
    if (whole > end) {
      end = whole
      at = end + 1
    }
    if (node?.name === 'Heading' || node?.name === 'CodeLine') {
      close()
      continue
    }
    if (node?.name === 'ListItem' || node?.name === 'TermItem') {
      close()
      const sign = node.getChild('ListMark') ?? node.getChild('TermMark')
      out.push({ from: sign?.to ?? start, to: end })
      continue
    }
    if (node && alone && (node.name === 'LineComment' || node.name === 'BlockComment')) continue
    if (node && isBlock(node, text)) {
      close()
      const content = node.getChild('Content')
      if (nameOf(node, text) === 'quote' && content && depth < MAX_DEPTH)
        out.push(...paragraphs(tree, text, content.from + 1, content.to - 1, depth + 1))
      continue
    }
    open = open ? { from: open.from, to: end } : { from: start, to: end }
  }
  close()
  return out
}

/** The outermost node that starts at `pos`, below the content the place is in. */
function nodeAt(tree: Tree, pos: number): SyntaxNode | null {
  let node: SyntaxNode | null = tree.resolveInner(pos, 1)
  let found: SyntaxNode | null = null
  while (node && node.name !== 'Document' && node.name !== 'Content') {
    if (node.from === pos) found = node
    node = node.parent
  }
  return found
}

const lineEnd = (text: string, pos: number, to: number): number => {
  const next = text.indexOf('\n', pos)
  return next < 0 || next > to ? to : next
}

const nameOf = (node: SyntaxNode, text: string): string => {
  const name = node.getChild('FuncName')
  return name ? text.slice(name.from, name.to) : ''
}

/** Something set apart from the paragraphs: a figure, a block quote, a code block, a formula on its own lines. */
function isBlock(node: SyntaxNode, text: string): boolean {
  if (node.name === 'CodeBlock') return true
  if (node.name === 'Raw') return text.startsWith('```', node.from)
  if (node.name === 'Math') return /^\$\s/.test(text.slice(node.from, node.from + 2))
  if (node.name !== 'Expression') return false
  const name = nameOf(node, text)
  if (name === 'quote') {
    const args = node.getChild('Args')
    return args !== null && /\bblock\s*:\s*true\b/.test(text.slice(args.from, args.to))
  }
  return ['figure', 'table', 'grid', 'image', 'divider', 'pagebreak', 'v'].includes(name)
}

/** The pieces of one paragraph, up to `stop`. */
function read(tree: Tree, text: string, span: Span, stop: number, marks: QuoteMarks): LinePiece[] {
  const out: LinePiece[] = []
  const add = (words: string, style: { italic: boolean; bold: boolean }): void => {
    if (words === '') return
    const last = out.at(-1)
    if (last?.kind === 'text' && !!last.italic === style.italic && !!last.bold === style.bold)
      last.text += words
    else
      out.push({
        kind: 'text',
        text: words,
        ...(style.italic ? { italic: true } : {}),
        ...(style.bold ? { bold: true } : {}),
      })
  }
  const quotes = new Map(
    smartQuotes(tree, text, span.from, span.to).map((mark) => [mark.at, smartGlyph(mark, marks)]),
  )
  /** The words from `from` to `to`, as they print. */
  const words = (from: number, to: number): string => {
    let said = ''
    for (let i = from; i < Math.min(to, stop); i += 1) said += quotes.get(i) ?? text[i]!
    return said
      .replace(/---/g, '—')
      .replace(/--/g, '–')
      .replace(/\.\.\./g, '…')
      .replace(/~/g, '\u00a0')
      .replace(/-\?/g, '')
      .replace(/\s*\n\s*/g, ' ')
  }

  // Citations and references claim their whole extent, whatever nodes they are made of.
  const claims = new Map<number, { to: number; piece: LinePiece }>()
  for (const group of citationGroups(scanCitations(tree, text), text)) {
    const extent = groupExtent(group)
    claims.set(extent.from, {
      to: extent.to,
      piece: {
        kind: 'cite',
        works: group.map(({ key, supplement, form, prefix }) => ({
          key,
          supplement,
          form,
          before: prefix ?? '',
        })),
      },
    })
  }
  for (const ref of scanCrossRefs(tree, text))
    claims.set(ref.from, { to: ref.to, piece: { kind: 'ref', label: ref.label } })
  const inOrder = [...claims].sort(([a], [b]) => a - b)

  type Style = { italic: boolean; bold: boolean }
  /**
   * The words from `from` to `to`, and the citations that begin among them (the brackets of a block
   * of citations, `#[vgl. @kant]`, are no node of their own). Gives where it got to: behind the
   * last citation, which may be further than `to`.
   */
  const flow = (from: number, to: number, style: Style): number => {
    let at = from
    for (const [start, claim] of inOrder) {
      if (start < at || start >= to || start >= stop) continue
      add(words(at, start), style)
      out.push(claim.piece)
      at = claim.to
    }
    if (at >= to) return at
    add(words(at, to), style)
    return to
  }

  const walk = (
    parent: SyntaxNode | null,
    from: number,
    to: number,
    style: Style,
    depth: number,
  ): void => {
    let at = from
    for (let node = parent?.firstChild ?? null; node; node = node.nextSibling) {
      if (node.to <= at) continue
      if (node.from >= to || node.from >= stop) break
      if (node.from < at) continue // inside what a citation claimed
      // The node itself may be a citation, or begin one.
      at = flow(at, claims.has(node.from) ? node.from + 1 : node.from, style)
      if (at > node.from) continue
      at = node.to
      const inner = { from: node.from + 1, to: node.to - 1 }
      switch (node.name) {
        case 'Emphasis':
          walk(node, inner.from, inner.to, { ...style, italic: !style.italic }, depth + 1)
          break
        case 'Strong':
          walk(node, inner.from, inner.to, { ...style, bold: true }, depth + 1)
          break
        case 'Highlight':
          walk(node, inner.from + 1, inner.to - 1, style, depth + 1)
          break
        case 'Escape':
          add(text.slice(node.from + 1, node.to), style)
          break
        case 'Url':
          add(text.slice(node.from, Math.min(node.to, stop)), style)
          break
        case 'Math':
          add(text.slice(inner.from, inner.to).trim(), { ...style, italic: true })
          break
        case 'Raw':
          add(text.slice(node.from, node.to).replace(/^`+|`+$/g, ''), style)
          break
        case 'TermColon':
          add(' ', style)
          break
        case 'Expression': {
          const content = node.getChild('Content')
          if (content && depth < MAX_DEPTH && !LEFT_OUT.has(nameOf(node, text)))
            walk(content, content.from + 1, content.to - 1, style, depth + 1)
          break
        }
        // A comment, a label, a line break, the marks of emphasis: nothing that is read.
        default:
      }
    }
    if (at < to) flow(at, to, style)
  }

  // The children of what holds the paragraph: the sheet, a list item, the content of a quote.
  let holder: SyntaxNode = tree.resolveInner(span.from, 1)
  while (holder.parent && (holder.from > span.from || holder.to < span.to || !holds(holder)))
    holder = holder.parent
  walk(holder, span.from, span.to, { italic: false, bold: false }, 0)
  return out
}

const holds = (node: SyntaxNode): boolean =>
  ['Document', 'Content', 'ListItem', 'TermItem'].includes(node.name)

/** The end of the pieces, about `most` characters, cut where a word begins; single spaces only. */
function tail(pieces: readonly LinePiece[], most: number): LinePiece[] {
  const out: LinePiece[] = []
  let room = most
  for (const piece of [...pieces].reverse()) {
    if (room <= 0) break
    if (piece.kind !== 'text') {
      out.unshift(piece)
      room -= 20
      continue
    }
    let text = piece.text.replace(/[ \t]+/g, ' ')
    if (text.length > room) text = text.slice(text.length - room).replace(/^\S*\s/, '')
    room -= text.length
    out.unshift({ ...piece, text })
  }
  const [first] = out
  if (first?.kind === 'text') out[0] = { ...first, text: first.text.trimStart() }
  const last = out.at(-1)
  if (last?.kind === 'text') out[out.length - 1] = { ...last, text: last.text.trimEnd() }
  return out.filter((piece) => piece.kind !== 'text' || piece.text !== '')
}

/**
 * The last lines before `caret`, a position as an editor counts (a line ending is one character).
 * Empty when there are no words above it.
 */
export function lastLines(source: string, caret: number, marks: QuoteMarks): LinePiece[] {
  const text = source.replace(/\r\n?/g, '\n')
  const at = Math.max(0, Math.min(caret, text.length))
  const tree = parseTypst(text)
  const above = paragraphs(tree, text, 0, text.length).filter((span) => span.from < at)
  for (const span of above.reverse()) {
    const pieces = tail(read(tree, text, span, Math.min(at, span.to), marks), MOST_CHARS)
    if (pieces.length > 0) return pieces
  }
  return []
}
