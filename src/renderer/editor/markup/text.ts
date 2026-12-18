import type { EditorState, Text } from '@codemirror/state'
import { Decoration } from '@codemirror/view'
import type { SyntaxNode, Tree } from '@lezer/common'
import { commentWords } from '@core/typst/comments'
import { isLayoutComment } from '@core/typst/figureLayout'
import type { AtomicUnit } from '../atomicKeys'
import { activeCommentField, commentConfig, commentField, commentsBeside } from '../commentState'
import { hidden, mark } from './builder'
import type { Builder, Call } from './builder'
import { labelsFacet } from './facets'
import type { MarkupLabels } from './facets'
import { CommentMarker, CommentPill, ListMarker, TermGap, TermPlaceholder } from './widgets'

/**
 * The simple markup: headings, highlights, lists, comments, labels, links, and the functions that
 * format their content (`#emph`, `#sub`, …). Everything else that a call can be (a citation, a
 * quote, an image) is drawn by its own part before a call reaches `call` here.
 */

/** The class of the content of the formatting functions. */
const CONTENT_CLASS = new Map([
  ['emph', 'cm-emphasis'],
  ['strong', 'cm-strong'],
  ['sub', 'cm-sub'],
  ['super', 'cm-super'],
  ['smallcaps', 'cm-smallcaps'],
])

/** The functions drawn as styled text with their wrapper hidden. */
const HIDDEN_WRAPPER = new Set(['sub', 'super', 'smallcaps'])

interface ListInfo {
  /** Text shown instead of the marker: a bullet or a number. */
  label: string
  /** Nesting level, 1 and up. */
  level: number
}

/** Numbers and levels for all list items, by marker position. Numbering restarts after other text. */
function listInfo(state: EditorState, items: SyntaxNode[]): Map<number, ListInfo> {
  const info = new Map<number, ListInfo>()
  const stack: { indent: number; count: number }[] = []
  let previousEnd = -1
  for (const item of items) {
    const line = state.doc.lineAt(item.from)
    const indent = item.from - line.from
    if (previousEnd >= 0 && /\S/.test(state.doc.sliceString(previousEnd, line.from)))
      stack.length = 0
    while (stack.length > 0 && stack[stack.length - 1]!.indent > indent) stack.pop()
    if (stack.length === 0 || stack[stack.length - 1]!.indent < indent)
      stack.push({ indent, count: 0 })
    const level = stack[stack.length - 1]!
    const numbered = state.doc.sliceString(item.from, item.from + 1) === '+'
    if (numbered) level.count += 1
    info.set(item.from, {
      label: numbered ? `${level.count}.` : '•',
      level: Math.min(stack.length, 5),
    })
    previousEnd = item.to
  }
  return info
}

/**
 * The hidden part of a heading's label: the label `<sec-…>` that ends its text, with the spaces
 * before it. Null for any other label, which stays visible.
 */
function headingLabelSpan(node: SyntaxNode, doc: Text): { from: number; to: number } | null {
  if (node.parent?.name !== 'Heading') return null
  if (!doc.sliceString(node.from + 1, node.from + 5).startsWith('sec-')) return null
  for (let next = node.nextSibling; next; next = next.nextSibling)
    if (next.name !== 'LineComment' && next.name !== 'BlockComment') return null
  let from = node.from
  while (from > 0 && /[ \t]/.test(doc.sliceString(from - 1, from))) from -= 1
  return { from, to: node.to }
}

/** The margin has room for the signs of the levels the app offers; deeper ones stand in the line. */
const HANGING_LEVELS = 4

export class TextMarkup {
  private readonly labels: MarkupLabels
  private readonly lists: Map<number, ListInfo>
  /** The starts of the comments whose words stand beside the text: each is a symbol at its place. */
  private readonly beside: ReadonlySet<number>
  private readonly activeComment: number | null

  constructor(
    private readonly b: Builder,
    tree: Tree,
  ) {
    this.labels = b.state.facet(labelsFacet)
    const items: SyntaxNode[] = []
    tree.iterate({
      enter: (ref) => {
        if (ref.name === 'ListItem') items.push(ref.node)
      },
    })
    this.lists = listInfo(b.state, items)
    this.beside = new Set(
      commentsBeside(b.state) ? b.state.field(commentField, false)?.map((c) => c.from) : [],
    )
    this.activeComment = b.state.field(activeCommentField, false) ?? null
  }

  heading(node: SyntaxNode): void {
    const level =
      Math.min(node.getChild('HeadingMark')?.to ?? node.from + 1, node.from + 6) - node.from
    this.b.addLine(`cm-heading cm-heading-${level}`, node.from, node.from)
  }

  /**
   * The signs of a heading hang in the margin, with the space behind them, so that its words start
   * on the edge the paragraphs start on. With Quelltext on the line is as it is written.
   */
  headingMark(node: SyntaxNode): void {
    const { b } = this
    const level = node.to - node.from
    const line = b.doc.lineAt(node.from)
    const space = /^[ \t]*/.exec(line.text.slice(node.to - line.from))![0].length
    if (b.showSource || level > HANGING_LEVELS || space !== 1) b.marker(node.from, node.to)
    else b.add(mark(`cm-marker cm-heading-sign cm-heading-sign-${level}`), node.from, node.to + 1)
  }

