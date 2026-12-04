import type { Formatted } from './format'

/**
 * What the export and the template share of the citations the app formats itself: the places in a
 * sheet, the names of the marks, the file of the data. It imports no code of the formatter, so
 * that what only needs these names does not carry the citation processor.
 */

export interface SheetPlaces {
  /**
   * Each citation's extent in the sheet, and its place in the data; null for one that prints
   * nothing. `label` is the work's key of a citation written as a bare label where a value stands
   * (`attribution: <kant>`): its place takes content in brackets.
   */
  cites: { from: number; to: number; index: number | null; label?: string }[]
  /** The writer's footnotes that hold citations: where each ends, and its number in the app's count. */
  notes: { at: number; unit: number }[]
  /**
   * How many footnotes the citation style makes of the sheet's citations in the text. A sheet that
   * is left out of an export counts them on for the sheets that follow.
   */
  made?: number
}

export interface DocumentCitations {
  places: Map<string, SheetPlaces>
  formatted: Formatted
}

/** Where the formatted citations are written for the compiler, beside the main file. */
export const CITATIONS_FILE = 'citations.json'
/** The marks a sheet's copy has in place of a citation, and the template has for the list of works. */
export const CITE_LABEL = 'ezetta-cite'
export const WORKS_LABEL = 'ezetta-works'
/**
 * In a Typst project the citation stays as it is written, in a box with this label and its place in
 * the data before it: the rules put the formatted citation in the box's place, or leave the
 * citation to the compiler when there is no data.
 */
export const CITED_LABEL = 'ezetta-cited'
/** The label of the footnote with a number in the app's count. */
export const noteLabel = (unit: number): string => `ezetta-fn-${unit}`
