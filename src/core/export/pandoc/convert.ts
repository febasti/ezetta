import type { SyntaxNode, Tree } from '@lezer/common'
import { authorText, yearText } from '../../bib/cite'
import type { BibEntry } from '../../bib/bibtex'
import type { DocumentCitations, SheetPlaces } from '../../cite/marks'
import { plainWords } from '../../cite/words'
import { own } from '../../own'
import { parseArgs, stringValue } from '../../typst/args'
import { hasWords } from '../../typst/captions'
import { scanCitations } from '../../typst/citations'
import type { Citation as SheetCitation } from '../../typst/citations'
import { findCodeBlocks } from '../../typst/code'
import type { CodeBlock } from '../../typst/code'
import { scanComments } from '../../typst/comments'
import type { Comment } from '../../typst/comments'
import { isDivider } from '../../typst/dividers'
import { lineStartOf } from '../../typst/edit'
import { scanFigureGrids, scanFigures } from '../../typst/figures'
import type { Figure, FigureGrid } from '../../typst/figures'
import { scanFormulas } from '../../typst/math'
import type { Formula } from '../../typst/math'
import { parseTypst } from '../../typst/parser'
import type { QuoteMarks } from '../../typst/quoteStyle'
import { scanQuotes } from '../../typst/quotes'
import { smartGlyph, smartQuotes } from '../../typst/smartQuotes'
import type { SmartMark } from '../../typst/smartQuotes'
import type { Quote } from '../../typst/quotes'
import { rowKind, scanTables, spanGrid } from '../../typst/tables'
import type { Table } from '../../typst/tables'
import { partLetter, referenceText, scanCrossRefs } from '../../typst/targets'
import type { CrossRef, NumberedTarget, Supplements } from '../../typst/targets'
import {
  LINE_BREAK,
  SOFT_BREAK,
  SPACE,
  attr,
  code,
  image,
  latex,
  latexBlock,
  link,
  markdown,
  math,
  para,
  plain,
  span,
  str,
  styled,
  styledAs,
  textOf,
  tidy,
  words,
} from './ast'
import type { Alignment, Block, Caption, Cell, Citation, Inline, Row, Styles } from './ast'
import { citeInlines } from './cited'
import type { NoteNumbers } from './cited'

/**
 * A sheet as blocks of Pandoc's document. The sheet is read with the app's own parser and scanners,
 * the ones the editor draws its widgets from, so every element is what the editor shows it as: a
 * citation with its page reference, a block quote with its source, a figure with its number.
 *
 * Text the parser has no node for is the words of the text. A function the export does not know
 * keeps the words between its brackets and is listed as a problem; Typst code (`#set`, `#let`, a
 * code block) is left out and listed.
 */

/** What a formula became: TeX for Pandoc's own math, or a picture of it. */
export type FormulaResult = { tex: string } | { image: string }

export type PandocProblem =
  /** A reference to something no sheet of the export has, or that has no number. */
  | { kind: 'reference'; sheet: string; line: number; label: string }
  /** A citation of a work the bibliography does not have. */
  | { kind: 'citation'; sheet: string; line: number; key: string }
  /** A function the export does not know: the words in its brackets are kept, the rest is not. */
  | { kind: 'function'; sheet: string; line: number; name: string }
  /** Typst code, which only the compiler can run: left out. */
  | { kind: 'code'; sheet: string; line: number }
  /** A formula that could not be converted: its source stands in its place. */
  | { kind: 'formula'; sheet: string; line: number }
  /** An image that is not there or cannot be put in the document. */
  | { kind: 'image'; sheet: string; line: number; path: string }

/** What every sheet of one export shares. */
export interface Shared {
  language: string
  /** Highlights: left as plain text, or marked. */
  marks: 'hide' | 'show'
  /** Comments: left out, as footnotes, or as comments of a Word document. */
  comments: 'remove' | 'note' | 'word'
  /** What the format has for a named paragraph style. */
  styles: Styles
  /** A listing: a figure around the code, or the code with its caption as a paragraph below. */
  listing: 'figure' | 'plain'
  /**
   * Who counts headings, figures, tables, formulas and listings: the app, which writes each number
   * as text; LaTeX, with a label at each and `\ref` where one is referred to; or what reads a
   * Markdown file next, in the notation Quarto has for it (`@fig-…` for a reference, the label at
   * the thing).
   */
  numbers: 'text' | 'latex' | 'quarto'
  /**
   * A caption: with its number as text before it ("Abbildung 3:"), or its words alone, where what
   * reads the output next numbers the figures, tables and listings itself. The label is at the
   * thing then, not at the number.
   */
  captions: 'numbered' | 'plain'
  /**
   * How a citation reaches the output: as the text the app formatted (`formatted`), as the key
   * Pandoc's Markdown has for it (`keys`), or as a command of biblatex.
   */
  citations: 'formatted' | 'keys' | 'biblatex'
  /**
   * The citations as the app formatted them with the project's citation style, the same as the
   * PDF has them; null where the output keeps its citations for the program that reads it next.
   */
  formatted: DocumentCitations | null
  /** The footnotes a citation can name, until the document stands (`numberNotes`). */
  notes: NoteNumbers
  /** Who a Word comment is by. */
  commentAuthor: string
  quotes: QuoteMarks
  blockQuoteMarks: boolean
  supplements: Supplements
  /** The numbered thing with a label, in any sheet of the export. */
  target: (label: string) => NumberedTarget | undefined
  /** It is in a sheet that is not written: what refers to it says its number as text. */
  away: (target: NumberedTarget) => boolean
  /** The work with a key; null when the works are not known (every citation is then left to Pandoc). */
  work: ((key: string) => BibEntry | undefined) | null
  formula: (source: string, display: boolean) => FormulaResult | null
  /** The path Pandoc reads an image from, or null when the image cannot be used. */
  image: (path: string) => string | null
  numberHeadings: boolean
  problems: PandocProblem[]
  /** Works that are listed in the bibliography without a citation in the text. */
  nocite: Set<string>
  /** Every work that is cited. */
  cited: Set<string>
  counter: { comments: number }
}

