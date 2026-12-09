import { readdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'

/** True when `candidate` is strictly inside `root` (the root itself does not count). Both paths
 * must already be resolved to absolute paths. */
export function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${'/'}`) &&
    !rel.startsWith('..\\') &&
    !isAbsolute(rel)
  )
}

/**
 * The real path of `relPath` below `root`, with every link followed, or null when it is not a file
 * inside the root, is missing, or leads out of it through a link. A check of the written path alone
 * lets a link in the project folder point anywhere on the computer.
 */
export async function realFileInside(root: string, relPath: string): Promise<string | null> {
  const written = resolve(join(root, relPath))
  if (!isInside(resolve(root), written)) return null
  try {
    const [realRoot, realFile] = await Promise.all([realpath(root), realpath(written)])
    return isInside(realRoot, realFile) ? realFile : null
  } catch {
    return null
  }
}

/**
 * The first link below `root` that leads out of it, as a path relative to the root with "/", or
 * null. The Typst compiler keeps a document inside its root by the written path only and follows a
 * link anywhere, and a project that came from someone else may hold one (git and sync services keep
 * links). A link that stays inside is not followed: what it leads to is looked at where it is.
 */
export async function linkLeaving(root: string): Promise<string | null> {
  const realRoot = await realpath(root)
  const walk = async (dir: string, rel: string): Promise<string | null> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const path = join(dir, entry.name)
      const name = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isSymbolicLink()) {
        // A link that leads nowhere reads nothing.
        const real = await realpath(path).catch(() => null)
        if (real !== null && real !== realRoot && !isInside(realRoot, real)) return name
      } else if (entry.isDirectory()) {
        const found = await walk(path, name)
        if (found !== null) return found
      }
    }
    return null
  }
  return walk(root, '')
}
