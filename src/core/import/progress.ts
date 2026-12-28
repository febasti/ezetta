/**
 * How long the steps of an import are likely to take on a fast computer, in milliseconds, for the
 * bar (`shareOf` and `partAfter` in `core/export/pandoc/progress.ts`). Measured with 95,000 words.
 */

import type { ImportFormat } from './convert'

export type ImportStep = 'read' | 'formulas'

const START_MS = 400
const MS_PER_MILLION: Readonly<Record<ImportFormat, number>> = {
  markdown: 1200,
  latex: 2800,
  // A Word file is packed, so it holds much more text than its size says.
  docx: 30_000,
}
/** A Word file beyond this size is large for its pictures, not for its text. */
const MOST_TEXT = 400_000

/** `formulas` is null until the document is read. */
export function expectedImport(work: {
  format: ImportFormat
  /** The size of the file, in bytes. */
  size: number
  formulas: number | null
}): Record<ImportStep, number> {
  const size = work.format === 'docx' ? Math.min(work.size, MOST_TEXT) : work.size
  return {
    read: START_MS + (size / 1e6) * MS_PER_MILLION[work.format],
    formulas: work.formulas === 0 ? 0 : START_MS + (work.formulas ?? 0) * 2,
  }
}