const MARKS = new Set(['EmphasisMark', 'StrongMark', 'HighlightMark', 'ContentMark', 'HeadingMark'])
const COMMENTS = new Set(['LineComment', 'BlockComment'])
/** The items of a list: of points or numbers, and of terms. */
const ITEMS = new Set(['ListItem', 'TermItem'])
const BLANK_LINE = /\r?\n[ \t]*\r?\n\s*/g
/** What may stand between two citations of one group: spaces, or one line break. */
const GROUP_GAP = /^[ \t]*(?:\r?\n[ \t]*)?$/
const WRAPPERS: Readonly<Record<string, Extract<Inline, { c: Inline[] }>['t']>> = {
  emph: 'Emph',
  strong: 'Strong',
  underline: 'Underline',
  strike: 'Strikeout',
  sub: 'Subscript',
  super: 'Superscript',
  smallcaps: 'SmallCaps',
}
/** Functions that print their content as it is, for this export. */
const TRANSPARENT = new Set(['text', 'upper', 'lower', 'box', 'block', 'align', 'par'])
/** Functions that only space or break the page: nothing of them is kept, and nothing is missing. */
const SILENT = new Set(['h', 'v', 'pagebreak', 'colbreak', 'parbreak', 'divider'])
const ALIGN: Readonly<Record<string, Alignment>> = {
  left: 'AlignLeft',
  center: 'AlignCenter',
  right: 'AlignRight',
  auto: 'AlignDefault',
}

/** A length Pandoc understands as the size of an image, from one written in Typst. */
function dimension(value: string | null): string | null {
  const match = /^(\d+(?:\.\d+)?)(%|cm|mm|in|pt)$/.exec(value?.trim() ?? '')
  if (!match) return null
  // Points are not a unit every version of Pandoc reads.
  return match[2] === 'pt' ? `${(Number(match[1]) / 72).toFixed(3)}in` : match[0]
}

/** The inlines of blocks that are only paragraphs, joined by a space: a caption, a source. */
function inlineOnly(blocks: readonly Block[]): Inline[] {
  const out: Inline[] = []
  for (const block of blocks) {
    if (block.t !== 'Para' && block.t !== 'Plain') continue
    if (out.length > 0) out.push(SPACE)
    out.push(...block.c)
  }
  return out
}

const byStart = <T extends { from: number }>(items: readonly T[]): Map<number, T> =>
  new Map(items.map((item) => [item.from, item]))

type Place = SheetPlaces['cites'][number]

const isBlank = (inline: Inline | undefined): boolean =>
  inline !== undefined && (inline.t === 'Space' || inline.t === 'SoftBreak')

/** True for a citation that is a footnote and nothing before it: its mark follows the last word. */
function isNoteMark(inlines: readonly Inline[]): boolean {
  const first = inlines[0]
  return first?.t === 'Cite' && first.c[1][0]?.t === 'Note'
}

/** Puts a citation behind what stands there: the mark of a footnote without the space before it. */
function joinCited(before: Inline[], cited: readonly Inline[]): void {
  if (isNoteMark(cited)) while (isBlank(before[before.length - 1])) before.pop()
  before.push(...cited)
}

export class SheetConverter {
  private readonly tree: Tree
  private readonly figures: Map<number, Figure>
  private readonly grids: Map<number, FigureGrid>
  private readonly tables: Map<number, Table>
  private readonly quotes: Map<number, Quote>
  private readonly formulas: Map<number, Formula>
  private readonly codeBlocks: Map<number, CodeBlock>
  private readonly listings: Map<number, CodeBlock>
  private readonly citations: Map<number, SheetCitation>
  /** The citations of each content block that holds some, by the block's start. */
  private readonly citationBlocks = new Map<number, SheetCitation[]>()
  private readonly crossRefs: Map<number, CrossRef>
  private readonly comments: Map<number, Comment>
  /** The citations the app formatted that start in this text, with their places in the sheet. */
  private readonly places: readonly Place[]
  /** The writer's footnotes a citation can name, by where each ends in this text. */
  private readonly noteUnits: ReadonlyMap<number, number>
  /** The quotation marks typed as `"` and `'`, read as Typst reads them, by where they stand. */
  private readonly smart: ReadonlyMap<number, SmartMark>

  /**
   * `numbers`: the numbered things of this text by where they start. `origin`: the sheet the text
   * is of, and where in it the text starts, for the lines of the problems and the places of the
   * citations; `apart` for a text that is not a piece of the sheet as it is written.
   */
  constructor(
    private readonly shared: Shared,
    private readonly text: string,
    private readonly numbers: ReadonlyMap<number, NumberedTarget>,
    private readonly origin: { sheet: string; source: string; base: number; apart?: true },
  ) {
    const tree = parseTypst(text)
    this.tree = tree
    this.figures = byStart(scanFigures(tree, text))
    this.grids = byStart(scanFigureGrids(tree, text))
    this.tables = byStart(scanTables(tree, text))
    this.quotes = byStart(scanQuotes(tree, text))
    this.formulas = byStart(scanFormulas(tree, text))
    const blocks = findCodeBlocks(tree, text)
    this.codeBlocks = byStart(blocks)
    this.listings = new Map(blocks.flatMap((b) => (b.listing ? [[b.outerFrom, b] as const] : [])))
    this.citations = byStart(scanCitations(tree, text))
    // A content block with citations is one citation, with the block's words before its works.
    for (const citation of this.citations.values()) {
      if (!citation.block) continue
      const members = this.citationBlocks.get(citation.block.from)
      if (members) members.push(citation)
      else this.citationBlocks.set(citation.block.from, [citation])
    }
    this.crossRefs = byStart(scanCrossRefs(tree, text))
    this.smart = new Map(smartQuotes(tree, text).map((mark) => [mark.at, mark]))
    this.comments = byStart(scanComments(tree, text))
    const formatted = origin.apart ? undefined : shared.formatted?.places.get(origin.sheet)
    const [start, end] = [origin.base, origin.base + text.length]
    this.places = (formatted?.cites ?? []).filter((p) => p.from >= start && p.from < end)
    this.noteUnits = new Map(
      (formatted?.notes ?? [])
        .filter((note) => note.at > start && note.at <= end)
        .map((note) => [note.at - start, note.unit]),
    )
  }

