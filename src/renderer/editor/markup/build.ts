import { unclosedComment } from '@core/typst/comments'
import { quotedText } from '@core/typst/quotedText'
import { RangeSet } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import { Decoration } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import type { Tree } from '@lezer/common'
import { Builder, mark, readCall } from './builder'
import type { Call } from './builder'
import { ChipMarkup } from './chips'
import { CodeMarkup } from './code'
import { EllipsisMarkup } from './ellipsis'
import { EmbedMarkup } from './embeds'
import { ExcerptMarkup } from './excerpt'
import { labelsFacet } from './facets'
import { keepTogether, lineSpacing, splitGrounds } from './layout'
import { QuoteMarkup } from './quotes'
import { SmartQuoteMarkup } from './smartQuotes'
import { TextMarkup } from './text'
import { quoteField, smartQuoteField } from '../quoteState'
import { fullTree, sourceText } from '../source'

export interface Built {
  decorations: DecorationSet
  /** The grounds of code in the text and of highlights, in a set below the others (`splitGrounds`). */
  grounds: DecorationSet
  /** The text in quotation marks, in a set below the grounds, so it wraps the widgets in it. */
  quoted: DecorationSet
  /** Kept apart from `decorations`: a mark wraps a widget only from a set of its own (`keepTogether`). */
  together: DecorationSet
  atomic: RangeSet<Decoration>
}

/** Syntax that is only given a class, by the name of its node. */
const STYLED = new Map([
  ['EmphasisMark', 'cm-marker'],
  ['StrongMark', 'cm-marker'],
  ['Emphasis', 'cm-emphasis'],
  ['Strong', 'cm-strong'],
  ['Url', 'cm-link'],
])

/** Inclusive, so that it starts before the widget of its opening mark and ends behind the closing one's. */
const QUOTED = Decoration.mark({ class: 'cm-quoted', inclusive: true })

/**
 * The passages in quotation marks. They are always drawn as such, without a look of their own: the
 * writer's setting gives them their colour (`quotes.css`). With Quelltext on there are none.
 */
function quotedPassages(state: EditorState, tree: Tree, showSource: boolean): DecorationSet {
  const smart = state.field(smartQuoteField, false)
  if (showSource || !smart) return Decoration.none
  const old = (state.field(quoteField, false) ?? []).filter((quote) => !quote.block)
  return Decoration.set(
    quotedText(tree, sourceText(state), smart, old).map(({ from, to }) => QUOTED.range(from, to)),
  )
}

/**
 * All the decorations of the text, in one walk over its syntax tree. Each node goes to the part that
 * draws its kind (text, chips, quotes, embeds); a function call is offered to each kind in turn, and
 * the first that knows it draws it.
 */
export function build(state: EditorState): Built {
  const tree = fullTree(state)
  const b = new Builder(state)
  const text = new TextMarkup(b, tree)
  const chips = new ChipMarkup(b)
  const quotes = new QuoteMarkup(b, chips)
  const embeds = new EmbedMarkup(b)
  const ellipsis = new EllipsisMarkup(b)
  const code = new CodeMarkup(b)

  const call = (c: Call): void => {
    if (chips.longRef(c) || chips.longCite(c)) return
    if (code.listing(c)) return
    if (embeds.grid(c)) return
    if (embeds.table(c) || embeds.figure(c) || embeds.footnote(c) || embeds.divider(c)) return
    if (quotes.inline(c) || quotes.block(c)) return
    if (text.link(c) || text.format(c)) return
    text.call(c)
  }

  tree.iterate({
    enter: (ref) => {
      const node = ref.node
      ellipsis.note(node)
      if (quotes.inSource(node)) return false
      switch (ref.name) {
        case 'Heading':
          text.heading(node)
          break
        case 'HeadingMark':
          text.headingMark(node)
          break
        case 'Highlight':
          text.highlight(node)
          break
        case 'ListItem':
          text.listItem(node)
          break
        case 'TermItem':
          text.termItem(node)
          break
        case 'BlockComment':
        case 'LineComment':
          if (!chips.comment(node)) text.comment(node)
          return false
        case 'Math':
          embeds.math(node)
          break
        case 'Label':
          if (!quotes.hidesLabel(node)) text.label(node)
          break
        case 'Ref':
          chips.ref(node)
          break
        case 'Linebreak':
          text.lineBreak(node)
          break
        case 'Escape':
          text.escape(node)
          break
        case 'Raw':
          code.raw(node)
          return false
        case 'CodeLine':
        case 'CodeBlock':
          b.add(mark('cm-code'), node.from, node.to)
          return false
        case 'Expression':
          call(readCall(node, b.doc))
          break
        default: {
          const className = STYLED.get(ref.name)
          if (className) b.add(mark(className), node.from, node.to)
        }
      }
      return undefined
    },
  })

  // A comment that is opened and not closed: Typst prints nothing after it, so its start is marked.
  const open = b.doc.length < 2 ? null : unclosedComment(tree, b.doc.toString())
  if (open !== null && !b.showSource) {
    const title = state.facet(labelsFacet).openComment
    b.add(
      Decoration.mark({ class: 'cm-open-comment', ...(title ? { attributes: { title } } : {}) }),
      open,
      open + 2,
    )
  }

  ellipsis.draw()
  new SmartQuoteMarkup(b).draw()
  new ExcerptMarkup(b).draw()
  const { doc, ranges } = b
  ranges.push(
    ...lineSpacing(
      doc,
      ranges,
      {
        headings: b.headingLines,
        quotes: b.quoteLines,
        lists: b.listLines,
        code: b.codeLines,
      },
      b.showSource,
    ),
  )
  const together = keepTogether(doc, ranges)
  const { rest, grounds } = splitGrounds(ranges, together)
  return {
    decorations: Decoration.set(rest, true),
    grounds: Decoration.set(grounds, true),
    quoted: quotedPassages(state, tree, b.showSource),
    together: Decoration.set(together, true),
    atomic: RangeSet.of(b.atomic, true),
  }
}
