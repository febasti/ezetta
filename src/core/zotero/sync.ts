import type { PdfPages, PdfPlace, ZoteroAnswer, ZoteroApi } from '../ports'
import { areaOf, emptyCopy } from './copy'
import type { ZoteroCopy } from './copy'
import { REACH } from './numbers'
import { readCollection, readFile, readItems, readMark, readVersions, readWork } from './read'

/**
 * Brings the app's copy up to what the Zotero library holds. Zotero says with every answer which
 * version its library is at; while that is the copy's, nothing is read. Otherwise the versions of
 * all marks are asked for (a short list, also of thousands), and only what is new or changed is
 * read; what is no longer in the list was deleted.
 */

export type SyncResult =
  | { state: 'done'; copy: ZoteroCopy; changed: boolean }
  /** `copy` holds what was read until then; the next time goes on from there. */
  | {
      state: 'closed' | 'denied' | 'failed'
      copy: ZoteroCopy
      changed: boolean
      /** What Zotero answered, for the log. */
      status?: number
    }
  /** A Zotero before version 10, whose numbers do not say what changed. */
  | { state: 'outdated' }

/** Marks and works are read fast; for each file Zotero looks at the disk, which takes its time. */
const BATCH = { marks: 250, files: 20, works: 100, collections: 100 }

/** Ends the reading where Zotero did not answer. */
class Broken extends Error {
  constructor(readonly answer: Exclude<ZoteroAnswer, { kind: 'ok' }>) {
    super(answer.kind)
  }
}

/** Another database answers than at the beginning: the writer opened another profile meanwhile. */
class OtherLibrary extends Error {}

const chunks = <T>(list: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, (i + 1) * size),
  )

export async function syncLibrary(
  api: ZoteroApi,
  before: ZoteroCopy,
  options: {
    now: () => number
    /** How many of the marks are read. */
    onProgress?: (done: number, of: number) => void
    /** True once nobody wants the answer any more. */
    stopped?: () => boolean
  },
): Promise<SyncResult> {
  const first = await api.get('/items?limit=1&format=keys')
  if (first.kind !== 'ok') return broken(first, before, false)
  const { server, version } = first
  if (server === null || version === null) return { state: 'outdated' }
  if (server === before.server && version === before.version)
    return { state: 'done', copy: { ...before, readAt: options.now() }, changed: false }

  // Another library than the copy's (another profile, a restored database): its keys and versions
  // say nothing about this one's.
  const known = server === before.server ? before : emptyCopy(server)
  const copy: ZoteroCopy = {
    ...known,
    version: null,
    marks: new Map(known.marks),
    passed: new Map(known.passed),
    files: new Map(known.files),
    works: new Map(known.works),
    skipped: new Map(known.skipped),
    collections: new Map(known.collections),
    surveys: new Map(known.surveys),
    areas: new Map(known.areas),
  }
  let changed = known !== before

  const ask = async (path: string): Promise<unknown> => {
    if (options.stopped?.()) throw new Broken({ kind: 'closed' })
    const answer = await api.get(path)
    if (answer.kind !== 'ok') throw new Broken(answer)
    if (answer.server !== server) throw new OtherLibrary()
    return answer.body
  }
  const versionsOf = async (path: string): Promise<Map<string, number>> => {
    const versions = readVersions(await ask(path))
    if (!versions) throw new Broken({ kind: 'failed', status: 200 })
    return versions
  }
  /** Takes out of a part of the copy what is not in the library any more, or not needed. */
  const prune = (part: Map<string, unknown>, keep: (key: string) => boolean): void => {
    for (const key of [...part.keys()])
      if (!keep(key)) {
        part.delete(key)
        changed = true
      }
  }

  try {
    const marks = await versionsOf('/items?itemType=annotation&format=versions')
    prune(copy.marks, (key) => marks.has(key))
    prune(copy.passed, (key) => marks.has(key))
    prune(copy.areas, (key) => marks.has(key))
    const wanted = [...marks]
      .filter(([key, at]) => {
        const held = copy.marks.get(key)
        // One from an earlier version of the app does not say where its lines are on the page.
        return held ? held.version !== at || held.lines === undefined : copy.passed.get(key) !== at
      })
      .map(([key]) => key)
    let done = marks.size - wanted.length
    if (wanted.length > 0) options.onProgress?.(done, marks.size)
    for (const keys of chunks(wanted, BATCH.marks)) {
      const asked = new Set(keys)
      // Zotero answers with what lies under an item too: only what was asked for is taken.
      for (const item of readItems(
        await ask(`/items?itemType=annotation&itemKey=${keys.join(',')}`),
      )) {
        if (!asked.has(item.key)) continue
        const mark = readMark(item)
        copy.marks.delete(item.key)
        copy.passed.delete(item.key)
        if (mark) copy.marks.set(item.key, mark)
        else copy.passed.set(item.key, item.version)
        changed = true
      }
      done += keys.length
      options.onProgress?.(done, marks.size)
    }

    // The files that have marks, then the works of these files.
    const files = await versionsOf('/items?itemType=attachment&format=versions')
    const withMarks = new Set([...copy.marks.values()].map((mark) => mark.file))
    // A file in Zotero's trash is in no list, and its marks are not shown either.
    prune(copy.files, (key) => withMarks.has(key) && files.has(key))
    prune(copy.surveys, (key) => withMarks.has(key) && files.has(key))
    const newFiles = [...withMarks].filter(
      (key) => files.has(key) && copy.files.get(key)?.version !== files.get(key),
    )
    for (const keys of chunks(newFiles, BATCH.files)) {
      const asked = new Set(keys)
      for (const item of readItems(
        await ask(`/items?itemType=attachment&itemKey=${keys.join(',')}`),
      )) {
        const file = asked.has(item.key) ? readFile(item) : null
        if (!file) continue
        copy.files.set(file.key, file)
        changed = true
      }
    }

    // Every work, marked or not: the Bibliothek shows what was read and not marked too.
    const works = await versionsOf('/items/top?format=versions')
    prune(copy.works, (key) => works.has(key))
    prune(copy.skipped, (key) => works.has(key))
    const newWorks = [...works]
      .filter(([key, at]) => (copy.works.get(key)?.version ?? copy.skipped.get(key)) !== at)
      .map(([key]) => key)
    for (const keys of chunks(newWorks, BATCH.works)) {
      const asked = new Set(keys)
      for (const item of readItems(await ask(`/items/top?itemKey=${keys.join(',')}`))) {
        if (!asked.has(item.key)) continue
        const work = readWork(item)
        copy.works.delete(item.key)
        copy.skipped.delete(item.key)
        if (work) copy.works.set(work.key, work)
        else copy.skipped.set(item.key, item.version)
        changed = true
      }
    }

    // The collections: a short list, which Zotero gives whole however it is asked.
    const collections = await versionsOf('/collections?format=versions')
    prune(copy.collections, (key) => collections.has(key))
    if ([...collections].some(([key, at]) => copy.collections.get(key)?.version !== at)) {
      for (let start = 0; ; start += BATCH.collections) {
        const items = readItems(await ask(`/collections?limit=${BATCH.collections}&start=${start}`))
        for (const item of items) {
          const collection = collections.has(item.key) ? readCollection(item) : null
          if (collection) copy.collections.set(collection.key, collection)
        }
        if (items.length < BATCH.collections) break
      }
      changed = true
    }
  } catch (cause) {
    if (cause instanceof OtherLibrary) return { state: 'failed', copy: before, changed: false }
    if (cause instanceof Broken) return broken(cause.answer, copy, changed)
    throw cause
  }
  // The version from the beginning: what changed while this was read is seen the next time.
  return { state: 'done', copy: { ...copy, version, readAt: options.now() }, changed }
}

