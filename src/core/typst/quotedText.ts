import type { Tree } from '@lezer/common'
import { insideOpaque } from './edit'
import { parseTypst } from './parser'
import { smartQuotes } from './smartQuotes'
import type { SmartMark } from './smartQuotes'

/**
 * The text in quotation marks, for a view that gives it a colour of its own: quotations and
 * dialogue alike. A passage reaches from its opening mark to its closing one, the marks included;
 * a quotation inside another belongs to the outer one.
 */
export interface QuotedText {
  from: number
  to: number
}

/**
 * The marks written as such (pasted, or set by hand), which Typst prints as they are and the smart
 * quotes know nothing of: what each opening mark can be closed with. `“`, `«` and `»` open in some
 * languages and close in others, and the marks that are open decide (`fixedPairs`).
 */
const CLOSED_BY: Readonly<Record<string, string>> = {
  '„': '“”',
  '“': '”',
  '«': '»',
  '»': '«',
  '‚': '‘’',
  '‘': '’',
  '‹': '›',
  '›': '‹',
  '「': '」',
  '『': '』',
}
const FIXED = /[„“”«»‚‘’‹›「」『』]/g
const ANY = /["'„“«»‚‘‹›「『]/
const LETTER = /\p{L}/u
/** An empty line: the paragraph ends, and with it what was left open. */
const BLANK = /\n[ \t]*\n/

/** The passages between marks written as such, paragraph by paragraph. */
function fixedPairs(tree: Tree, doc: string): QuotedText[] {
  const out: QuotedText[] = []
  let open: { at: number; mark: string }[] = []
  let last = 0
  FIXED.lastIndex = 0
  for (let found = FIXED.exec(doc); found; found = FIXED.exec(doc)) {
    const at = found.index
    const mark = found[0]
    // An apostrophe in a word is no mark.
    if (mark === '’' && LETTER.test(doc[at - 1] ?? '') && LETTER.test(doc[at + 1] ?? '')) continue
    if (insideOpaque(tree, at)) continue
    if (open.length > 0 && BLANK.test(doc.slice(last, at))) open = []
    last = at
    const opener = open.findLastIndex((o) => CLOSED_BY[o.mark]!.includes(mark))
    if (opener >= 0) {
      out.push({ from: open[opener]!.at, to: at + 1 })
      open.length = opener
    } else if (CLOSED_BY[mark]) open.push({ at, mark })
  }
  return out
}

/**
 * The passages in quotation marks, in order and none inside another. `smart` are the marks typed as
 * `"` and `'` (`smartQuotes`). A mark without its partner makes no passage, so a quotation that is
 * being typed does not colour the rest of its paragraph. `others` are passages known already (a
 * `#quote[…]` of an earlier version).
 */
export function quotedText(
  tree: Tree,
  doc: string,
  smart: readonly SmartMark[],
  others: readonly QuotedText[] = [],
): QuotedText[] {
  const all = [...others, ...fixedPairs(tree, doc)]
  for (const mark of smart)
    if (mark.role === 'open' && mark.partner !== null)
      all.push({ from: mark.at, to: mark.partner + 1 })
  all.sort((a, b) => a.from - b.from || b.to - a.to)
  const out: QuotedText[] = []
  for (const passage of all) {
    const before = out.at(-1)
    if (before && passage.from < before.to) before.to = Math.max(before.to, passage.to)
    else out.push({ from: passage.from, to: passage.to })
  }
  return out
}

/** The same for a text of its own: a table's cell, a note. */
export function quotedIn(text: string): QuotedText[] {
  if (!ANY.test(text)) return []
  const tree = parseTypst(text)
  return quotedText(tree, text, smartQuotes(tree, text))
}

/** Cuts the stretch from `from` to `to` where passages begin and end. */
export function cutAtQuoted(
  passages: readonly QuotedText[],
  from: number,
  to: number,
): { from: number; to: number; quoted: boolean }[] {
  const out: { from: number; to: number; quoted: boolean }[] = []
  let at = from
  for (const passage of passages) {
    const start = Math.max(at, passage.from)
    const end = Math.min(to, passage.to)
    if (end <= start) continue
    if (start > at) out.push({ from: at, to: start, quoted: false })
    out.push({ from: start, to: end, quoted: true })
    at = end
  }
  if (at < to) out.push({ from: at, to, quoted: false })
  return out
}
