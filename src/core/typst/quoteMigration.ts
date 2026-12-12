import type { SyntaxNode, Tree } from '@lezer/common'
import { parseArgs } from './args'
import { parseTypst } from './parser'
import { paragraphBounds, smartQuotes } from './smartQuotes'
import type { SmartMark } from './smartQuotes'

/**
 * Quotes of an earlier version, written into quotation marks as they are typed now.
 *
 * Earlier versions wrote a quotation in the text as `#quote[…]`. Now the writer types `"…"` and
 * Typst sets the marks (`smartQuotes.ts`). An old quote becomes the marks it printed: `"…"` where
 * Typst printed double marks, `'…'` where it printed single ones (a quote in a quote, or a quote in a
 * block quote that has marks). What the compiler prints was checked case by case
 * (`main/services/quoteMigration.test.ts` compares the pages of both forms).
 *
 * A quote is written anew only when the marks then print exactly as before: its own two, as a pair of
 * the kind it had, and every other mark of its paragraph, each as it was. Anything that cannot be
 * shown so stays `#quote[…]`, which the app still reads and draws and Typst still prints with its
 * marks, so no quotation ever loses its marks. Old quotes with arguments or a label behind them stay
 * as they are too, as do those in places the reading of the marks does not see.
 */

export interface QuoteMigration {
  text: string
  /** Old quotes written as quotation marks. */
  converted: number
  /** Old quotes left as they are. */
  kept: number
}

interface Options {
  /** Block quotes have quotation marks (the project's setting): a quote in one printed single marks. */
  blockMarks: boolean
}

/** An old quote that may be written as quotation marks. */
interface Candidate {
  /** `#quote[` … `]`. */
  from: number
  openTo: number
  closeFrom: number
  to: number
  /** The marks it printed: double, or single in a quote of quotes. */
  double: boolean
}

interface Edit {
  from: number
  to: number
  insert: string
}

const QUOTE_START = '#quote['
const LABEL_AFTER = /^[ \t]*<[\p{L}\p{N}_:.-]+>/u

/** Writes the old quotes of a sheet as quotation marks, where they print the same. */
export function convertOldQuotes(doc: string, options: Options): QuoteMigration {
  const before = countOld(doc)
  if (before === 0) return { text: doc, converted: 0, kept: 0 }
  const text = rewrite(doc, options)
  const kept = countOld(text)
  return { text, converted: before - kept, kept }
}

function rewrite(doc: string, options: Options): string {
  if (!doc.includes(QUOTE_START)) return doc
  // The content blocks in arguments (table cells, captions) are texts of their own: what is in
  // them does not change a mark outside, nor the other way round. They are done first, from the
  // end, so the places of the text before them stay.
  let text = doc
  for (const region of argumentRegions(parseTypst(doc), doc).reverse())
    text =
      text.slice(0, region.from) +
      rewrite(text.slice(region.from, region.to), options) +
      text.slice(region.to)
  return convertFlow(text, options)
}

/** The number of old quotes left in a text. */
export function countOld(doc: string): number {
  let count = 0
  for (let at = doc.indexOf(QUOTE_START); at >= 0; at = doc.indexOf(QUOTE_START, at + 1)) count += 1
  return count
}

/** The quotes of the text itself (not those in arguments), as far as they print the same. */
function convertFlow(doc: string, options: Options): string {
  const tree = parseTypst(doc)
  let chosen = findCandidates(tree, doc, options)
  if (chosen.length === 0) return doc
  const before = smartQuotes(tree, doc)
  // Each round writes the quotes still chosen and reads the marks again; a quote whose paragraph
  // would print a mark otherwise is taken out, until what is left prints the same.
  while (chosen.length > 0) {
    const edits = editsOf(doc, chosen)
    const text = apply(doc, edits)
    const wrong = misprinted(tree, doc, before, text, chosen, edits)
    if (wrong.size === 0) return text
    chosen = chosen.filter((candidate) => !wrong.has(candidate))
  }
  return doc
}

/**
 * The old quotes of the text that may become quotation marks, with the marks each printed: Typst
 * nests the marks of `quote` elements, a quote in a quote taking the other kind. A block quote with
 * marks counts as one (the template sets its text in an inline quote), an epigraph does not; a note
 * starts afresh.
 */
function findCandidates(tree: Tree, doc: string, options: Options): Candidate[] {
  const out: Candidate[] = []
  const walk = (node: SyntaxNode, depth: number): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name !== 'Expression') {
        walk(child, depth)
        continue
      }
      const name = child.getChild('FuncName')
      const fn = name ? doc.slice(name.from, name.to) : ''
      if (fn === 'footnote') {
        walk(child, 0)
        continue
      }
      if (fn !== 'quote') {
        walk(child, depth)
        continue
      }
      const args = child.getChild('Args')
      const block = args !== null && /block\s*:\s*true/.test(doc.slice(args.from, args.to))
      if (block) {
        const epigraph = /^[ \t]*<epigraph>/.test(doc.slice(child.to, child.to + 20))
        walk(child, options.blockMarks && !epigraph ? depth + 1 : 0)
        continue
      }
      const contents = child.getChildren('Content')
      const content = contents[0]
      const marks = content?.getChildren('ContentMark') ?? []
      const plain =
        args === null &&
        contents.length === 1 &&
        content !== undefined &&
        doc.slice(child.from, content.from + 1) === QUOTE_START &&
        content.to === child.to &&
        marks.length >= 2 &&
        !LABEL_AFTER.test(doc.slice(child.to, child.to + 80))
      if (plain)
        out.push({
          from: child.from,
          openTo: content.from + 1,
          closeFrom: content.to - 1,
          to: child.to,
          double: depth % 2 === 0,
        })
      walk(child, depth + 1)
    }
  }
  walk(tree.topNode, 0)
  return out
}

