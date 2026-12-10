import type { SyntaxNode, Tree } from '@lezer/common'
import {
  ancestors,
  insertBlock,
  insideOpaque,
  lineEndOf,
  lineStartOf,
  mapThrough,
  noChange,
} from './edit'
import type { EditInput, EditResult, TextChange } from './edit'
import { escapeMarkup } from './paste'
import { parseArgs } from './args'
import { fitsIn } from './fits'
import { hasWords } from './captions'
import { endWithLayout, layoutBehind } from './figureLayout'
import type { FigureLayout } from './figureLayout'
import { plainText } from './footnotes'
import { newId } from './ids'
import { parseTypst } from './parser'

/**
 * Code, in Typst's own syntax for raw text. Code in the text is a run between single backticks
 * (`` `x` ``). A code block is fenced: three or more backticks on a line of their own (with the
 * language behind them, if any), the lines of the code, and the same backticks on a line of their
 * own. Both print in the template's code style, and nothing in them is markup.
 *
 * A code block with a caption is a listing: a figure around the block, which Typst numbers by a
 * counter of its own ("Listing 1") and a cross-reference can point at:
 *
 *   #figure(caption: [The mean])[
 *   ```python
 *   …
 *   ```
 *   ] <lst-k4x9tm>
 *
 * Only this form is read as one: a figure whose content is one code block, with a caption in
 * brackets. Other arguments of the figure are kept.
 */

/** The fences and the language of a code block, as offsets into its source. */
export interface CodeShape {
  /** How many backticks fence it. */
  fence: number
  /** The language behind the opening fence, '' without one. */
  lang: string
  /** The opening line with its line break ends here: the code starts. */
  open: number
  /** The line break before the closing fence, where the code ends. Equal to `open` without a line of code. */
  close: number
}

/** A code block in a text. */
export interface CodeBlock {
  from: number
  to: number
  fence: number
  lang: string
  /** The code, without the line break that ends its last line. */
  contentFrom: number
  contentTo: number
  /** The block with what is around it: the figure and its label for a listing, else the block. */
  outerFrom: number
  outerTo: number
  /** The figure around it, when it has a caption. */
  listing: Listing | null
}

/** The figure around a code block that has a caption. */
export interface Listing {
  /**
   * Extent of the figure, and of the figure with what belongs to it right after it: a `<label>` and
   * the comment that says where it stands (`figureLayout.ts`).
   */
  from: number
  to: number
  end: number
  /** Where it stands on the page, if its comment says so: null for a standard listing. */
  layout: FigureLayout | null
  label: string | null
  /** What is between the caption's brackets, and its text without markup. */
  caption: { from: number; to: number; text: string }
  /** Its caption has words: it is numbered, and a reference can point at it. */
  numbered: boolean
}

const FENCED = /^(`{3,})([^\s`]*)[ \t]*\r?\n/

/**
 * Reads the source of raw text as a code block: null for code in the text, and for a fenced run
 * that does not keep its fences on lines of their own (which stays as written).
 */
export function codeShape(source: string): CodeShape | null {
  const head = FENCED.exec(source)
  if (!head) return null
  const fence = head[1]!.length
  const open = head[0].length
  const closing = source.length - fence
  if (closing < open || source.slice(closing) !== head[1]) return null
  // Only spaces between the last line break and the closing fence.
  const lastBreak = source.lastIndexOf('\n', closing - 1)
  if (source.slice(lastBreak + 1, closing).trim() !== '') return null
  const breakFrom = lastBreak > 0 && source[lastBreak - 1] === '\r' ? lastBreak - 1 : lastBreak
  return { fence, lang: head[2]!, open, close: Math.max(open, breakFrom) }
}

/**
 * The code block a `Raw` node is, or null: fenced, and alone on its lines (only spaces before its
 * opening fence and after its closing one). `read` gives the text of a range.
 */
export function codeBlockOf(
  node: { from: number; to: number },
  read: (from: number, to: number) => string,
  lineFrom: number,
  lineTo: number,
): CodeBlock | null {
  if (read(lineFrom, node.from).trim() !== '' || read(node.to, lineTo).trim() !== '') return null
  const shape = codeShape(read(node.from, node.to))
  if (!shape) return null
  return {
    from: node.from,
    to: node.to,
    fence: shape.fence,
    lang: shape.lang,
    contentFrom: node.from + shape.open,
    contentTo: node.from + shape.close,
    outerFrom: node.from,
    outerTo: node.to,
    listing: null,
  }
}

