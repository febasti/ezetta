import type { Tree } from '@lezer/common'
import type { EditInput, EditResult } from './edit'
import { insideOpaque } from './edit'
import type { TextEdit } from './figures'
import type { QuoteMarks } from './quoteStyle'
import type { DocText, Quote } from './quotes'
import { countWords } from './text'
import { quoteStateAt, smartQuoteAt, smartQuotes } from './smartQuotes'
import type { SmartMark, SmartRole } from './smartQuotes'

/**
 * Quotation marks as the writer types them. The file holds the straight marks `"` and `'`, and
 * Typst sets them in the marks of the project's kind (`smartQuotes.ts`); the editor draws them so.
 * What is typed is written so that it prints as meant:
 *
 *   - a mark of any kind typed by hand (`„`, `“`, `»`) is written as `"`, a single one (`‚`, `›`)
 *     as `'`; the editor lets the writer undo that step, which keeps the mark as typed;
 *   - a `"` that opens a quotation inside a double one is written as `'`, so the inner quotation
 *     gets the inner marks (Typst would set the outer ones again), and so is the `"` that closes it;
 *   - an elision at the start of a word (`'s`, `'n`, `'89`) gets the apostrophe `’` as the word is
 *     ended (Typst would open a single quotation there);
 *   - a mark typed over a selection puts the selection in quotation marks.
 *
 * A mark the writer wants otherwise is corrected on the mark itself (`markAt`, `setMark`): a fixed
 * opening or closing mark of the project's kind, an apostrophe, or a straight mark (`\"`).
 */

/** What a typed character is as a quotation mark: `"` for a double one, `'` for a single one. */
export function typedMark(typed: string): '"' | "'" | null {
  if (typed === '"' || DOUBLE.has(typed)) return '"'
  if (typed === "'" || SINGLE.has(typed)) return "'"
  return null
}

const DOUBLE = new Set(['„', '“', '”', '«', '»'])
// `’` is the apostrophe as well, and is kept as typed.
const SINGLE = new Set(['‚', '‘', '‹', '›'])

/**
 * The mark to write for a quotation mark typed at `pos`: `'` where a `"` would open a quotation
 * inside a double one, or where it closes the single quotation inside one, else the mark typed.
 */
export function markToWrite(tree: Tree, doc: string, pos: number, mark: '"' | "'"): '"' | "'" {
  if (mark === "'") return mark
  const state = quoteStateAt(tree, doc, pos)
  const top = state.open.at(-1)
  if (top && !top.double && state.role(false) === 'close') return "'"
  return state.role(true) === 'open' && top?.double === true ? "'" : mark
}

/**
 * Words that begin with an elided letter, written with an apostrophe in front: German `'s` (es,
 * das), `'n`, `'ne`, `'nen`, `'nem`, `'ner` (ein, eine …), English `'til`, `'em`, `'tis`, `'twas`.
 */
const ELISIONS = new Set(['s', 'n', 'ne', 'nen', 'nem', 'ner', 'til', 'em', 'tis', 'twas'])
const LETTER = /\p{L}/u
const DIGIT = /\p{N}/u

/**
 * The `'` that becomes an apostrophe as `typed` is typed at `pos`: a digit right after a `'` that
 * opens (`'89`), or the end of an elided word after one (`'s`, `'n`, and `'n'` as in rock 'n' roll).
 * Null for anything else.
 */
export function elisionAt(tree: Tree, doc: string, pos: number, typed: string): number | null {
  if (typed.length !== 1 || LETTER.test(typed)) return null
  let q = pos
  while (q > 0 && LETTER.test(doc[q - 1]!)) q -= 1
  q -= 1
  if (q < 0 || doc[q] !== "'") return null
  const word = doc.slice(q + 1, pos)
  if (word === '') {
    if (!DIGIT.test(typed)) return null
  } else {
    if (DIGIT.test(typed) || !ELISIONS.has(word.toLowerCase())) return null
    // A closing mark after a longer word is the end of a quotation ('em' in quotes).
    if (typed === "'" && word.toLowerCase() !== 'n') return null
  }
  const mark = smartQuotes(tree, doc, q, q + 1)[0]
  return mark?.at === q && mark.role === 'open' ? q : null
}

const BLANK_LINE = /\n[ \t]*\n/

/**
 * Puts the selection in quotation marks: `"…"`, or `'…'` inside a double quotation. Spaces at its
 * ends stay outside; the caret goes behind the closing mark. Null over a blank line, in code, math,
 * raw text or a comment.
 */
