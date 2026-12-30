import type { SheetStats } from '../project/tree'
import { scanAnnotations, toAnnotationTuple } from './annotations'
import { scanFootnotes, summarizeFootnotes } from './footnotes'
import { citationOverview } from './citations'
import { scanFigureGrids, scanFigures } from './figures'
import { scanTables } from './tables'
import { scanTargets, toTuple } from './targets'
import { parseTypst } from './parser'
import { sheetPreview } from './preview'

/**
 * Word counting and previews for the Typst subset the app supports: count the words that would
 * print. Comments, markup, code, math, raw text, labels, and citation supplements do not count.
 * A citation or reference counts as one word.
 * Footnote text is counted separately. The text of function arguments, such as figure captions,
 * is not counted.
 *
 * Characters are counted over the same text, with its punctuation and the spaces between words:
 * a run of spaces and single line breaks inside a paragraph is one space, and nothing stands
 * between two paragraphs, headings or list items (as a word processor counts them). Markup and
 * list markers are no characters; `--`, `---`, `...`, an escape and `~` print as one. A citation
 * or reference counts as long as its key, a stand-in for what the citation style prints.
 *
 * The words are found by a tolerant scanner over the source, not by walking the syntax tree.
 * It never throws: anything it does not understand is skipped.
 */

const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u
const IDENT_START = /[\p{L}_]/u
const IDENT_CHAR = /[\p{L}\p{N}_-]/u
const KEY_CHAR = /[\p{L}\p{N}_-]/u
const CODE_LINE_KEYWORDS = new Set([
  'set',
  'show',
  'let',
  'import',
  'include',
  'if',
  'for',
  'while',
  'context',
  'else',
])
const URL_START = /^https?:\/\/\S+/
/** What starts a heading, a list item, a numbered item or a term at the start of a line. */
const BLOCK_MARKER = /^(?:=+|[-+/]|\d+\.)[ \t]+/
const MARK = /\p{M}/u

interface Counter {
  body: number
  footnote: number
  chars: { body: number; footnote: number }
  /** The spaces among the characters, of the body and the footnotes. */
  spaces: number
  /** Whitespace was passed: a space stands before the next character, if it is in the same block. */
  gap: boolean
  /** A character was counted since the last paragraph, heading or list item began. */
  printed: boolean
  /** Only the words that lie in this part of the text count, also those it only touches. */
  within: { from: number; to: number }
}

const newCounter = (within = { from: 0, to: Infinity }): Counter => ({
  body: 0,
  footnote: 0,
  chars: { body: 0, footnote: 0 },
  spaces: 0,
  gap: false,
  printed: false,
  within,
})

export function analyzeSheet(text: string): SheetStats {
  const counter = newCounter()
  scanMarkup(text, 0, text.length, 'body', counter)
  const tree = parseTypst(text)
  const preview = sheetPreview(tree, text)
  const summary = summarizeFootnotes(scanFootnotes(tree, text))
  const figures = scanFigures(tree, text)
  const grids = scanFigureGrids(tree, text)
  const tables = scanTables(tree, text)
  const cited = citationOverview(text, tree)
  return {
    words: counter.body,
    footnoteWords: counter.footnote,
    chars: counter.chars.body,
    footnoteChars: counter.chars.footnote,
    spaces: counter.spaces,
    title: preview.title,
    preview: preview.lines,
    footnotes: summary.count,
    footnotesAfterChapter: summary.afterLastChapter,
    figures:
      figures.filter((f) => f.numbered).length + grids.filter((g) => g.group?.numbered).length,
    tables: tables.filter((t) => t.numbered).length,
    citations: cited.works,
    missingCitations: cited.missing,
    citationChecks: cited.checks,
    targets: scanTargets(tree, text, { figures, grids, tables }).map(toTuple),
    annotations: scanAnnotations(tree, text).map(toAnnotationTuple),
  }
}

/** The words of the text that would print, without its footnotes (the word count alone, without parsing). */
export function countWords(text: string): number {
  const counter = newCounter()
  scanMarkup(text, 0, text.length, 'body', counter)
  return counter.body
}

/**
 * The words of the part of the text from `from` to `to`, counted as the whole text counts them: the
 * scan starts at the top, so a part that begins in a comment, a formula or a function's arguments
 * is read as what it is. A word that is only partly in it counts. The text of footnotes counts
 * where the part holds nothing else.
 */
export function countWordsBetween(text: string, from: number, to: number): number {
  if (from >= to) return 0
  const counter = newCounter({ from, to })
  scanMarkup(text, 0, text.length, 'body', counter)
  return counter.body || counter.footnote
}

/** Counts the word that stands from `from` to `to`. */
function addWord(counter: Counter, sink: 'body' | 'footnote', from: number, to: number): void {
  if (from < counter.within.to && to > counter.within.from) counter[sink] += 1
}

/** Counts `n` characters that print, after the space that waits before them. */
function print(counter: Counter, sink: 'body' | 'footnote', n: number, spaces = false): void {
  if (counter.gap && counter.printed) {
    counter.chars[sink] += 1
    counter.spaces += 1
  }
  counter.gap = false
  counter.printed = true
  counter.chars[sink] += n
  if (spaces) counter.spaces += n
}

