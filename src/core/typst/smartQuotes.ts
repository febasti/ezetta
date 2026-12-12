import type { SyntaxNode, Tree } from '@lezer/common'
import type { QuoteMarks } from './quoteStyle'

/**
 * Quotation marks typed as `"` and `'`: Typst's smart quotes. The file keeps the straight mark, and
 * Typst decides, as it sets the paragraph, whether a mark opens or closes, and sets the marks of the
 * project's kind (`#set smartquote`). The editor draws each mark as the PDF prints it, so it reads
 * this the way the compiler does: `smartQuotes` is Typst's rule (`SmartQuoter` in typst-library),
 * run over the text of each paragraph, and was checked against Typst 0.15.1.
 *
 * The rule, for each mark in a paragraph, with the character printed right before it:
 *   - after a digit, unless the last quotation still open is of this kind: a prime (`5"` is 5″);
 *   - `'` after a letter or an object (a formula, a box), unless a single quotation is open: an
 *     apostrophe;
 *   - when the last quotation still open is of this kind and the mark does not follow a space, a
 *     line break or an opening bracket: it closes that quotation;
 *   - otherwise it opens one.
 * So `x"Ja"` opens, a `"` inside `"…"` opens a second double quotation (Typst does not switch to the
 * inner marks), and `'s` or `'89` at the start of a word opens a single quotation. What the writer
 * types is set right where it is typed (`quoteTyping`): those are the cases it writes differently.
 *
 * A mark written as a quotation mark of its own (`„`, `»`, `’`) is a fixed mark: Typst prints it as
 * it is, and it is not read here. `\"` is a straight mark, printed straight.
 */

export type SmartRole = 'open' | 'close' | 'apostrophe' | 'prime'

export interface SmartMark {
  /** Where the `"` or `'` stands in the text. */
  at: number
  double: boolean
  role: SmartRole
  /** The mark it pairs with: the closing one of an opening mark, the opening one of a closing mark. */
  partner: number | null
}

/** Functions whose content is part of the paragraph they stand in (the rest set content apart). */
const INLINE = new Set([
  'quote',
  'emph',
  'strong',
  'text',
  'highlight',
  'underline',
  'overline',
  'strike',
  'smallcaps',
  'sub',
  'super',
  'link',
  'upper',
  'lower',
  'lang',
])
/** Functions that stand in a paragraph as an object, like a formula: a box, a picture. */
const OBJECTS = new Set(['box', 'image', 'math.equation', 'circle', 'rect', 'square', 'ellipse'])
/** Functions that print nothing in the paragraph: spacing, a label, a comment of the app's. */
const SILENT = new Set(['h', 'metadata', 'label', 'hide', 'place', 'counter', 'state', 'v'])

/** The character Typst sees for an object in a paragraph. */
const OBJECT = '\uFFFC'
/** What a footnote's mark and a citation print: a digit (a footnote) or a bracket ends them. */
const FOOTNOTE = '1'
const CITATION = ')'
/** What a quotation mark of a `#quote` prints: neither a space nor a letter. */
const QUOTE_GLYPH = '\u201C'

const NEWLINES = new Set(['\n', '\r', '\u2028', '\u2029', '\u0085', '\u000B', '\u000C'])
const isNewline = (c: string): boolean => NEWLINES.has(c)
const isOpeningBracket = (c: string): boolean => c === '(' || c === '[' || c === '{'
const isWhitespace = (c: string): boolean => /\s/u.test(c)
const isNumeric = (c: string): boolean => /\p{N}/u.test(c)
const isAlphabetic = (c: string): boolean => /\p{Alphabetic}/u.test(c)
const isHighSurrogate = (c: string): boolean => c >= '\uD800' && c <= '\uDBFF'
const isLowSurrogate = (c: string): boolean => c >= '\uDC00' && c <= '\uDFFF'
/** The last character of `text`, both halves of one outside the BMP. */
const lastCharacter = (text: string): string =>
  text.length > 1 && isLowSurrogate(text.at(-1)!) && isHighSurrogate(text.at(-2)!)
    ? text.slice(-2)
    : text.slice(-1)

