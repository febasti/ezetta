import { oneLine, typstString } from '../typst/args'
import { scanFigures } from '../typst/figures'
import { parseTypst } from '../typst/parser'
import { QUOTE_STYLE_MARKS } from '../typst/quoteStyle'
import type { QuoteStyle } from '../typst/quoteStyle'
import { scanTargets, supplementsFor } from '../typst/targets'
import { TITELEI_SLOTS } from '../project/paths'
import { EMPTY_TITELEI, authorLine, cleanTexts, lang, partFile } from './build'
import type { BuildCounts, BuildInput, ExportFile, SheetProblem, TiteleiInput } from './build'
import { defaultWord } from './elements'
import { DEFAULT_HEADING_NUMBERING } from './numbering'
import { projectPath } from './preprocess'
import { referencesElsewhere, skipCall } from './selection'
import type { ExportSelection } from './selection'
import { typstStyleFor } from './styles'
import type { DocumentCitations } from '../cite/marks'
import { CITATIONS_FILE, WORKS_LABEL } from '../cite/marks'

/**
 * A project as a plain Typst project, for a template that is not the app's (one from Typst
 * Universe, a university's, a journal's). The folder has two parts:
 *
 *  - `main.typ` and whatever else the template brings: the template's own start, which names the
 *    template, hands it the title and the authors, and says where the text goes. It is not written
 *    here.
 *  - `ezetta/`, written here: `project.typ` with the project's values (`meta`), its text (`body`)
 *    and the rules that make the text compile with any template (`defaults`); the sheets, cleaned
 *    as for every export; the bibliography; the pictures the sheets use.
 *
 * The folder needs nothing of the app: `typst compile main.typ` makes its pages. A `main.typ` is
 *
 *     #import "@preview/a-template:1.0.0": template
 *     #import "ezetta/project.typ": meta, body, defaults
 *     #show: defaults
 *     #show: template.with(title: meta.title, author: meta.author)
 *     #body
 *     #meta.bibliography
 */

/** The folder of the app's own files in a Typst project. */
export const TYPST_DIR = 'ezetta'
export const TYPST_PROJECT_FILE = `${TYPST_DIR}/project.typ`
export const TYPST_DEFAULTS_FILE = `${TYPST_DIR}/defaults.typ`
export const TYPST_BIBLIOGRAPHY_FILE = `${TYPST_DIR}/bibliography.bib`
/** The citation style of the project's own, beside the bibliography. */
export const TYPST_STYLE_FILE = 'style.csl'

export interface TypstProjectInput {
  title: string
  /** The project language, for example "de". */
  language: string
  /** The sheets in the export, in export order, as they are on disk. */
  sheets: BuildInput['sheets']
  titelei?: TiteleiInput
  /** The clean copy of the bibliography (`bib/forTypst.ts`), or null when nothing cited is in it. */
  bibliography: string | null
  /** The keys of the works the bibliography has (see `BuildInput.works`). */
  works?: ReadonlySet<string>
  marks: 'hide' | 'show'
  comments: 'remove' | 'footnote'
  /** An id from `CITATION_STYLES`, or null for the style the template sets. */
  citationStyle: string | null
  blockQuoteMarks: boolean
  quoteStyle?: QuoteStyle
  /**
   * For a citation style with footnotes: the style for a citation that already stands in one
   * (`inFootnote` in `styles.ts`), which goes into the folder.
   */
  footnoteStyle?: { name: string; content: string }
  /**
   * The citations as the app formatted them (`core/cite/`): the project then has them as data, and
   * the rules set them in place of the citations in the text. Without the data the citations are
   * the compiler's again, so the folder can go on without the app.
   */
  cited?: DocumentCitations
  /** A citation style of the project's own (a CSL file's text), which goes into the folder. */
  ownStyle?: string
  /** The rules around a template (`templates/defaults.typ`). */
  defaults: string
  /** Only these sheets, with the numbers of the whole document (`selection.ts`); absent: all. */
  selection?: ExportSelection
}

