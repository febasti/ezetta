import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ZoteroApi } from '@core/ports'
import { areaOf, pictureId } from '@core/zotero/copy'
import type { ZoteroCopy } from '@core/zotero/copy'
import { boxOf, dotsFor, pictureDocument } from '@core/zotero/picture'
import type { PictureUse } from '@core/zotero/picture'
import type { PdfCutter } from './pdfCutter'
import { writeFileAtomic } from './rootedFs'

/** So many are cut at a time. */
const AT_ONCE = 2

export interface ZoteroPictures {
  /** A picture as a PNG; null when it cannot be made now (its PDF is not here, or Zotero is closed). */
  get(key: string, use: PictureUse): Promise<Uint8Array | null>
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

  return {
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
      await Promise.allSettled(running.values())
      await rm(deps.dir, { recursive: true, force: true }).catch((cause: unknown) =>
        deps.log('the pictures from Zotero could not be deleted', cause),
      )
    },
  }
}
