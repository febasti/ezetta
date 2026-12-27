import { MARK_KINDS } from './model'
import type { ZoteroCollection, ZoteroFile, ZoteroMark, ZoteroWork } from './model'
import type { PageSurvey, PrintedNumber, WidePage } from './numbers'
import type { PictureArea } from './picture'

/**
 * The app's copy of what it needs from the Zotero library, so that not everything is read at every
 * start, and the marks are there while Zotero is closed. It can be made again at any time: a copy
 * that is damaged, or was written by another version of the app, is simply not used.
 */
export interface ZoteroCopy {
  /** The Zotero database it is of. */
  server: string | null
  /** The library's version it is complete up to; null while something is missing. */
  version: number | null
  /** When Zotero was last asked and the copy was found, or made, complete. */
  readAt: number | null
  marks: Map<string, ZoteroMark>
  /** Marks of a kind this version does not know, by key, so that they are not asked for each time. */
  passed: Map<string, number>
  /** The files that have marks. */
  files: Map<string, ZoteroFile>
  /** Every work of the library, marked or not: the Bibliothek lists them all. */
  works: Map<string, ZoteroWork>
  /** Items at the top that are no works (a note by itself, a loose file), so that they are not asked for each time. */
  skipped: Map<string, number>
  collections: Map<string, ZoteroCollection>
  /** What is printed on the pages around the marks, by the file, with the file's version then. */
  surveys: Map<string, { version: number; survey: PageSurvey }>
  /** What was read at the places of the pictures, by the mark, with its and its file's version then. */
  areas: Map<string, { version: number; file: number; area: PictureArea }>
}

/** 2: with what is under the pictures, and the lines of the drawings. */
const FORMAT = 2

export const emptyCopy = (server: string | null = null): ZoteroCopy => ({
  server,
  version: null,
  readAt: null,
  marks: new Map(),
  passed: new Map(),
  files: new Map(),
  works: new Map(),
  skipped: new Map(),
  collections: new Map(),
  surveys: new Map(),
  areas: new Map(),
})

/** What was read at a picture's place, unless the mark or its file is another since. */
export function areaOf(copy: ZoteroCopy, mark: ZoteroMark): PictureArea | null {
  const known = copy.areas.get(mark.key)
  return known?.version === mark.version && known.file === copy.files.get(mark.file)?.version
    ? known.area
    : null
}

/**
 * Names a picture as it is now: another one when the mark is moved, or its file changes. Null
 * until its place in the file was read; without that it cannot be cut out.
 */
export const pictureId = (copy: ZoteroCopy, mark: ZoteroMark): string | null =>
  areaOf(copy, mark) && mark.rect
    ? `${mark.key}-${mark.version}-${copy.files.get(mark.file)!.version}`
    : null

export function writeCopy(copy: ZoteroCopy): string {
  return JSON.stringify({
    format: FORMAT,
    server: copy.server,
    version: copy.version,
    readAt: copy.readAt,
    marks: [...copy.marks.values()],
    passed: [...copy.passed],
    files: [...copy.files.values()],
    works: [...copy.works.values()],
    skipped: [...copy.skipped],
    collections: [...copy.collections.values()],
    printed: [...copy.surveys].map(([file, { version, survey }]) => [
      file,
      version,
      survey.total,
      [...survey.numbers],
      [...survey.wide],
    ]),
    areas: [...copy.areas],
  })
}

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const whole = (value: unknown): value is number => Number.isInteger(value)

/** A list of things with a key and a version; anything else in it makes the copy no copy. */
function byKey<T extends { key: string; version: number }>(
  value: unknown,
  fits: (item: Record<string, unknown>) => boolean,
): Map<string, T> {
  if (!Array.isArray(value)) throw new Error('no list')
  return new Map(
    (value as unknown[]).map((item) => {
      if (
        !isTable(item) ||
        typeof item['key'] !== 'string' ||
        !whole(item['version']) ||
        !fits(item)
      )
        throw new Error('no item')
      return [item['key'], item as unknown as T]
    }),
  )
}

/** Reads the copy back; null when it is none, or one of another version of the app. */
export function readCopy(text: string): ZoteroCopy | null {
  try {
    const data: unknown = JSON.parse(text)
    if (!isTable(data) || data['format'] !== FORMAT || typeof data['server'] !== 'string')
      return null
    // An earlier version kept the numbers without their places, as `surveys`: they are read again.
    const surveys = (data['printed'] ?? []) as [
      file: string,
      version: number,
      total: number,
      numbers: [number, PrintedNumber[]][],
      wide: [number, WidePage][],
    ][]
    // A copy from before every work was kept has only the marked ones: it is gone through again.
    const complete = Array.isArray(data['skipped'])
    // One from before the places of the marks were kept is gone through again too.
    const marks = byKey<ZoteroMark>(
      data['marks'],
      (mark) =>
        typeof mark['file'] === 'string' &&
        typeof mark['text'] === 'string' &&
        MARK_KINDS.some((kind) => kind === mark['kind']),
    )
    const placed =
      data['printed'] !== undefined && [...marks.values()].every((mark) => mark.lines !== undefined)
    return {
      server: data['server'],
      version: complete && placed && whole(data['version']) ? data['version'] : null,
      readAt: whole(data['readAt']) ? data['readAt'] : null,
      marks,
      passed: new Map(data['passed'] as [string, number][]),
      files: byKey<ZoteroFile>(data['files'], (file) => typeof file['kind'] === 'string'),
      works: new Map(
        [
          ...byKey<ZoteroWork>(
            data['works'],
            (work) => typeof work['title'] === 'string' && Array.isArray(work['names']),
          ).values(),
        ].map((work) => [
          work.key,
          // A copy from before the collections: its works are read again, with them.
          Array.isArray(work.collections) ? work : { ...work, collections: [], version: -1 },
        ]),
      ),
      skipped: new Map(complete ? (data['skipped'] as [string, number][]) : []),
      collections: byKey<ZoteroCollection>(
        data['collections'] ?? [],
        (collection) => typeof collection['name'] === 'string',
      ),
      surveys: new Map(
        surveys.map(([file, version, total, numbers, wide]) => [
          file,
          { version, survey: { total, numbers: new Map(numbers), wide: new Map(wide) } },
        ]),
      ),
      areas: new Map(
        data['areas'] as [string, { version: number; file: number; area: PictureArea }][],
      ),
    }
  } catch {
    return null
  }
}
