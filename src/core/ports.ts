/**
 * Ports: what `core` needs from the outside world. The main process implements them; tests use
 * in-memory fakes. Add a port here when the first piece of core logic needs it, not before.
 */
import type { PageText } from './passages/cut'
import type { MarkPlace, Passage } from './zotero/around'
import type { Rect } from './zotero/model'
import type { PageSurvey } from './zotero/numbers'
import type { PictureArea } from './zotero/picture'

export interface DirEntry {
  name: string
  kind: 'file' | 'dir'
}

/**
 * A file system rooted at the project folder. All paths are relative to that root, use "/", and
 * can never leave it: the adapter rejects `..`, absolute paths, and symbolic links that point out.
 */
export interface FileSystem {
  readFile(path: string): Promise<string>
  readBytes(path: string): Promise<Uint8Array>
  /**
   * Reads a text file outside the project that the writer chose, such as a bibliography that another
   * program writes. Takes an absolute path; only for literature files (`.bib`, `.json`), with a size limit. Read only:
   * nothing outside the project is ever written.
   */
  readExternalText(absPath: string): Promise<string>
  /** Writes via a temporary file in the same directory, then renames. Creates missing
   * parent directories. */
  writeFileAtomic(path: string, content: string): Promise<void>
  /** Like `writeFileAtomic`, for binary files such as images. */
  writeBytesAtomic(path: string, bytes: Uint8Array): Promise<void>
  /** Entries of a directory. Hidden files and symbolic links are not listed. */
  readDir(path: string): Promise<DirEntry[]>
  exists(path: string): Promise<boolean>
  mkdir(path: string): Promise<void>
  /** Renames or moves. Fails when the target exists. */
  rename(from: string, to: string): Promise<void>
  /** Moves to the system trash. Never deletes permanently. */
  trash(path: string): Promise<void>
}

/** What Zotero answers to a question, or why it does not. */
export type ZoteroAnswer =
  /** Nothing answers at its address: Zotero is not open. */
  | { kind: 'closed' }
  /** Zotero is open, and does not let other programs read. */
  | { kind: 'denied' }
  | { kind: 'failed'; status: number }
  | {
      kind: 'ok'
      /** Names the database the answer is from; null before Zotero 10. */
      server: string | null
      /** Goes up with every change in the library, also when something is deleted. */
      version: number | null
      body: unknown
    }

/** The writer's Zotero on this computer. It is only read, never written to. */
export interface ZoteroApi {
  /** `path` is inside the writer's own library, with its query: `/items?limit=1`. */
  get(path: string): Promise<ZoteroAnswer>
  /** Where the file of an attachment is on this computer; null when it is not there. */
  locate(file: string): Promise<string | null>
}

/** A picture's place on a page (counted from 0), in the PDF's own coordinates. */
export interface PdfPlace {
  key: string
  page: number
  rect: Rect
}

/** Reads single pages of a PDF. */
export interface PdfPages {
  /**
   * The numbers of each of the pages (counted from 0) that the PDF has, what is at each of the
   * places, by its key, and how many pages there are; null when it cannot be read.
   */
  read(
    absPath: string,
    asked: { pages: readonly number[]; places: readonly PdfPlace[] },
  ): Promise<{
    survey: PageSurvey
    areas: ReadonlyMap<string, PictureArea>
  } | null>
}

/** Reads the whole text of a PDF. */
export interface PdfTexts {
  /** Null when it cannot be read, or takes too long. */
  readAll(
    absPath: string,
    stopped: () => boolean,
  ): Promise<{ pages: PageText[]; survey: PageSurvey; labels: string[] | null } | null>
}

/** Reads what stands around marks in a PDF. */
export interface PdfPassages {
  /** The passages with these marks in them; null when the file cannot be read. */
  around(absPath: string, marks: readonly MarkPlace[]): Promise<Passage[] | null>
}

/** The model that says in numbers what a text is about. */
export interface Embedder {
  /**
   * A vector for each text, one behind the other, each of the same length and `DIMENSIONS` numbers
   * (`passages/store.ts`). Rejects when the model cannot be run, or was stopped. `ahead`: before
   * what waits already, for a question the writer waits for while a library is being read.
   */
  embed(texts: readonly string[], options?: { ahead?: boolean }): Promise<Float32Array>
  /** Ends what is running and gives its memory back. The next question starts it anew. */
  stop(): void
}