/** A paragraph, heading or list item begins: no space stands before its first character. */
function blockBreak(counter: Counter): void {
  counter.gap = false
  counter.printed = false
}

/** The characters of `src` from `from` to `to`: code points, without combining marks. */
function glyphs(src: string, from: number, to: number): number {
  let n = 0
  for (let i = from; i < to; i += 1) {
    const c = src.charCodeAt(i)
    if (c >= 0xdc00 && c <= 0xdfff) continue
    if (c >= 0x300 && MARK.test(src[i]!)) continue
    n += 1
  }
  return n
}

/** Whether only spaces stand between `from` and the next line break (or the end). */
function blankLine(src: string, from: number, to: number): boolean {
  let i = from
  while (i < to && (src[i] === ' ' || src[i] === '\t' || src[i] === '\r')) i += 1
  return i >= to || src[i] === '\n'
}

/**
 * How deep content may nest in function calls (`#f[#g[…]]`) and still be counted: deeper content is
 * passed over, so a file that nests without end is counted without running out of stack.
 */
const MAX_DEPTH = 100

function scanMarkup(
  src: string,
  from: number,
  to: number,
  sink: 'body' | 'footnote',
  counter: Counter,
  depth = 0,
): void {
  let i = from
  let lineStart = true
  let heading = false
  while (i < to && i < counter.within.to) {
    if (lineStart) {
      lineStart = false
      let j = i
      while (j < to && (src[j] === ' ' || src[j] === '\t')) j += 1
      const marker = BLOCK_MARKER.exec(src.slice(j, Math.min(to, j + 12)))
      if (marker) {
        blockBreak(counter)
        heading = marker[0].startsWith('=')
        i = j + marker[0].length
        continue
      }
    }
    const ch = src[i]!
    if (ch === '\n') {
      lineStart = true
      i += 1
      if (heading || blankLine(src, i, to)) blockBreak(counter)
      else counter.gap = true
      heading = false
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      counter.gap = true
      i += 1
      continue
    }
    if (ch === '\\') {
      const next = i + 1 < to ? src[i + 1]! : ' '
      if (next === ' ' || next === '\t' || next === '\r' || next === '\n') {
        // A line break: the whitespace after it is the space.
        i += 1
        continue
      }
      if (next === 'u' && src[i + 2] === '{') {
        const end = src.indexOf('}', i + 3)
        print(counter, sink, 1)
        i = end < 0 || end >= to ? to : end + 1
        continue
      }
      print(counter, sink, 1)
      i += 1 + (next.charCodeAt(0) >= 0xd800 && next.charCodeAt(0) <= 0xdbff ? 2 : 1)
      continue
    }
    if (ch === '/' && src[i + 1] === '*') {
      i = skipBlockComment(src, i, to)
      continue
    }
    // Two slashes after a colon are an address (`ftp://…`), as the parser reads them.
    if (ch === '/' && src[i + 1] === '/' && src[i - 1] !== ':') {
      while (i < to && src[i] !== '\n') i += 1
      continue
    }
    if (ch === '$') {
      i = skipUntil(src, i + 1, to, '$')
      continue
    }
    if (ch === '`') {
      let run = 1
      while (src[i + run] === '`') run += 1
      const fence = '`'.repeat(run)
      const end = src.indexOf(fence, i + run)
      i = end < 0 || end >= to ? to : end + run
      continue
    }
    if (ch === 'h' && (src.startsWith('http://', i) || src.startsWith('https://', i))) {
      const match = URL_START.exec(src.slice(i, to))
      if (match) {
        addWord(counter, sink, i, i + match[0].length)
        print(counter, sink, glyphs(src, i, i + match[0].length))
        i += match[0].length
        continue
      }
    }
    if (ch === '#') {
      i = scanExpression(src, i, to, sink, counter, depth)
      continue
    }
    if (ch === '@' && KEY_CHAR.test(src[i + 1] ?? '')) {
      let j = i + 1
      while (
        j < to &&
        (KEY_CHAR.test(src[j]!) ||
          ((src[j] === ':' || src[j] === '.') && KEY_CHAR.test(src[j + 1] ?? '')))
      )
        j += 1
      addWord(counter, sink, i, j)
      print(counter, sink, j - i - 1)
      i = src[j] === '[' ? skipContent(src, j, to) : j
      continue
    }
    if (ch === '<') {
      const match = /^<[\p{L}\p{N}_:.-]+>/u.exec(src.slice(i, i + 80))
      if (match) {
        i += match[0].length
        continue
      }
    }
    if (WORD_CHAR.test(ch)) {
      let j = i + 1
      while (j < to) {
        const c = src[j]!
        if (WORD_CHAR.test(c)) j += 1
        else if ((c === "'" || c === '’' || c === '-') && WORD_CHAR.test(src[j + 1] ?? '')) j += 1
        else break
      }
      addWord(counter, sink, i, j)
      print(counter, sink, glyphs(src, i, j))
      i = j
      continue
    }
    // Markup that prints nothing of its own: strong, emphasis, the brackets of a content block, the
    // marks of a highlight.
    if (ch === '*' || ch === '_' || ch === '[' || ch === ']') {
      i += 1
      continue
    }
    if (ch === ':' && src[i + 1] === ':') {
      i += 2
      continue
    }
    if (ch === '~') {
      print(counter, sink, 1, true)
      i += 1
      continue
    }
    if (ch === '-' && src[i + 1] === '?') {
      i += 2
      continue
    }
    const run =
      src.startsWith('---', i) || src.startsWith('...', i) ? 3 : src.startsWith('--', i) ? 2 : 1
    print(counter, sink, 1)
    i += run === 1 && ch.charCodeAt(0) >= 0xd800 && ch.charCodeAt(0) <= 0xdbff ? 2 : run
  }
}

