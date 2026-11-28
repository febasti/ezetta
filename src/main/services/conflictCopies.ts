import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { conflictOriginPath } from '@core/project/conflicts'
import { CONTENT_DIR, MATERIAL_DIR } from '@core/project/paths'
import { isBinary, isVersioned, sheetOfPath, sheetTitle } from '@core/history/versions'

/**
 * A conflict copy in the project folder: the second text of a file that two computers changed
 * before a sync service had carried the change of one to the other (see `core/project/conflicts`).
 */
export interface ConflictCopy {
  /** The copy's path in the project. */
  path: string
  /** The path of the file it is a copy of. */
  original: string
  /** The sheet's path in the project's tree, or null for any other file. */
  sheet: string | null
  /** A sheet's first line (the file's, or the copy's when the file is gone). */
  title: string
  originalExists: boolean
  copyTime: number
  originalTime: number | null
  /** Whether the copy can become a sheet of its own: only among the sheets, not in the Titelei. */
  canKeepBoth: boolean
}

const decoder = new TextDecoder('utf-8')
const abs = (root: string, path: string): string => join(root, ...path.split('/'))

/**
 * The conflict copies of a project, by walking its folder: everywhere the versions look (not in
 * hidden folders or the export's). Reads only the names, and the first line of a sheet with a copy.
 */
export async function findConflictCopies(root: string): Promise<ConflictCopy[]> {
  const out: ConflictCopy[] = []
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir === '' ? root : abs(root, dir), {
      withFileTypes: true,
    }).catch(() => [])
    for (const entry of entries) {
      const path = dir === '' ? entry.name : `${dir}/${entry.name}`
      if (!isVersioned(path)) continue
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile()) {
        const original = conflictOriginPath(path)
        if (original === null) continue
        const copyTime = await stat(abs(root, path)).then(
          (s) => s.mtimeMs,
          () => null,
        )
        if (copyTime === null) continue // gone while we looked
        const originalTime = await stat(abs(root, original)).then(
          (s) => (s.isFile() ? s.mtimeMs : null),
          () => null,
        )
        const sheet = sheetOfPath(original)
        let title = ''
        if (sheet !== null) {
          const bytes = await readFile(abs(root, originalTime === null ? path : original)).catch(
            () => null,
          )
          if (bytes !== null && !isBinary(bytes)) title = sheetTitle(decoder.decode(bytes))
        }
        out.push({
          path,
          original,
          sheet,
          title,
          originalExists: originalTime !== null,
          copyTime,
          originalTime,
          canKeepBoth:
            sheet !== null &&
            (original.startsWith(`${CONTENT_DIR}/`) || original.startsWith(`${MATERIAL_DIR}/`)),
        })
      }
    }
  }
  await walk('')
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

/** A file and its conflict copy: as text to compare, or only by size when one is not text. */
export async function compareConflictCopy(
  root: string,
  copy: string,
  original: string,
): Promise<{
  original: string | null
  copy: string | null
  binary: boolean
  originalSize: number | null
  copySize: number | null
}> {
  const [mine, theirs] = await Promise.all(
    [original, copy].map((path) => readFile(abs(root, path)).catch(() => null)),
  )
  const binary = (mine != null && isBinary(mine)) || (theirs != null && isBinary(theirs))
  const text = (bytes: Uint8Array | null | undefined): string | null =>
    bytes == null || binary ? null : decoder.decode(bytes)
  return {
    original: text(mine),
    copy: text(theirs),
    binary,
    originalSize: mine?.length ?? null,
    copySize: theirs?.length ?? null,
  }
}
