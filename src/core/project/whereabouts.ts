/**
 * Where a project lies on this computer, in the names a file manager shows and not as a path: the
 * folder a cloud service keeps, a drive, or a folder of the writer's own, and the folders in it that
 * lead to the project. The project's own folder is left out, since it mostly repeats the title.
 */
export interface Whereabouts {
  /** `app`: a project the app keeps itself (the copy of the example), whose folders say nothing. */
  kind: 'computer' | 'cloud' | 'drive' | 'app'
  /** The cloud service or the drive. */
  name?: string
  /** A folder every system has under a name of its own language. */
  known?: KnownFolder
  /** The folders from there to the project, the outermost first. */
  folders: string[]
}

export type KnownFolder = 'documents' | 'desktop' | 'downloads'

/** The folders of this computer the places are told by, as absolute paths. */
export interface ComputerFolders {
  home: string
  documents: string
  desktop: string
  downloads: string
  /** Where the app keeps its own data. */
  appData: string
}

/** Folders in the home folder that a service syncs, by the start of their name. */
const SERVICES = ['Dropbox', 'OneDrive', 'Google Drive', 'Nextcloud', 'ownCloud', 'iCloudDrive']
const ICLOUD = 'iCloud Drive'

const partsOf = (path: string): string[] => path.split(/[\\/]/).filter((part) => part !== '')

export function whereabouts(path: string, on: ComputerFolders): Whereabouts {
  const parts = partsOf(path).slice(0, -1)
  // Windows does not tell capitals apart in a path; its paths start with a drive or a computer.
  const isWindows = /^[a-z]:/i.test(path) || path.startsWith('\\\\')
  const same = (a: string, b: string | undefined): boolean =>
    b !== undefined && (isWindows ? a.toLowerCase() === b.toLowerCase() : a === b)
  /** The folders below `base` on the way to the project, or null when it is not in there. */
  const below = (base: readonly string[]): string[] | null =>
    base.length > 0 && base.every((part, index) => same(part, parts[index]))
      ? parts.slice(base.length)
      : null

  const home = partsOf(on.home)
  if (below(partsOf(on.appData))) return { kind: 'app', folders: [] }

  const icloud = below([...home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'])
  if (icloud) return { kind: 'cloud', name: ICLOUD, folders: icloud }
  // macOS keeps the other services here, each folder named after the service and the account
  // ("GoogleDrive-name@example.com"): the account is not shown.
  const provider = below([...home, 'Library', 'CloudStorage'])
  if (provider?.[0] !== undefined) {
    const service = provider[0].split('-')[0]!
    return {
      kind: 'cloud',
      name: service === 'GoogleDrive' ? 'Google Drive' : service,
      folders: provider.slice(1),
    }
  }

  const inHome = below(home)
  const service = SERVICES.find((name) => inHome?.[0]?.startsWith(name))
  if (inHome && service)
    return {
      kind: 'cloud',
      name: service === 'iCloudDrive' ? ICLOUD : inHome[0]!,
      folders: inHome.slice(1),
    }

  for (const known of ['documents', 'desktop', 'downloads'] as const) {
    const base = partsOf(on[known])
    // Without such a folder a system names the home folder in its place.
    const folders = base.length === home.length ? null : below(base)
    if (folders) return { kind: 'computer', known, folders }
  }
  // Right in the home folder: its own name, as the file manager has it.
  if (inHome) return { kind: 'computer', folders: inHome.length ? inHome : home.slice(-1) }

  if (path.startsWith('\\\\')) return { kind: 'drive', name: parts[0], folders: parts.slice(1) }
  if (isWindows)
    return same(parts[0] ?? '', home[0])
      ? { kind: 'computer', folders: parts }
      : { kind: 'drive', name: parts[0], folders: parts.slice(1) }

  // Drives: macOS, then the two places Linux has for them, which name the person first.
  const depth =
    parts[0] === 'Volumes' || parts[0] === 'mnt'
      ? 1
      : parts[0] === 'media'
        ? 2
        : parts[0] === 'run' && parts[1] === 'media'
          ? 3
          : 0
  if (depth > 0 && parts[depth] !== undefined)
    return { kind: 'drive', name: parts[depth], folders: parts.slice(depth + 1) }
  return { kind: 'computer', folders: parts }
}
