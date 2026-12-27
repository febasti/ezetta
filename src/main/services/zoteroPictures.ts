import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { PdfPages, ZoteroApi } from '@core/ports'
import { areaOf, pictureId } from '@core/zotero/copy'
import type { ZoteroCopy } from '@core/zotero/copy'
import { boxOf, dotsFor, onPage, pictureDocument } from '@core/zotero/picture'
import type { Place } from '@core/zotero/model'
import type { PageFrame, PictureUse } from '@core/zotero/picture'
import type { PdfCutter } from './pdfCutter'
import { writeFileAtomic } from './rootedFs'

/** So many are cut at a time. */
const AT_ONCE = 2

/** A page of a PDF, to be read beside its words. */
export interface ShownPage {
  png: Uint8Array
  /** In points. */
  width: number
  height: number
  /** Which page of the PDF it is, counted from 0, and how many there are. */
  index: number
  total: number
  /** Where the marks are on it, from the top, as shares of its height; null on another page. */
  marked: { from: number; to: number } | null
  /** Two pages of the book are on it. */
  wide: boolean
}

/** So many pages are kept while the writer turns them. */
const PAGES = 8

export interface ZoteroPictures {
  /** A picture as a PNG; null when it cannot be made now (its PDF is not here, or Zotero is closed). */
  get(key: string, use: PictureUse): Promise<Uint8Array | null>
  /** The page some marks are on, or one further on or back; null when it cannot be shown now. */
  page(keys: readonly string[], step: number): Promise<ShownPage | null>
  /** Deletes those of marks that are gone, or are others since. */
  prune(): Promise<void>
  /** Deletes all of them, and makes no more of those that were asked for. */
  clear(): Promise<void>
}

/**
 * The pictures the writer marked, cut out of their PDFs when they are asked for. Those of the
 * rows are kept in the app's data folder with the copy of the library; one for a figure is made
 * anew, larger, and belongs to the project.
 */
export function createZoteroPictures(deps: {
  dir: string
  /** The copy as it is now. */
  copy: () => ZoteroCopy
  api: ZoteroApi
  pdf: PdfPages
  cut: PdfCutter
  log: (message: string, cause?: unknown) => void
}): ZoteroPictures {
  /** Where the files are, as far as Zotero said it while it was open. */
  const paths = new Map<string, string>()
  const running = new Map<string, Promise<Uint8Array | null>>()
  const waiting: (() => void)[] = []
  let active = 0
  let turn = 0

  /** The one asked for last goes first: that is the one that is looked at. */
  async function inTurn<T>(job: () => Promise<T>): Promise<T> {
    if (active >= AT_ONCE) await new Promise<void>((next) => waiting.push(next))
    active += 1
    try {
      return await job()
    } finally {
      active -= 1
      waiting.pop()?.()
    }
  }

  const nameOf = (copy: ZoteroCopy, key: string): string | null => {
    const mark = copy.marks.get(key)
    const id = mark ? pictureId(copy, mark) : null
    return id === null ? null : `${id}.png`
  }

  async function make(key: string, use: PictureUse): Promise<Uint8Array | null> {
    const copy = deps.copy()
    const mark = copy.marks.get(key)
    const name = nameOf(copy, key)
    const area = mark && areaOf(copy, mark)
    const box = area && mark.rect ? boxOf(mark.rect, area.frame) : null
    if (!name || !mark || mark.page === null || !area || !box) return null
    const file = join(deps.dir, name)
    if (use === 'row') {
      const kept = await readFile(file).catch(() => null)
      if (kept) return new Uint8Array(kept)
    }
    const mine = turn
    return inTurn(async () => {
      if (turn !== mine) return null
      const path = (await deps.api.locate(mark.file)) ?? paths.get(mark.file)
      if (path === undefined) return null
      paths.set(mark.file, path)
      const { frame } = area
      const page = mark.page!
      const strokes = mark.strokes && { ...mark.strokes, color: mark.color }
      const bytes = await deps.cut(
        path,
        (named) => pictureDocument({ file: named, page, frame, box, strokes }),
        dotsFor(box, use),
      )
      if (bytes && use === 'row' && turn === mine)
        await writeFileAtomic(file, bytes).catch((cause: unknown) =>
          deps.log('a picture from Zotero could not be kept', cause),
        )
      return bytes
    })
  }

  const pages = new Map<string, Omit<ShownPage, 'marked'> & { frame: PageFrame }>()

  async function cutPage(file: string, index: number) {
    const id = `${file} ${deps.copy().files.get(file)?.version} ${index}`
    const kept = pages.get(id)
    if (kept) return kept
    const mine = turn
    const path = (await deps.api.locate(file)) ?? paths.get(file)
    if (path === undefined) return null
    paths.set(file, path)
    const place = { key: 'page', page: index, rect: [0, 0, 1, 1] as const }
    const read = await deps.pdf.read(path, { pages: [index], places: [place] })
    const frame = read?.areas.get('page')?.frame
    if (!read || !frame) return null
    const { width, height } = frame
    const box = { x: 0, y: 0, width, height }
    const png = await inTurn(() =>
      deps.cut(
        path,
        (name) => pictureDocument({ file: name, page: index, frame, box, strokes: null }),
        dotsFor(box, 'page'),
      ),
    )
    if (!png || turn !== mine) return null
    const { total, wide } = read.survey
    const made = { png, width, height, index, total, wide: wide.has(index), frame }
    pages.set(id, made)
    for (const old of pages.keys()) {
      if (pages.size <= PAGES) break
      pages.delete(old)
    }
    return made
  }

  async function page(keys: readonly string[], step: number): Promise<ShownPage | null> {
    const copy = deps.copy()
    const marks = keys.flatMap((key) => copy.marks.get(key) ?? [])
    const first = marks[0]
    if (!first || first.page === null || copy.files.get(first.file)?.kind !== 'pdf') return null
    const index = first.page + step
    const cut = index < 0 ? null : await cutPage(first.file, index)
    if (!cut) return null
    const { frame, ...shown } = cut
    const heightOf = ([x, y]: Place): number =>
      Math.min(1, Math.max(0, onPage(frame, x, y)[1] / frame.height))
    const lines = marks.flatMap(({ file, page, ends, rect, runsOn }) => {
      if (file !== first.file || page !== index) return []
      if (rect) return [heightOf([rect[0], rect[1]]), heightOf([rect[2], rect[3]])]
      return ends ? [heightOf(ends[0]), runsOn ? 1 : heightOf(ends[1])] : []
    })
    const marked = lines.length > 0 ? { from: Math.min(...lines), to: Math.max(...lines) } : null
    return { ...shown, marked }
  }

  return {
    page,
    get(key, use) {
      const id = `${use} ${key}`
      const known = running.get(id)
      if (known) return known
      const made = make(key, use).finally(() => running.delete(id))
      running.set(id, made)
      return made
    },
    async prune() {
      const copy = deps.copy()
      const names = await readdir(deps.dir).catch(() => [])
      for (const name of names)
        if (nameOf(copy, name.slice(0, 8)) !== name)
          await rm(join(deps.dir, name), { force: true }).catch(() => undefined)
    },
    async clear() {
      turn += 1
      paths.clear()
      pages.clear()
      await Promise.allSettled(running.values())
      await rm(deps.dir, { recursive: true, force: true }).catch((cause: unknown) =>
        deps.log('the pictures from Zotero could not be deleted', cause),
      )
    },
  }
}
