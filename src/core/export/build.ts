import { oneLine, typstString } from '../typst/args'
import { slotPath, TITELEI_SLOTS } from '../project/paths'
import type { TiteleiSlot } from '../project/paths'
import type { TiteleiFields } from '../project/manifest'
import { findCodeBlocks } from '../typst/code'
import { scanFigures } from '../typst/figures'
import { parseTypst } from '../typst/parser'
import { scanTables } from '../typst/tables'
import { quoteStyleSetRule } from '../typst/quoteStyle'
import type { QuoteStyle } from '../typst/quoteStyle'
import { numberTargets, referenceText, scanTargets, supplementsFor } from '../typst/targets'
import type { NumberedTarget } from '../typst/targets'
import { checkBinding } from './profile'
import { defaultWord } from './elements'
import type { ExportProfile } from './profile'
import { documentStyle } from './page'
import { preprocessSheet, projectPath } from './preprocess'
import type { OpenMark, PreprocessOptions } from './preprocess'
import {
  isNothing,
  NOTHING_SKIPPED,
  referencesElsewhere,
  selectionOptions,
  skipCall,
  skippedBy,
} from './selection'
import type { ExportSelection, Skipped } from './selection'
import { parseStyle, styleToTypst } from './style'
import type { ResolvedStyle } from './style'
import { referenceStyleOf } from './numbering'
import type { HeadingNumbering, SupplementOverrides } from './numbering'
import type { DocumentCitations } from '../cite/marks'
import { PRINTED_LISTS } from '../bib/lists'
import { CITATIONS_FILE, SHORT_FORMS_LABEL, SHORT_FORMS_OPTION, WORKS_LABEL } from '../cite/marks'
import { inFootnoteStyleOf, isNoteStyle, typstStyleFor } from './styles'
import { resolveOptions } from './template'
import type { OptionValues, TemplateInfo } from './template'

/**
 * The files of one export: the preprocessed copies of the sheets, the
 * prelude, the template, and the generated main file that ties them together. Everything is written
 * under `_build/`, which the compiler may read because it is inside the project; nothing of the
 * project's own files is changed.
 */

export const BUILD_DIR = '_build'
export const MAIN_FILE = `${BUILD_DIR}/main.typ`
export const OUTPUT_FILE = `${BUILD_DIR}/out.pdf`
/**
 * The pages of the preview, one SVG each, `p-1.svg`, `p-2.svg`, … (the templates' pictures are PNG,
 * in a folder of their own): temporary, made again on every refresh.
 */
export const PREVIEW_DIR = `${BUILD_DIR}/preview`
/** Where the next pages are made, before they take the place of those. */
export const PREVIEW_NEXT_DIR = `${BUILD_DIR}/preview-next`
export const previewPagePattern = (format: 'png' | 'svg'): string =>
  `${PREVIEW_DIR}/p-{p}.${format}`

/** The title page fields and the sheets of the Titelei's slots, as the export gets them. */
export interface TiteleiInput extends TiteleiFields {
  /** The filled slots with their text, in any order (the template places them). */
  parts: { slot: TiteleiSlot; text: string }[]
}

export const EMPTY_TITELEI: TiteleiInput = {
  subtitle: '',
  authors: [],
  date: '',
  version: '',
  head: '',
  foot: '',
  image: '',
  parts: [],
}

/** Where the preprocessed copy of a slot's sheet is written, relative to `_build/content/`. */
export const partFile = (slot: TiteleiSlot): string => `titelei/${slot}.typ`

