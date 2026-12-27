/**
 * What is asked for in a sheet: the text the writer chose, or else the paragraph the caret is in; as
 * it reads, without its citations and notes. A few words say too little by themselves: with a short
 * choice its paragraph counts too, and with a short paragraph the heading over it and its neighbours.
 */
import type { SyntaxNode, Tree } from '@lezer/common'
import { proofUnits } from '../proof/extract'
import type { ProofUnit } from '../proof/extract'
import { citationOverview } from '../typst/citations'
import { wordCount } from './sentences'

export interface Asked {
  /** The writer chose it; otherwise it is a paragraph. */
  chosen: boolean
  /** Where it is in the sheet. */
  from: number
  to: number
  /** What it says, to be shown. */
  text: string
  /**
   * What is searched for: the same, its paragraphs apart by an empty line, or a short paragraph with
   * what stands around it.
   */
  words: string
  /** The paragraph a short choice stands in, which counts for half; otherwise empty. */
  around: string
  /** The works that are cited in it, which take no place from the others. */
  cited: string[]
}

interface Block {
  from: number
  to: number
  heading: boolean
  text: string
}

/**
 * A paragraph of fewer words is searched for with what stands around it, up to so many. A choice of
 * fewer than those has its paragraph: in trials a sentence alone found the work that is cited in it
 * half of the time, and with its paragraph two times of three.
 */
const SHORT = 25
const ENOUGH = 40

const MARKER = /^(?:=+|[-+/]|\d+\.)\s/

interface Range {
  from: number
  to: number
}

/** What a unit says between two places of the sheet. What stands for something else counts whole. */
function readIn({ from: start, annotation }: ProofUnit, { from, to }: Range): string {
  let at = start
  let out = ''
  for (const part of annotation) {
    const begin = at
    at += ('text' in part ? part.text : part.markup).length
    if ('text' in part)
      out += part.text.slice(Math.max(0, from - begin), Math.max(0, Math.min(at, to) - begin))
    else if (begin >= from && at <= to) out += part.interpretAs ?? ''
  }
  return out
    .replace(/~/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,;:!?)])/g, '$1')
    .trim()
}

/**
 * The paragraphs, list items and headings as they read, in their order. `aside`: the notes, captions
 * and cells in their place.
 */
function blocksOf(units: readonly ProofUnit[], doc: string, range: Range, aside = false): Block[] {
  const blocks: Block[] = []
  for (const unit of units) {
    const { from, to } = unit
    if ((unit.footnote || unit.fragment) !== aside || to <= range.from || from >= range.to) continue
    const text = readIn(unit, range)
    if (text === '') continue
    const last = blocks.at(-1)
    // A long paragraph comes in pieces.
    const between = last && doc.slice(last.to, from)
    if (
      last &&
      between !== undefined &&
      !last.heading &&
      /^\s*$/.test(between) &&
      !/\n\s*\n/.test(between) &&
      !MARKER.test(doc.slice(from, from + 8))
    ) {
      last.to = to
      last.text += ` ${text}`
    } else blocks.push({ from, to, heading: doc[from] === '=', text })
  }
  return blocks
}

const LETTER = /[\p{L}\p{N}]/u

/** A choice with its first and its last word whole. */
function wholeWords(doc: string, { from, to }: Range): Range {
  const inWord = (at: number): boolean =>
    LETTER.test(doc[at - 1] ?? '') && LETTER.test(doc[at] ?? '')
  while (inWord(from)) from -= 1
  while (inWord(to)) to += 1
  return { from, to }
}

/** The works cited in a stretch of the sheet, and in the citation right behind it. */
function citedIn(tree: Tree, doc: string, { from, to }: Range): string[] {
  const end = to + /^\s*/.exec(doc.slice(to, to + 20))![0].length
  const keys = citationOverview(doc, tree).spans.flatMap(([key, start]) =>
    start >= from && start <= end ? [key] : [],
  )
  return [...new Set(keys)]
}

/**
 * What the writer asks for with this selection: the words in it, or with nothing chosen the
 * paragraph at the caret, or the nearest one behind it, or before it. Null in an empty sheet.
 */
export function askedIn(tree: Tree, doc: string, selection: Range): Asked | null {
  const units = proofUnits(tree, doc, { citation: () => '', reference: () => '' })
  const everything = (): Block[] => blocksOf(units, doc, { from: 0, to: doc.length })
  if (selection.to > selection.from) {
    const range = wholeWords(doc, selection)
    const text = blocksOf(units, doc, range)
    const blocks = text.length > 0 ? text : blocksOf(units, doc, range, true)
    const words = blocks.map((block) => block.text).join('\n\n')
    if (wordCount(words) > 0) {
      const own = blocks.map((block) => block.text).join(' ')
      const paragraph =
        wordCount(words) < ENOUGH && paragraphAt(everything(), tree, doc, range.from)
      return {
        ...range,
        chosen: true,
        text: own,
        words,
        around: paragraph && paragraph.words !== own ? paragraph.words : '',
        cited: citedIn(tree, doc, range),
      }
    }
  }
  return paragraphAt(everything(), tree, doc, selection.to)
}

function paragraphAt(blocks: readonly Block[], tree: Tree, doc: string, at: number): Asked | null {
  const texts = blocks.flatMap((block, i) => (block.heading ? [] : [i]))
  const here =
    texts.find((i) => blocks[i]!.from <= at && at <= blocks[i]!.to) ??
    texts.find((i) => blocks[i]!.from > at) ??
    texts.at(-1)
  if (here === undefined) return null
  const { from, to, text } = blocks[here]!
  const words = wordCount(text) >= SHORT ? text : withAround(blocks, here)
  return {
    chosen: false,
    from,
    to,
    text,
    words,
    around: '',
    cited: citedIn(tree, doc, { from, to }),
  }
}

function withAround(blocks: readonly Block[], here: number): string {
  const heading = blocks.slice(0, here).findLast((block) => block.heading)
  const parts = [blocks[here]!.text]
  const enough = (): boolean => wordCount(parts.join(' ')) >= ENOUGH
  // As far as the next heading, by turns before it and behind it.
  let [before, behind] = [here - 1, here + 1]
  const isText = (i: number): boolean => blocks[i] !== undefined && !blocks[i].heading
  while (!enough() && (isText(before) || isText(behind))) {
    if (isText(before)) parts.unshift(blocks[before--]!.text)
    if (!enough() && isText(behind)) parts.push(blocks[behind++]!.text)
  }
  return [...(heading ? [`${heading.text}.`] : []), ...parts].join(' ')
}

/** Where a comment on what stands before `at` is written: at the end of its paragraph. */
export function noteAt(tree: Tree, doc: string, at: number): number {
  let from = at
  // Never inside code, a formula or a call: behind it.
  for (let node: SyntaxNode | null = tree.resolveInner(at, 0); node; node = node.parent)
    if (/^(?:Raw|Math|Expression|Url)$/.test(node.name) && node.from < at && at < node.to)
      from = node.to
  const end = /\n(?=[ \t]*(?:\n|$|(?:=+|[-+/]|\d+\.)[ \t]))|$/.exec(doc.slice(from))!.index + from
  return from + doc.slice(from, end).trimEnd().length
}