  blocks(): Block[] {
    return this.blocksIn(this.tree.topNode, 0, this.text.length)
  }

  inlines(): Inline[] {
    return inlineOnly(this.blocks())
  }

  // --- helpers ------------------------------------------------------------------------------------

  private read = (from: number, to: number): string => this.text.slice(from, to)

  private lineOf(pos: number): number {
    return this.origin.source.slice(0, this.origin.base + pos).split('\n').length
  }

  /** A part of this text, read on its own: a note, a caption, a cell. Nothing in it is numbered. */
  private child(from: number, to: number): SheetConverter {
    return new SheetConverter(this.shared, this.text.slice(from, to), new Map(), {
      ...this.origin,
      base: this.origin.base + from,
    })
  }

  private children(parent: SyntaxNode, from: number, to: number): SyntaxNode[] {
    const out: SyntaxNode[] = []
    for (let kid = parent.firstChild; kid; kid = kid.nextSibling)
      if (kid.from >= from && kid.to <= to && !MARKS.has(kid.name)) out.push(kid)
    return out
  }

  private functionName(node: SyntaxNode): string {
    const name = node.getChild('FuncName')
    return name ? this.read(name.from, name.to) : ''
  }

  /** What is between the brackets of a content block. */
  private contentRange(content: SyntaxNode): [number, number] {
    const marks = content.getChildren('ContentMark')
    const open = marks[0]
    const close = marks.length > 1 ? marks[marks.length - 1] : undefined
    return [open ? open.to : content.from, close ? close.from : content.to]
  }

  // --- text ---------------------------------------------------------------------------------------

  /** What Typst prints for the quotation mark at `at`, in the marks of the project's kind. */
  private quoteMark(at: number, double: boolean): string {
    const mark = this.smart.get(at) ?? { double, role: 'open' as const }
    return smartGlyph(mark, this.shared.quotes)
  }

  /** The words of plain text, with what Typst makes of its characters: dashes, the ellipsis, quotation marks. */
  private plainText(from: number, to: number): Inline[] {
    const { text } = this
    const out: Inline[] = []
    let word = ''
    const flush = (): void => {
      if (word !== '') out.push(str(word))
      word = ''
    }
    for (let i = from; i < to; i += 1) {
      const c = text[i]!
      if (/\s/.test(c)) {
        flush()
        let lineEnd = false
        let j = i
        while (j < to && /\s/.test(text[j]!)) {
          if (text[j] === '\n') lineEnd = true
          j += 1
        }
        out.push(lineEnd ? SOFT_BREAK : SPACE)
        i = j - 1
      } else if (c === '~') word += '\u00A0'
      else if (c === '-' && text.startsWith('---', i) && i + 3 <= to) {
        word += '—'
        i += 2
      } else if (c === '-' && text.startsWith('--', i) && i + 2 <= to) {
        word += '–'
        i += 1
      } else if (c === '-' && text[i + 1] === '?' && i + 2 <= to) {
        word += '­'
        i += 1
      } else if (c === '.' && text.startsWith('...', i) && i + 3 <= to) {
        word += '…'
        i += 2
      } else if (c === '"' || c === "'") word += this.quoteMark(i, c === '"')
      else word += c
    }
    flush()
    return out
  }

  // --- blocks -------------------------------------------------------------------------------------

  private blocksIn(parent: SyntaxNode, from: number, to: number): Block[] {
    const kids = this.children(parent, from, to)
    const out: Block[] = []
    let run: Inline[] = []
    const flush = (): void => {
      const inlines = tidy(run)
      if (inlines.length > 0) out.push(para(inlines))
      run = []
    }
    /** The text between two nodes: an empty line in it ends the paragraph. */
    const gap = (start: number, end: number): void => {
      const between = this.text.slice(start, end)
      let last = 0
      for (const match of between.matchAll(BLANK_LINE)) {
        run.push(...this.plainText(start + last, start + match.index))
        flush()
        last = match.index + match[0].length
      }
      run.push(...this.plainText(start + last, end))
    }
    let pos = from
    for (let i = 0; i < kids.length; i += 1) {
      const kid = kids[i]!
      const place = this.placeOf(kid)
      if (place) {
        const taken = this.taken(place, kids, i)
        gap(pos, Math.max(pos, taken.from))
        joinCited(run, this.formatted(place))
        i = taken.last
        pos = taken.to
        continue
      }
      // A block of citations is the citation, from its opening bracket on.
      const cited = this.citations.get(kid.from)?.block
      gap(pos, cited ? Math.max(pos, cited.from) : kid.from)
      pos = kid.to
      if (kid.name === 'Heading') {
        flush()
        out.push(this.heading(kid))
        continue
      }
      if (ITEMS.has(kid.name)) {
        flush()
        const items = [kid]
        while (
          ITEMS.has(kids[i + 1]?.name ?? '') &&
          this.text.slice(kids[i]!.to, kids[i + 1]!.from).trim() === ''
        ) {
          i += 1
          items.push(kids[i]!)
        }
        pos = kids[i]!.to
        out.push(...this.lists(items))
        continue
      }
      const block = this.blockOf(kid)
      if (block) {
        flush()
        out.push(...block)
        continue
      }
      if (this.citations.has(kid.from)) {
        const group = this.citationGroup(kids, i)
        run.push(...this.cite(group.citations))
        i = group.last
        pos = group.to
        continue
      }
      run.push(...this.inline(kid))
    }
    gap(pos, to)
    flush()
    return out
  }

  /** A node that is a block of its own, or null for one that is part of the paragraph. */
  private blockOf(node: SyntaxNode): Block[] | null {
    if (node.name === 'Math') {
      const formula = this.formulas.get(node.from)
      return formula?.display ? [this.displayFormula(formula)] : null
    }
    if (node.name === 'Raw') {
      const block = this.codeBlocks.get(node.from)
      return block ? [this.codeBlock(block)] : null
    }
    if (node.name !== 'Expression') return null
    if (isDivider(node, this.read)) return [{ t: 'HorizontalRule' }]
    const quote = this.quotes.get(node.from)
    if (quote?.block) return this.blockQuote(node, quote)
    const grid = this.grids.get(node.from)
    if (grid) return this.grid(grid)
    const figure = this.figures.get(node.from)
    if (figure && figure.kind !== 'inline') return this.figure(figure)
    const table = this.tables.get(node.from)
    if (table) return [this.table(table)]
    const listing = this.listings.get(node.from)
    if (listing) return this.listing(listing)
    return null
  }