function scanExpression(
  src: string,
  start: number,
  to: number,
  sink: 'body' | 'footnote',
  counter: Counter,
  depth: number,
): number {
  let i = start + 1
  const first = src[i] ?? ''
  if (first === '(' || first === '{') return skipCode(src, i, to)
  if (!IDENT_START.test(first)) return i
  let j = i
  while (
    j < to &&
    (IDENT_CHAR.test(src[j]!) || (src[j] === '.' && IDENT_START.test(src[j + 1] ?? '')))
  )
    j += 1
  const name = src.slice(i, j)
  if (CODE_LINE_KEYWORDS.has(name)) return skipCodeLine(src, j, to)
  i = j
  if (i < to && src[i] === '(') i = skipCode(src, i, to)
  if (name === 'cite') {
    addWord(counter, sink, start, i)
    const key = /<([^>\s]+)>/.exec(src.slice(j, i))
    print(counter, sink, key ? key[1]!.length : 1)
  }
  // A bracket at `to` or after it is not part of the text scanned here. The scan always moves on:
  // content that is not closed ends at `to`, where `skipContent` would stay.
  while (i < to && src[i] === '[') {
    const end = skipContent(src, i, to)
    if (depth < MAX_DEPTH)
      scanMarkup(
        src,
        i + 1,
        Math.max(i + 1, end - 1),
        name === 'footnote' ? 'footnote' : sink,
        counter,
        depth + 1,
      )
    i = Math.max(end, i + 1)
  }
  return i
}

function skipBlockComment(src: string, start: number, to: number): number {
  let depth = 0
  let i = start
  while (i < to) {
    if (src[i] === '/' && src[i + 1] === '*') {
      depth += 1
      i += 2
    } else if (src[i] === '*' && src[i + 1] === '/') {
      depth -= 1
      i += 2
      if (depth === 0) return i
    } else i += 1
  }
  return to
}

function skipUntil(src: string, from: number, to: number, close: string): number {
  let i = from
  while (i < to) {
    if (src[i] === '\\') i += 2
    else if (src[i] === close) return i + 1
    else i += 1
  }
  return to
}

/** `src[start]` is "[": returns the index after the matching "]". Quotes are plain text here. */
function skipContent(src: string, start: number, to: number): number {
  let depth = 0
  let i = start
  while (i < to) {
    const ch = src[i]
    if (ch === '\\') i += 2
    else if (ch === '/' && src[i + 1] === '*') i = skipBlockComment(src, i, to)
    else {
      if (ch === '[') depth += 1
      else if (ch === ']') {
        depth -= 1
        if (depth === 0) return i + 1
      }
      i += 1
    }
  }
  return to
}

/** `src[start]` is "(" or "{": returns the index after the matching closer. Strings are skipped
 * and content blocks inside are skipped as content. Nested groups are kept in a list, not by
 * calling itself, so no depth of them runs out of stack. */
function skipCode(src: string, start: number, to: number): number {
  const closers = [src[start] === '(' ? ')' : '}']
  let i = start + 1
  while (i < to) {
    const ch = src[i]!
    if (ch === '"') i = skipUntil(src, i + 1, to, '"')
    else if (ch === '(' || ch === '{') {
      closers.push(ch === '(' ? ')' : '}')
      i += 1
    } else if (ch === '[') i = skipContent(src, i, to)
    else if (ch === closers.at(-1)) {
      closers.pop()
      i += 1
      if (closers.length === 0) return i
    } else if (ch === '/' && src[i + 1] === '*') i = skipBlockComment(src, i, to)
    else if (ch === '/' && src[i + 1] === '/') while (i < to && src[i] !== '\n') i += 1
    else i += 1
  }
  return to
}

function skipCodeLine(src: string, from: number, to: number): number {
  let i = from
  while (i < to && src[i] !== '\n') {
    const ch = src[i]!
    if (ch === '"') i = skipUntil(src, i + 1, to, '"')
    else if (ch === '(' || ch === '{') i = skipCode(src, i, to)
    else if (ch === '[') i = skipContent(src, i, to)
    else i += 1
  }
  return i
}
