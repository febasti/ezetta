/**
 * The Pandoc program: where it may be installed, which version it is, and how it is called. Pandoc
 * is not part of the app; the writer installs it.
 */

/**
 * The oldest Pandoc the export takes. Its document format (pandoc-types 1.23) is read from 3.0 on,
 * but older versions read the formulas wrongly and say nothing: before 3.1.12 the bar of
 * `overline(x)` stands under the letter, and before 3.6.4 a matrix loses its brackets.
 */
export const MIN_PANDOC = [3, 6, 4] as const

export const PANDOC_URL = 'https://pandoc.org/installing.html'

/**
 * Where to look for Pandoc, best first: a path that was named, then the usual places of each
 * system, then the name alone (the search path). An app started from the desktop does not have the
 * shell's search path, so Homebrew's folders are named.
 */
export function pandocCandidates(options: {
  platform: string
  home: string
  override?: string | undefined
  /** `LOCALAPPDATA` and `ProgramFiles` on Windows. */
  env?: Readonly<Record<string, string | undefined>>
}): string[] {
  const { platform, home, env = {} } = options
  const own = options.override ? [options.override] : []
  if (platform === 'win32') {
    const local = env['LOCALAPPDATA']
    const programs = env['ProgramFiles']
    return [
      ...own,
      ...(local ? [`${local}\\Pandoc\\pandoc.exe`] : []),
      ...(programs ? [`${programs}\\Pandoc\\pandoc.exe`] : []),
      'pandoc.exe',
    ]
  }
  return [
    ...own,
    ...(platform === 'darwin' ? ['/opt/homebrew/bin/pandoc'] : []),
    '/usr/local/bin/pandoc',
    '/usr/bin/pandoc',
    `${home}/.local/bin/pandoc`,
    ...(platform === 'linux' ? ['/home/linuxbrew/.linuxbrew/bin/pandoc', '/snap/bin/pandoc'] : []),
    'pandoc',
  ]
}

/** The version from what `pandoc --version` prints ("pandoc 3.1.6.2"), or null. */
export function parsePandocVersion(output: string): string | null {
  return /^pandoc(?:\.exe)?\s+(\d+(?:\.\d+)*)/m.exec(output)?.[1] ?? null
}

/** Whether a version is new enough for the export. */
export function pandocSupported(version: string): boolean {
  const parts = version.split('.').map(Number)
  for (const [index, needed] of MIN_PANDOC.entries()) {
    const part = parts[index] ?? 0
    if (part !== needed) return part > needed
  }
  return true
}

export type PandocFormat = 'docx'

/** The file name's ending for a format. */
export const PANDOC_EXTENSION: Readonly<Record<PandocFormat, string>> = { docx: 'docx' }

/**
 * The arguments that write the document (`input`, the JSON file) as `output`. The works are
 * formatted by Pandoc itself (`--citeproc`); images are looked for in `resourcePath`; a Word file
 * takes its styles from `referenceDoc` when there is one.
 */
export function pandocArgs(options: {
  format: PandocFormat
  input: string
  output: string
  resourcePath: string
  citations: boolean
  referenceDoc?: string | null
}): string[] {
  return [
    '--from',
    'json',
    '--to',
    options.format,
    ...(options.citations ? ['--citeproc'] : []),
    '--resource-path',
    options.resourcePath,
    ...(options.referenceDoc ? ['--reference-doc', options.referenceDoc] : []),
    '--output',
    options.output,
    options.input,
  ]
}