  private heading(node: SyntaxNode): Block {
    const mark = node.getChild('HeadingMark')
    const start = mark ? mark.to : node.from
    // The label of a heading is the last thing on its line (a comment may follow it).
    let label = ''
    for (let kid = node.lastChild; kid; kid = kid.prevSibling) {
      if (COMMENTS.has(kid.name)) continue
      if (kid.name === 'Label') label = this.read(kid.from + 1, kid.to - 1)
      break
    }
    const title = tidy(this.inlinesIn(node, start, node.to))
    // Where the output counts, it numbers its headings itself.
    const number =
      this.shared.numberHeadings && this.shared.numbers === 'text'
        ? (this.numbers.get(node.from)?.number ?? '')
        : ''
    return {
      t: 'Header',
      c: [
        Math.max(1, mark ? mark.to - mark.from : 1),
        attr(label),
        number === '' ? title : [str(number), SPACE, ...title],
      ],
    }
  }

  /**
   * The lists a run of items makes: an item indented deeper is a list inside the item before it. A
   * term list is the output's own list of terms (a definition list), an item's description the one
   * thing said of its term.
   */
  private lists(nodes: readonly SyntaxNode[]): Block[] {
    const items = nodes.map((node) => {
      const indent = node.from - lineStartOf(this.text, node.from)
      if (node.name === 'TermItem') {
        const mark = node.getChild('TermMark')
        const colon = node.getChild('TermColon')
        const start = mark ? mark.to : node.from
        const split = colon ?? { from: node.to, to: node.to }
        return {
          indent,
          kind: 'terms' as const,
          term: tidy(this.inlinesIn(node, start, split.from)),
          inlines: tidy(this.inlinesIn(node, split.to, node.to)),
        }
      }
      const mark = node.getChild('ListMark')
      const ordered = mark ? this.read(mark.from, mark.to) === '+' : false
      return {
        indent,
        kind: ordered ? ('ordered' as const) : ('bullet' as const),
        term: [],
        inlines: tidy(this.inlinesIn(node, mark ? mark.to : node.from, node.to)),
      }
    })
    const listFrom = (start: number): [Block, number] => {
      const { indent, kind } = items[start]!
      const entries: Block[][] = []
      const terms: Inline[][] = []
      let i = start
      while (i < items.length && items[i]!.indent >= indent) {
        const item = items[i]!
        if (item.indent > indent) {
          const [nested, next] = listFrom(i)
          if (entries.length === 0) {
            entries.push([])
            terms.push([])
          }
          entries[entries.length - 1]!.push(nested)
          i = next
        } else if (item.kind !== kind) break
        else {
          entries.push(item.inlines.length > 0 || kind !== 'terms' ? [plain(item.inlines)] : [])
          terms.push(item.term)
          i += 1
        }
      }
      const list: Block =
        kind === 'terms'
          ? { t: 'DefinitionList', c: entries.map((entry, at) => [terms[at]!, [entry]]) }
          : kind === 'ordered'
            ? { t: 'OrderedList', c: [[1, { t: 'Decimal' }, { t: 'Period' }], entries] }
            : { t: 'BulletList', c: entries }
      return [list, i]
    }
    const out: Block[] = []
    for (let i = 0; i < items.length;) {
      const [list, next] = listFrom(i)
      out.push(list)
      i = next
    }
    return out
  }

  private blockQuote(node: SyntaxNode, quote: Quote): Block[] {
    const content = node.getChild('Content')
    const blocks = content ? this.blocksIn(content, quote.openTo, quote.closeFrom) : []
    const source = quote.attribution
      ? tidy(this.child(quote.attribution.innerFrom, quote.attribution.innerTo).inlines())
      : this.labelledSource(quote)
    if (quote.epigraph) {
      if (this.shared.styles === 'word')
        return [
          styled('Epigraph', blocks),
          ...(source.length > 0 ? [styled('Epigraph Source', [para(source)])] : []),
        ]
      // Without Word's styles a motto is a quotation with its source on a line of its own.
      if (source.length > 0) blocks.push(para([str('—'), SPACE, ...source]))
      return styledAs(this.shared.styles, 'Epigraph', [{ t: 'BlockQuote', c: blocks }])
    }
    const first = blocks[0]
    const last = blocks[blocks.length - 1]
    if (this.shared.blockQuoteMarks && first?.t === 'Para' && last?.t === 'Para') {
      first.c.unshift(str(this.shared.quotes.open[0]))
      last.c.push(str(this.shared.quotes.close[0]))
    }
    if (source.length > 0) {
      // Citations follow the last word of the quote; a source in words stands on a line of its own.
      const cited = source.every((inline) => inline.t === 'Cite' || inline.t === 'Space')
      if (cited && last?.t === 'Para')
        joinCited(last.c, [SPACE, ...source].slice(isNoteMark(source) ? 1 : 0))
      else blocks.push(para(cited ? source : [str('—'), SPACE, ...source]))
    }
    return [{ t: 'BlockQuote', c: blocks }]
  }

  /** The source of a quote that is a work's label alone (`attribution: <kant>`), as its citation. */
  private labelledSource(quote: Quote): Inline[] {
    if (!quote.args) return []
    const [from, to] = [this.origin.base + quote.args.from, this.origin.base + quote.args.to]
    const place = this.places.find((p) => p.label !== undefined && p.from >= from && p.to <= to)
    return place ? this.formatted(place) : []
  }

  /** Whether LaTeX counts: nothing carries its number as text then. */
  private get counted(): boolean {
    return this.shared.numbers === 'latex'
  }

  /**
   * Whether a reference to the label can be a key of Quarto's, which knows what a label is of by
   * how it begins (`fig-`, `tbl-`, `sec-`, `eq-`, `lst-`), as the labels the app writes do.
   */
  private keyed(kind: string, label: string | null | undefined): boolean {
    return this.shared.numbers === 'quarto' && !!label && label.startsWith(`${kind}-`)
  }