  /** `::marked words::`: the caret anywhere in them shows both delimiters, so they are seen together. */
  highlight(node: SyntaxNode): void {
    const { b } = this
    const open = node.firstChild
    const close = node.lastChild
    if (!open || !close || open === close) return
    b.add(mark('cm-highlight'), open.to, close.from)
    if (b.showSource || b.touches(node.from, node.to)) {
      b.marker(open.from, open.to)
      b.marker(close.from, close.to)
    } else {
      b.ranges.push(hidden.range(open.from, open.to))
      b.ranges.push(hidden.range(close.from, close.to))
    }
  }

  /**
   * A line break the reader sees (`\\` at the end of a line): the line after it follows without
   * space, as in the PDF, and the backslash shows only while the caret touches it.
   */
  lineBreak(node: SyntaxNode): void {
    const { b } = this
    if (b.showSource || b.touches(node.from, node.to)) b.marker(node.from, node.to)
    else b.ranges.push(hidden.range(node.from, node.to))
  }

  /**
   * An escaped character (a backslash before `#` or `@`, as a paste writes them) is drawn as the
   * character the PDF prints; the backslash shows only while the caret touches it.
   */
  escape(node: SyntaxNode): void {
    const { b } = this
    if (b.showSource || b.touches(node.from, node.to)) b.marker(node.from, node.from + 1)
    else b.ranges.push(hidden.range(node.from, node.from + 1))
  }

  /** A list item is indented by its level; its marker is a bullet or a number until the caret touches it. */
  listItem(node: SyntaxNode): void {
    const { b } = this
    const info = this.lists.get(node.from)
    b.addLine(`cm-list cm-list-${info?.level ?? 1}`, node.from, node.to)
    const listMark = node.getChild('ListMark')
    if (!listMark || !info) return
    if (b.showSource || b.touches(listMark.from, listMark.to)) b.marker(listMark.from, listMark.to)
    else
      b.ranges.push(
        Decoration.replace({ widget: new ListMarker(info.label) }).range(
          listMark.from,
          listMark.to,
        ),
      )
  }

  /**
   * An item of a term list, `/ Term: Description`: the term in bold, a space in place of the colon,
   * and the description behind it, with the lines after the first indented. Neither the slash nor
   * the colon shows, and the caret cannot enter them: an item without its colon would not be one.
   * Backspace at the start of the term makes the item text again (the colon then stays as the colon
   * it reads as, where both parts have words), and next to the colon the caret steps over it. An
   * empty term says what goes there, and so does the empty description of the item the caret is in.
   */
  termItem(node: SyntaxNode): void {
    const { b } = this
    const { doc } = b
    const first = doc.lineAt(node.from)
    b.addLine('cm-term', node.from, node.from)
    if (node.to > first.to) b.addLine('cm-term-more', first.to + 1, node.to)
    const slash = node.getChild('TermMark')
    const colon = node.getChild('TermColon')
    if (!slash || !colon) return
    const skip = (from: number): number => {
      let at = from
      while (at < first.to && /[ \t]/.test(doc.sliceString(at, at + 1))) at += 1
      return at
    }
    const termFrom = Math.min(skip(slash.to), colon.from)
    const descriptionFrom = skip(colon.to)
    let nameEnd = colon.from
    while (nameEnd > termFrom && /[ \t]/.test(doc.sliceString(nameEnd - 1, nameEnd))) nameEnd -= 1
    b.add(mark('cm-term-name'), termFrom, nameEnd)
    if (b.showSource) {
      b.marker(slash.from, slash.to)
      b.marker(colon.from, colon.to)
      return
    }
    const noName = nameEnd === termFrom
    const noDescription = doc.sliceString(descriptionFrom, node.to).trim() === ''
    b.addHidden(slash.from, termFrom, {
      from: slash.from,
      to: termFrom,
      block: false,
      // As the style "Fließtext" would: the slash goes, and the colon with a part that is empty.
      unwrap: noName
        ? [
            [slash.from, descriptionFrom],
            [descriptionFrom, descriptionFrom],
          ]
        : [[slash.from, termFrom], noDescription ? [nameEnd, first.to] : [termFrom, termFrom]],
      edge: {
        outer: slash.from,
        inner: termFrom,
        out: first.from > 0 ? first.from - 1 : termFrom,
      },
    })
    if (noName && this.labels.term)
      b.ranges.push(
        Decoration.widget({ widget: new TermPlaceholder(this.labels.term, true), side: 1 }).range(
          termFrom,
        ),
      )
    b.addWidget(new TermGap(), colon.from, descriptionFrom, {
      from: colon.from,
      to: descriptionFrom,
      block: false,
      pass: true,
    })
    if (
      noDescription &&
      this.labels.termDescription &&
      !b.state.readOnly &&
      b.touches(node.from, node.to)
    )
      b.ranges.push(
        Decoration.widget({
          widget: new TermPlaceholder(this.labels.termDescription, false),
          side: 1,
        }).range(descriptionFrom),
      )
  }

