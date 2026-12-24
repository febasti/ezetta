import { kindWord } from '../cite/locator'
import type { Passage } from '../zotero/around'
import { withoutDigits } from '../zotero/insert'
import type { LibraryMark, MarkedWork } from '../zotero/library'
import {
  colorName,
  excerptSource,
  ownNote,
  partsOfPassage,
  passageSource,
  type NewPassage,
} from './write'

/** What the page of a passage is: that of its first mark to that of its last, if both are sure. */
function placeOf(marks: readonly LibraryMark[], language: string): string | null {
  const [first, last] = [marks[0]?.page, marks.at(-1)?.page]
  if (!first || !last || first.state === 'unknown' || last.state === 'unknown') return null
  const to = last.to ?? last.page
  return `${kindWord('page', language)} ${first.page}${to === first.page ? '' : `–${to}`}`
}

const isPicture = (mark: LibraryMark): boolean => mark.kind === 'image' || mark.kind === 'ink'

/** The marks of a work an excerpt can be made of: those with words. Pictures are not taken yet. */
export const marksForExcerpt = (work: MarkedWork): LibraryMark[] =>
  work.marks.filter((mark) => !isPicture(mark) && (mark.text !== '' || mark.comment !== ''))

/**
 * A new excerpt of a work: its marks in the order of the pages, each in its sentence and paragraph
 * where the PDF gave them, else as Zotero has it. Marks that share a sentence or stand close
 * together are one passage. What the writer noted at a mark in Zotero is their note under it, and
 * a note on the page that marks nothing is one of its own.
 */
export function makeExcerpt(
  work: MarkedWork,
  passages: readonly Passage[],
  language: string,
): { text: string; pictures: number } {
  const around = new Map(passages.flatMap((one) => one.marks.map((mark) => [mark.key, one])))
  const files = work.files.map((file) => file.key)
  const placeInWork = (mark: LibraryMark): number =>
    files.includes(mark.file) ? files.indexOf(mark.file) : files.length
  const marks = marksForExcerpt(work).sort((a, b) => placeInWork(a) - placeInWork(b))
  const byKey = new Map(marks.map((mark) => [mark.key, mark]))
  const blocks: string[] = []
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
    if (mark.text === '') {
      blocks.push(place === null ? ownNote(note) : `${ownNote(note)} (${place})`)
      continue
    }
    const colors = new Map(own.map((one) => [one.key, one.color]))
    const passage: NewPassage = {
      place,
      note,
      parts: found
        ? partsOfPassage(found, (key) => colors.get(key) ?? '')
        : [{ text: withoutDigits(mark), mark: { color: colorName(mark.color), keys: [mark.key] } }],
    }
    blocks.push(passageSource(work.key, passage))
  }
  return {
    text: excerptSource(work.key, blocks),
    pictures: work.marks.filter(isPicture).length,
  }
}