  /**
   * The start of a caption: "Abbildung 3:", which a reference points at. Nothing where a caption
   * is its words alone: the label is at the figure, table or listing then.
   */
  private captionLabel(
    kind: 'fig' | 'tbl' | 'lst',
    label: string | null,
    number: string | undefined,
  ): Inline[] {
    if (!number || this.shared.captions === 'plain') return []
    return [
      span(attr(label ?? ''), [str(`${this.shared.supplements[kind]}\u00A0${number}:`)]),
      SPACE,
    ]
  }

  /** The picture of a figure, or null for one that has none (which is said, if it should have one). */
  private picture(figure: Figure, sized = true): Inline | null {
    const source = figure.empty ? null : this.shared.image(figure.path)
    if (!figure.empty && source === null)
      this.shared.problems.push({
        kind: 'image',
        sheet: this.origin.sheet,
        line: this.lineOf(figure.from),
        path: figure.path,
      })
    const size: [string, string][] = []
    const width = sized ? dimension(figure.width) : null
    const height = sized ? dimension(figure.height) : null
    if (width) size.push(['width', width])
    if (height && !height.endsWith('%')) size.push(['height', height])
    return source === null ? null : image(attr('', [], size), words(figure.alt ?? ''), source)
  }

  /**
   * A grid of figures. Side by side they are figures one after another, each with its number: the
   * formats have no columns for them. With a caption of the whole they are one figure that holds
   * its parts, each a figure with its letter.
   */
  private grid(grid: FigureGrid): Block[] {
    const whole = grid.group?.numbered ? grid.group : null
    if (!whole) return grid.cells.flatMap(({ figure }) => this.figure(figure))
    const atFigure = this.shared.captions === 'plain'
    const parts = grid.cells.flatMap(({ figure }): Block[] => {
      const picture = this.picture(figure, false)
      if (!picture) return []
      const letter = atFigure
        ? []
        : [span(attr(figure.label ?? ''), [str(`(${partLetter((figure.part ?? 0) + 1)})`)])]
      const said = figure.caption
        ? tidy(this.child(figure.caption.from, figure.caption.to).inlines())
        : []
      const caption = [...letter, ...(letter.length > 0 && said.length > 0 ? [SPACE] : []), ...said]
      const id = atFigure ? (figure.label ?? '') : ''
      return [
        {
          t: 'Figure',
          c: [attr(id), [null, caption.length > 0 ? [plain(caption)] : []], [plain([picture])]],
        },
      ]
    })
    const caption = [
      ...this.captionLabel('fig', whole.label, this.numbers.get(grid.from)?.number),
      ...tidy(this.child(whole.caption.from, whole.caption.to).inlines()),
    ]
    if (parts.length === 0) return styledAs(this.shared.styles, 'Image Caption', [para(caption)])
    const id = atFigure ? (whole.label ?? '') : ''
    return [{ t: 'Figure', c: [attr(id), [null, [plain(caption)]], parts] }]
  }

  private figure(figure: Figure): Block[] {
    const number = figure.numbered ? this.numbers.get(figure.from)?.number : undefined
    const picture = this.picture(figure)
    if (!figure.numbered || !figure.caption) return picture ? [para([picture])] : []
    const caption = [
      ...this.captionLabel('fig', figure.label, number),
      ...tidy(this.child(figure.caption.from, figure.caption.to).inlines()),
    ]
    // A figure whose image is not chosen yet is its caption alone.
    if (!picture) return styledAs(this.shared.styles, 'Image Caption', [para(caption)])
    const id = this.shared.captions === 'plain' ? (figure.label ?? '') : ''
    return [{ t: 'Figure', c: [attr(id), [null, [plain(caption)]], [plain([picture])]] }]
  }

  private table(table: Table): Block {
    const { model } = table
    const grid = spanGrid(model)
    const rows = model.rows.length
    const headEnd = Math.min(model.headerRows, rows)
    const footStart = Math.max(headEnd, rows - model.footerRows)
    const sectionEnd = (row: number): number =>
      row < headEnd ? headEnd : row < footStart ? footStart : rows
    const row = (r: number): Row => {
      const cells: Cell[] = []
      model.rows[r]!.forEach((cellText, c) => {
        const merged = grid[r]![c]
        // A place a merged cell covers has no cell of its own.
        if (merged && (merged.row !== r || merged.column !== c)) return
        const place = table.rows[r]?.[c]
        const content = place
          ? this.child(place.from, place.to)
          : new SheetConverter(this.shared, cellText, new Map(), {
              ...this.origin,
              base: this.origin.base + table.from,
              apart: true,
            })
        let blocks = content.blocks()
        if (rowKind(model, r) === 'subhead')
          blocks = blocks.map((block) =>
            block.t === 'Para' ? para([{ t: 'Strong', c: block.c }]) : block,
          )
        const only = blocks.length === 1 ? blocks[0]! : null
        cells.push([
          attr(),
          { t: 'AlignDefault' },
          Math.max(1, Math.min(merged?.rowspan ?? 1, sectionEnd(r) - r)),
          Math.max(1, Math.min(merged?.colspan ?? 1, table.columns - c)),
          only?.t === 'Para' ? [plain(only.c)] : blocks,
        ])
      })
      return [attr(), cells]
    }
    const range = (start: number, end: number): Row[] =>
      Array.from({ length: Math.max(0, end - start) }, (_, i) => row(start + i))
    const number = this.numbers.get(table.from)?.number
    const captioned =
      table.kind === 'figure' && table.caption !== null && hasWords(table.caption.text)
    const caption: Caption =
      captioned && table.caption
        ? [
            null,
            [
              plain([
                ...this.captionLabel('tbl', table.label, number),
                ...tidy(this.child(table.caption.from, table.caption.to).inlines()),
              ]),
            ],
          ]
        : [null, []]
    return {
      t: 'Table',
      c: [
        attr(captioned && this.shared.captions === 'plain' ? (table.label ?? '') : ''),
        caption,
        Array.from({ length: table.columns }, (_, c) => [
          { t: ALIGN[model.align?.[c] ?? 'auto'] ?? 'AlignDefault' },
          { t: 'ColWidthDefault' as const },
        ]),
        [attr(), range(0, headEnd)],
        [[attr(), 0, [], range(headEnd, footStart)]],
        [attr(), range(footStart, rows)],
      ],
    }
  }