export interface BuildInput {
  title: string
  /** The project language, for example "de". */
  language: string
  /** The sheets in the export, in export order, as they are on disk. */
  sheets: { path: string; text: string }[]
  profile: ExportProfile
  template: { info: TemplateInfo; files: { path: string; content: string }[] }
  prelude: string
  /** The bibliography as a Typst path from the project root (`/library.bib`), or null for none. */
  bibliography: string | null
  /**
   * The keys of the works the bibliography has. A citation of any other key (that is no label of the
   * export either) prints as a placeholder instead of stopping the compiler. Without it, every
   * citation is left as it is.
   */
  works?: ReadonlySet<string>
  blockQuoteMarks: boolean
  /** The title page fields and the Titelei's sheets. Without it the title page has only the title. */
  titelei?: TiteleiInput
  /** The kind of quotation marks; `auto` (the default) leaves them to the project language. */
  quoteStyle?: QuoteStyle
  /**
   * Only these sheets are printed, with the numbers the whole document gives them; `sheets` is
   * still the whole export, which the numbers are counted from. Without it, all of them.
   */
  selection?: ExportSelection
  /**
   * The citations as the app formatted them (with citeproc-js, in place of the compiler's own
   * citations). The sheets' copies then hold marks, and the template sets them and the list of
   * works from the data; the compiler gets no bibliography.
   */
  cited?: DocumentCitations
}

export interface ExportFile {
  /** Relative to the project folder. */
  path: string
  content: string
}

/** Something wrong in a sheet that the compiler would say less clearly, found before it runs. */
export interface SheetProblem {
  sheet: string
  line: number
  message: { kind: 'reference'; label: string }
}

export interface BuildCounts {
  highlights: number
  comments: number
  missingCitations: number
  checks: number
}

/**
 * A place of the export the writer left open (a comment, a place that still needs a citation, a
 * citation marked to be checked), in the order of the export.
 */
export interface OpenPlace extends OpenMark {
  sheet: string
}

export interface BuildOutput {
  files: ExportFile[]
  main: string
  problems: SheetProblem[]
  counts: BuildCounts
  /** Where what `counts` counts of comments and citations' marks stands. */
  open: OpenPlace[]
}

export const lang = (language: string): string => language.slice(0, 2).toLowerCase()

/** A Typst value for an option: a string or a boolean. */
const literal = (value: string | boolean): string =>
  typeof value === 'boolean' ? String(value) : typstString(value)

/** The names of the authors as one line for the running head and the file's properties: "A, B und C". */
export function authorLine(names: readonly string[], language: string): string {
  if (names.length <= 1) return names[0] ?? ''
  const and = lang(language) === 'de' ? 'und' : 'and'
  return `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`
}

/** `2026-10-31` as the title page prints a day: `31.10.2026`. */
/** A day as the manifest keeps it (`2026-10-31`) as a Typst date; anything else is the day of the compile. */
export function dateLiteral(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return 'datetime.today()'
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (month < 1 || month > 12 || day < 1 || day > 31) return 'datetime.today()'
  // A day the month does not have (the 31st of June) would stop the compiler.
  const real = new Date(Date.UTC(year, month - 1, day))
  if (real.getUTCMonth() !== month - 1) return 'datetime.today()'
  return `datetime(year: ${year}, month: ${month}, day: ${day})`
}

/** The lines of a text as a list of strings for the template (the comma makes one line a list too). */
const lineList = (text: string): string =>
  `(${text
    .split('\n')
    .map((line) => typstString(oneLine(line)))
    .join(', ')},)`

/**
 * The dictionary the template's `project(meta, …)` receives: the title, the language, the options,
 * and the fields of the title page. `author` is the line of all names; `authors` the list with the
 * affiliations; `date` is there only for a fixed day (else the template prints the day of the
 * export); `parts` holds the Titelei's sheets as content.
 */
