import type { SyntaxNode } from '@lezer/common'
import { citationGroups, groupExtent, scanCitations } from './citations'
import type { Citation } from './citations'
import { parseTypst } from './parser'
import { smartQuotes } from './smartQuotes'
import type { SmartMark } from './smartQuotes'
import { scanCrossRefs } from './targets'

/**
 * The text of a cell as the table draws it: plain text, emphasis, strong, a highlight, citations,
 * cross-references, formulas, code in the text and as a block, quotes and footnotes. A piece of
 * plain text, a citation, a reference, a formula and a note say where they start in the cell's source, so that a place in the source (a word the
 * spelling check marks, the note a mark opens) is found from the drawing.
 */
export type CellSegment =
  | {
      kind: 'text'
      text: string
      from: number
      /** The quotation marks typed as `"` and `'` in it, by where they stand in the cell's source. */
      quotes?: SmartMark[]
    }
  | { kind: 'emphasis' | 'strong' | 'highlight' | 'quote'; children: CellSegment[] }
  | { kind: 'cite'; key: string; supplement: string | null; form: string | null; from: number }
  /** Citations that print together, as one chip: with words before them, or where groups are asked for. */
  | { kind: 'cites'; citations: Citation[]; from: number }
  | { kind: 'ref'; label: string; supplement: string | null; from: number }
  | { kind: 'math'; source: string; display: boolean; from: number }
  | { kind: 'code'; text: string }
  | { kind: 'codeblock'; lang: string; text: string }
  | { kind: 'note'; text: string; from: number }

/** The marks around emphasis, strong and a highlight, by the name of the node. */
const WRAPPED: Readonly<
  Record<string, { kind: 'emphasis' | 'strong' | 'highlight'; mark: number }>
> = {
  Emphasis: { kind: 'emphasis', mark: 1 },
  Strong: { kind: 'strong', mark: 1 },
  Highlight: { kind: 'highlight', mark: 2 },
}

/**
 * Splits the source of a cell into what is drawn. Everything else (links, other calls) is shown
 * as written, so nothing is hidden that cannot be edited. `base` is where `text` starts in the
 * cell's source. With `grouped` citations that print together are one segment, as the text draws
 * them (a caption); otherwise only those in a content block with words are.
 */
