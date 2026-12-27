import { kindWord } from '../cite/locator'
import type { Passage } from '../zotero/around'
import { withoutDigits } from '../zotero/insert'
import type { LibraryMark, MarkedWork } from '../zotero/library'
import type { TextChange } from '../typst/edit'
import { withPlace } from './edit'
import type { NewBlock } from './edit'
import { marksOf } from './read'
import type { Excerpt } from './read'
import {
  colorName,
  excerptSource,
  ownNote,
  partsOfPassage,
  passageSource,
  type NewPassage,
} from './write'

/** What the page of a passage is: that of its first mark to that of its last, if both are sure. */
export function placeOf(marks: readonly LibraryMark[], language: string): string | null {
  const [first, last] = [marks[0]?.page, marks.at(-1)?.page]
  if (!first || !last || first.state === 'unknown' || last.state === 'unknown') return null
  const to = last.to ?? last.page
  return `${kindWord('page', language)} ${first.page}${to === first.page ? '' : `–${to}`}`
}

const isPicture = (mark: LibraryMark): boolean => mark.kind === 'image' || mark.kind === 'ink'

/** The marks an excerpt takes: words, pictures, and what the writer noted on a page. */
export const marksForExcerpt = (work: MarkedWork): LibraryMark[] =>
  work.marks.filter((mark) => isPicture(mark) || mark.text !== '' || mark.comment !== '')

/** The marks an excerpt has not got, and was not told to leave out. */
export const missingMarks = (work: MarkedWork, known: ReadonlySet<string>): LibraryMark[] =>
  inOrder(work).filter((mark) => !known.has(mark.key))

/** The marks as one reads the work: the file with the most of them first, each from its beginning. */
export function inOrder(work: MarkedWork): LibraryMark[] {
  const files = work.files.map((file) => file.key)
  const placeInWork = (mark: LibraryMark): number =>
    files.includes(mark.file) ? files.indexOf(mark.file) : files.length
  return marksForExcerpt(work).sort((a, b) => placeInWork(a) - placeInWork(b))
}

/** What the marks of a work are in an excerpt. */
export interface MadeBlocks {
  blocks: NewBlock[]
  /** Notes on a page that marks nothing: their words are the writer's own text, without a key. */
  notes: string[]
  /** Pictures there is no file of. */
  left: number
}

/**
 * The passages of some marks in the order of the pages, each in its sentence and paragraph where
 * the PDF gave them, else as Zotero has it. Marks that share a sentence or stand close together
 * are one passage. What the writer noted at a mark in Zotero is their note under it, and a note on
 * the page that marks nothing is one of its own. `pictures` are the files the pictures are in.
 */
export function blocksOf(
  work: MarkedWork,
  marks: readonly LibraryMark[],
  passages: readonly Passage[],
  pictures: ReadonlyMap<string, string>,
  language: string,
): MadeBlocks {
  const around = new Map(passages.flatMap((one) => one.marks.map((mark) => [mark.key, one])))
  const byKey = new Map(marks.map((mark) => [mark.key, mark]))
  const out: MadeBlocks = { blocks: [], notes: [], left: 0 }
  const done = new Set<Passage>()
  for (const mark of marks) {
    const found = around.get(mark.key)
    if (found && done.has(found)) continue
    if (found) done.add(found)
    // In the order of the words, which is not always the one Zotero sorts them in.
    const own = found
      ? [...found.marks].sort((a, b) => a.from - b.from).flatMap(({ key }) => byKey.get(key) ?? [])
      : [mark]
    const place = placeOf(own, language)
    const note = own
      .map((one) => one.comment.trim())
      .filter((comment) => comment !== '')
      .join('\n\n')
    const add = (source: string, keys: string[]): void => {
      out.blocks.push({ source, keys, place })
    }
    const alone = { color: colorName(mark.color), keys: [mark.key] }
    if (isPicture(mark)) {
      const picture = pictures.get(mark.key)
      if (picture === undefined) {
        out.left += 1
        continue
      }
      const parts = [{ text: '', picture, mark: alone }]
      add(passageSource(work.key, { place, note, parts }), [mark.key])
      continue
    }
    if (mark.text === '') {
      out.notes.push(mark.key)
      add(place === null ? ownNote(note) : `${ownNote(note)} (${place})`, [mark.key])
      continue
    }
    const colors = new Map(own.map((one) => [one.key, one.color]))
    const passage: NewPassage = {
      place,
      note,
      parts: found
        ? partsOfPassage(found, (key) => colors.get(key) ?? '')
        : [{ text: withoutDigits(mark), mark: alone }],
    }
    add(
      passageSource(work.key, passage),
      own.map((one) => one.key),
    )
  }
  return out
}

/** A new excerpt of a work; `left` counts the pictures that are not in it. */
export function makeExcerpt(
  work: MarkedWork,
  passages: readonly Passage[],
  pictures: ReadonlyMap<string, string>,
  language: string,
): { text: string; left: number } {
  const { blocks, notes, left } = blocksOf(work, inOrder(work), passages, pictures, language)
  const sources = blocks.map((block) => block.source)
  return { text: excerptSource(work.key, sources, notes), left }
}

/** Names the page of every passage that has none, where the marks it is made of have one by now. */
export function fillPlaces(
  { passages }: Pick<Excerpt, 'passages'>,
  work: MarkedWork,
  language: string,
): TextChange[] {
  const byKey = new Map(work.marks.map((mark) => [mark.key, mark]))
  return passages.flatMap((passage) => {
    if (passage.place !== null) return []
    const own = marksOf(passage).flatMap((key) => byKey.get(key) ?? [])
    return withPlace(passage, placeOf(own, language))
  })
}