const LABEL = /^[ \t]*<([\p{L}\p{N}_:.-]+)>/u

/**
 * The figure around a code block, if `node` (its raw text) is all the content of a
 * `#figure(caption: […])[…]` that stands on lines of its own.
 */
function listingOf(doc: string, node: SyntaxNode): Listing | null {
  const content = node.parent
  const figure = content?.parent
  if (content?.name !== 'Content' || figure?.name !== 'Expression') return null
  const name = figure.getChild('FuncName')
  const args = figure.getChild('Args')
  if (!name || !args || doc.slice(name.from, name.to) !== 'figure' || content.to !== figure.to)
    return null
  // Nothing but the block between the brackets.
  const marks = content.getChildren('ContentMark')
  if (marks.length !== 2 || marks[0]!.nextSibling?.from !== node.from) return null
  if (node.nextSibling?.from !== marks[1]!.from) return null
  if (doc.slice(marks[0]!.to, node.from).trim() !== '') return null
  if (doc.slice(node.to, marks[1]!.from).trim() !== '') return null
  const parsed = parseArgs(doc, args.from, args.to - 1)
  if (parsed.some((arg) => arg.name === null)) return null
  const caption = parsed.find((arg) => arg.name === 'caption')
  if (!caption || doc[caption.valueFrom] !== '[' || doc[caption.valueTo - 1] !== ']') return null
  const label = LABEL.exec(doc.slice(figure.to, figure.to + 120))
  const end = endWithLayout(doc, figure.to + (label ? label[0].length : 0))
  if (doc.slice(lineStartOf(doc, figure.from), figure.from).trim() !== '') return null
  if (doc.slice(end, lineEndOf(doc, end)).trim() !== '') return null
  const from = caption.valueFrom + 1
  const to = caption.valueTo - 1
  const inner = doc.slice(from, to)
  return {
    from: figure.from,
    to: figure.to,
    end,
    layout: layoutBehind(doc, figure.to),
    label: label ? label[1]! : null,
    caption: { from, to, text: plainText(parseTypst(inner), inner, 0, inner.length) },
    numbered: hasWords(inner),
  }
}

function blockOfNode(doc: string, node: SyntaxNode): CodeBlock | null {
  if (node.name !== 'Raw') return null
  const block = codeBlockOf(
    node,
    (from, to) => doc.slice(from, to),
    lineStartOf(doc, node.from),
    lineEndOf(doc, node.to),
  )
  const listing = block ? listingOf(doc, node) : null
  return block && listing
    ? { ...block, outerFrom: listing.from, outerTo: listing.end, listing }
    : block
}

/** The code blocks of a text, in order. */
export function findCodeBlocks(tree: Tree, doc: string): CodeBlock[] {
  const found: CodeBlock[] = []
  tree.iterate({
    enter: (ref) => {
      if (ref.name !== 'Raw') return undefined
      const block = blockOfNode(doc, ref.node)
      if (block) found.push(block)
      return false
    },
  })
  return found
}

/** The raw text that holds `pos` or touches it, if any. */
function rawAt(tree: Tree, pos: number): SyntaxNode | null {
  for (const side of [1, -1] as const)
    for (const node of ancestors(tree, pos, side)) if (node.name === 'Raw') return node
  return null
}

/** The code block the range is in (its code, or its fences), or null. */
export function codeBlockAt(input: EditInput): CodeBlock | null {
  const node = rawAt(input.tree, input.from)
  if (!node || node.to < input.to) return null
  return blockOfNode(input.doc, node)
}

/** What code the caret or the selection is in: code in the text, a code block, or none. */
export function codeAt(input: EditInput): 'inline' | 'block' | null {
  const node = rawAt(input.tree, input.from)
  if (!node || node.to < input.to) return null
  return blockOfNode(input.doc, node) ? 'block' : 'inline'
}

const WORD = /[\p{L}\p{N}_]/u
const isWord = (c: string | undefined): boolean => c !== undefined && WORD.test(c)

/**
 * Code in the text, on and off. In such code its backticks go and the words stay. A selection in
 * one paragraph, or the word at the caret, is set between backticks; on an empty spot an empty pair
 * is written with the caret in it. Words with a backtick or a line break in them are left alone, and
 * so is everything in other code, math and comments.
 */