  private codeBlock(block: CodeBlock, id = ''): Block {
    return {
      t: 'CodeBlock',
      c: [attr(id, block.lang ? [block.lang] : []), this.read(block.contentFrom, block.contentTo)],
    }
  }

  private listing(block: CodeBlock): Block[] {
    const listing = block.listing!
    const number = listing.numbered ? this.numbers.get(block.outerFrom)?.number : undefined
    if (!listing.numbered) return [this.codeBlock(block)]
    const caption = [
      ...this.captionLabel('lst', listing.label, number),
      ...tidy(this.child(listing.caption.from, listing.caption.to).inlines()),
    ]
    // LaTeX counts listings apart from figures, in an environment of their own (`pandocHeader`).
    if (this.counted)
      return [
        latexBlock('\\begin{listing}'),
        this.codeBlock(block),
        plain([
          latex('\\caption{'),
          ...caption,
          latex(listing.label ? `}\\label{${listing.label}}` : '}'),
        ]),
        latexBlock('\\end{listing}'),
      ]
    // Quarto has the caption of a listing at the code itself.
    if (listing.label && this.keyed('lst', listing.label)) {
      const code = this.codeBlock(block, listing.label)
      if (code.t === 'CodeBlock') code.c[0][2].push(['lst-cap', textOf(caption)])
      return [code]
    }
    // Where the caption is its words alone, the label is at the listing.
    const id = this.shared.captions === 'plain' ? (listing.label ?? '') : ''
    // Markdown has no figure around code: the caption is a paragraph below it.
    if (this.shared.listing === 'plain') return [this.codeBlock(block, id), para(caption)]
    return [{ t: 'Figure', c: [attr(id), [null, [plain(caption)]], [this.codeBlock(block)]] }]
  }

  private formula(formula: Formula, number: string | undefined): Inline[] {
    const result = this.shared.formula(formula.source, formula.display)
    if (result === null) {
      this.shared.problems.push({
        kind: 'formula',
        sheet: this.origin.sheet,
        line: this.lineOf(formula.from),
      })
      return [
        code(formula.source),
        ...(number && this.shared.numbers === 'text' ? [SPACE, str(`(${number})`)] : []),
      ]
    }
    // LaTeX numbers the formula: it stands in an equation, with its label.
    const equation = (inner: Inline[]): Inline[] => [
      latex(`\\begin{equation}${formula.label ? `\\label{${formula.label}}` : ''}\n`),
      ...inner,
      latex('\n\\end{equation}'),
    ]
    if ('image' in result) {
      const picture = image(attr(), words(formula.source), result.image)
      if (number && this.counted)
        return equation([latex('\\vcenter{\\hbox{'), picture, latex('}}')])
      return [
        picture,
        ...(number && this.shared.numbers === 'text' ? [SPACE, str(`(${number})`)] : []),
      ]
    }
    if (number && this.counted) return equation([latex(result.tex)])
    // Quarto numbers a formula that has a label, which follows it.
    if (number && this.shared.numbers === 'quarto')
      return [
        math(formula.display, result.tex),
        ...(this.keyed('eq', formula.label) ? [SPACE, markdown(`{#${formula.label}}`)] : []),
      ]
    // The number is part of the formula: the output has no numbered equations of its own.
    return [math(formula.display, number ? `${result.tex} \\qquad (${number})` : result.tex)]
  }

  private displayFormula(formula: Formula): Block {
    const number = this.numbers.get(formula.from)?.number
    const inlines = this.formula(formula, number)
    // An equation of LaTeX and a formula with Quarto's label carry the label themselves.
    const labelled =
      formula.label && !(number && inlines.some((inline) => inline.t === 'RawInline'))
    return para(labelled ? [span(attr(formula.label!), inlines)] : inlines)
  }

  // --- inlines ------------------------------------------------------------------------------------

  private inlinesIn(parent: SyntaxNode, from: number, to: number): Inline[] {
    const kids = this.children(parent, from, to)
    const out: Inline[] = []
    let pos = from
    for (let i = 0; i < kids.length; i += 1) {
      const kid = kids[i]!
      const place = this.placeOf(kid)
      if (place) {
        const taken = this.taken(place, kids, i)
        out.push(...this.plainText(pos, Math.max(pos, taken.from)))
        joinCited(out, this.formatted(place))
        i = taken.last
        pos = taken.to
        continue
      }
      const block = this.citations.get(kid.from)?.block
      // A block of citations is the citation, from its opening bracket on.
      out.push(...this.plainText(pos, block ? Math.max(pos, block.from) : kid.from))
      if (this.citations.has(kid.from)) {
        const group = this.citationGroup(kids, i)
        out.push(...this.cite(group.citations))
        i = group.last
        pos = group.to
        continue
      }
      out.push(...this.inline(kid))
      pos = kids[i]!.to
    }
    out.push(...this.plainText(pos, to))
    return out
  }

  /** What is between a node's marks: `_…_`, `*…*`, `::…::`. */
  private inside(node: SyntaxNode): Inline[] {
    const first = node.firstChild
    const last = node.lastChild
    const from = first && MARKS.has(first.name) ? first.to : node.from
    const to = last && last !== first && MARKS.has(last.name) ? last.from : node.to
    return tidy(this.inlinesIn(node, from, to))
  }

  private highlighted(inlines: Inline[]): Inline[] {
    return this.shared.marks === 'show' ? [span(attr('', ['mark']), inlines)] : inlines
  }

  private inline(node: SyntaxNode): Inline[] {
    switch (node.name) {
      case 'Emphasis':
        return [{ t: 'Emph', c: this.inside(node) }]
      case 'Strong':
        return [{ t: 'Strong', c: this.inside(node) }]
      case 'Highlight':
        return this.highlighted(this.inside(node))
      case 'BlockComment':
        return this.comment(node)
      case 'Url': {
        const url = this.read(node.from, node.to)
        return [link([str(url)], url)]
      }
      case 'Math': {
        const formula = this.formulas.get(node.from)
        return formula ? this.formula(formula, undefined) : [code(this.read(node.from, node.to))]
      }
      case 'Raw':
        return [code(this.rawText(node))]
      case 'Ref':
        return this.reference(node)
      case 'Escape':
        return [str(this.read(node.from + 1, node.to))]
      case 'Linebreak':
        return [LINE_BREAK]
      case 'Expression':
        return this.expression(node)
      case 'CodeLine':
      case 'CodeBlock':
        this.shared.problems.push({
          kind: 'code',
          sheet: this.origin.sheet,
          line: this.lineOf(node.from),
        })
        return []
      default:
        // A label names what stands before it, and a line comment is no text.
        return []
    }
  }