function metaLiteral(
  title: string,
  language: string,
  options: OptionValues,
  titelei: TiteleiInput,
  binding: string | null,
  citationStyle: string,
  works: readonly string[],
  cited: DocumentCitations | undefined,
  stray: readonly string[] = [],
): string {
  const authors = titelei.authors.filter((author) => author.name !== '')
  const subtitle = titelei.subtitle
  const own = [
    'title',
    'lang',
    'author',
    'authors',
    'subtitle',
    'date',
    'version',
    'head',
    'foot',
    'image',
    'parts',
    'binding',
    'note_citations',
    'footnote_cite_style',
    'cite_keys',
    'citations',
    'stray_citations',
  ]
  const parts = TITELEI_SLOTS.filter((slot) => titelei.parts.some((part) => part.slot === slot))
  const inFootnote = inFootnoteStyleOf(citationStyle)
  const entries = [
    `title: ${typstString(oneLine(title))}`,
    `lang: ${typstString(lang(language))}`,
    `author: ${typstString(
      authorLine(
        authors.map((a) => oneLine(a.name)),
        language,
      ),
    )}`,
    `authors: (${authors
      .map(
        (a) =>
          `(name: ${typstString(oneLine(a.name))}, affiliation: ${typstString(oneLine(a.affiliation))})`,
      )
      .join(', ')}${authors.length === 1 ? ',' : ''})`,
    `subtitle: ${typstString(oneLine(subtitle))}`,
    // A length literal, checked to be one (`checkBinding`).
    ...(binding !== null ? [`binding: ${binding}`] : []),
    // The citation style puts citations in footnotes: the source of a block quote then always follows
    // its last word, where the note's number belongs.
    ...((cited ? cited.formatted.notes : isNoteStyle(citationStyle))
      ? ['note_citations: true']
      : []),
    // And a citation in a footnote the writer wrote is set as text, by this file beside the engine.
    ...(inFootnote && !cited ? [`footnote_cite_style: ${typstString(inFootnote)}`] : []),
    // With such a style the engine has to know which references name a work, for the notes in the
    // margin. The comma makes one key a list too.
    ...(isNoteStyle(citationStyle) && works.length > 0 && !cited
      ? [`cite_keys: (${works.map(typstString).join(', ')},)`]
      : []),
    // The citations as the app formatted them: the template sets them from this file.
    ...(cited ? [`citations: json(${typstString(CITATIONS_FILE)})`] : []),
    // And the works that are still cited as written, in a construct the app does not read: the
    // template prints their keys, where the compiler would find no bibliography and stop.
    ...(cited && stray.length > 0
      ? [`stray_citations: (${stray.map(typstString).join(', ')},)`]
      : []),
    `version: ${typstString(oneLine(titelei.version))}`,
    // A fixed day; without one the template prints the day of the export.
    ...(titelei.date !== '' ? [`date: ${dateLiteral(titelei.date)}`] : []),
    // The lines above the title and at the foot of the title page, and its picture (a path from
    // the project's folder, which the compiler reads from any file).
    ...(titelei.head !== '' ? [`head: ${lineList(titelei.head)}`] : []),
    ...(titelei.foot !== '' ? [`foot: ${lineList(titelei.foot)}`] : []),
    ...(titelei.image !== '' && projectPath(titelei.image) !== null
      ? [`image: ${typstString(`/${projectPath(titelei.image)}`)}`]
      : []),
    `parts: (${parts.map((slot) => `${slot}: include ${typstString(`content/${partFile(slot)}`)}`).join(', ')}${parts.length === 0 ? ':' : ''})`,
    ...Object.entries(options)
      .filter(([key]) => /^[a-z][a-z0-9_]*$/.test(key) && !own.includes(key))
      .map(([key, value]) => `${key}: ${literal(value)}`),
  ]
  return `(${entries.join(', ')})`
}

/** The text of a link to a heading: its number as the template prints it, or its title. */
function headingTexts(
  sheets: BuildInput['sheets'],
  numbering: HeadingNumbering,
  supplement: SupplementOverrides,
  language: string,
): (label: string) => string | null {
  const numbered = numberTargets(
    sheets.map((sheet) => ({
      path: sheet.path,
      inExport: true,
      // The whole title: a link to a heading without a number prints it.
      targets: scanTargets(parseTypst(sheet.text), sheet.text, {}, Infinity),
    })),
    numbering,
  )
  const byLabel = new Map<string, NumberedTarget>(
    numbered.flatMap((t) => (t.kind === 'sec' && t.label ? [[t.label, t] as const] : [])),
  )
  const supplements = { ...supplementsFor(language), ...supplement }
  return (label) => {
    const target = byLabel.get(label)
    return target ? referenceText(target, supplements) : null
  }
}

