import { MARK_KINDS } from './model'
import type {
  Place,
  FileKind,
  MarkKind,
  Rect,
  Strokes,
  ZoteroCollection,
  ZoteroFile,
  ZoteroMark,
  ZoteroWork,
} from './model'

/**
 * Reads what Zotero's local interface answers. The answers come from another program, and from
 * other versions of it than the one this was written with: each value is checked, a field that is
 * not known is passed over, and an item that lacks what makes it one is null, never an error.
 */

type Table = Record<string, unknown>
const table = (value: unknown): Table | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Table) : null
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const orNull = (value: unknown): string | null => text(value).trim() || null
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null

/** Zotero's keys: eight capitals and digits. */
export const isKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Z0-9]{8}$/.test(value)

/** The items of an answer, each by its key; what is no item is left out. */
export function readItems(body: unknown): { key: string; version: number; data: Table }[] {
  if (!Array.isArray(body)) return []
  return (body as unknown[]).flatMap((value) => {
    const data = table(table(value)?.['data'])
    const version = count(data?.['version'])
    return data && isKey(data['key']) && version !== null
      ? [{ key: data['key'], version, data }]
      : []
  })
}

/** An answer in the form `versions`: each item's version by its key. Null when it is no such answer. */
export function readVersions(body: unknown): Map<string, number> | null {
  const versions = table(body)
  if (!versions) return null
  const out = new Map<string, number>()
  for (const [key, value] of Object.entries(versions)) {
    const version = count(value)
    if (isKey(key) && version !== null) out.set(key, version)
  }
  return out
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** The smallest rectangle around some, or null without any. */
function around(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null
  return [
    Math.min(...rects.map((r) => r[0])),
    Math.min(...rects.map((r) => r[1])),
    Math.max(...rects.map((r) => r[2])),
    Math.max(...rects.map((r) => r[3])),
  ]
}

const rectsOf = (value: unknown): Rect[] =>
  (Array.isArray(value) ? (value as unknown[]) : []).flatMap((rect) =>
    Array.isArray(rect) && rect.length === 4 && rect.every(finite) ? [rect as unknown as Rect] : [],
  )

/** The lines of a drawing: each a list of numbers, x and y by turns. */
function strokesOf(place: Table): Strokes | null {
  const paths = (Array.isArray(place['paths']) ? (place['paths'] as unknown[]) : []).flatMap(
    (path) =>
      Array.isArray(path) && path.length >= 2 && path.every(finite) ? [path as number[]] : [],
  )
  const width = place['width']
  return paths.length > 0 ? { paths, width: finite(width) && width > 0 ? width : 1 } : null
}

/** What the lines of a drawing take up, with some room around them. */
function rectsOfStrokes({ paths, width }: Strokes): Rect[] {
  const room = width / 2 + 4
  return paths.map((path) => {
    const xs = path.filter((_, i) => i % 2 === 0)
    const ys = path.filter((_, i) => i % 2 === 1)
    return [
      xs.reduce((a, b) => Math.min(a, b)) - room,
      ys.reduce((a, b) => Math.min(a, b)) - room,
      xs.reduce((a, b) => Math.max(a, b)) + room,
      ys.reduce((a, b) => Math.max(a, b)) + room,
    ]
  })
}

/** The place of a mark: Zotero keeps it as JSON in a text. In an EPUB it is no page. */
function placeOf(value: unknown): Table {
  try {
    return table(JSON.parse(text(value))) ?? {}
  } catch {
    return {}
  }
}

export function readMark(item: { key: string; version: number; data: Table }): ZoteroMark | null {
  const { key, version, data } = item
  const kind = data['annotationType']
  if (data['itemType'] !== 'annotation' || !isKey(data['parentItem'])) return null
  if (!MARK_KINDS.some((known) => known === kind)) return null
  const place = placeOf(data['annotationPosition'])
  const page = count(place['pageIndex'])
  const strokes = kind === 'ink' ? strokesOf(place) : null
  const rect =
    kind === 'image'
      ? around(rectsOf(place['rects']))
      : strokes
        ? around(rectsOfStrokes(strokes))
        : null
  const here = rectsOf(place['rects'])
  const next = rectsOf(place['nextPageRects'])
  const parts = strokes ? rectsOfStrokes(strokes) : here
  const middle = ([left, bottom, right, top]: Rect): Place => [
    (left + right) / 2,
    (bottom + top) / 2,
  ]
  return {
    key,
    version,
    file: data['parentItem'],
    kind: kind as MarkKind,
    text: text(data['annotationText']),
    comment: text(data['annotationComment']).trim(),
    color: /^#[0-9a-f]{6}$/i.test(text(data['annotationColor']))
      ? text(data['annotationColor']).toLowerCase()
      : '#ffd400',
    label: orNull(data['annotationPageLabel']),
    page,
    runsOn: next.length > 0,
    ends: parts.length > 0 ? [middle(parts[0]!), middle(parts.at(-1)!)] : null,
    lines: { here, next },
    rect,
    strokes,
    sort: text(data['annotationSortIndex']),
  }
}

const FILE_KINDS: Record<string, FileKind> = {
  'application/pdf': 'pdf',
  'application/epub+zip': 'epub',
}

export function readFile(item: { key: string; version: number; data: Table }): ZoteroFile | null {
  const { key, version, data } = item
  if (data['itemType'] !== 'attachment') return null
  return {
    key,
    version,
    work: isKey(data['parentItem']) ? data['parentItem'] : null,
    kind: Object.hasOwn(FILE_KINDS, text(data['contentType']))
      ? FILE_KINDS[text(data['contentType'])]!
      : 'other',
  }
}

/** A line "Name: value" of the field Extra, where Zotero keeps what an item type has no field for. */
function extraLine(extra: string, name: string): string | null {
  for (const line of extra.split(/\r?\n/)) {
    const at = line.indexOf(':')
    if (at > 0 && line.slice(0, at).trim().toLowerCase() === name) return orNull(line.slice(at + 1))
  }
  return null
}

const NO_WORKS = new Set(['annotation', 'attachment', 'note'])

export function readWork(item: { key: string; version: number; data: Table }): ZoteroWork | null {
  const { key, version, data } = item
  const type = text(data['itemType'])
  if (type === '' || NO_WORKS.has(type)) return null
  const extra = text(data['extra'])
  const people = (Array.isArray(data['creators']) ? (data['creators'] as unknown[]) : []).flatMap(
    (value) => {
      const person = table(value)
      const name = orNull(person?.['lastName']) ?? orNull(person?.['name'])
      return name ? [{ name, role: text(person?.['creatorType']) }] : []
    },
  )
  const editors = people.filter((person) => person.role === 'editor')
  const authors = people.filter((person) => !/editor|translator|contributor/i.test(person.role))
  return {
    key,
    version,
    type,
    citationKey: orNull(data['citationKey']) ?? extraLine(extra, 'citation key'),
    doi: orNull(data['DOI']) ?? extraLine(extra, 'doi'),
    title: text(data['title']).trim(),
    names: (authors.length > 0 ? authors : editors).map((person) => person.name),
    year: /\b\d{4}\b/.exec(text(data['date']))?.[0] ?? null,
    pages: orNull(data['pages']),
    collections: (Array.isArray(data['collections'])
      ? (data['collections'] as unknown[])
      : []
    ).filter(isKey),
  }
}

export function readCollection(item: {
  key: string
  version: number
  data: Table
}): ZoteroCollection | null {
  const { key, version, data } = item
  const name = text(data['name']).trim()
  if (name === '') return null
  return {
    key,
    version,
    name,
    parent: isKey(data['parentCollection']) ? data['parentCollection'] : null,
  }
}
