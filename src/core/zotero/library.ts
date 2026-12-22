import type { BibEntry } from '../bib/bibtex'
import { cleanText } from './clean'
import { areaOf, pictureId } from './copy'
import type { ZoteroCopy } from './copy'
import { matchWorks } from './match'
import type { MarkKind, ZoteroMark } from './model'
import { pagesOfMarks, readRange } from './pages'
import type { MarkPage, PageCorrection } from './pages'
import { boxOf } from './picture'
import type { PictureArea } from './picture'

/**
 * A mark as the app shows it: its words fit to be read, and its page only where that is sure. The
 * words of a picture are those under it in the PDF; a scan has none.
 */
export interface LibraryMark {
  key: string
  file: string
  kind: MarkKind
  text: string
  /** Words put together over the end of a line, and numbers that stick to a word: worth a look. */
  joined: string[]
  digits: { at: number; length: number }[]
  comment: string
  color: string
  page: MarkPage
  /**
   * A picture, or a drawing: how large it is on its page, for the room it takes, and what names it
   * as it is now (null while it cannot be cut out: its file was not read).
   */
  picture: { width: number; height: number; id: string | null } | null
  /** The page of the PDF it is on, counted from 0: where it stands on the edge of the book. */
  at: number | null
}

/** A work of the project's literature that is in Zotero, by its citation key, with its marks if it has any. */
export interface MarkedWork {
  key: string
  /** Zotero's key for it, to show it there. */
  item: string
  marks: LibraryMark[]
  /** The files its marks are in, the one with the most of them first, and how many pages each has. */
  files: { key: string; pages: number }[]
  /** The collections of the library it is in, by their keys. */
  collections: string[]
}

export interface MarkedLibrary {
  works: MarkedWork[]
  /** The collections of the library, as the writer keeps the works in Zotero. */
  collections: { key: string; name: string; parent: string | null }[]
  /**
   * What is marked in works the project's literature does not have, and in files without a work;
   * and the collections of every work of the library it does not have, one list for each.
   */
  unmatched: { works: number; marks: number; outside: string[][] }
}

/** The page of every mark of the copy, by the mark's key. */
export function pagesOfCopy(
  copy: ZoteroCopy,
  corrections: ReadonlyMap<string, readonly PageCorrection[]>,
): Map<string, MarkPage> {
  const byFile = new Map<string, ZoteroMark[]>()
  for (const mark of copy.marks.values()) {
    const marks = byFile.get(mark.file)
    if (marks) marks.push(mark)
    else byFile.set(mark.file, [mark])
  }
  const pages = new Map<string, MarkPage>()
  for (const [key, marks] of byFile) {
    const file = copy.files.get(key)
    const work = file?.work ? copy.works.get(file.work) : undefined
    const survey = copy.surveys.get(key)
    for (const [mark, page] of pagesOfMarks({
      marks,
      survey: survey && survey.version === file?.version ? survey.survey : null,
      range: readRange(work?.pages ?? null),
      corrections: corrections.get(key) ?? [],
    }))
      pages.set(mark, page)
  }
  return pages
}

/**
 * The marks there is something to show of: words, a note, or a picture. Those of a file in the
 * trash are not shown.
 */
const shown = (copy: ZoteroCopy): ZoteroMark[] =>
  [...copy.marks.values()].filter(
    (mark) =>
      copy.files.has(mark.file) &&
      (mark.rect !== null || mark.text.trim() !== '' || mark.comment !== ''),
  )

/** How large a picture is: as the page is looked at, or, before that was read, as it was drawn. */
function pictureOf(
  copy: ZoteroCopy,
  mark: ZoteroMark,
  area: PictureArea | null,
): LibraryMark['picture'] {
  const { rect } = mark
  if (rect === null) return null
  const box = area ? boxOf(rect, area.frame) : null
  return {
    width: box?.width ?? Math.max(1, rect[2] - rect[0]),
    height: box?.height ?? Math.max(1, rect[3] - rect[1]),
    id: box ? pictureId(copy, mark) : null,
  }
}

/** How much is marked, for the settings: marks, and the works they are in. */
export function countMarks(copy: ZoteroCopy): { marks: number; works: number } {
  const marks = shown(copy)
  return {
    marks: marks.length,
    works: new Set(marks.map((m) => copy.files.get(m.file)!.work ?? m.file)).size,
  }
}

/** The files the marks of a work are in, the one with the most of them first. */
function filesOf(marks: readonly LibraryMark[], copy: ZoteroCopy): MarkedWork['files'] {
  const files = new Map<string, { count: number; last: number }>()
  for (const { file, at } of marks) {
    if (at === null) continue
    const known = files.get(file) ?? { count: 0, last: 0 }
    files.set(file, { count: known.count + 1, last: Math.max(known.last, at) })
  }
  return [...files]
    .sort(([, a], [, b]) => b.count - a.count)
    .map(([key, { last }]) => ({
      key,
      // A file that is not on this computer was not read: it is as long as its last mark says.
      pages: Math.max(copy.surveys.get(key)?.survey.total ?? 0, last + 1),
    }))
}

export function markedLibrary(
  copy: ZoteroCopy,
  entries: readonly BibEntry[],
  corrections: ReadonlyMap<string, readonly PageCorrection[]>,
): MarkedLibrary {
  const { keys } = matchWorks([...copy.works.values()], entries)
  const pages = pagesOfCopy(copy, corrections)
  const works = new Map<string, LibraryMark[]>()
  /** Zotero's key and the collections of each work, by its citation key. */
  const items = new Map<string, { item: string; collections: Set<string> }>()
  const outside: string[][] = []
  for (const work of copy.works.values()) {
    const key = keys.get(work.key)
    const known = (collections: readonly string[]): string[] =>
      collections.filter((one) => copy.collections.has(one))
    if (key === undefined) {
      outside.push(known(work.collections))
      continue
    }
    const kept = items.get(key) ?? { item: work.key, collections: new Set<string>() }
    items.set(key, kept)
    for (const collection of known(work.collections)) kept.collections.add(collection)
  }
  const others = new Set<string>()
  let left = 0
  const inOrder = shown(copy).sort(
    (a, b) => a.file.localeCompare(b.file) || (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0),
  )
  for (const mark of inOrder) {
    const work = copy.files.get(mark.file)!.work
    const key = work === null ? undefined : keys.get(work)
    if (key === undefined) {
      others.add(work ?? mark.file)
      left += 1
      continue
    }
    const area = mark.rect ? areaOf(copy, mark) : null
    const { text, joined, digits } = cleanText(area?.text ?? mark.text)
    const list = works.get(key) ?? []
    works.set(key, list)
    list.push({
      key: mark.key,
      file: mark.file,
      kind: mark.kind,
      text,
      joined,
      digits,
      comment: mark.comment,
      color: mark.color,
      page: pages.get(mark.key)!,
      picture: pictureOf(copy, mark, area),
      at: mark.page,
    })
  }
  return {
    works: [...items].map(([key, { item, collections }]) => {
      const marks = works.get(key) ?? []
      return { key, item, marks, files: filesOf(marks, copy), collections: [...collections] }
    }),
    collections: [...copy.collections.values()].map(({ key, name, parent }) => ({
      key,
      name,
      parent: parent !== null && copy.collections.has(parent) ? parent : null,
    })),
    unmatched: { works: others.size, marks: left, outside },
  }
}