export interface TypstProject {
  /** The app's files, relative to the folder; all of them are in `ezetta/`. */
  files: ExportFile[]
  /** The pictures the sheets use: where each is in the project, and where it goes in the folder. */
  assets: { from: string; to: string }[]
  problems: SheetProblem[]
  counts: BuildCounts
}

/** A day as the manifest keeps it (`2026-10-31`) as a Typst date; anything else is the day of the compile. */
function dateLiteral(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return 'datetime.today()'
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (month < 1 || month > 12 || day < 1 || day > 31) return 'datetime.today()'
  // A day the month does not have (the 31st of June) would stop the compiler.
  const real = new Date(Date.UTC(year, month - 1, day))
  if (real.getUTCMonth() !== month - 1) return 'datetime.today()'
  return `datetime(year: ${year}, month: ${month}, day: ${day})`
}

/** A list of Typst values as an array literal: one item needs its comma. */
const array = (items: readonly string[]): string =>
  `(${items.join(', ')}${items.length === 1 ? ',' : ''})`

/** The quotation marks of a style as the value of `smartquote.quotes`. */
function quotesLiteral(style: QuoteStyle): string {
  if (style === 'auto') return 'auto'
  const { open, close } = QUOTE_STYLE_MARKS[style]
  return `(double: (${typstString(open[0])}, ${typstString(close[0])}), single: (${typstString(open[1])}, ${typstString(close[1])}))`
}