/** A title the template sets for the bibliography, or the language's own. */
const bibliographyWord = (style: ResolvedStyle, prop: string, language: string): string => {
  const own = style['bibliography']?.[prop]
  return typeof own === 'string' ? own : (defaultWord('bibliography', prop, language) ?? '')
}

/**
 * What the template is told of the list of works: its title, and while it is in parts the title of
 * the whole and of each part.
 */
const worksMark = (style: ResolvedStyle, language: string, inParts: boolean): string =>
  inParts
    ? `(title: ${typstString(bibliographyWord(style, 'whole_title', language))}, parts: (${PRINTED_LISTS.map(
        (list) => `${list}: ${typstString(bibliographyWord(style, `${list}_title`, language))}`,
      ).join(', ')}))`
    : `(title: ${typstString(bibliographyWord(style, 'title_text', language))})`

/** The title the template sets for the list of short forms, or the language's own. */
const shortFormsTitleOf = (style: ResolvedStyle, language: string): string => {
  const own = style[SHORT_FORMS_OPTION]?.['list_title']
  return typeof own === 'string'
    ? own
    : (defaultWord(SHORT_FORMS_OPTION, 'list_title', language) ?? '')
}

/**
 * The works that a text for the compiler still names as a citation (`@key`, `<key>`) although the
 * app formats the citations: those in a construct the app does not read, as code of the
 * compiler's. In nearly every document there is none.
 */
function strayCitations(
  texts: readonly { text: string }[],
  works: ReadonlySet<string> | undefined,
): string[] {
  const found = new Set<string>()
  if (!works || works.size === 0) return []
  for (const { text } of texts)
    for (const match of text.matchAll(/[@<]([\p{L}\p{N}_][\p{L}\p{N}_:.-]*)/gu)) {
      // A key does not end in a stop or a colon: that is the sentence's.
      const key = match[1]!.replace(/[:.-]+$/, '')
      if (works.has(key)) found.add(key)
      else if (works.has(match[1]!)) found.add(match[1]!)
    }
  return [...found]
}

/** The sheets and the texts of the Titelei as the compiler gets them, and what was found in them. */
export interface CleanedTexts {
  /**
   * In export order, their paths as given. With a selection only the printed ones, each with what
   * the sheets left out right before it count (`selection.ts`), if they count anything.
   */
  sheets: { path: string; text: string; skipped?: Skipped }[]
  parts: { slot: TiteleiSlot; text: string }[]
  problems: SheetProblem[]
  counts: BuildCounts
  open: OpenPlace[]
}

/**
 * Preprocesses the sheets and the texts of the Titelei of one export. What needs all of them is
 * worked out here: which keys name a label of the export and no work, and which figures, tables
 * and listings have no number.
 */