  /**
   * A `/* … *\/` comment is a small pill until the caret touches it, or, while comments are shown
   * beside the text, a symbol at its place that the caret cannot enter (its words are in a card in
   * the margin, and are written there). A `//` comment is never hidden: it stays as written, and
   * its whole line has a grey ground. The comment that says where a figure stands is the figure's
   * own: it is under the figure's drawing, and where the figure shows as source it does too.
   */
  comment(node: SyntaxNode): void {
    const { b } = this
    if (node.name === 'LineComment') {
      b.addLine('cm-comment-line', node.from, node.from)
      b.add(mark('cm-comment-line-text'), node.from, node.to)
      return
    }
    const source = b.doc.sliceString(node.from, node.to)
    if (isLayoutComment(source)) {
      b.add(mark('cm-comment'), node.from, node.to)
      return
    }
    const text = commentWords(source)
    if (this.beside.has(node.from)) {
      if (b.revealed(node.from, node.to)) b.add(mark('cm-comment'), node.from, node.to)
      const marker = new CommentMarker(
        text,
        b.state.facet(commentConfig).labels.marker(text),
        this.activeComment === node.from,
        b.selected(node.from, node.to),
      )
      b.addWidget(marker, node.from, node.to, { from: node.from, to: node.to, block: false })
      return
    }
    if (b.showSource || b.touches(node.from, node.to)) {
      b.add(mark('cm-comment'), node.from, node.to)
      return
    }
    b.ranges.push(
      Decoration.replace({ widget: new CommentPill(text, this.labels.comment(text)) }).range(
        node.from,
        node.to,
      ),
    )
  }

  /**
   * The label of a heading is the anchor of its cross-references: the app writes it and the text
   * does not show it. It is hidden for good, like the wrapper of a block quote. Other labels show.
   */
  label(node: SyntaxNode): void {
    const { b } = this
    const span = headingLabelSpan(node, b.doc)
    if (!span || b.showSource) {
      b.add(mark('cm-label'), node.from, node.to)
      return
    }
    const line = b.doc.lineAt(node.to)
    const unit: AtomicUnit = {
      from: span.from,
      to: span.to,
      block: false,
      silent: true,
      ...(line.to === node.to
        ? {
            edge: {
              outer: node.to,
              inner: span.from,
              out: line.to < b.doc.length ? line.to + 1 : span.from,
            },
          }
        : {}),
    }
    b.addHidden(span.from, span.to, unit)
  }

  /**
   * `#link("…")[words]`: the syntax is never shown, not even at the caret. The words show as a link,
   * the caret steps over the hidden wrapper, and Backspace or Delete next to it takes the link off and
   * keeps the words. The address is changed with the Hyperlink tool, or in "Quelltext".
   */
  link({ node, name, open, close }: Call): boolean {
    const { b } = this
    if (name !== 'link' || !open || !close) return false
    if (b.showSource) {
      b.marker(node.from, open.to)
      b.marker(close.from, close.to)
    } else {
      const unit = unwrapUnit(node, open, close)
      b.addHidden(node.from, open.to, unit)
      b.addHidden(close.from, close.to, unit)
    }
    b.add(mark('cm-link'), open.to, close.from)
    return true
  }

  /**
   * Subscript, superscript, and small caps: the wrapper is hidden, Backspace next to it takes the
   * format off and keeps the text.
   */
  format({ node, name, args, open, close }: Call): boolean {
    const { b } = this
    if (!open || !close || args || b.showSource || !HIDDEN_WRAPPER.has(name)) return false
    const unit = unwrapUnit(node, open, close)
    b.addHidden(node.from, open.to, unit)
    b.addHidden(close.from, close.to, unit)
    b.add(mark(CONTENT_CLASS.get(name)!), open.to, close.from)
    return true
  }

  /** Any other call shows as source: its name in the accent, its arguments and brackets dimmed. */
  call({ node, name, nameNode, args, open, close }: Call): void {
    const { b } = this
    if (nameNode) b.add(mark('cm-func'), node.from, nameNode.to)
    if (args) b.add(mark('cm-args'), args.from, args.to)
    if (!open || !close) return
    b.marker(open.from, open.to)
    b.marker(close.from, close.to)
    const content = CONTENT_CLASS.get(name)
    if (content) b.add(mark(content), open.to, close.from)
  }
}

/** A wrapper that Backspace or Delete next to it takes off, keeping the words inside. */
function unwrapUnit(node: SyntaxNode, open: SyntaxNode, close: SyntaxNode): AtomicUnit {
  return {
    from: node.from,
    to: node.to,
    block: false,
    unwrap: [
      [node.from, open.to],
      [close.from, close.to],
    ],
  }
}
