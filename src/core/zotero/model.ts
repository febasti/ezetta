/**
 * What the app keeps of the writer's Zotero library: the works that have marks in their files, the
 * files, and the marks themselves (highlights, pictures, drawings, notes). Zotero's own answers
 * are read into this in `read.ts`; nothing here is ever written back.
 */

/** What Zotero calls an annotation's type. */
export const MARK_KINDS = ['highlight', 'underline', 'image', 'ink', 'note', 'text'] as const
export type MarkKind = (typeof MARK_KINDS)[number]

/** Left, bottom, right, top, in the PDF's points from the corner of its coordinates. */
export type Rect = readonly [left: number, bottom: number, right: number, top: number]

export type Place = readonly [x: number, y: number]

/** The lines a writer drew, each x and y by turns, in the PDF's coordinates. */
export interface Strokes {
  width: number
  paths: readonly (readonly number[])[]
}

export interface ZoteroMark {
  key: string
  version: number
  /** The attachment it is in. */
  file: string
  kind: MarkKind
  /** The words that are marked, as Zotero took them out of the PDF (`clean.ts` makes them fit to be read). */
  text: string
  /** What the writer noted at it. */
  comment: string
  color: string
  /** The page as Zotero names it: a printed number, or only how many pages of the PDF there are up to it. */
  label: string | null
  /** The page of the PDF, counted from 0; null in a file that has none (an EPUB, a web page). */
  page: number | null
  /** The marked words run on to the next page of the PDF. */
  runsOn: boolean
  /** The middle of its first and of its last line (or of all of it) on the page, in the PDF's coordinates. */
  ends: readonly [first: Place, last: Place] | null
  /**
   * Where each of its lines is: on its page, and on the next one where it runs on to that. A copy
   * from an earlier version of the app does not have them until it is read again.
   */
  lines?: { here: readonly Rect[]; next: readonly Rect[] }
  /** Where a picture or a drawing is on its page. */
  rect: Rect | null
  /** The lines of a drawing. */
  strokes: Strokes | null
  /** Zotero's own order of the marks in a file. */
  sort: string
}

export type FileKind = 'pdf' | 'epub' | 'other'

export interface ZoteroFile {
  key: string
  version: number
  /** The work it belongs to; null for a file that stands in the library by itself. */
  work: string | null
  kind: FileKind
}

export interface ZoteroWork {
  key: string
  version: number
  type: string
  citationKey: string | null
  doi: string | null
  title: string
  /** The family names of the authors, or of the editors of a work without any. */
  names: string[]
  year: string | null
  /** The pages of the work in its journal or book, as the library has them ("185–206"). */
  pages: string | null
  /** The collections it is in, by their keys. */
  collections: string[]
}

/** A collection of the library, which the writer made to keep works in, as a folder. */
export interface ZoteroCollection {
  key: string
  version: number
  name: string
  /** The one it is in; null at the top. */
  parent: string | null
}
