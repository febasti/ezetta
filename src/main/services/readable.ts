import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Kind, Look, Readable } from '@core/wasi/tree'
import { isInside } from '../security/paths'

/**
 * A folder of the computer, or a single file, for a program that runs as WebAssembly: it can be
 * read and never written. Only what really lies in it is there: a link that leads out of it, or
 * anything that is no file and no folder, is as if it were missing. For a thread of its own, since
 * it waits for the disk.
 */
export function readable(root: string, platform: NodeJS.Platform = process.platform): Readable {
  let realRoot: string | null = null

  /** The real place of a path in the folder, or null when it is not there. */
  const place = (path: string): string | null => {
    const parts = path === '' ? [] : path.split('/')
    // On Windows a colon is a drive or a second stream of a file, and a backslash parts folders.
    if (parts.includes('..') || (platform === 'win32' && /[:\\]/.test(path))) return null
    try {
      realRoot ??= realpathSync(resolve(root))
      const real = realpathSync(join(realRoot, ...parts))
      return real === realRoot || isInside(realRoot, real) ? real : null
    } catch {
      return null
    }
  }
  const look = (path: string): Look | null => {
    const real = place(path)
    if (real === null) return null
    const info = statSync(real, { throwIfNoEntry: false })
    if (info?.isDirectory()) return { kind: 'dir' }
    return info?.isFile() ? { kind: 'file', size: info.size } : null
  }

  return {
    look,
    list(path) {
      const real = place(path)
      if (real === null) return []
      return readdirSync(real).flatMap((name): { name: string; kind: Kind }[] => {
        const there = look(path === '' ? name : `${path}/${name}`)
        return there ? [{ name, kind: there.kind }] : []
      })
    },
    read(path) {
      const real = place(path)
      if (real === null) throw new Error(`Not there: ${path}`)
      return readFileSync(real)
    },
  }
}
