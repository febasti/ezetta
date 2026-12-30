import { Decoration } from '@codemirror/view'
import { codeLanguage } from '@core/typst/code'
import type { CodeBlock } from '@core/typst/code'
import type { SyntaxNode } from '@lezer/common'
import type { AtomicUnit } from '../atomicKeys'
import { captionLabel } from '../caption'
import { codeConfig, codeField } from '../codeState'
import type { CodeConfig } from '../codeState'
import { highlightCode } from '../codeHighlight'
import { CodeCaption, CodeCorner } from '../codeWidgets'
import { refConfig } from '../refState'
import { hidden, mark } from './builder'
import type { Builder, Call } from './builder'

/**
 * Code (Typst's raw text). Code in the text is in the mono face on a faint ground, and its
 * backticks show only while the caret touches it, like the marks of a highlight. A code block
 * (fenced, on lines of its own) is drawn as one box of lines in the mono face: its fences are
 * hidden for good with their line breaks, so the box starts with the first line of the code and
 * ends with the last, and the caret cannot enter them (`atomicKeys.ts`, as with the wrapper of a
 * block quote). Backspace or Delete next to a fence selects the block, the next press deletes it;
 * an empty block goes at once. Under the box stands the caption, in a field like a table's: empty
 * for a plain block, and with its number for a listing (a block in a figure, whose source is hidden
 * with the fences). While the caret is in a block, its language stands in the top corner of the box
 * (a button that opens the list of languages). The lines of the code are numbered, and the code is
 * coloured by its language (`codeHighlight.ts`). In "Quelltext" everything shows as written.
 */
export class CodeMarkup {
  private readonly settings: CodeConfig
  private readonly byStart: Map<number, CodeBlock>
  /** Where the figures of the listings start: drawn with their blocks. */
  private readonly figures: Set<number>
  /** The numbers of the listings, by where they start: counted on from the sheets before. */
  private readonly numbers: Map<number, number>

  constructor(private readonly b: Builder) {
    const { state } = b
    const blocks = state.field(codeField, false) ?? []
    this.settings = state.facet(codeConfig)
    this.byStart = new Map(blocks.map((block) => [block.from, block]))
    this.figures = new Set(blocks.flatMap((block) => (block.listing ? [block.listing.from] : [])))
    let count = this.settings.offset
    this.numbers = new Map(
      blocks.flatMap((block) =>
        block.listing?.numbered ? [[block.outerFrom, ++count] as const] : [],
      ),
    )
  }

  /** "Listing 3:" for a listing, the word alone for a block without a caption. */
  private label(at: number): string {
    return captionLabel(
      this.b.state.facet(refConfig).supplements.lst,
      this.numbers.get(at) ?? null,
      this.settings.separator,
    )
  }

  /** The figure of a listing: its block draws it, so its source is not drawn as a call. */
  listing({ node }: Call): boolean {
    return !this.b.showSource && this.figures.has(node.from)
  }