export function toggleInlineCode(input: EditInput): EditResult {
  const { doc, tree } = input
  const node = rawAt(tree, input.from)
  if (node && node.to >= input.to) {
    if (blockOfNode(doc, node)) return noChange(input)
    const source = doc.slice(node.from, node.to)
    const run = /^`+/.exec(source)![0].length
    // Two backticks are empty code; longer fences keep a space from their words.
    const inner =
      source.length <= run * 2
        ? { from: node.from + source.length / 2, to: node.from + source.length / 2 }
        : { from: node.from + run, to: node.to - run }
    // The words are written so that they print as the code did: what would be markup is escaped.
    const words = doc.slice(inner.from, inner.to)
    const text = escapedCode(doc, node, words)
    const clamp = (pos: number): number =>
      node.from +
      escapedOffset(words, text, Math.min(Math.max(pos, inner.from), inner.to) - inner.from)
    return {
      changes: [{ from: node.from, to: node.to, insert: text }],
      anchor: clamp(input.from),
      head: clamp(input.to),
    }
  }
  if (insideOpaque(tree, input.from) || insideOpaque(tree, input.to)) return noChange(input)
  let { from, to } = input
  if (from === to) {
    while (isWord(doc[from - 1])) from -= 1
    while (isWord(doc[to])) to += 1
  }
  if (from === to)
    return { changes: [{ from, to, insert: '``' }], anchor: from + 1, head: from + 1 }
  const words = doc.slice(from, to)
  if (/[`\n]/.test(words) || words.trim() === '') return noChange(input)
  const changes = [
    { from, to: from, insert: '`' },
    { from: to, to, insert: '`' },
  ]
  if (input.from === input.to) return { changes, anchor: input.from + 1, head: input.from + 1 }
  return { changes, anchor: from + 1, head: to + 1 }
}

/**
 * The words of code in the text as markup that prints them as they are, at the place of `node`:
 * escaped as a paste is, and where they meet the text around them, a `/` or `:` that would make a
 * comment or a highlight with it.
 */
function escapedCode(doc: string, node: SyntaxNode, words: string): string {
  const lineStart = doc.lastIndexOf('\n', node.from - 1) + 1
  let text = escapeMarkup(words, doc.slice(lineStart, node.from).trim() === '')
  const before = doc[node.from - 1]
  if ((before === '/' && text.startsWith('/')) || (before === ':' && text.startsWith(':')))
    text = `\\${text}`
  // A `/` or `:` at the end is never escaped by itself: nothing after it in the words calls for it.
  const after = doc[node.to]
  const last = text[text.length - 1]
  if ((last === '/' && (after === '/' || after === '*')) || (last === ':' && after === ':'))
    text = `${text.slice(0, -1)}\\${last}`
  return text
}

/**
 * Where `offset` in `plain` lies in `escaped`, which is `plain` with backslashes put in: before the
 * backslash put in front of the character there.
 */
function escapedOffset(plain: string, escaped: string, offset: number): number {
  let j = 0
  for (let i = 0; i < offset; i += 1) {
    if (escaped[j] === '\\' && escaped[j + 1] === plain[i]) j += 1
    j += 1
  }
  return j
}

