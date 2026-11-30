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

/** The formats the export offers, in the order the dialog lists them. */
export const PANDOC_FORMATS = ['docx', 'latex', 'markdown', 'html', 'epub'] as const
export type PandocFormat = (typeof PANDOC_FORMATS)[number]

/** What a format asks of the document, of Pandoc, and of the files around the output. */
export interface PandocTraits {
  /** Pandoc's name for the format it writes. */
  to: string
  /** The file name's ending. */
  extension: string
  /** Arguments of this format alone. */
  args: readonly string[]
  /** What the format has for a named paragraph style. */
  styles: 'word' | 'class' | 'none'
  /** A listing: a figure around the code, or the code with its caption as a paragraph below. */
  listing: 'figure' | 'plain'
  /** Comments that are shown: comments of the file itself, or footnotes. */
  comments: 'word' | 'note'
  /** The endings of the images the output holds as they are; any other is drawn as a PNG first. */
  images: readonly string[]
  /** The images are files of their own, in a folder beside the output (`mediaFolder`). */
  linked: boolean
  /** The file of the writer's own that sets the look, and how Pandoc is given it; null for none. */
  look: {
    kind: 'word' | 'template' | 'css'
    option: string
    extensions: readonly string[]
  } | null
  /** What only citation processing needs is taken out of the metadata the output shows. */
  tidyMeta: boolean
  /** Lines for the head of the output, which Pandoc is given as a file; null for none. */
  header: string | null
}

const PHOTOS = ['.png', '.jpg', '.jpeg', '.gif']

export const PANDOC_TRAITS: Readonly<Record<PandocFormat, PandocTraits>> = {
  docx: {
    to: 'docx',
    extension: 'docx',
    args: [],
    styles: 'word',
    listing: 'figure',
    comments: 'word',
    images: PHOTOS,
    linked: false,
    look: { kind: 'word', option: '--reference-doc', extensions: ['docx'] },
    tidyMeta: false,
    header: null,
  },
  latex: {
    to: 'latex',
    extension: 'tex',
    args: ['--standalone'],
    styles: 'class',
    listing: 'figure',
    comments: 'note',
    images: ['.png', '.jpg', '.jpeg', '.pdf'],
    linked: true,
    look: { kind: 'template', option: '--template', extensions: ['latex', 'tex'] },
    tidyMeta: false,
    // The captions carry their numbers as text: LaTeX's own "Figure 1:" is left out.
    header: '\\usepackage{caption}\n\\captionsetup{labelformat=empty}\n',
  },
  markdown: {
    // Pandoc's own Markdown, with the quotation marks as they are written.
    to: 'markdown-smart',
    extension: 'md',
    args: ['--standalone', '--wrap=none'],
    styles: 'none',
    listing: 'plain',
    comments: 'note',
    images: [...PHOTOS, '.svg', '.pdf', '.webp'],
    linked: true,
    look: null,
    tidyMeta: true,
    header: null,
  },
  html: {
    // One file: the images and the stylesheet are in it, and the formulas are MathML.
    to: 'html',
    extension: 'html',
    args: ['--standalone', '--embed-resources', '--mathml'],
    styles: 'class',
    listing: 'figure',
    comments: 'note',
    images: [...PHOTOS, '.svg', '.webp'],
    linked: false,
    look: { kind: 'css', option: '--css', extensions: ['css'] },
    tidyMeta: false,
    header: null,
  },
  epub: {
    to: 'epub3',
    extension: 'epub',
    args: [],
    styles: 'class',
    listing: 'figure',
    comments: 'note',
    images: [...PHOTOS, '.svg'],
    linked: false,
    look: { kind: 'css', option: '--css', extensions: ['css'] },
    tidyMeta: false,
    header: null,
  },
}

/**
 * A Lua filter for Pandoc that takes out of the metadata what only the citation processing reads,
 * so a Markdown file's head names the title and the authors and not a file that is gone.
 */
export const TIDY_META_FILTER = [
  'function Meta(meta)',
  "  meta['bibliography'] = nil",
  "  meta['nocite'] = nil",
  "  meta['link-citations'] = nil",
  "  meta['csl'] = nil",
  '  return meta',
  'end',
  '',
].join('\n')

/**
 * The folder for the images of an output whose images are files of their own, beside the output
 * and named after it: `Meine Arbeit.tex` has `Meine-Arbeit-media`. Plain letters only, since the
 * name is written into the document as a path.
 */
export function mediaFolder(fileName: string): string {
  const stem = fileName
    .replace(/\.[^.]*$/, '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${stem || 'export'}-media`
}

/**
 * The arguments that write the document (`input`, the JSON file) as `output`. The works are
 * formatted by Pandoc itself (`--citeproc`); images are looked for in `resourcePath`; the look
 * comes from the writer's file (`look`: a Word file, a template, a stylesheet) when there is one.
 * `filter` is the file with `TIDY_META_FILTER` and `header` the file with the format's own lines
 * for the head, each for a format that needs it.
 */
export function pandocArgs(options: {
  format: PandocFormat
  input: string
  output: string
  resourcePath: string
  citations: boolean
  look?: string | null
  filter?: string | null
  header?: string | null
}): string[] {
  const traits = PANDOC_TRAITS[options.format]
  return [
    '--from',
    'json',
    '--to',
    traits.to,
    ...traits.args,
    ...(options.citations ? ['--citeproc'] : []),
    // After the citations are made, which read what it takes out.
    ...(traits.tidyMeta && options.filter ? ['--lua-filter', options.filter] : []),
    '--resource-path',
    options.resourcePath,
    ...(traits.look && options.look ? [traits.look.option, options.look] : []),
    ...(traits.header !== null && options.header ? ['--include-in-header', options.header] : []),
    '--output',
    options.output,
    options.input,
  ]
}