export function cleanTexts(
  input: Pick<BuildInput, 'sheets' | 'works' | 'titelei' | 'selection' | 'cited'>,
  options: Pick<PreprocessOptions, 'marks' | 'comments' | 'headingText' | 'standard' | 'elsewhere'>,
): CleanedTexts {
  const problems: SheetProblem[] = []
  const counts: BuildCounts = { highlights: 0, comments: 0, missingCitations: 0, checks: 0 }
  const open: OpenPlace[] = []

  // What a citation may name: a work, or a label of the export (a cross-reference written `@label`).
  const labels = new Set(
    input.sheets.flatMap((sheet) =>
      scanTargets(parseTypst(sheet.text), sheet.text).flatMap((t) => (t.label ? [t.label] : [])),
    ),
  )
  // Every label that is written anywhere in the export, also one on something the app does not
  // read as a target: a reference to a label that is none of these has nothing to point at.
  const written = new Set<string>()
  for (const { text } of [...input.sheets, ...(input.titelei ?? EMPTY_TITELEI).parts])
    for (const found of text.matchAll(/<([\p{L}\p{N}_][\p{L}\p{N}_.:-]*)>/gu))
      written.add(found[1]!)
  // The labels of figures, tables and listings whose caption has no words: they have no number, so
  // a reference to one names nothing.
  const numbered = new Set<string>()
  const unnumbered = new Set<string>()
  for (const sheet of input.sheets) {
    const tree = parseTypst(sheet.text)
    for (const target of scanTargets(tree, sheet.text)) if (target.label) numbered.add(target.label)
    const labelled = [
      ...scanFigures(tree, sheet.text).filter((figure) => figure.kind === 'figure'),
      ...scanTables(tree, sheet.text).filter((table) => table.kind === 'figure'),
      ...findCodeBlocks(tree, sheet.text).flatMap((block) =>
        block.listing ? [block.listing] : [],
      ),
    ]
    for (const { label } of labelled) if (label && !numbered.has(label)) unnumbered.add(label)
  }
  for (const label of numbered) unnumbered.delete(label)
  const works = input.works
  const unknownWork = works ? (key: string) => !works.has(key) && !labels.has(key) : undefined

  const prepare = (text: string, path?: string) => {
    const cited = path === undefined ? undefined : input.cited?.places.get(path)
    return preprocessSheet(text, {
      ...options,
      ...(unknownWork ? { unknownWork } : {}),
      unnumbered: (label) => unnumbered.has(label),
      missing: (label) => !labels.has(label) && !written.has(label),
      ...(cited ? { cited } : {}),
    })
  }
  const clean = (text: string, shown: string): string => {
    const done = prepare(text, shown)
    for (const problem of done.problems)
      problems.push({
        sheet: shown,
        line: problem.line,
        message: { kind: 'reference', label: problem.label },
      })
    for (const key of Object.keys(counts) as (keyof BuildCounts)[]) counts[key] += done.counts[key]
    for (const mark of done.open) open.push({ ...mark, sheet: shown })
    return done.text
  }
  // With a selection only the chosen sheets are printed; what the sheets left out count is carried
  // to the next printed one. Their problems and what is open in them are not the export's.
  const chosen = input.selection ? new Set(input.selection.sheets) : null
  const sheets: CleanedTexts['sheets'] = []
  let skipped = NOTHING_SKIPPED
  for (const sheet of input.sheets) {
    if (chosen && !chosen.has(sheet.path)) {
      skipped = skippedBy(sheet.text, prepare(sheet.text).text, skipped)
      // With citations the app formats: the footnotes the citation style makes of its citations.
      const made = input.cited?.places.get(sheet.path)?.made ?? 0
      if (made > 0) skipped = { ...skipped, footnotes: skipped.footnotes + made }
      continue
    }
    sheets.push({
      path: sheet.path,
      text: clean(sheet.text, sheet.path),
      ...(isNothing(skipped) ? {} : { skipped }),
    })
    skipped = NOTHING_SKIPPED
  }
  // A selection without its front matter has no texts of the Titelei either.
  const given =
    input.selection && !input.selection.titelei ? [] : (input.titelei ?? EMPTY_TITELEI).parts
  const parts = given.map((part) => ({
    slot: part.slot,
    text: clean(part.text, slotPath(part.slot)),
  }))
  return { sheets, parts, problems, counts, open }
}

