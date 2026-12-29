import type { SyntaxNodeRef, Tree } from '@lezer/common'
import { parseArgs, skipGroup } from '../typst/args'
import { citationGroups, groupExtent, scanCitations } from '../typst/citations'
import { scanFigureGrids } from '../typst/figures'
import { originalOf, scanQuotes } from '../typst/quotes'
import { smartQuotes } from '../typst/smartQuotes'
import type { SmartMark } from '../typst/smartQuotes'
import { scanTables } from '../typst/tables'
import type { Table } from '../typst/tables'
import { parseTypst } from '../typst/parser'
import { RESERVED_PREFIX, scanCrossRefs } from '../typst/targets'
import type { CrossRef } from '../typst/targets'

/**
 * The checker's input, built from the parsed source. A sheet is cut into units (a
 * paragraph, a heading, a list item, the text of one footnote, the text of one cell of a table,
 * the caption of a figure, a table or a listing), and each unit is sent as an annotation: runs of text, and runs of markup that the checker skips. Markup may stand in for
 * words with `interpretAs`, so the grammar around a citation, a cross-reference, or a formula stays
 * right. The runs cover the unit's source exactly, so the checker's offsets are offsets in the
 * source and need no mapping.
 */

export type AnnotationPart = { text: string } | { markup: string; interpretAs?: string }

export interface ProofUnit {
  /** The unit's extent in the source. */
  from: number
  to: number
  annotation: AnnotationPart[]
  /** The unit is the text of a footnote. */
  footnote: boolean
  /**
   * The unit is a cell of a table or a caption: often a word or two and no sentence, so what
   * the checker says about the start and the end of a sentence does not count.
   */
  fragment: boolean
  /** Where a typed `'` is an apostrophe: a part of its word, where another mark is around words. */
  apostrophes: readonly number[]
}

export interface StandIns {
  /** What citations that print together stand for in the sentence, for example "Smith 2020". */
  citation: (keys: readonly string[]) => string
  /** What a cross-reference stands for, for example "Abbildung 3". */
  reference: (ref: CrossRef) => string
  /**
   * What a quotation mark typed as `"` or `'` stands for: the mark the PDF prints („, “, ’), so
   * that the checker reads the marks as they are set and not as straight ones.
   */
  quote?: (mark: SmartMark) => string
}

/** Marks and wrappers: nothing in them is prose. */
const MARKUP_NODES = new Set([
  'HeadingMark',
  'ListMark',
  'TermMark',
  'EmphasisMark',
  'StrongMark',
  'HighlightMark',
  'ContentMark',
  'Hash',
  'FuncName',
  'Args',
  'LineComment',
  'BlockComment',
  'Label',
  'CodeLine',
  'CodeBlock',
])

/** The neutral word an inline formula stands for. */
export const FORMULA_STAND_IN = 'x'
export const LINK_STAND_IN = 'Link'
export const CODE_STAND_IN = 'Code'

interface Atom {
  from: number
  to: number
  /** What the run stands for, or null when it stands for nothing. */
  as: string | null
}

interface Region {
  from: number
  to: number
  /** The text of the note between its brackets. */
  inner: [number, number]
  /** A cell of a table or a caption, not a note. */
  cell?: boolean
}

/** A cell is read by the checker when it has a word: two letters in a row. Numbers are left alone. */
const HAS_WORD = /\p{L}\p{L}/u

/** The longest unit sent to the checker, in characters, and the shortest piece a long one is cut into. */
export const MAX_UNIT = 1500
const MIN_PIECE = 400

const isBlank = (text: string): boolean => /^\s*$/.test(text)