/** Typst's `SmartQuoter`: one per paragraph. */
class Quoter {
  private readonly open: SmartMark[] = []
  /** The last character printed in the paragraph, or null at its start. */
  before: string | null = null

  constructor(private readonly out: SmartMark[]) {}

  /** The quotations open at this point of the paragraph, the outermost first. */
  get opened(): readonly SmartMark[] {
    return this.open
  }

  /** What a mark would be here. */
  role(double: boolean): SmartRole {
    const top = this.open.at(-1)
    const opened = top ? top.double : null
    const before = this.before ?? ' '
    if (isNumeric(before) && opened !== double) return 'prime'
    if (!double && opened !== false && (isAlphabetic(before) || before === OBJECT))
      return 'apostrophe'
    if (
      opened === double &&
      !isWhitespace(before) &&
      !isNewline(before) &&
      !isOpeningBracket(before)
    )
      return 'close'
    return 'open'
  }

  quote(at: number, double: boolean): void {
    const mark: SmartMark = { at, double, role: this.role(double), partner: null }
    if (mark.role === 'close') {
      const opener = this.open.pop()!
      opener.partner = at
      mark.partner = opener.at
    } else if (mark.role === 'open') this.open.push(mark)
    this.out.push(mark)
    this.before = mark.role === 'apostrophe' ? '\u2019' : mark.role === 'prime' ? '\u2032' : '"'
  }

  text(c: string): void {
    this.before = c
  }
}

const ESCAPE_UNICODE = /^\\u\{([0-9a-fA-F]+)\}/

/**
 * The smart quotes of the text between `from` and `to` (all of it by default), in order. The text is
 * read from the start of the paragraph `from` is in to the end of the one `to` is in, so every mark
 * in the range has its partner if it has one; `paragraphs` gives all the marks of those paragraphs.
 */
export function smartQuotes(
  tree: Tree,
  doc: string,
  from = 0,
  to = doc.length,
  paragraphs = false,
): SmartMark[] {
  const start = paragraphStart(tree, doc, from)
  const end = paragraphEnd(tree, doc, to)
  const out: SmartMark[] = []
  const read = new Reader(doc, out)
  read.flow(tree.topNode, start, end)
  return paragraphs || (start === from && end === to)
    ? out
    : out.filter((m) => m.at >= from && m.at < to)
}

/**
 * Where the paragraphs that `from` and `to` are in start and end: the stretch `smartQuotes` reads.
 * Marks outside it do not depend on the text inside it.
 */
export function paragraphBounds(
  tree: Tree,
  doc: string,
  from: number,
  to: number,
): [number, number] {
  return [paragraphStart(tree, doc, from), paragraphEnd(tree, doc, to)]
}

/** What a quotation mark typed at `pos` would be, and the quotations open there, the outermost first. */
export function quoteStateAt(
  tree: Tree,
  doc: string,
  pos: number,
): { open: readonly SmartMark[]; role: (double: boolean) => SmartRole } {
  const start = paragraphStart(tree, doc, pos)
  const read = new Reader(doc, [], pos)
  read.flow(tree.topNode, start, pos)
  const quoter = read.at
  return { open: quoter.opened, role: (double) => quoter.role(double) }
}

const BLANK = /\n[ \t]*\n/g

/** Whether a blank line at `pos` is between paragraphs of the sheet, not inside some element. */
export const atTop = (tree: Tree, pos: number): boolean =>
  tree.resolveInner(pos, 1).name === 'Document'

