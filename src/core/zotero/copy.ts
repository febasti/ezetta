import { MARK_KINDS } from './model'
import type { ZoteroFile, ZoteroMark, ZoteroWork } from './model'
import type { PageSurvey } from './pages'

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
  /** The files that have marks, and the works these files belong to. */
  files: Map<string, ZoteroFile>
  works: Map<string, ZoteroWork>
  /** What is printed on the pages around the marks, by the file, with the file's version then. */
  surveys: Map<string, { version: number; survey: PageSurvey }>
}

const FORMAT = 1

export const emptyCopy = (server: string | null = null): ZoteroCopy => ({
  server,
  version: null,
  readAt: null,
  marks: new Map(),
  passed: new Map(),
  files: new Map(),
  works: new Map(),
  surveys: new Map(),
})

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
    surveys: [...copy.surveys].map(([file, { version, survey }]) => [
      file,
      version,
      survey.total,
      [...survey.numbers],
    ]),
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
    const surveys = data['surveys'] as [string, number, number, [number, number[]][]][]
    return {
      server: data['server'],
      version: whole(data['version']) ? data['version'] : null,
      readAt: whole(data['readAt']) ? data['readAt'] : null,
      marks: byKey<ZoteroMark>(
        data['marks'],
        (mark) =>
          typeof mark['file'] === 'string' &&
          typeof mark['text'] === 'string' &&
          MARK_KINDS.some((kind) => kind === mark['kind']),
      ),
      passed: new Map(data['passed'] as [string, number][]),
      files: byKey<ZoteroFile>(data['files'], (file) => typeof file['kind'] === 'string'),
      works: byKey<ZoteroWork>(
        data['works'],
        (work) => typeof work['title'] === 'string' && Array.isArray(work['names']),
      ),
      surveys: new Map(
        surveys.map(([file, version, total, numbers]) => [
          file,
          { version, survey: { total, numbers: new Map(numbers) } },
        ]),
      ),
    }
  } catch {
    return null
  }
}
