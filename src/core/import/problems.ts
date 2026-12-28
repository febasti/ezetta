/**
 * What did not come over as it was in an imported document, each with its place: the sheet (by
 * its place in the new group, from 0; -1 for the Titelei's abstract, `NO_SHEET` for what has no
 * place) and the line in it. The renderer puts it into words.
 */

/** The sheet of what has no place in a sheet: a work, a literature file. */
export const NO_SHEET = -2

export const IMPORT_PROBLEMS = [
  /** A heading deeper than the editor's four levels; `detail`: its words. */
  'heading_level',
  /** A formula Pandoc could not read: it stands as TeX in a comment; `detail`: the TeX. */
  'formula',
  /** An element the app has no place for (underline, an environment); `detail`: its name. */
  'element',
  /** Raw LaTeX or HTML that was left out; `detail`: its beginning. */
  'raw',
  /** A reference to a label the document does not have; `detail`: the label. */
  'reference',
  /** A picture that was not found; `detail`: its path. */
  'image_missing',
  /** A picture outside the document's folder, which the import does not read; `detail`: its path. */
  'image_outside',
  /** A picture on the web, which the import does not fetch; `detail`: its address. */
  'image_web',
  /** A file that is no picture the app takes (PDF, EPS); `detail`: its path. */
  'image_type',
  /** A citation of a work that is in no literature file; `detail`: the key. */
  'citation',
  /** A key Typst cannot cite, written as text; `detail`: the key. */
  'citation_key',
  /** A work of the document whose key the project's literature has already; `detail`: the key. */
  'key_taken',
  /** A table cell with more than a line of text, written as one line; `detail`: empty. */
  'cell',
  /** A literature file the document names that could not be read; `detail`: its path. */
  'bibliography',
  /** A part of a LaTeX document that was not found; `detail`: its path as written. */
  'part_missing',
  /** A part outside the document's folder that the writer did not want read; `detail`: its path. */
  'part_outside',
] as const

export type ImportProblemKind = (typeof IMPORT_PROBLEMS)[number]

export interface ImportProblem {
  kind: ImportProblemKind
  sheet: number
  line: number
  detail: string
}

/** The longest detail kept, so a report stays small. */
export const DETAIL_LIMIT = 120

export const cut = (text: string): string => {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > DETAIL_LIMIT ? `${clean.slice(0, DETAIL_LIMIT - 1)}…` : clean
}