function paragraphStart(tree: Tree, doc: string, pos: number): number {
  if (pos <= 0) return 0
  let at = pos
  for (;;) {
    const blank = doc.lastIndexOf('\n', at - 1)
    if (blank < 0) return 0
    // A blank line: a line break with only spaces before the one before it.
    const lineStart = doc.lastIndexOf('\n', blank - 1)
    if (lineStart >= 0 && doc.slice(lineStart + 1, blank).trim() === '' && atTop(tree, blank))
      return blank + 1
    at = blank
  }
}

function paragraphEnd(tree: Tree, doc: string, pos: number): number {
  if (pos >= doc.length) return doc.length
  BLANK.lastIndex = pos
  for (let found = BLANK.exec(doc); found; found = BLANK.exec(doc))
    if (atTop(tree, found.index)) return found.index
  return doc.length
}

/** Reads the text as Typst sets it, paragraph by paragraph, and runs the quoter over it. */
class Reader {
  private quoter: Quoter
  /** The quoter of the paragraph `limit` is in, once the reading got there. */
  private reached: Quoter | null = null

  /** `limit`: where the reading stops (`quoteStateAt`). */
  constructor(
    private readonly doc: string,
    private readonly out: SmartMark[],
    private readonly limit = Infinity,
  ) {
    this.quoter = new Quoter(out)
  }

  /** The quoter at the limit, or where the reading ended. */
  get at(): Quoter {
    return this.reached ?? this.quoter
  }

  /** A paragraph ends: the next mark starts a new one. */
  private fresh(): void {
    this.quoter = new Quoter(this.out)
  }

  /** Content set apart (a footnote, a heading, a caption): a paragraph of its own, then the old one. */
  private apart(node: SyntaxNode, from: number, to: number): void {
    const outer = this.quoter
    this.fresh()
    this.flow(node, from, to)
    this.quoter = outer
  }