export function wrapInMarks(input: EditInput, typed: '"' | "'"): EditResult | null {
  const { doc, tree, from, to } = input
  if (from === to) return null
  const selected = doc.slice(from, to)
  if (BLANK_LINE.test(selected) || selected.trim() === '') return null
  if (insideOpaque(tree, from) || insideOpaque(tree, to)) return null
  const start = from + (selected.length - selected.trimStart().length)
  const end = to - (selected.length - selected.trimEnd().length)
  const mark = markToWrite(tree, doc, start, typed)
  return {
    changes: [
      { from: start, to: start, insert: mark },
      { from: end, to: end, insert: mark },
    ],
    anchor: end + 2,
    head: end + 2,
  }
}

// --- the pair the caret is in ---------------------------------------------------------------------

/**
 * The innermost pair of smart quotes around the range, its marks included (a caret right before the
 * opening mark or right behind the closing one is at the pair): its opening mark.
 */
export function pairAround(marks: readonly SmartMark[], from: number, to = from): SmartMark | null {
  let found: SmartMark | null = null
  for (const mark of marks) {
    if (mark.at > from) break
    if (mark.role === 'open' && mark.partner !== null && mark.partner + 1 >= to) found = mark
  }
  return found
}

/** A pair of smart quotes as a quote, for what works on a quote (`quoteToBlock`). */
export function pairAsQuote(doc: string, open: SmartMark): Quote {
  const close = open.partner!
  return {
    from: open.at,
    to: close + 1,
    block: false,
    openTo: open.at + 1,
    closeFrom: close,
    args: null,
    depth: 0,
    words: countWords(doc.slice(open.at + 1, close)),
    epigraph: false,
    translation: false,
    end: close + 1,
    attribution: null,
  }
}

/** Takes the marks of a pair off, keeping its text. */
export function unwrapPair(open: SmartMark): TextEdit[] {
  return [
    { from: open.at, to: open.at + 1, insert: '' },
    { from: open.partner!, to: open.partner! + 1, insert: '' },
  ]
}

/**
 * The Zitat tool for the text: in a pair of quotation marks it takes them off, else it puts the
 * selection in marks, or with only a caret writes a pair with the caret inside.
 */
export function togglePair(input: EditInput): EditResult | null {
  const { doc, tree, from, to } = input
  const pair = pairAround(smartQuotes(tree, doc, from, to, true), from, to)
  const whole = pair !== null && (from === to || (from <= pair.at + 1 && to >= pair.partner!))
  if (pair && whole) {
    const moved = (pos: number): number =>
      pos - (pos > pair.at ? 1 : 0) - (pos > pair.partner! ? 1 : 0)
    return { changes: unwrapPair(pair), anchor: moved(from), head: moved(to) }
  }
  if (from !== to) return wrapInMarks(input, '"')
  if (insideOpaque(tree, from)) return null
  const mark = markToWrite(tree, doc, from, '"')
  return { changes: [{ from, to, insert: mark + mark }], anchor: from + 1, head: from + 1 }
}

// --- correcting a mark ----------------------------------------------------------------------------

/** How a mark is written: as a smart quote, as a fixed mark, or as a straight mark (`\"`). */
export type MarkState = 'auto' | 'open' | 'close' | 'apostrophe' | 'straight' | 'other'
export type MarkChoice = 'auto' | 'open' | 'close' | 'apostrophe' | 'straight'

export interface MarkAt {
  /** The mark in the text, with a narrow space of French marks. */
  from: number
  to: number
  double: boolean
  state: MarkState
  /** For a smart quote: what Typst makes of it. */
  role: SmartRole | null
}

/** Whether a fixed mark is a double (0) or a single (1) one: by the project's kind, else by its look. */
function levelOf(c: string, marks: QuoteMarks): 0 | 1 | null {
  if (c === marks.open[0].trim() || c === marks.close[0].trim()) return 0
  if (c === marks.open[1].trim() || c === marks.close[1].trim()) return 1
  if (DOUBLE.has(c) || c === '「' || c === '」') return 0
  if (SINGLE.has(c) || c === '’' || c === '『' || c === '』') return 1
  return null
}
const NARROW = '\u202F'
/** Where no quotation mark is read: what Typst does not set as text. */
const NOT_TEXT = new Set(['Raw', 'Math', 'BlockComment', 'LineComment', 'Args', 'Url', 'Label'])