  /** The code of raw text in a line: without its backticks, and without the language of a fenced run. */
  private rawText(node: SyntaxNode): string {
    const source = this.read(node.from, node.to)
    const fence = /^`+/.exec(source)![0].length
    if (fence === 2) return ''
    const inner = source.slice(fence, source.length - fence)
    return fence >= 3 ? inner.replace(/^[^\s`]*\s?/, '').trim() : inner
  }

  private comment(node: SyntaxNode): Inline[] {
    const comment = this.comments.get(node.from)
    // The marks of the citations (`#cite-needed`, `#check`) are not for the reader.
    if (!comment || comment.text === '' || this.shared.comments === 'remove') return []
    if (this.shared.comments === 'note') return [{ t: 'Note', c: [para(words(comment.text))] }]
    this.shared.counter.comments += 1
    // Word numbers its comments.
    const id = String(this.shared.counter.comments)
    return [
      span(
        attr(id, ['comment-start'], [['author', this.shared.commentAuthor]]),
        words(comment.text),
      ),
      span(attr(id, ['comment-end']), []),
    ]
  }

  private expression(node: SyntaxNode): Inline[] {
    const name = this.functionName(node)
    const contents = node.getChildren('Content')
    const inner = (): Inline[] =>
      tidy(contents.flatMap((content) => this.inlinesIn(content, ...this.contentRange(content))))
    if (name === 'footnote') {
      const content = contents[0]
      const blocks = content ? this.child(...this.contentRange(content)).blocks() : []
      const note: Inline = { t: 'Note', c: blocks.length > 0 ? blocks : [para([])] }
      // A citation elsewhere may name this footnote by its number.
      const unit = this.noteUnits.get(node.to)
      if (unit !== undefined) this.shared.notes.units.set(note, unit)
      return [note]
    }
    const quote = this.quotes.get(node.from)
    if (quote) {
      const level = quote.depth % 2 === 0 ? 0 : 1
      const { open, close } = this.shared.quotes
      return [str(open[level]), ...inner(), str(close[level])]
    }
    const crossRef = this.crossRefs.get(node.from)
    if (crossRef) return this.crossReference(crossRef)
    const figure = this.figures.get(node.from)
    if (figure) {
      const source = figure.empty ? null : this.shared.image(figure.path)
      if (source === null) return []
      const height = dimension(figure.height)
      const size: [string, string][] = height && !height.endsWith('%') ? [['height', height]] : []
      return [image(attr('', [], size), words(figure.alt ?? ''), source)]
    }
    const wrapper = own(WRAPPERS, name)
    if (wrapper) return [{ t: wrapper, c: inner() }]
    if (name === 'highlight') return this.highlighted(inner())
    if (name === 'linebreak') return [LINE_BREAK]
    if (name === 'link') {
      const args = node.getChild('Args')
      const first = args
        ? parseArgs(this.text, args.from, args.to - 1).find((arg) => arg.name === null)
        : undefined
      const url = first ? stringValue(this.text, first.valueFrom, first.valueTo) : null
      if (url !== null) return [link(contents.length > 0 ? inner() : [str(url)], url)]
    }
    if (TRANSPARENT.has(name)) return inner()
    if (SILENT.has(name)) return []
    this.shared.problems.push({
      kind: 'function',
      sheet: this.origin.sheet,
      line: this.lineOf(node.from),
      name,
    })
    return inner()
  }

  // --- references and citations -------------------------------------------------------------------

  private reference(node: SyntaxNode): Inline[] {
    const crossRef = this.crossRefs.get(node.from)
    if (crossRef) return this.crossReference(crossRef)
    const place = this.placeOf(node)
    if (place) return this.formatted(place)
    const citation = this.citations.get(node.from)
    return citation ? this.cite([citation]) : [str(this.read(node.from, node.to))]
  }

  /**
   * The citation the app formatted that a node is a part of: the citation itself, one of several
   * that print together, or what stands in the content block around them.
   */
  private placeOf(node: { from: number; to: number }): Place | undefined {
    if (this.places.length === 0) return undefined
    const [from, to] = [this.origin.base + node.from, this.origin.base + node.to]
    return this.places.find((place) => place.from <= from && to <= place.to)
  }

  /** What a formatted citation takes of this text, and the last of the nodes that are a part of it. */
  private taken(
    place: Place,
    kids: readonly SyntaxNode[],
    start: number,
  ): { from: number; to: number; last: number } {
    const to = place.to - this.origin.base
    let last = start
    while (last + 1 < kids.length && kids[last + 1]!.from < to) last += 1
    return { from: place.from - this.origin.base, to: Math.max(to, kids[last]!.to), last }
  }

  /** A citation as the app formatted it: the same text the PDF has. */
  private formatted(place: Place): Inline[] {
    const { shared } = this
    // A work that is only listed prints nothing here.
    if (place.index === null || !shared.formatted) return []
    const one = shared.formatted.formatted.cites[place.index]
    if (!one) return []
    const [from, to] = [place.from - this.origin.base, place.to - this.origin.base]
    const keys = place.label
      ? [place.label]
      : [...this.citations.values()].filter((c) => c.from >= from && c.from < to).map((c) => c.key)
    return citeInlines(one, keys, shared.notes)
  }

  private crossReference(ref: Pick<CrossRef, 'from' | 'label' | 'supplement'>): Inline[] {
    const target = this.shared.target(ref.label)
    if (!target || (target.number === '' && target.kind !== 'sec')) {
      this.shared.problems.push({
        kind: 'reference',
        sheet: this.origin.sheet,
        line: this.lineOf(ref.from),
        label: ref.label,
      })
      return [str(`[${ref.label}?]`)]
    }
    const own = ref.supplement?.trim()
    const away = this.shared.away(target)
    // LaTeX writes the number, here and wherever it changes later; the word stays with it.
    if (this.counted && target.number !== '' && !away) {
      const word = own ?? this.shared.supplements[target.kind]
      const number = latex(`\\${target.kind === 'eq' ? 'eqref' : 'ref'}{${ref.label}}`)
      return word === '' ? [number] : [str(`${word}\u00A0`), number]
    }
    // Quarto writes the word and the number for a key; a word of the writer's own stands before it.
    if (target.number !== '' && !away && this.keyed(target.kind, ref.label)) {
      const key: Citation = {
        citationId: ref.label,
        citationPrefix: own ? words(own) : [],
        citationSuffix: [],
        citationMode: {
          t: own === undefined ? 'AuthorInText' : own === '' ? 'SuppressAuthor' : 'NormalCitation',
        },
        citationNoteNum: 0,
        citationHash: 0,
      }
      return [{ t: 'Cite', c: [[key], [str(`@${ref.label}`)]] }]
    }
    const number = target.kind === 'eq' ? `(${target.number})` : target.number
    const text =
      own !== undefined && target.number !== ''
        ? own === ''
          ? number
          : `${own} ${number}`
        : referenceText(target, this.shared.supplements)
    // The word and its number stay on one line.
    const inlines = target.number === '' ? words(text) : [str(text.replace(/ (?=\S+$)/, '\u00A0'))]
    return away ? inlines : [link(inlines, `#${ref.label}`)]
  }

  /**
   * The citations that stand together from `kids[start]` on, as Typst groups them, and where what
   * they take of the text ends. Those of a content block are one, with the block's words: the
   * block is theirs.
   */
  private citationGroup(
    kids: readonly SyntaxNode[],
    start: number,
  ): { citations: SheetCitation[]; last: number; to: number } {
    const block = this.citations.get(kids[start]!.from)!.block
    if (block) {
      let last = start
      while (last + 1 < kids.length && kids[last + 1]!.to <= block.to) last += 1
      return { citations: this.citationBlocks.get(block.from) ?? [], last, to: block.to }
    }
    const citations = [this.citations.get(kids[start]!.from)!]
    let last = start
    for (let i = start + 1; i < kids.length; i += 1) {
      const kid = kids[i]!
      const previous = citations[citations.length - 1]!
      // A check mark right behind a citation belongs to it.
      if (kid.name === 'BlockComment' && previous.check?.from === kid.from) {
        last = i
        continue
      }
      const next = this.citations.get(kid.from)
      if (!next || this.placeOf(kid) || !GROUP_GAP.test(this.text.slice(previous.end, kid.from)))
        break
      citations.push(next)
      last = i
    }
    return { citations, last, to: kids[last]!.to }
  }

  private cite(group: readonly SheetCitation[]): Inline[] {
    const { shared } = this
    const out: Inline[] = []
    let together: Citation[] = []
    const flush = (): void => {
      if (together.length === 0) return
      if (out.length > 0) out.push(SPACE)
      const fallback = together.map((c) => `@${c.citationId}`).join('; ')
      out.push({ t: 'Cite', c: [together, [str(`[${fallback}]`)]] })
      together = []
    }
    const text = (inlines: Inline[]): void => {
      flush()
      if (out.length > 0) out.push(SPACE)
      out.push(...inlines)
    }
    for (const citation of group) {
      // A key that is a label of the export is a reference, written like a citation.
      if (shared.target(citation.key)) {
        text(
          this.crossReference({
            from: citation.from,
            label: citation.key,
            supplement: citation.supplement,
          }),
        )
        continue
      }
      const work = shared.work ? shared.work(citation.key) : undefined
      if (shared.work && !work) {
        shared.problems.push({
          kind: 'citation',
          sheet: this.origin.sheet,
          line: this.lineOf(citation.from),
          key: citation.key,
        })
        text([str(`[${citation.key}?]`)])
        continue
      }
      shared.cited.add(citation.key)
      // The app formats the citations, and this one is none it found (it stands in a text that
      // is not the sheet's as written): the key stands for it.
      if (shared.citations === 'formatted') {
        text([str(`[${citation.key}]`)])
        continue
      }
      // The place and the words are Typst's markup: what they print goes on ("5--7" is "5–7").
      const supplement = plainWords(citation.supplement ?? '').trim()
      const suffix = supplement === '' ? [] : [str(','), SPACE, ...words(supplement)]
      const before = plainWords(citation.prefix ?? '').trim()
      const prefix = before === '' ? [] : words(before)
      if (citation.form === 'none') {
        shared.nocite.add(citation.key)
        continue
      }
      // biblatex has a command for the name and one for the year.
      if (
        shared.citations === 'biblatex' &&
        (citation.form === 'year' || citation.form === 'author')
      ) {
        const command = citation.form === 'year' ? 'citeyear' : 'citeauthor'
        text([
          ...(prefix.length > 0 ? [...prefix, SPACE] : []),
          ...(supplement === ''
            ? [latex(`\\${command}{${citation.key}}`)]
            : [latex(`\\${command}[`), ...words(supplement), latex(`]{${citation.key}}`)]),
        ])
        continue
      }
      // Pandoc has no form for the name or the year alone: the words are written here, and the work
      // is listed in the bibliography all the same.
      if (work && (citation.form === 'year' || citation.form === 'author')) {
        shared.nocite.add(citation.key)
        const said =
          citation.form === 'year'
            ? yearText(work, shared.language)
            : authorText(work, shared.language)
        text([...(prefix.length > 0 ? [...prefix, SPACE] : []), ...words(said), ...suffix])
        continue
      }
      const entry: Citation = {
        citationId: citation.key,
        citationPrefix: prefix,
        citationSuffix: suffix,
        citationMode: { t: citation.form === 'prose' ? 'AuthorInText' : 'NormalCitation' },
        citationNoteNum: 0,
        citationHash: 0,
      }
      // Citations in the text ("Kuhn (1962)") each stand for themselves.
      if (citation.form === 'prose') {
        flush()
        together = [entry]
        flush()
      } else together.push(entry)
    }
    flush()
    return out
  }
}
