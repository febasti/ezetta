import { own } from '../own'

/**
 * The lists of works a document can print apart: the sources (or, in two lists, the unprinted and
 * the printed ones) beside the literature. A literature file is assigned to one; its works go into
 * that list. "Literature" is no value here: it is where every work goes that is in no other list.
 */
export const WORK_LISTS = ['unprinted', 'printed', 'sources'] as const
export type WorkList = (typeof WORK_LISTS)[number]

/** Every list, in the order a document prints them: the sources first, the literature last. */
export const PRINTED_LISTS = [...WORK_LISTS, 'literature'] as const
export type PrintedList = (typeof PRINTED_LISTS)[number]

export const isWorkList = (value: unknown): value is WorkList =>
  WORK_LISTS.some((list) => list === value)

/**
 * The list of a literature file, from the project file's table of lists (path to list). A value a
 * later version may write is no list here: its works are literature.
 */
export const listOfFile = (
  lists: Readonly<Record<string, string>>,
  path: string,
): WorkList | undefined => {
  const value = own(lists, path)
  return isWorkList(value) ? value : undefined
}

/**
 * The list of each work that is in a list: that of the first file in a list that holds it, whatever
 * the order of the files. A work that a file of the literature holds too is still the list's: the
 * whole library in one file, and the sources once more in a second, is a way to make the lists. A
 * work in no file of a list is literature, and is not in the map.
 */
export function listsOfWorks(
  files: readonly { list?: WorkList | undefined; keys: Iterable<string> }[],
): Map<string, WorkList> {
  const lists = new Map<string, WorkList>()
  for (const file of files) {
    if (file.list === undefined) continue
    for (const key of file.keys) if (!lists.has(key)) lists.set(key, file.list)
  }
  return lists
}