const broken = (
  answer: Exclude<ZoteroAnswer, { kind: 'ok' }>,
  copy: ZoteroCopy,
  changed: boolean,
): SyncResult => ({
  state: answer.kind,
  copy,
  changed,
  ...(answer.kind === 'failed' ? { status: answer.status } : {}),
})

interface ToRead {
  pages: number[]
  places: PdfPlace[]
}

/**
 * What of each PDF has to be read: the pages around its marks, to know the numbers printed on
 * them, and the places of its pictures. Without what was read already.
 */
function toRead(copy: ZoteroCopy): Map<string, ToRead> {
  const around = new Map<string, { pages: Set<number>; places: PdfPlace[] }>()
  for (const mark of copy.marks.values()) {
    if (mark.page === null || copy.files.get(mark.file)?.kind !== 'pdf') continue
    const asked = around.get(mark.file) ?? { pages: new Set<number>(), places: [] }
    around.set(mark.file, asked)
    for (let page = Math.max(0, mark.page - REACH); page <= mark.page + REACH; page += 1)
      asked.pages.add(page)
    if (mark.rect && !areaOf(copy, mark))
      asked.places.push({ key: mark.key, page: mark.page, rect: mark.rect })
  }
  const out = new Map<string, ToRead>()
  for (const [file, { pages, places }] of around) {
    const known = copy.surveys.get(file)
    const held = known?.version === copy.files.get(file)!.version ? known.survey : null
    const open = [...pages]
      .filter((page) => !held || (page < held.total && !held.numbers.has(page)))
      .sort((a, b) => a - b)
    // A place on a page the PDF does not have is asked for once, with the first look at it.
    const there = places.filter((place) => !held || place.page < held.total)
    if (open.length > 0 || there.length > 0) out.set(file, { pages: open, places: there })
  }
  return out
}

/**
 * Reads the numbers printed around the marks and what is under the pictures, file by file, into
 * the copy. `failed` holds the files that could not be read (not on this computer, damaged): they
 * are not tried again until the app starts anew. Each file is handed on as it is done.
 */
export async function surveyFiles(
  copy: ZoteroCopy,
  { api, pdf }: { api: ZoteroApi; pdf: PdfPages },
  options: {
    failed: Set<string>
    onFile: (done: number, of: number) => void
    stopped: () => boolean
  },
): Promise<void> {
  const open = [...toRead(copy)].filter(([file]) => !options.failed.has(file))
  for (const [i, [file, asked]] of open.entries()) {
    if (options.stopped()) return
    const version = copy.files.get(file)!.version
    const path = await api.locate(file)
    const read = path === null ? null : await pdf.read(path, asked)
    if (options.stopped()) return
    if (read === null) options.failed.add(file)
    else {
      const known = copy.surveys.get(file)
      const before = known?.version === version ? known.survey : null
      copy.surveys.set(file, {
        version,
        survey: {
          total: read.survey.total,
          numbers: new Map([...(before?.numbers ?? []), ...read.survey.numbers]),
          wide: new Map([...(before?.wide ?? []), ...read.survey.wide]),
        },
      })
      for (const [key, area] of read.areas) {
        const mark = copy.marks.get(key)
        if (mark) copy.areas.set(key, { version: mark.version, file: version, area })
      }
      // A page that could not be read by itself is not asked for again and again either.
      if (
        asked.places.some((place) => place.page < read.survey.total && !read.areas.has(place.key))
      )
        options.failed.add(file)
    }
    options.onFile(i + 1, open.length)
  }
}