  /** The children of `parent` between `from` and `to`, and the text between them. */
  flow(parent: SyntaxNode, from: number, to: number): void {
    let at = from
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (this.reached) return
      if (child.to <= from) continue
      if (child.from >= to) break
      if (child.from > at) this.text(at, child.from)
      if (this.reached) return
      if (child.from >= this.limit) {
        this.reached = this.quoter
        return
      }
      this.node(child)
      at = Math.max(at, child.to)
    }
    if (at < to) this.text(at, to)
    if (to >= this.limit && !this.reached) this.reached = this.quoter
  }

  private text(from: number, end: number): void {
    const { doc } = this
    const to = Math.min(end, this.limit)
    let newlines = 0
    for (let i = from; i < to; i += 1) {
      const c = doc[i]!
      if (c === '\n') {
        newlines += 1
        // A blank line ends the paragraph.
        if (newlines >= 2) this.fresh()
        continue
      }
      if (c === ' ' || c === '\t' || c === '\r') {
        if (newlines === 0) this.quoter.text(' ')
        continue
      }
      if (newlines > 0) {
        if (newlines === 1) this.quoter.text(' ')
        newlines = 0
      }
      if (c === '"' || c === "'") this.quoter.quote(i, c === '"')
      else if (c === '~') this.quoter.text('\u00A0')
      else if (isLowSurrogate(c) && i > from && isHighSurrogate(doc[i - 1]!))
        // A character outside the BMP is two units: its first half was passed on its own.
        this.quoter.text(doc.slice(i - 1, i + 1))
      else this.quoter.text(c)
    }
    if (newlines === 1) this.quoter.text(' ')
    if (end >= this.limit && !this.reached) this.reached = this.quoter
  }

  private node(node: SyntaxNode): void {
    const { doc, quoter } = this
    switch (node.name) {
      case 'Emphasis':
      case 'Strong':
      case 'Highlight':
        this.flow(node, node.from, node.to)
        return
      case 'EmphasisMark':
      case 'StrongMark':
      case 'HighlightMark':
      case 'ContentMark':
      case 'LineComment':
      case 'BlockComment':
      case 'Label':
      case 'CodeLine':
      case 'CodeBlock':
        return
      case 'Escape': {
        const unicode = ESCAPE_UNICODE.exec(doc.slice(node.from, node.from + 12))
        if (unicode) quoter.text(String.fromCodePoint(parseInt(unicode[1]!, 16)))
        else quoter.text(doc[node.from + 1] ?? '\\')
        return
      }
      case 'Linebreak':
        quoter.text('\u2028')
        return
      case 'Math':
        // `$ x $` with spaces inside is a formula of its own: the paragraph ends around it.
        if (/^\$\s/.test(doc.slice(node.from, node.from + 2)) && node.to - node.from > 2) {
          this.fresh()
          return
        }
        quoter.text(OBJECT)
        return
      case 'Raw': {
        const text = doc.slice(node.from, node.to)
        if (text.startsWith('```') && text.includes('\n')) {
          this.fresh()
          return
        }
        const inner = text.replace(/^`+|`+$/g, '')
        if (inner !== '') quoter.text(lastCharacter(inner))
        return
      }
      case 'Url':
        quoter.text(lastCharacter(doc.slice(node.from, node.to)))
        return
      case 'Ref':
        // A citation `@key` prints a bracket or a name, a reference to a section a number.
        quoter.text(
          /^@(?:sec|fig|tbl|eq|lst)-/.test(doc.slice(node.from, node.to)) ? '1' : CITATION,
        )
        return
      case 'Heading':
      case 'ListItem':
      case 'TermItem':
        this.fresh()
        this.flow(node, node.from, node.to)
        this.fresh()
        return
      case 'Expression':
        this.expression(node)
        return
      default:
        this.flow(node, node.from, node.to)
    }
  }

  private expression(node: SyntaxNode): void {
    const { doc, quoter } = this
    const nameNode = node.getChild('FuncName')
    const name = nameNode ? doc.slice(nameNode.from, nameNode.to) : ''
    const args = node.getChild('Args')
    const contents = node.getChildren('Content')
    const block = args !== null && /block\s*:\s*true/.test(doc.slice(args.from, args.to))
    if (name === 'quote' && !block) {
      quoter.text(QUOTE_GLYPH)
      for (const content of contents) this.flow(content, content.from, content.to)
      quoter.text(QUOTE_GLYPH)
      return
    }
    if (INLINE.has(name)) {
      for (const content of contents) this.flow(content, content.from, content.to)
      return
    }
    if (name === 'footnote') {
      for (const content of contents) this.apart(content, content.from, content.to)
      quoter.text(FOOTNOTE)
      return
    }
    if (name === 'cite') {
      quoter.text(CITATION)
      return
    }
    if (OBJECTS.has(name)) {
      for (const content of contents) this.apart(content, content.from, content.to)
      quoter.text(OBJECT)
      return
    }
    if (SILENT.has(name)) return
    if (name.startsWith('sym.') || name.startsWith('emoji.')) {
      quoter.text('*')
      return
    }
    // Anything else (a figure, a table, a block quote, a divider) stands apart from the text around
    // it, and its content is set apart too.
    this.fresh()
    for (const content of contents) this.apart(content, content.from, content.to)
    this.fresh()
  }
}

/** The glyph Typst prints for a smart quote, in the marks of the project's kind. */
export function smartGlyph(mark: Pick<SmartMark, 'double' | 'role'>, marks: QuoteMarks): string {
  const level = mark.double ? 0 : 1
  switch (mark.role) {
    case 'open':
      return marks.open[level]
    case 'close':
      return marks.close[level]
    case 'apostrophe':
      return '\u2019'
    case 'prime':
      return mark.double ? '\u2033' : '\u2032'
  }
}

/** The smart quote at `pos` (the mark's own position), if there is one. */
export function smartQuoteAt(marks: readonly SmartMark[], pos: number): SmartMark | undefined {
  let lo = 0
  let hi = marks.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const at = marks[mid]!.at
    if (at === pos) return marks[mid]
    if (at < pos) lo = mid + 1
    else hi = mid - 1
  }
  return undefined
}
