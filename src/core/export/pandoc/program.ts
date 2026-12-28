/**
 * The Pandoc program and how it is called. The export has the one that comes with the app
 * (`main/services/pandocProgram.ts`); the import still asks for one the writer installed, which is
 * looked for with what stands first here.
 */

import { isNoteStyle } from '../styles'

/**
 * The oldest Pandoc the import takes. Its document format (pandoc-types 1.23) is read from 3.0 on,
 * but older versions read the formulas wrongly and say nothing: before 3.1.12 the bar of
 * `overline(x)` stands under the letter, and before 3.6.4 a matrix loses its brackets.
 */
export const MIN_PANDOC = [3, 6, 4] as const

/** The version that comes with the app; `scripts/fetch-dev-data.sh` names the same. */
export const PANDOC_VERSION = '3.15'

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

/** Whether a version is new enough. */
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
  /** The images are files of their own, in a folder beside the output (`filesFolder`). */
  linked: boolean
  /** The file of the writer's own that sets the look, and how Pandoc is given it; null for none. */
  look: {
    kind: 'word' | 'template' | 'css'
    option: string
    extensions: readonly string[]
    /** The arguments that print Pandoc's own such file, for the writer to start from. */
    pattern?: readonly string[]
  } | null
  /**
   * Who counts headings, figures, tables, formulas and listings: the app, which writes each number
   * as text; LaTeX, with its own counters, labels and references; or what reads a Markdown file
   * next, for which labels and references are written as Quarto has them (`@fig-…`).
   */
  numbers: 'text' | 'latex' | 'quarto'
  /**
   * A caption: with its number as text before it ("Abbildung 3:"), or its words alone. Alone where
   * the output is worked on or processed further (LaTeX, Markdown), and what does that numbers the
   * figures, tables and listings itself.
   */
  captions: 'numbered' | 'plain'
  /**
   * The citations: the text the app formatted with the project's citation style, the same as the
   * PDF has; or, where the output is worked on further, kept as keys (Pandoc's Markdown) or as
   * commands of biblatex, with the bibliography file beside the output.
   */
  citations: 'formatted' | 'keys' | 'biblatex'
  /**
   * How the output numbers its footnotes: through the document, or anew in each chapter (the
   * chapters of an e-book are files of their own).
   */
  footnotes: 'document' | 'chapter'
  /** It has a title of its own even where it prints none: what a reading device lists it under. */
  titled?: true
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
    look: {
      kind: 'word',
      option: '--reference-doc',
      extensions: ['docx'],
      pattern: ['--print-default-data-file', 'reference.docx'],
    },
    numbers: 'text',
    captions: 'numbered',
    citations: 'formatted',
    footnotes: 'document',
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
    look: {
      kind: 'template',
      option: '--template',
      extensions: ['latex', 'tex'],
      pattern: ['--print-default-template', 'latex'],
    },
    numbers: 'latex',
    captions: 'plain',
    citations: 'biblatex',
    footnotes: 'document',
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
    numbers: 'quarto',
    captions: 'plain',
    citations: 'keys',
    footnotes: 'document',
  },
  html: {
    // One file: the stylesheet is in it, the formulas are MathML, and the app puts the images in
    // (`pictures.ts`).
    to: 'html',
    extension: 'html',
    args: ['--standalone', '--embed-resources', '--math-method=mathml'],
    styles: 'class',
    listing: 'figure',
    comments: 'note',
    images: [...PHOTOS, '.svg', '.webp'],
    linked: false,
    look: { kind: 'css', option: '--css', extensions: ['css'] },
    numbers: 'text',
    captions: 'numbered',
    citations: 'formatted',
    footnotes: 'document',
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
    numbers: 'text',
    captions: 'numbered',
    citations: 'formatted',
    footnotes: 'chapter',
    titled: true,
  },
}

/** The style of biblatex that sets citations in footnotes. */
export const NOTE_BIBLIO_STYLE = 'verbose'

/**
 * The style of biblatex that is nearest to a citation style of the project (`CITATION_STYLES`):
 * biblatex has families, not the styles of journals, and the writer sets the exact one in the file.
 */
export function biblatexStyle(id: string): string {
  if (isNoteStyle(id)) return NOTE_BIBLIO_STYLE
  if (['ieee', 'vancouver', 'nature'].includes(id)) return 'numeric'
  return id === 'mla' ? 'authortitle' : 'authoryear'
}

/**
 * Lines for the head of the output, which Pandoc is given as a file; null for a format that needs
 * none. LaTeX counts listings apart from figures, in an environment of their own under the word
 * the project's language has for them (`listing`); a template that has one already keeps its own.
 */
export function pandocHeader(format: PandocFormat, words: { listing: string }): string | null {
  if (format !== 'latex') return null
  return [
    '\\usepackage{caption}',
    `\\ifcsname listing\\endcsname\\else\\DeclareCaptionType{listing}[${words.listing}]\\fi`,
    '',
  ].join('\n')
}

/**
 * The folder for what an output needs beside it (its images, the bibliography file), named after
 * it: `Meine Arbeit.tex` has `Meine-Arbeit-files`. Plain letters only, since the name is written
 * into the document as a path.
 */
export function filesFolder(fileName: string): string {
  const stem = fileName
    .replace(/\.[^.]*$/, '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${stem || 'export'}-files`
}

/**
 * The arguments that write the document (`input`, the JSON file) as `output`. Pandoc formats no
 * citation: they are text already, or, with a bibliography beside the output (`citations`), left
 * to biblatex or kept as keys, as the format has it. The look comes from the writer's file (`look`:
 * a Word file, a template, a stylesheet) when there is one. `header` is the file with
 * `pandocHeader`, for a format that has one. Where the output counts for itself, `numberHeadings`
 * has it number the headings.
 */
export function pandocArgs(options: {
  format: PandocFormat
  input: string
  output: string
  citations: boolean
  numberHeadings?: boolean
  look?: string | null
  header?: string | null
  /** An e-book begins with a page of its title (the default). */
  titlePage?: boolean
}): string[] {
  const traits = PANDOC_TRAITS[options.format]
  const cite = { formatted: [], biblatex: ['--biblatex'], keys: [] }[traits.citations]
  return [
    '--from',
    'json',
    '--to',
    traits.to,
    ...traits.args,
    ...(options.citations ? cite : []),
    ...(traits.numbers === 'latex' && options.numberHeadings ? ['--number-sections'] : []),
    ...(options.format === 'epub' && options.titlePage === false
      ? ['--epub-title-page=false']
      : []),
    ...(traits.look && options.look ? [traits.look.option, options.look] : []),
    ...(options.header ? ['--include-in-header', options.header] : []),
    '--output',
    options.output,
    options.input,
  ]
}
