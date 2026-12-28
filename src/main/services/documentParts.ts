import { realpath, stat } from 'node:fs/promises'
import nodePath from 'node:path'
import type { PlatformPath } from 'node:path'
import { isInside } from '../security/paths'

/**
 * The files a LaTeX document is made of. Pandoc reads it in a tree of its own, in which only the
 * document's folder is there; what the document names elsewhere (`\input{../vorspann}`) is not, and
 * Pandoc says which paths it looked for. This finds the files of the computer they mean, so the
 * writer can be asked about them. The folder hangs as deep in the tree as it lies on the computer,
 * so a way up out of it leads to a place that can be told from every other.
 */

export interface DocumentTree {
  /** The document's folder on the computer, every link followed. */
  folder: string
  /** Its place in Pandoc's tree. */
  place: string
  /** The path of the computer that a path of the tree means; null for one that means none. */
  onDisk(path: string): string | null
}

/** A file the document names, and the place in the tree where Pandoc looks for it. */
export interface Part {
  place: string
  file: string
}

/** The largest part read. */
const MAX_PART = 50 * 1024 * 1024

export function treeOf(folder: string, path: PlatformPath = nodePath): DocumentTree {
  const windows = path.sep === '\\'
  const { root } = path.parse(folder)
  const names = folder.slice(root.length).split(path.sep).filter(Boolean)
  // Not the folders' own names: no path of the computer is Pandoc's to know.
  const ways = names.map((_, index) => `@${index + 1}`)
  return {
    folder,
    place: `/${ways.join('/')}`,
    onDisk(wanted) {
      const steps = wanted.split('/').filter(Boolean)
      // "C:/Texte/a.tex" is no absolute path to Pandoc, which then looks for it in the folder.
      const drive = windows ? steps.findLastIndex((step) => /^[A-Za-z]:$/.test(step)) : -1
      let known = 0
      while (known < steps.length && steps[known] === ways[known]) known += 1
      const [base, rest] =
        drive >= 0
          ? [`${steps[drive]}\\`, steps.slice(drive + 1)]
          : [path.join(root, ...names.slice(0, known)), steps.slice(known)]
      // On Windows a colon is a second stream of a file, and a backslash parts folders.
      if (windows && rest.some((step) => /[:\\]/.test(step))) return null
      return path.join(base, ...rest)
    },
  }
}

/** The files behind the paths Pandoc did not find: those in the document's folder, and the others. */
export async function partsBehind(
  tree: DocumentTree,
  missed: readonly string[],
): Promise<{ inside: Part[]; outside: Part[] }> {
  const inside: Part[] = []
  const outside: Part[] = []
  for (const place of missed) {
    const path = tree.onDisk(place)
    // Where the file really is: that is what the writer is asked about.
    const file = path === null ? null : await realpath(path).catch(() => null)
    if (file === null) continue
    const info = await stat(file).catch(() => null)
    if (!info?.isFile() || info.size > MAX_PART) continue
    ;(isInside(tree.folder, file) ? inside : outside).push({ place, file })
  }
  return { inside, outside }
}

/** The files Pandoc says it could not include, as the document names them. */
export function notIncluded(messages: string): string[] {
  const found = messages.matchAll(
    /^\[WARNING\] Could not load include file (.+) at .+ line \d+ column \d+\s*$/gm,
  )
  return [...new Set([...found].map((match) => match[1]!))]
}
