import { chmod, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Lets the writer change a file that was copied, or a folder with everything in it. A copy has the
 * rights of the original, and what the app brings with it can be read-only: every installed file is
 * on Haiku, and in the store of some Linux systems.
 */
export async function makeWritable(path: string): Promise<void> {
  const info = await stat(path)
  const rights = info.mode & 0o777
  // A folder has to be entered and listed to change what is in it.
  const needed = rights | (info.isDirectory() ? 0o700 : 0o600)
  if (needed !== rights) await chmod(path, needed)
  if (!info.isDirectory()) return
  for (const entry of await readdir(path, { withFileTypes: true }))
    if (entry.isDirectory() || entry.isFile()) await makeWritable(join(path, entry.name))
}
