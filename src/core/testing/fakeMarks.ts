import { cleanText } from '../zotero/clean'
import type { LibraryMark, MarkedWork } from '../zotero/library'

/** A mark as the app shows it, with its words and the page printed (null: not known). */
export function libraryMark(
  key: string,
  text: string,
  page: number | null = 1,
  more: Partial<LibraryMark> = {},
): LibraryMark {
  return {
    key,
    file: 'FILE0001',
    kind: 'highlight',
    ...cleanText(text),
    comment: '',
    picture: null,
    color: '#ffd400',
    page: page === null ? { state: 'unknown', count: 1 } : { state: 'printed', page: String(page) },
    at: page === null ? 0 : page - 1,
    ...more,
  }
}

export const markedWork = (
  key: string,
  marks: LibraryMark[],
  pages = 100,
  collections: string[] = [],
): MarkedWork => ({
  key,
  item: 'WORK0001',
  marks,
  files: [{ key: 'FILE0001', pages }],
  collections,
})