  raw(node: SyntaxNode): void {
    const { b } = this
    const { doc } = b
    const block = this.byStart.get(node.from)
    if (!block) {
      this.inline(node)
      return
    }
    const source = b.showSource || b.revealed(block.outerFrom, block.outerTo)
    const outerFrom = source ? block.from : block.outerFrom
    const outerTo = source ? block.to : block.outerTo
    const first = doc.lineAt(outerFrom)
    const last = doc.lineAt(outerTo)
    b.addLine('cm-code-block', outerFrom, outerTo)
    for (const token of highlightCode(
      block.lang,
      doc.sliceString(block.contentFrom, block.contentTo),
    ))
      b.add(mark(token.className), block.contentFrom + token.from, block.contentFrom + token.to)
    const firstCode = doc.lineAt(block.contentFrom)
    const codeLines = doc.lineAt(block.contentTo).number - firstCode.number + 1
    if (source) {
      b.marker(block.from, block.contentFrom)
      b.marker(block.contentTo, block.to)
      this.ends(first.from, last.from)
      // A block without a line of code has nothing to number: its closing fence starts there.
      if (firstCode.number < doc.lineAt(block.to).number)
        this.number(firstCode.number, codeLines, firstCode.from)
      return
    }
    // The first line of the code is drawn in the line the hidden fence (or figure) starts.
    this.number(firstCode.number, codeLines, first.from)
    const empty = doc.sliceString(block.contentFrom, block.contentTo).trim() === ''
    const unit: AtomicUnit = {
      from: outerFrom,
      to: outerTo,
      block: true,
      // An empty block has nothing to select: a press next to its edge takes it away.
      ...(empty && !block.listing
        ? {
            unwrap: [
              [outerFrom, block.contentFrom],
              [block.contentFrom, outerTo],
            ],
          }
        : {}),
    }
    b.addHidden(outerFrom, block.contentFrom, {
      ...unit,
      edge: {
        outer: outerFrom,
        inner: block.contentFrom,
        out: first.from > 0 ? first.from - 1 : block.contentFrom,
      },
    })
    b.addHidden(block.contentTo, outerTo, {
      ...unit,
      edge: {
        outer: outerTo,
        inner: block.contentTo,
        out: last.to < doc.length ? last.to + 1 : block.contentTo,
      },
    })
    // The hidden line breaks join the lines of the fences (and of the figure) to the code's: the
    // box starts with the first of them and ends with the last line of the code, which is the same
    // line for a block with one line of code.
    this.ends(first.from, codeLines === 1 ? first.from : doc.lineAt(block.contentTo).from)
    if (b.selected(outerFrom, outerTo)) b.addLine('cm-code-selected', outerFrom, outerTo)
    // The caption stands under the box: of a listing, and the empty field of a block that has none
    // (where nothing can be typed, the styles say whether its room is kept: `ui/captions.css`).
    const caption = block.listing?.caption
    if (caption || this.settings.captions)
      b.ranges.push(
        Decoration.widget({
          widget: new CodeCaption(
            caption ? doc.sliceString(caption.from, caption.to) : '',
            this.label(block.outerFrom),
            this.settings,
            b.state.readOnly,
            caption?.from ?? null,
          ),
          block: true,
          side: 1,
        }).range(last.to),
      )
    // While the caret is in the block, its language stands in the top corner of the box, and
    // where a listing stands on the page; otherwise only the role of a listing that has one.
    const active = !b.state.readOnly && b.touches(block.contentFrom, block.contentTo)
    const role = block.listing?.layout?.role ?? null
    if (!active && role === null) return
    b.ranges.push(
      Decoration.widget({
        widget: new CodeCorner(
          {
            lang: block.lang,
            name: codeLanguage(block.lang)?.name ?? block.lang,
            listing: block.listing !== null,
            role,
            active,
          },
          this.settings,
        ),
        side: -1,
      }).range(block.contentFrom),
    )
  }

  /**
   * Numbers the lines of the code from 1: `count` lines from the document's line `line`, the first
   * of them drawn in the line that starts at `firstAt`.
   */
  private number(line: number, count: number, firstAt: number): void {
    for (let n = 1; n <= count; n += 1)
      this.b.ranges.push(
        Decoration.line({ attributes: { 'data-code-line': String(n) } }).range(
          n === 1 ? firstAt : this.b.doc.line(line + n - 1).from,
        ),
      )
  }

  /** The first and the last line of the box: its space inside, and its rounded corners. */
  private ends(first: number, last: number): void {
    this.b.addLine('cm-code-first', first, first)
    this.b.addLine('cm-code-last', last, last)
  }

  private inline(node: SyntaxNode): void {
    const { b } = this
    const run = /^`+/.exec(b.doc.sliceString(node.from, node.to))![0].length
    const open = node.from + run
    const close = Math.max(open, node.to - run)
    b.add(mark('cm-raw'), node.from, node.to)
    if (b.showSource || b.touches(node.from, node.to) || close === open) {
      b.marker(node.from, open)
      b.marker(close, node.to)
    } else {
      b.ranges.push(hidden.range(node.from, open))
      b.ranges.push(hidden.range(close, node.to))
    }
  }
}
