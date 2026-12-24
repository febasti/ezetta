/**
 * What is asked for a place in a sheet: the paragraph there, as it reads, without its citations and
 * notes. A short paragraph says too little by itself, so the heading over it and its neighbours
 * come along.
 */
import type { Tree } from '@lezer/common'
import { proofUnits } from '../proof/extract'
import { citationOverview } from '../typst/citations'
import { wordCount } from './sentences'

export interface AskedParagraph {
  /** The paragraph in the sheet. */
  from: number
  to: number
  /** What it says, to be shown. */
  text: string
  /** What is searched for: the same, or more of what stands around it. */
  words: string
  /** The works that are cited in it, which need not be found. */
  cited: string[]
}

interface Block {
  from: number
  to: number
  heading: boolean
  text: string
}

/** A paragraph of fewer words is searched for with what stands around it, up to so many. */
const SHORT = 25
const ENOUGH = 40

const MARKER = /^(?:=+|[-+/]|\d+\.)\s/

/** The paragraphs, list items and headings of a sheet as they read, in their order. */
function blocksOf(tree: Tree, doc: string): Block[] {
  const blocks: Block[] = []
  const units = proofUnits(tree, doc, { citation: () => '', reference: () => '' })
  for (const { from, to, annotation, footnote, fragment } of units) {
    if (footnote || fragment) continue
    const text = annotation
      .map((part) => ('text' in part ? part.text : (part.interpretAs ?? '')))
      .join('')
      .replace(/~/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/ ([.,;:!?)])/g, '$1')
      .trim()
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

/** The paragraph at a place, or the nearest one behind it, or before it; null in an empty sheet. */
export function askedParagraph(tree: Tree, doc: string, at: number): AskedParagraph | null {
  const blocks = blocksOf(tree, doc)
  const texts = blocks.flatMap((block, i) => (block.heading ? [] : [i]))
  const here =
    texts.find((i) => blocks[i]!.from <= at && at <= blocks[i]!.to) ??
    texts.find((i) => blocks[i]!.from > at) ??
    texts.at(-1)
  if (here === undefined) return null
  const { from, to, text } = blocks[here]!
  return {
    from,
    to,
    text,
    words: wordCount(text) >= SHORT ? text : withAround(blocks, here),
    cited: [
      ...new Set(
        citationOverview(doc, tree).spans.flatMap(([key, start]) =>
          start >= from && start <= to ? [key] : [],
        ),
      ),
    ],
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
