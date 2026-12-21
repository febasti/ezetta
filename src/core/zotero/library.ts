import type { BibEntry } from '../bib/bibtex'
import { cleanText } from './clean'
import type { ZoteroCopy } from './copy'
import { matchWorks } from './match'
import type { MarkKind, Rect, ZoteroMark } from './model'
import { pagesOfMarks, readRange } from './pages'
import type { MarkPage, PageCorrection } from './pages'

/** A mark as the app shows it: its words fit to be read, and its page only where that is sure. */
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
  rect: Rect | null
}

/** A work of the project's literature that has marks in Zotero, by its citation key. */
export interface MarkedWork {
  key: string
  marks: LibraryMark[]
}

export interface MarkedLibrary {
  works: MarkedWork[]
  /** What is marked in works the project's literature does not have, and in files without a work. */
  unmatched: { works: number; marks: number }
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

/** The marks whose file is still in the library: those of a file in the trash are not shown. */
const shown = (copy: ZoteroCopy): ZoteroMark[] =>
  [...copy.marks.values()].filter((mark) => copy.files.has(mark.file))

/** How much is marked, for the settings: marks, and the works they are in. */
export function countMarks(copy: ZoteroCopy): { marks: number; works: number } {
  const marks = shown(copy)
  return {
    marks: marks.length,
    works: new Set(marks.map((m) => copy.files.get(m.file)!.work ?? m.file)).size,
  }
}

export function markedLibrary(
  copy: ZoteroCopy,
  entries: readonly BibEntry[],
  corrections: ReadonlyMap<string, readonly PageCorrection[]>,
): MarkedLibrary {
  const { keys } = matchWorks([...copy.works.values()], entries)
  const pages = pagesOfCopy(copy, corrections)
  const works = new Map<string, LibraryMark[]>()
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
    const { text, joined, digits } = cleanText(mark.text)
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
      rect: mark.rect,
    })
  }
  return {
    works: [...works].map(([key, marks]) => ({ key, marks })),
    unmatched: { works: others.size, marks: left },
  }
}