export function buildTypstProject(input: TypstProjectInput): TypstProject {
  const titelei = input.titelei ?? EMPTY_TITELEI
  // A reference to a heading is Typst's own here; the app only says when the heading is missing.
  const headings = new Set(
    input.sheets.flatMap((sheet) =>
      scanTargets(parseTypst(sheet.text), sheet.text).flatMap((target) =>
        target.kind === 'sec' && target.label ? [target.label] : [],
      ),
    ),
  )
  const cleaned = cleanTexts(input, {
    marks: input.marks,
    comments: input.comments,
    headingText: (label) => (headings.has(label) ? '' : null),
    standard: { root: `/${TYPST_DIR}` },
    // A reference into a sheet left out is printed as text, numbered as the app numbers by default:
    // how the template numbers is its own.
    ...(input.selection
      ? {
          elsewhere: referencesElsewhere(
            input.sheets,
            new Set(input.selection.sheets),
            DEFAULT_HEADING_NUMBERING,
            supplementsFor(input.language),
          ),
        }
      : {}),
  })

  // The pictures, each once, in the order the text has them.
  const assets = new Map<string, string>()
  for (const { text } of [...input.sheets, ...titelei.parts])
    for (const figure of scanFigures(parseTypst(text), text)) {
      if (figure.empty) continue
      const path = projectPath(figure.path)
      if (path !== null) assets.set(path, `${TYPST_DIR}/${path}`)
    }

  const authors = titelei.authors.filter((author) => author.name !== '')
  const parts = TITELEI_SLOTS.filter((slot) => cleaned.parts.some((part) => part.slot === slot))
  const cited = input.cited
  // The style the compiler formats with: one it has, or the project's own, from its file here.
  const style =
    input.ownStyle !== undefined
      ? TYPST_STYLE_FILE
      : input.citationStyle === null
        ? null
        : typstStyleFor(input.citationStyle)
  const compilers =
    input.bibliography === null
      ? 'none'
      : `bibliography("bibliography.bib"${style === null ? '' : `, style: ${typstString(style)}`})`
  const meta = [
    `title: ${typstString(oneLine(input.title))}`,
    `subtitle: ${typstString(oneLine(titelei.subtitle))}`,
    `lang: ${typstString(lang(input.language))}`,
    `author: ${typstString(
      authorLine(
        authors.map((author) => oneLine(author.name)),
        input.language,
      ),
    )}`,
    `authors: ${array(
      authors.map(
        (author) =>
          `(name: ${typstString(oneLine(author.name))}, affiliation: ${typstString(oneLine(author.affiliation))})`,
      ),
    )}`,
    `version: ${typstString(oneLine(titelei.version))}`,
    `date: ${dateLiteral(titelei.date)}`,
    `parts: (${parts.map((slot) => `${slot}: include ${typstString(`content/${partFile(slot)}`)}`).join(', ')}${parts.length === 0 ? ':' : ''})`,
    `bibliography: ${
      !cited
        ? compilers
        : `if citations == none { ${compilers} } else { ${cited.formatted.works ? `[#metadata((title: ${typstString(defaultWord('bibliography', 'title_text', input.language) ?? '')}))<${WORKS_LABEL}>]` : 'none'} }`
    }`,
  ]
  const project = [
    '// Written by Ezetta on every export: what is changed here is lost. The place for changes is',
    '// main.typ, which takes what it needs from this file:',
    '//',
    '//   meta      the title, the authors, the date, the texts before the document, the bibliography',
    '//   body      the text',
    '//   defaults  rules that make the text compile with any template (see defaults.typ)',
    `// Project: ${oneLine(input.title)}`,
    '#import "defaults.typ": rules',
    '',
    ...(cited
      ? [
          '// The citations as Ezetta formatted them, in the citation style of the document. With `none`',
          '// in place of the file, Typst formats them itself, from the citations in the text.',
          `#let citations = json(${typstString(CITATIONS_FILE)})`,
          '',
        ]
      : []),
    '#let meta = (',
    ...meta.map((entry) => `  ${entry},`),
    ')',
    '',
    `#let defaults = rules.with(lang: meta.lang, quotes: ${quotesLiteral(input.quoteStyle ?? 'auto')}, quote-marks: ${input.blockQuoteMarks ? 'true' : 'auto'}${input.footnoteStyle ? `, footnote-cite-style: ${typstString(input.footnoteStyle.name)}` : ''}${cited ? ', citations: citations' : ''})`,
    '',
    // A paragraph break between sheets, so the last paragraph of one is not joined to the next.
    '#let body = [',
    cleaned.sheets
      .map((sheet) => {
        const include = `#include ${typstString(`content/${sheet.path}`)}`
        return sheet.skipped ? `${skipCall(sheet.skipped)}\n${include}` : include
      })
      .join('\n#parbreak()\n'),
    ']',
    '',
  ].join('\n')

  const files: ExportFile[] = [
    { path: TYPST_PROJECT_FILE, content: project },
    { path: TYPST_DEFAULTS_FILE, content: input.defaults },
    ...(input.footnoteStyle
      ? [{ path: `${TYPST_DIR}/${input.footnoteStyle.name}`, content: input.footnoteStyle.content }]
      : []),
    ...cleaned.sheets.map((sheet) => ({
      path: `${TYPST_DIR}/content/${sheet.path}`,
      content: sheet.text,
    })),
    ...cleaned.parts.map((part) => ({
      path: `${TYPST_DIR}/content/${partFile(part.slot)}`,
      content: part.text,
    })),
    ...(input.bibliography === null
      ? []
      : [{ path: TYPST_BIBLIOGRAPHY_FILE, content: input.bibliography }]),
    ...(cited
      ? [{ path: `${TYPST_DIR}/${CITATIONS_FILE}`, content: JSON.stringify(cited.formatted) }]
      : []),
    ...(input.ownStyle !== undefined
      ? [{ path: `${TYPST_DIR}/${TYPST_STYLE_FILE}`, content: input.ownStyle }]
      : []),
  ]
  return {
    files,
    assets: [...assets].map(([from, to]) => ({ from, to })),
    problems: cleaned.problems,
    counts: cleaned.counts,
  }
}
