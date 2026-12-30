import type { LibraryMark, MarkedWork } from '../zotero/library'
import { firstPage, pageOf } from './edit'
import { inOrder, missingMarks } from './make'
import { knownMarks, marksOf } from './read'
import type { Excerpt, ExcerptPassage } from './read'
import { colorOf } from './write'

/** What is marked in a work, or was in its excerpt, and is not in it now. */
export interface Absent {
  /** Its marks in Zotero; none for a passage that was typed in. */
  keys: string[]
  color: string
  /** The page as it is shown, or null while it is not known. */
  page: string | null
  /** The marked words; '' for a picture nothing was typed off. */
  text: string
  /** The file of its picture in the project, or the picture as Zotero has it. */
  picture: { path: string } | { mark: LibraryMark } | null
  /** The passage as it was, which comes back as it was; null for a mark that never was one. */
  passage: ExcerptPassage | null
}

function ofPassage(passage: ExcerptPassage): Absent {
  const marked = passage.parts.filter((part) => part.mark)
  const path = marked.find((part) => part.picture)?.picture
  return {
    keys: marksOf(passage),
    color: colorOf(marked[0]!.mark!.color),
    page: passage.place === null ? null : pageOf(passage.place),
    text: marked
      .map((part) => part.text.trim())
      .filter((text) => text !== '')
      .join(' … '),
    picture: path ? { path } : null,
    passage,
  }
}

const ofMark = (mark: LibraryMark): Absent => ({
  keys: [mark.key],
  color: mark.color,
  page: mark.page.state === 'unknown' ? null : mark.page.page,
  text: mark.text,
  picture: mark.picture ? { mark } : null,
  passage: null,
})

/** A note on a page marks nothing: its words are the writer's own text once they were taken in. */
const isNote = (mark: LibraryMark): boolean => mark.text === '' && mark.picture === null

/**
 * What the writer took out of an excerpt or left out of it (`gone`), and what was marked in Zotero
 * since (`news`), in the order of the book. Marks are known only while there is a copy of Zotero.
 */
export function absentOf(
  excerpt: Excerpt,
  work: MarkedWork | null,
): { gone: Absent[]; news: Absent[] } {
  const marks = work ? inOrder(work) : []
  const order = new Map(marks.map((mark, i) => [mark.key, i]))
  const kept = excerpt.out.map(ofPassage)
  const known = new Set([...excerpt.passages, ...excerpt.out].flatMap(marksOf))
  const left = marks
    .filter((mark) => excerpt.without.includes(mark.key) && !known.has(mark.key) && !isNote(mark))
    .map(ofMark)
  const placeOf = ({ keys }: Absent): number =>
    Math.min(...keys.map((key) => order.get(key) ?? Infinity))
  const isMarked = (one: Absent): boolean => placeOf(one) < Infinity
  const gone = [...kept.filter(isMarked), ...left].sort((a, b) => placeOf(a) - placeOf(b))
  // What Zotero does not have goes by its page.
  const numberOf = ({ page, passage }: Absent): number | null =>
    firstPage(passage ? passage.place : page && `S. ${page}`)
  for (const one of kept) {
    if (isMarked(one)) continue
    const page = numberOf(one) ?? Infinity
    const next = gone.findIndex((other) => (numberOf(other) ?? -Infinity) > page)
    gone.splice(next < 0 ? gone.length : next, 0, one)
  }
  const news = work ? missingMarks(work, knownMarks(excerpt)).map(ofMark) : []
  return { gone, news }
}