export function cellSegments(
  text: string,
  depth = 0,
  base = 0,
  quoted?: readonly SmartMark[],
  grouped = false,
): CellSegment[] {
  const out: CellSegment[] = []
  const tree = parseTypst(text)
  // A cell is a paragraph of its own: its quotation marks are read once, over all of it.
  const smart = quoted ?? smartQuotes(tree, text)
  const push = (segment: CellSegment): void => {
    const last = out[out.length - 1]
    // Pieces of text that follow each other in the source are one piece; after an escaped
    // character the source is a character ahead, so the next piece starts anew.
    if (
      segment.kind === 'text' &&
      last?.kind === 'text' &&
      last.from + last.text.length === segment.from
    ) {
      last.text += segment.text
      if (segment.quotes) last.quotes = [...(last.quotes ?? []), ...segment.quotes]
    } else out.push(segment)
  }
  const plain = (from: number, to: number): void => {
    if (to <= from) return
    const marks = smart.filter((m) => m.at >= base + from && m.at < base + to)
    push({
      kind: 'text',
      text: text.slice(from, to),
      from: base + from,
      ...(marks.length > 0 ? { quotes: marks } : {}),
    })
  }
  // Citations and cross-references in both their forms (`@key` and `#cite(<key>)`, `@label` and
  // `#ref(<label>)`), as the text has them: each claims its whole extent.
  const claims = new Map<number, { to: number; segment: CellSegment }>()
  for (const group of citationGroups(scanCitations(tree, text), text)) {
    if (grouped || group[0]!.block) {
      const { from, to } = groupExtent(group)
      claims.set(from, { to, segment: { kind: 'cites', citations: group, from: base + from } })
      continue
    }
    for (const c of group)
      claims.set(c.from, {
        to: c.to,
        segment: {
          kind: 'cite',
          key: c.key,
          supplement: c.supplement,
          form: c.form,
          from: base + c.from,
        },
      })
  }
  for (const r of scanCrossRefs(tree, text))
    claims.set(r.from, {
      to: r.to,
      segment: { kind: 'ref', label: r.label, supplement: r.supplement, from: base + r.from },
    })
  let at = 0
  const top = tree.topNode
  for (let node = top.firstChild; node; node = node.nextSibling) {
    if (node.from < at) continue // inside what a citation or a reference claimed
    // A block of words and citations (`#[vgl. @key]`) is no node of its own: it starts in the text
    // before the first node in it.
    const block = [...claims].find(([from]) => from >= at && from < node!.from)
    if (block) {
      plain(at, block[0])
      push(block[1].segment)
      at = block[1].to
      if (node.from < at) continue
    }
    plain(at, node.from)
    const raw = text.slice(node.from, node.to)
    const wrapped = WRAPPED[node.name]
    const claim = claims.get(node.from)
    const note = node.name === 'Expression' ? footnoteIn(node, text) : null
    const quoted = node.name === 'Expression' ? quoteIn(node, text) : null
    const fenced =
      node.name === 'Raw' ? /^(`{3,})([^\s`]*)\n([\s\S]*?)\n?[ \t]*\1$/.exec(raw) : null
    if (claim) {
      push(claim.segment)
      at = claim.to
      continue
    }
    if (note !== null) push({ kind: 'note', text: note, from: base + node.from })
    else if (quoted && depth < 3)
      push({
        kind: 'quote',
        children: cellSegments(
          text.slice(quoted.from, quoted.to),
          depth + 1,
          base + quoted.from,
          smart,
          grouped,
        ),
      })
    else if (fenced) push({ kind: 'codeblock', lang: fenced[2]!, text: fenced[3]! })
    else if (wrapped && depth < 3 && raw.length > 2 * wrapped.mark) {
      push({
        kind: wrapped.kind,
        children: cellSegments(
          raw.slice(wrapped.mark, -wrapped.mark),
          depth + 1,
          base + node.from + wrapped.mark,
          smart,
          grouped,
        ),
      })
    } else if (node.name === 'Math' && raw.length > 2 && raw.slice(1, -1).trim() !== '') {
      const inner = raw.slice(1, -1)
      push({
        kind: 'math',
        source: inner.trim(),
        display: /^\s/.test(inner) && /\s$/.test(inner),
        from: base + node.from,
      })
    } else if (node.name === 'Raw' && /^`[^`\n]+`$/.test(raw)) {
      push({ kind: 'code', text: raw.slice(1, -1) })
    } else if (node.name === 'Escape') {
      push({ kind: 'text', text: raw.slice(1), from: base + node.from + 1 })
    } else plain(node.from, node.to)
    at = node.to
  }
  plain(at, text.length)
  return out
}

/** Where the words of a quote in the text are, `#quote[words]`; null for a block quote or any other call. */
function quoteIn(node: SyntaxNode, text: string): { from: number; to: number } | null {
  const name = node.getChild('FuncName')
  const content = node.getChild('Content')
  if (!name || !content || text.slice(name.from, name.to) !== 'quote') return null
  // A quote with arguments (a block quote, one with a source) is not a quote in the line.
  if (node.getChild('Args') || content.to !== node.to) return null
  return { from: content.from + 1, to: content.to - 1 }
}

/** The words of `#footnote[words]`, or null for any other call. */
function footnoteIn(node: SyntaxNode, text: string): string | null {
  const name = node.getChild('FuncName')
  const content = node.getChild('Content')
  if (!name || !content || text.slice(name.from, name.to) !== 'footnote') return null
  return content.to === node.to ? text.slice(content.from + 1, content.to - 1) : null
}