/** A fence that no run of backticks in `code` can close. */
function fenceFor(code: string): string {
  let longest = 0
  for (const run of code.matchAll(/`+/g)) longest = Math.max(longest, run[0].length)
  return '`'.repeat(Math.max(3, longest + 1))
}

/** What the editor writes for a code block with `code` in it. */
export function codeBlockSource(code: string, lang = ''): string {
  const fence = fenceFor(code)
  return `${fence}${lang}\n${code}\n${fence}`
}

/**
 * Inserts a code block, with the caret in it. With nothing selected it is empty and stands on the
 * empty line the caret is on, or after its paragraph (like a figure). A selection becomes its code,
 * as it is written: whole lines, set apart from the text before and after by an empty line. Does
 * nothing in a code block, and in other code, math and comments.
 */
export function insertCodeBlock(input: EditInput): EditResult {
  const { doc, tree } = input
  if (insideOpaque(tree, input.from) || insideOpaque(tree, input.to)) return noChange(input)
  if (input.from === input.to || doc.slice(input.from, input.to).trim() === '') {
    const source = codeBlockSource('')
    const placed = insertBlock({ ...input, from: input.to }, source)
    const caret = placed.anchor - source.length + '```\n'.length
    return { changes: placed.changes, anchor: caret, head: caret }
  }
  // Whole lines: a block cannot start or end inside one.
  let from = lineStartOf(doc, input.from)
  let to = lineEndOf(
    doc,
    input.to > input.from && doc[input.to - 1] === '\n' ? input.to - 1 : input.to,
  )
  while (from < to && doc[from] === '\n') from += 1
  while (to > from && doc[to - 1] === '\n') to -= 1
  const code = doc.slice(from, to)
  const source = codeBlockSource(code)
  const fence = source.indexOf('\n') + 1
  const blankAbove = from === 0 || lineIsBlank(doc, lineStartOf(doc, from - 1))
  const blankBelow = to >= doc.length || lineIsBlank(doc, to + 1)
  const before = blankAbove ? '' : '\n'
  const after = blankBelow ? '' : '\n'
  return {
    changes: [{ from, to, insert: `${before}${source}${after}` }],
    anchor: from + before.length + fence,
    head: from + before.length + fence + code.length,
  }
}

function lineIsBlank(doc: string, lineStart: number): boolean {
  return doc.slice(lineStart, lineEndOf(doc, lineStart)).trim() === ''
}

/**
 * Enter on the empty last line of a code block leaves it: the empty line goes, and a paragraph
 * starts behind the block (behind an empty line). Null everywhere else, where Enter is a line break
 * of the code.
 */
export function leaveCodeBlock(input: EditInput): EditResult | null {
  const { doc } = input
  if (input.from !== input.to) return null
  const block = codeBlockAt(input)
  if (!block || input.from !== block.contentTo || block.contentTo === block.contentFrom) return null
  const lineStart = lineStartOf(doc, input.from)
  if (lineStart !== input.from || lineStart <= block.contentFrom) return null
  // The line break that ended the line above goes with the empty line.
  const cut = doc[lineStart - 2] === '\r' ? lineStart - 2 : lineStart - 1
  const lineEnd = lineEndOf(doc, block.outerTo)
  const textFollows = lineEnd < doc.length && !lineIsBlank(doc, lineEnd + 1)
  // Behind the block: an empty line, the new paragraph, and an empty line before text that follows.
  const caret = lineEnd + 2 - (input.from - cut)
  return {
    changes: [
      { from: cut, to: input.from, insert: '' },
      { from: lineEnd, to: lineEnd, insert: textFollows ? '\n\n\n' : '\n\n' },
    ],
    anchor: caret,
    head: caret,
  }
}

/** What Tab writes in a code block, and what Shift+Tab takes from the start of a line. */
export const CODE_INDENT = '  '

/**
 * Tab and Shift+Tab in a code block. With a caret, Tab writes the indent at it; over a selection
 * it indents every line the selection touches. Shift+Tab takes one indent (or what there is of it)
 * from the start of those lines. Null outside a code block.
 */
export function indentCode(input: EditInput, direction: 1 | -1): EditResult | null {
  const { doc } = input
  const block = codeBlockAt(input)
  if (!block || input.from < block.contentFrom || input.to > block.contentTo) return null
  if (direction > 0 && input.from === input.to) {
    const caret = input.from + CODE_INDENT.length
    return {
      changes: [{ from: input.from, to: input.from, insert: CODE_INDENT }],
      anchor: caret,
      head: caret,
    }
  }
  const changes: { from: number; to: number; insert: string }[] = []
  for (let line = lineStartOf(doc, input.from); line <= input.to;) {
    const end = lineEndOf(doc, line)
    if (direction > 0) {
      if (end > line) changes.push({ from: line, to: line, insert: CODE_INDENT })
    } else {
      const width =
        doc[line] === '\t' ? 1 : /^ */.exec(doc.slice(line, line + CODE_INDENT.length))![0].length
      if (width > 0) changes.push({ from: line, to: line + width, insert: '' })
    }
    const next = doc.indexOf('\n', line)
    if (next < 0) break
    line = next + 1
  }
  if (changes.length === 0) return { changes, anchor: input.from, head: input.to }
  const first = lineStartOf(doc, input.from)
  const map = (pos: number): number =>
    Math.max(first, mapThrough(changes, pos, pos === first && direction > 0 ? -1 : 1))
  return { changes, anchor: map(input.from), head: map(input.to) }
}

// --- listings ---------------------------------------------------------------------------------

/** What the editor writes around a code block that gets a caption. */
const listingOpen = (caption: string): string => `#figure(caption: [${caption}])[\n`

/**
 * Gives a code block a caption: it becomes a listing, with the label a cross-reference points at.
 * Null for a block that has one, and for a caption that does not fit its brackets (`fitsIn`).
 * `random` is only given in tests.
 */
export function addCaption(
  doc: string,
  block: CodeBlock,
  caption = '',
  random?: () => number,
): TextChange[] | null {
  if (block.listing || !fitsIn('content', caption)) return null
  return [
    { from: block.from, to: block.from, insert: listingOpen(caption) },
    { from: block.to, to: block.to, insert: `\n] <${newId('lst', doc, random)}>` },
  ]
}

/** Writes the caption of a listing. Null if nothing changes or it does not fit its brackets. */
export function setCaption(doc: string, block: CodeBlock, caption: string): TextChange | null {
  const current = block.listing?.caption
  if (!current || !fitsIn('content', caption) || doc.slice(current.from, current.to) === caption)
    return null
  return { from: current.from, to: current.to, insert: caption }
}

/**
 * Takes the caption from a listing: the figure around the block goes with its label, and the block
 * stays. Null for a block without one.
 */
export function removeCaption(block: CodeBlock): TextChange[] | null {
  if (!block.listing) return null
  return [
    { from: block.outerFrom, to: block.from, insert: '' },
    { from: block.to, to: block.outerTo, insert: '' },
  ]
}

// --- languages --------------------------------------------------------------------------------

/** A language a code block can be in: the tag written behind the fence, and its name. */
export interface CodeLanguage {
  /** What the editor writes. */
  tag: string
  /** Its own name, the same in every language of the interface. */
  name: string
  /** Other tags that mean it, as a writer may have typed them. */
  aliases?: readonly string[]
}

/**
 * The languages the editor offers, by name. All of them are tags the export colours; a tag that is
 * not here stays as written (the export colours many more).
 */
export const CODE_LANGUAGES: readonly CodeLanguage[] = [
  { tag: 'c', name: 'C' },
  { tag: 'cpp', name: 'C++', aliases: ['c++', 'cc'] },
  { tag: 'cs', name: 'C#' },
  { tag: 'css', name: 'CSS' },
  { tag: 'go', name: 'Go' },
  { tag: 'haskell', name: 'Haskell', aliases: ['hs'] },
  { tag: 'html', name: 'HTML' },
  { tag: 'java', name: 'Java' },
  { tag: 'js', name: 'JavaScript', aliases: ['javascript'] },
  { tag: 'json', name: 'JSON' },
  { tag: 'julia', name: 'Julia', aliases: ['jl'] },
  { tag: 'kotlin', name: 'Kotlin', aliases: ['kt'] },
  { tag: 'latex', name: 'LaTeX', aliases: ['tex'] },
  { tag: 'lua', name: 'Lua' },
  { tag: 'markdown', name: 'Markdown', aliases: ['md'] },
  { tag: 'matlab', name: 'MATLAB' },
  { tag: 'python', name: 'Python', aliases: ['py'] },
  { tag: 'r', name: 'R' },
  { tag: 'ruby', name: 'Ruby', aliases: ['rb'] },
  { tag: 'rust', name: 'Rust', aliases: ['rs'] },
  { tag: 'bash', name: 'Shell', aliases: ['sh', 'zsh'] },
  { tag: 'sql', name: 'SQL' },
  { tag: 'swift', name: 'Swift' },
  { tag: 'toml', name: 'TOML' },
  { tag: 'ts', name: 'TypeScript', aliases: ['typescript'] },
  { tag: 'typ', name: 'Typst', aliases: ['typst'] },
  { tag: 'xml', name: 'XML' },
  { tag: 'yaml', name: 'YAML', aliases: ['yml'] },
]

const BY_TAG = new Map(
  CODE_LANGUAGES.flatMap((language) =>
    [language.tag, ...(language.aliases ?? [])].map((tag) => [tag, language] as const),
  ),
)

/** The language a tag means, or null for none and for one the editor does not know. */
export const codeLanguage = (tag: string): CodeLanguage | null =>
  BY_TAG.get(tag.toLowerCase()) ?? null

/**
 * Writes the language of a code block behind its opening fence ('' takes it away). Null if nothing
 * changes, and for a tag with a space or a backtick in it, which would be code.
 */
export function setLanguage(block: CodeBlock, lang: string): TextChange | null {
  if (lang === block.lang || /[\s`]/.test(lang)) return null
  const from = block.from + block.fence
  return { from, to: from + block.lang.length, insert: lang }
}
