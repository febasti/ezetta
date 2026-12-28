import type { LibraryMark, MarkedWork } from '../zotero/library'
import { typedOff } from './edit'
import type { Excerpt, ExcerptPassage } from './read'

/** What marks say where the writer put their words right in an excerpt, by their keys in Zotero. */
export type Wording = ReadonlyMap<string, string>

/** The words of each mark in a passage that was put right, or whose picture was typed off. */
function wordingOf(passage: ExcerptPassage): [key: string, words: string][] {
  const { parts, corrected } = passage
  if (!corrected && !typedOff(passage)?.words) return []
  return parts.flatMap((part, i): [string, string][] => {
    // Of several marks the words are the first one's: the others lie within it, or have lost theirs.
    const key = part.mark?.keys[0]
    const words = part.text.trim()
    // One that begins inside another has only the rest of its words here.
    const isRest = Boolean(parts[i - 1]?.mark) && !parts[i - 1]!.picture
    return key === undefined || words === '' || isRest ? [] : [[key, words]]
  })
}

/** A passage that was taken out keeps its wording, but one that is in an excerpt comes first. */
export function wordingIn(excerpts: readonly Excerpt[]): Wording {
  const passages = [
    ...excerpts.flatMap((one) => one.passages),
    ...excerpts.flatMap((one) => one.out),
  ]
  const wording = new Map<string, string>()
  for (const [key, words] of passages.flatMap(wordingOf))
    if (!wording.has(key)) wording.set(key, words)
  return wording
}

const plain = (text: string): string => text.replace(/\s+/g, ' ').trim()

function markWith(mark: LibraryMark, wording: Wording): LibraryMark {
  const text = wording.get(mark.key)
  if (text === undefined || plain(text) === plain(mark.text)) return mark
  // What was doubtful in Zotero's words the writer has looked at.
  return { ...mark, text, digits: [], joined: [] }
}

/** The works with the wording of their marks as the writer put it right; one without any stays the same object. */
export const withWording = (works: readonly MarkedWork[], wording: Wording): MarkedWork[] =>
  works.map((work) => {
    const marks = work.marks.map((mark) => markWith(mark, wording))
    return marks.some((mark, i) => mark !== work.marks[i]) ? { ...work, marks } : work
  })