export function proofUnits(tree: Tree, doc: string, standIns: StandIns): ProofUnit[] {
  const atoms: Atom[] = []
  const regions: Region[] = []
  const boundaries = new Set<number>()

  // Citations and references first: they claim their whole extent, whatever is inside it.
  const citations = scanCitations(tree, doc)
  for (const group of citationGroups(citations, doc)) {
    // With the block around them, if they stand in one: its words are the citation's.
    atoms.push({ ...groupExtent(group), as: standIns.citation(group.map((c) => c.key)) })
  }
  for (const ref of scanCrossRefs(tree, doc))
    atoms.push({ from: ref.from, to: ref.to, as: standIns.reference(ref) })
  // A block quote that has a translation is in another language: the checker leaves it alone.
  const quotes = scanQuotes(tree, doc)
  for (const quote of quotes) {
    const original = originalOf(doc, quotes, quote)
    if (original) atoms.push({ from: original.from, to: original.end, as: null })
  }

  // A table the editor draws as a grid: its cells and its caption are text of their own, and
  // everything between them (the calls, the arguments, the brackets) is markup.
  const tables = new Map<number, Table>(scanTables(tree, doc).map((table) => [table.from, table]))
  // A grid of figures, by where its arguments start: the captions in its cells are text of their own.
  const grids = new Map(scanFigureGrids(tree, doc).map((grid) => [grid.inner.open, grid]))
  /**
   * Text of its own inside a call: the pieces are read like any text, each as a stream of its
   * own, and everything between them (the call, its arguments, the brackets) is markup.
   */
  const claimPieces = (from: number, to: number, pieces: { from: number; to: number }[]): void => {
    pieces.sort((a, b) => a.from - b.from)
    let at = from
    for (const piece of pieces) {
      if (piece.from < at || !HAS_WORD.test(doc.slice(piece.from, piece.to))) continue
      if (piece.from > at) atoms.push({ from: at, to: piece.from, as: null })
      regions.push({ from: piece.from, to: piece.to, inner: [piece.from, piece.to], cell: true })
      // The arguments of a call are not parsed with the sheet, so the cell's text is parsed here
      // and read like any text, its places counted from where the cell starts.
      parseTypst(doc.slice(piece.from, piece.to)).iterate({
        enter: (ref) => visit(ref, piece.from),
      })
      at = piece.to
    }
    if (to > at) atoms.push({ from: at, to, as: null })
  }
  const claimTable = (table: Table): void => {
    const pieces = table.rows
      .flat()
      .filter((cell) => cell !== null)
      .map((cell) => ({ from: cell.from, to: cell.to }))
    if (table.caption) pieces.push({ from: table.caption.from, to: table.caption.to })
    claimPieces(table.from, table.to, pieces)
  }
  /** The caption among the arguments of a figure (an image, a listing): `caption: [words]`. */
  const captionIn = (from: number, to: number): { from: number; to: number } | null => {
    for (const arg of parseArgs(doc, from, to - 1))
      if (
        arg.name === 'caption' &&
        doc[arg.valueFrom] === '[' &&
        skipGroup(doc, arg.valueFrom, arg.valueTo) === arg.valueTo
      )
        return { from: arg.valueFrom + 1, to: arg.valueTo - 1 }
    return null
  }

  tree.iterate({ enter: (ref) => visit(ref, 0) })

  /**
   * What a node is to the checker: markup, a stand-in, or text to go into. `base` is where the
   * text the node was parsed from starts in the sheet: 0 for the sheet itself.
   */
  function visit(ref: SyntaxNodeRef, base: number): boolean | undefined {
    const { name } = ref
    const from = base + ref.from
    const to = base + ref.to
    if (name === 'Heading' || name === 'ListItem' || name === 'TermItem') {
      boundaries.add(from)
      boundaries.add(to)
      return undefined
    }
    if (name === 'Expression') {
      const table = base === 0 ? tables.get(from) : undefined
      if (table) {
        claimTable(table)
        return false
      }
      const fn = ref.node.getChild('FuncName')
      if (fn && doc.slice(base + fn.from, base + fn.to) === 'footnote') {
        const content = ref.node.getChild('Content')
        // The note is markup in the text around it, and a stretch of its own inside.
        if (content)
          regions.push({ from, to, inner: [base + content.from + 1, base + content.to - 1] })
      }
      return undefined
    }
    if (name === 'Args' && base === 0) {
      const grid = grids.get(from)
      if (grid) {
        const captions = grid.cells.flatMap(({ figure }) =>
          figure.caption ? [{ from: figure.caption.from, to: figure.caption.to }] : [],
        )
        claimPieces(from, to, captions)
        return false
      }
      // The arguments of a figure are markup but for its caption, which is text of its own.
      const fn = ref.node.parent?.getChild('FuncName')
      const caption = fn && doc.slice(fn.from, fn.to) === 'figure' ? captionIn(from, to) : null
      if (caption) {
        claimPieces(from, to, [caption])
        return false
      }
    }
    if (MARKUP_NODES.has(name)) {
      atoms.push({ from, to, as: null })
      return false
    }
    switch (name) {
      case 'Url':
        atoms.push({ from, to, as: LINK_STAND_IN })
        return false
      case 'Math': {
        const inner = doc.slice(from + 1, to - 1)
        const display = inner.trim() !== '' && /^\s/.test(inner) && /\s$/.test(inner)
        atoms.push({ from, to, as: display ? null : FORMULA_STAND_IN })
        return false
      }
      case 'Raw':
        atoms.push({
          from,
          to,
          as: doc.slice(from, to).includes('\n') ? null : CODE_STAND_IN,
        })
        return false
      case 'Escape':
        atoms.push({ from, to, as: doc.slice(from + 1, to) })
        return false
      case 'Ref': {
        // Citations and references in the text are claimed above; this is one in a note, which
        // the scan of the text leaves out.
        const supplement = ref.node.getChild('Supplement')
        const key = doc.slice(from + 1, supplement ? base + supplement.from : to)
        atoms.push({
          from,
          to,
          as: RESERVED_PREFIX.test(key)
            ? standIns.reference({ from, to, label: key, supplement: null, long: false })
            : standIns.citation([key]),
        })
        return false
      }
      default:
        return undefined
    }
  }

  const apostrophes: number[] = []
  if (standIns.quote)
    for (const mark of smartQuotes(tree, doc)) {
      atoms.push({ from: mark.at, to: mark.at + 1, as: standIns.quote(mark) })
      if (mark.role === 'apostrophe') apostrophes.push(mark.at)
    }

  // Larger claims win over what lies inside them.
  atoms.sort((a, b) => a.from - b.from || b.to - a.to)
  const claimed: Atom[] = []
  for (const atom of atoms) {
    const last = claimed.at(-1)
    if (last && atom.from < last.to) continue
    claimed.push(atom)
  }
  regions.sort((a, b) => a.from - b.from || b.to - a.to)

  const out: ProofUnit[] = []
  streamUnits(0, doc.length, false, false)
  return out.sort((a, b) => a.from - b.from)

  /** The units of one stretch of the source: the text, the inside of one footnote, or one cell. */
  function streamUnits(start: number, end: number, footnote: boolean, fragment: boolean): void {
    // The notes directly inside this stretch: they are markup here, and streams of their own.
    const nested: Region[] = []
    for (const region of regions) {
      if (region.from < start || region.to > end) continue
      if (region.from === start && region.to === end) continue
      const last = nested.at(-1)
      if (last && region.from < last.to) continue
      nested.push(region)
    }
    const inNested = (pos: number): boolean => nested.some((r) => r.from < pos && pos < r.to)
    const here: Atom[] = []
    for (const atom of claimed) {
      // What sticks out of this stretch (the note around its own text) is not part of it.
      if (atom.from < start || atom.to > end) continue
      if (inNested(atom.from) || nested.some((r) => r.from === atom.from)) continue
      here.push(atom)
    }
    for (const region of nested) here.push({ from: region.from, to: region.to, as: null })
    here.sort((a, b) => a.from - b.from)

    const insideMarkup = (pos: number): boolean =>
      here.some((a) => a.from < pos && pos < a.to && a.as === null)
    const cuts = new Set<number>([start, end])
    for (const at of boundaries) if (at > start && at < end && !insideMarkup(at)) cuts.add(at)
    // A blank line ends a paragraph.
    const blank = /\n[ \t]*(?:\r?\n[ \t]*)+/g
    blank.lastIndex = start
    for (let m = blank.exec(doc); m && m.index < end; m = blank.exec(doc)) {
      const at = m.index
      if (at >= start && !insideMarkup(at) && !inNested(at)) {
        cuts.add(at)
        cuts.add(Math.min(end, m.index + m[0].length))
      }
    }
    const points = splitLong(
      [...cuts].sort((a, b) => a - b),
      here,
    )
    for (let i = 0; i + 1 < points.length; i += 1) {
      const unit = unitBetween(here, points[i]!, points[i + 1]!, footnote, fragment)
      if (unit) out.push(unit)
    }
    // A note in a cell is a note; a cell is no note, whatever it is in.
    for (const region of nested)
      if (region.inner[1] > region.inner[0])
        streamUnits(region.inner[0], region.inner[1], !region.cell, region.cell === true)
  }

  /**
   * A paragraph longer than `MAX_UNIT` characters is cut into pieces at the ends of sentences (at a
   * space when a sentence is itself that long), never inside markup or a stand-in: the checker takes a long text
   * much longer than its parts together, and a request that takes too long fails as a whole.
   */
  function splitLong(points: number[], here: readonly Atom[]): number[] {
    const insideAtom = (pos: number): boolean => here.some((a) => a.from < pos && pos < a.to)
    const out: number[] = []
    for (let i = 0; i < points.length; i += 1) {
      out.push(points[i]!)
      const next = points[i + 1]
      if (next === undefined || next - points[i]! <= MAX_UNIT) continue
      let last = points[i]!
      while (next - last > MAX_UNIT) {
        const limit = last + MAX_UNIT
        let cut = -1
        let spaced = -1
        for (let at = last + MIN_PIECE; at < limit; at += 1) {
          if (insideAtom(at)) continue
          if (/\s/.test(doc[at]!)) {
            spaced = at
            if (/[.!?…]/.test(doc[at - 1] ?? '') || /["»“”)\]]/.test(doc[at - 1] ?? '')) cut = at
          }
        }
        const at = cut >= 0 ? cut : spaced >= 0 ? spaced : limit
        out.push(at)
        last = at
      }
    }
    return out
  }
  function unitBetween(
    here: readonly Atom[],
    from: number,
    to: number,
    footnote: boolean,
    fragment: boolean,
  ): ProofUnit | null {
    // White space at the edges is not part of the unit (unless it is inside a run of markup).
    const covered = (pos: number): boolean => here.some((a) => a.from <= pos && pos < a.to)
    while (from < to && /\s/.test(doc[from]!) && !covered(from)) from += 1
    while (to > from && /\s/.test(doc[to - 1]!) && !covered(to - 1)) to -= 1
    const annotation: AnnotationPart[] = []
    let prose = false
    const addText = (a: number, b: number): void => {
      if (b <= a) return
      const text = doc.slice(a, b)
      if (!isBlank(text)) prose = true
      const last = annotation.at(-1)
      if (last && 'text' in last) last.text += text
      else annotation.push({ text })
    }
    let at = from
    for (const atom of here) {
      if (atom.to <= from || atom.from >= to) continue
      // An atom that sticks out of the unit would break the offsets: cut the unit there.
      const a = Math.max(atom.from, from)
      const b = Math.min(atom.to, to)
      addText(at, a)
      const markup = doc.slice(a, b)
      const stand = a === atom.from && b === atom.to ? atom.as : null
      const last = annotation.at(-1)
      if (stand) {
        annotation.push({ markup, interpretAs: stand })
        prose = true
      } else if (last && 'markup' in last && last.interpretAs === undefined) last.markup += markup
      else annotation.push({ markup })
      at = b
    }
    addText(at, to)
    if (!prose) return null
    const inUnit = apostrophes.filter((pos) => pos >= from && pos < to)
    return { from, to, annotation, footnote, fragment, apostrophes: inUnit }
  }
}