export function buildExport(input: BuildInput): BuildOutput {
  const { profile, template } = input
  // The document's own page and hyphenation, over the template's.
  const style = documentStyle(
    parseStyle(template.files.find((file) => file.path === 'style.toml')?.content ?? '').style,
    profile,
  )
  const references = referenceStyleOf(style)
  const headingText = headingTexts(
    input.sheets,
    references.numbering,
    references.supplements,
    input.language,
  )
  const elsewhere = input.selection
    ? referencesElsewhere(input.sheets, new Set(input.selection.sheets), references.numbering, {
        ...supplementsFor(input.language),
        ...references.supplements,
      })
    : undefined
  const cleaned = cleanTexts(input, {
    // Without the highlighted text the sheets come without it (`marked.ts`).
    marks: profile.marks === 'show' ? 'show' : 'hide',
    comments: profile.comments,
    headingText,
    ...(elsewhere ? { elsewhere } : {}),
  })
  const files: ExportFile[] = [
    ...cleaned.sheets.map((sheet) => ({
      path: `${BUILD_DIR}/content/${sheet.path}`,
      content: sheet.text,
    })),
    ...cleaned.parts.map((part) => ({
      path: `${BUILD_DIR}/content/${partFile(part.slot)}`,
      content: part.text,
    })),
  ]
  const { problems, counts, open } = cleaned
  // Before a printed sheet that follows left-out ones, the counters move on by what those hold.
  const includes = cleaned.sheets.map((sheet) => {
    const include = `#include ${typstString(`content/${sheet.path}`)}`
    return sheet.skipped ? `${skipCall(sheet.skipped)}\n${include}` : include
  })
  const given = input.titelei ?? EMPTY_TITELEI
  const titelei = input.selection && !input.selection.titelei ? { ...given, parts: [] } : given

  const options = selectionOptions(resolveOptions(template.info, profile.options), input.selection)
  const main = [
    '// Generated by the app on every export. Do not edit.',
    `// Project: ${oneLine(input.title)}`,
    '#import "prelude.typ": *',
    '#import "template/lib.typ": project',
    `#show: project.with(${metaLiteral(input.title, input.language, options, titelei, profile.binding !== undefined ? checkBinding(profile.binding) : null, profile.citationStyle, input.bibliography ? [...(input.works ?? [])] : [], input.cited, input.cited ? strayCitations([...cleaned.sheets, ...cleaned.parts], input.works) : [])})`,
    ...[quoteStyleSetRule(input.quoteStyle ?? 'auto')].filter((rule) => rule !== null),
    ...(input.blockQuoteMarks ? ['#set quote(quotes: true)'] : []),
    '',
    // A paragraph break between sheets, so the last paragraph of one is not joined to the next.
    includes.join('\n#parbreak()\n'),
    // The list of short forms stands before the list of works.
    ...(input.cited?.formatted.shortForms
      ? [
          '',
          `#metadata((title: ${typstString(shortFormsTitleOf(style, input.language))}))<${SHORT_FORMS_LABEL}>`,
        ]
      : []),
    ...(input.cited
      ? input.cited.formatted.works
        ? [
            '',
            `#metadata(${worksMark(style, input.language, input.cited.formatted.sections !== undefined)})<${WORKS_LABEL}>`,
          ]
        : []
      : input.bibliography
        ? [
            '',
            `#bibliography(${typstString(input.bibliography)}, title: ${typstString(bibliographyWord(style, 'title_text', input.language))}, style: ${typstString(typstStyleFor(profile.citationStyle))})`,
          ]
        : []),
    '',
  ].join('\n')

  if (input.cited)
    files.push({
      path: `${BUILD_DIR}/${CITATIONS_FILE}`,
      content: JSON.stringify(input.cited.formatted),
    })
  files.push(
    { path: MAIN_FILE, content: main },
    { path: `${BUILD_DIR}/prelude.typ`, content: input.prelude },
    ...template.files.map((file) => ({
      path: `${BUILD_DIR}/template/${file.path}`,
      content: file.content,
    })),
    {
      path: `${BUILD_DIR}/template/style.typ`,
      content: styleToTypst(style),
    },
  )
  return { files, main: MAIN_FILE, problems, counts, open }
}
