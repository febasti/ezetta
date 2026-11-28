/**
 * Conflict copies. A service that syncs the project folder between computers (Syncthing, Dropbox,
 * Nextcloud) cannot join two changes of one file: it keeps one under the file's name and the other
 * beside it under a name that says so. Such a copy is not a sheet of the project: it is a second
 * text of a file, shown to the writer as that, and it stays where it is until the writer decides.
 */

/** The marks the services put into a file's name, each before the extension. */
const MARKS: readonly RegExp[] = [
  // Syncthing: `name.sync-conflict-20261128-130000-ABCDEFG.typ` (date, time, the device).
  /\.sync-conflict-\d{8}-\d{6}(?:-[0-9A-Za-z]+)?$/,
  // Dropbox and Nextcloud: `name (conflicted copy 2026-11-28).typ`, with a person's or a
  // computer's name inside the brackets, and Dropbox's German forms.
  / \((?:[^()]* )?(?:conflicted copy|in konflikt stehende kopie|kopie mit konflikt(?:en)?)(?: [^()]*)?\)$/i,
  // ownCloud and older Nextcloud: `name_conflict-20261128-130000.typ`.
  /_conflict-\d{8}-\d{6}$/,
]

/**
 * The name of the file that `name` is a conflict copy of, or null when it is none. Names only: the
 * folder is the same.
 */
export function conflictOrigin(name: string): string | null {
  // A name without an extension carries the mark at its end; else it stands before the extension.
  const dot = name.lastIndexOf('.')
  const forms: [stem: string, extension: string][] = [[name, '']]
  if (dot > 0) forms.push([name.slice(0, dot), name.slice(dot)])
  for (const [stem, extension] of forms)
    for (const mark of MARKS) {
      const origin = stem.replace(mark, '')
      if (origin !== stem && origin !== '') return origin + extension
    }
  return null
}

/** The same for a path of the project (`content/a/s-k4x9tm.sync-conflict-….typ`). */
export function conflictOriginPath(path: string): string | null {
  const slash = path.lastIndexOf('/')
  const origin = conflictOrigin(path.slice(slash + 1))
  return origin === null ? null : path.slice(0, slash + 1) + origin
}