function inText(tree: Tree, pos: number): boolean {
  for (let node: ReturnType<Tree['resolveInner']> | null = tree.resolveInner(pos, 1); node;) {
    if (NOT_TEXT.has(node.name) && node.from <= pos && pos < node.to) return false
    node = node.parent
  }
  return true
}

/** The quotation mark that starts at `pos`, read with the marks of the project's kind. */
function markStartingAt(tree: Tree, doc: string, pos: number, marks: QuoteMarks): MarkAt | null {
  const c = doc[pos]
  if (c === undefined) return null
  if (c === '\\' && (doc[pos + 1] === '"' || doc[pos + 1] === "'"))
    return { from: pos, to: pos + 2, double: doc[pos + 1] === '"', state: 'straight', role: null }
  if (!inText(tree, pos)) return null
  if (c === '"' || c === "'") {
    if (doc[pos - 1] === '\\') return null
    const smart = smartQuoteAt(smartQuotes(tree, doc, pos, pos + 1), pos)
    return smart
      ? { from: pos, to: pos + 1, double: smart.double, state: 'auto', role: smart.role }
      : null
  }
  const level = levelOf(c, marks)
  if (level === null) return null
  const double = level === 0
  let state: MarkState = 'other'
  if (c === marks.close[level].trim()) state = 'close'
  else if (c === marks.open[level].trim()) state = 'open'
  else if (c === '’') state = 'apostrophe'
  let from = pos
  let to = pos + 1
  if (doc[to] === NARROW && marks.open[level] === `${c}${NARROW}`) to += 1
  if (doc[from - 1] === NARROW && marks.close[level] === `${NARROW}${c}`) from -= 1
  return { from, to, double, state, role: null }
}

/**
 * The quotation mark the character at `pos` belongs to (a straight mark's backslash, a French mark's
 * narrow space included). `marks` are those of the project's kind: a fixed mark of that kind is an
 * opening or a closing one.
 */
export function markAt(tree: Tree, doc: string, pos: number, marks: QuoteMarks): MarkAt | null {
  const c = doc[pos]
  if ((c === '"' || c === "'") && doc[pos - 1] === '\\')
    return markStartingAt(tree, doc, pos - 1, marks)
  if (c === NARROW) {
    const mark =
      markStartingAt(tree, doc, pos - 1, marks) ?? markStartingAt(tree, doc, pos + 1, marks)
    return mark && mark.from <= pos && pos < mark.to ? mark : null
  }
  return markStartingAt(tree, doc, pos, marks)
}

/** Writes a mark as the writer chose it. */
export function setMark(mark: MarkAt, choice: MarkChoice, marks: QuoteMarks): TextEdit {
  const level = mark.double ? 0 : 1
  const plain = mark.double ? '"' : "'"
  const insert =
    choice === 'auto'
      ? plain
      : choice === 'straight'
        ? `\\${plain}`
        : choice === 'apostrophe'
          ? '’'
          : choice === 'open'
            ? marks.open[level]
            : marks.close[level]
  return { from: mark.from, to: mark.to, insert }
}

/** The choices a mark offers: an apostrophe only for a single one. */
export function markChoices(mark: MarkAt): MarkChoice[] {
  return mark.double
    ? ['auto', 'open', 'close', 'straight']
    : ['auto', 'open', 'close', 'apostrophe', 'straight']
}

/** The words of a pair of double quotation marks when it is long enough to offer a block quote. */
export function longPair(doc: DocText, open: SmartMark, fromWords: number): number | null {
  if (!open.double || open.partner === null) return null
  const slice = (from: number, to: number): string =>
    typeof doc === 'string' ? doc.slice(from, to) : doc.sliceString(from, to)
  const words = countWords(slice(open.at + 1, open.partner))
  return words >= fromWords ? words : null
}

/** Whether a citation stands right behind a pair of quotation marks (only spaces between). */
export function citedPair(
  doc: DocText,
  open: SmartMark,
  citations: readonly { from: number }[],
): boolean {
  if (open.partner === null) return false
  const after =
    typeof doc === 'string'
      ? doc.slice(open.partner + 1, open.partner + 41)
      : doc.sliceString(open.partner + 1, open.partner + 41)
  const at = open.partner + 1 + (after.length - after.replace(/^[ \t]+/, '').length)
  return citations.some((c) => c.from === at)
}
