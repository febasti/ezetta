import type { NumberedTarget } from '../../typst/targets'
import { isPart } from '../../typst/targets'
import { latexBlock } from './ast'
import type { Block } from './ast'

/**
 * An export of a selection in LaTeX, which counts for itself: before a printed sheet its counters
 * are moved on by what the sheets left out before it hold, so that every number is the whole
 * document's, as in the PDF (`export/selection.ts`). Where the app writes the numbers as text they
 * are right as they are, and what reads Markdown next counts from one.
 */

/** LaTeX's counters of the headings, by level, as Pandoc writes headings. */
const HEADINGS = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph']

export interface Counted {
  /** What a sheet of the export has that is numbered, in order. */
  targets: readonly NumberedTarget[]
  /** The footnotes it would have had in the output. */
  notes: number
}

/** Gathers what is left out, and says it to LaTeX when a printed sheet follows. */
export function latexCounters(numberHeadings: boolean): {
  /** A printed sheet: the lines that stand before it. */
  printed(sheet: Counted): Block[]
  leftOut(sheet: Counted): void
} {
  /** The headings' counters as they stand after the sheets so far, printed or not. */
  const headings = HEADINGS.map(() => 0)
  let moved = false
  let pending = { figure: 0, table: 0, listing: 0, equation: 0, footnote: 0 }

  const count = (sheet: Counted): void => {
    for (const { kind, level } of sheet.targets) {
      if (kind !== 'sec') continue
      const at = Math.min(Math.max(level, 1), HEADINGS.length) - 1
      headings[at] = headings[at]! + 1
      headings.fill(0, at + 1)
    }
  }
  return {
    leftOut(sheet) {
      count(sheet)
      for (const target of sheet.targets) {
        if (target.kind === 'sec') moved = true
        else if (target.kind === 'fig') pending.figure += isPart(target) ? 0 : 1
        else if (target.kind === 'tbl') pending.table += 1
        else if (target.kind === 'lst') pending.listing += 1
        else pending.equation += 1
      }
      pending.footnote += sheet.notes
    },
    printed(sheet) {
      const lines = [
        ...(moved && numberHeadings
          ? HEADINGS.map((name, level) => `\\setcounter{${name}}{${headings[level]}}`)
          : []),
        ...Object.entries(pending).flatMap(([name, by]) =>
          by > 0 ? [`\\addtocounter{${name}}{${by}}`] : [],
        ),
      ]
      moved = false
      pending = { figure: 0, table: 0, listing: 0, equation: 0, footnote: 0 }
      count(sheet)
      return lines.length > 0 ? [latexBlock(lines.join('\n'))] : []
    },
  }
}

/** The footnotes of some blocks; with `cites`, a style that makes one of every citation. */
export function countNotes(blocks: readonly Block[], cites: boolean): number {
  let count = 0
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return (node as unknown[]).forEach(visit)
    if (node === null || typeof node !== 'object') return
    const { t, c } = node as { t?: unknown; c?: unknown }
    if (t === 'Note' || (cites && t === 'Cite')) {
      count += 1
      return
    }
    visit(c)
  }
  visit(blocks)
  return count
}