/**
 * The edits that write `chosen` as marks. Space at the edges of a quote's text goes outside the marks,
 * where it reads the same and leaves the opening mark next to a word.
 */
function editsOf(doc: string, chosen: readonly Candidate[]): Edit[] {
  const edits: Edit[] = []
  for (const quote of chosen) {
    const mark = quote.double ? '"' : "'"
    const inner = doc.slice(quote.openTo, quote.closeFrom)
    const lead = /^\s*/.exec(inner)![0]
    const trail = inner.length > lead.length ? /\s*$/.exec(inner)![0] : ''
    edits.push({ from: quote.from, to: quote.openTo + lead.length, insert: lead + mark })
    edits.push({ from: quote.closeFrom - trail.length, to: quote.to, insert: mark + trail })
  }
  return edits.sort((a, b) => a.from - b.from)
}

function apply(doc: string, edits: readonly Edit[]): string {
  let out = ''
  let at = 0
  for (const edit of edits) {
    out += doc.slice(at, edit.from) + edit.insert
    at = edit.to
  }
  return out + doc.slice(at)
}

/** Where a place of the old text is in the new one; it lies outside every edit. */
function mapper(edits: readonly Edit[]): (pos: number) => number {
  return (pos) => {
    let shift = 0
    for (const edit of edits) {
      if (edit.to > pos) break
      shift += edit.insert.length - (edit.to - edit.from)
    }
    return pos + shift
  }
}

/**
 * The quotes whose paragraph prints a mark otherwise after the edits: their own marks must be an
 * opening and a closing mark of the kind they printed, paired with each other, and every mark that
 * was there must print as it did. A mark that changed takes out every quote written in its paragraph.
 */
function misprinted(
  tree: Tree,
  doc: string,
  before: readonly SmartMark[],
  text: string,
  chosen: readonly Candidate[],
  edits: readonly Edit[],
): Set<Candidate> {
  const map = mapper(edits)
  const after = new Map(smartQuotes(parseTypst(text), text).map((mark) => [mark.at, mark]))
  const wrong = new Set<Candidate>()
  const written = new Set<number>()
  for (const quote of chosen) {
    const lead = edits.find((edit) => edit.from === quote.from)!
    const trail = edits.find((edit) => edit.to === quote.to)!
    const open = map(lead.from) + lead.insert.length - 1
    const close = map(trail.from)
    written.add(open).add(close)
    const opening = after.get(open)
    const closing = after.get(close)
    const pairs =
      opening?.role === 'open' &&
      closing?.role === 'close' &&
      opening.double === quote.double &&
      closing.double === quote.double &&
      opening.partner === close &&
      closing.partner === open
    if (!pairs) wrong.add(quote)
  }
  for (const mark of before) {
    const now = after.get(map(mark.at))
    const same =
      now !== undefined &&
      now.double === mark.double &&
      now.role === mark.role &&
      (mark.partner === null ? now.partner === null : now.partner === map(mark.partner))
    if (same) continue
    const [start, end] = paragraphBounds(tree, doc, mark.at, mark.at)
    const inParagraph = chosen.filter((quote) => quote.from >= start && quote.to <= end)
    for (const quote of inParagraph.length > 0 ? inParagraph : chosen) wrong.add(quote)
  }
  // A mark that was not there and is not one of the written ones (none should come) takes all out.
  for (const at of after.keys())
    if (!written.has(at) && !before.some((mark) => map(mark.at) === at))
      for (const quote of chosen) wrong.add(quote)
  return wrong
}

/**
 * The content blocks in the arguments of the text's functions (`table([…], […])`, `caption: […]`,
 * `table.cell(…)[…]`), as places of their text between the brackets, in order, the outermost only. A
 * function inside a quote is left alone: its quotes would nest in that quote's marks.
 */
function argumentRegions(tree: Tree, doc: string): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  const walk = (node: SyntaxNode, inQuote: boolean): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name !== 'Expression') {
        walk(child, inQuote)
        continue
      }
      const name = child.getChild('FuncName')
      const quote = inQuote || (name !== null && doc.slice(name.from, name.to) === 'quote')
      const args = child.getChild('Args')
      if (args && !quote) collectArgs(doc, args.from, args.to - 1, out)
      walk(child, quote)
    }
  }
  walk(tree.topNode, false)
  return out.sort((a, b) => a.from - b.from)
}

const CALL = /^[\p{L}_][\p{L}\p{N}_.-]*(?=\()/u

/** The content blocks among the arguments between `open` ("(") and `close` (its ")"). */
function collectArgs(
  doc: string,
  open: number,
  close: number,
  out: { from: number; to: number }[],
): void {
  if (doc[open] !== '(' || doc[close] !== ')') return
  for (const arg of parseArgs(doc, open, close)) {
    const value = doc.slice(arg.valueFrom, arg.valueTo)
    if (value.startsWith('[') && value.endsWith(']')) {
      out.push({ from: arg.valueFrom + 1, to: arg.valueTo - 1 })
      continue
    }
    if (!CALL.test(value)) continue
    // A call among the arguments (`table.cell(colspan: 2)[…]`): read as an expression of its own.
    const tree = parseTypst(`#${value}`)
    const call = tree.topNode.firstChild
    if (call?.name !== 'Expression' || call.to !== value.length + 1) continue
    const at = (pos: number): number => arg.valueFrom + pos - 1
    const args = call.getChild('Args')
    if (args) collectArgs(doc, at(args.from), at(args.to) - 1, out)
    for (const content of call.getChildren('Content'))
      out.push({ from: at(content.from) + 1, to: at(content.to) - 1 })
  }
}
