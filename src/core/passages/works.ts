/** What is known of the works the passages are from: which are the same, and what is marked there. */
import type { ZoteroWork } from '../zotero/model'
import { foldedWords } from '../zotero/words'

/** A title too short to tell a work by ("Pilgrimage"). */
const TITLE = 12
const SAME = 40

/**
 * A name for each work, the same for one that is in the library twice (a book and its scan, two
 * imports): they are one in the list. Known by the title.
 */
export function sameWorks(works: Iterable<Pick<ZoteroWork, 'key' | 'title'>>): Map<string, string> {
  return new Map(
    [...works].map(({ key, title }) => {
      const sign = foldedWords(title).join('')
      return [key, sign.length < TITLE ? key : sign.slice(0, SAME)]
    }),
  )
}

/** So many words in a row are no chance; a mark of fewer is known by all it has. */
const RUN = 6
const FEWEST = 3

/** Whether one of the marks stands in a text: they share words in a row. */
export function isMarked(text: string, marks: readonly string[]): boolean {
  const words = ` ${foldedWords(text).join(' ')} `
  return marks.some((mark) => {
    const own = foldedWords(mark)
    if (own.length < FEWEST) return false
    const length = Math.min(RUN, own.length)
    for (let i = 0; i + length <= own.length; i += 1)
      if (words.includes(` ${own.slice(i, i + length).join(' ')} `)) return true
    return false
  })
}
