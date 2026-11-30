import type { BibEntry } from '../../bib/bibtex'
import { TITELEI_SLOTS, slotPath } from '../../project/paths'
import { parseTypst } from '../../typst/parser'
import { quoteMarks } from '../../typst/quoteStyle'
import type { QuoteStyle } from '../../typst/quoteStyle'
import { numberTargets, scanTargets, supplementsFor } from '../../typst/targets'
import type { NumberedTarget } from '../../typst/targets'
import type { TiteleiInput } from '../build'
import { defaultWord } from '../elements'
import { DEFAULT_HEADING_NUMBERING } from '../numbering'
import { PANDOC_API_VERSION, attr, div, styledAs, words } from './ast'
import type { Block, Inline, MetaValue, PandocDocument, Styles } from './ast'
import { SheetConverter } from './convert'
import type { FormulaResult, PandocProblem, Shared } from './convert'

/**
 * The project as one document in Pandoc's format: the title page fields as its metadata, the
 * Titelei's texts, the sheets in export order, and the place of the bibliography. Pandoc writes the
 * file from it; nothing of a template is in it.
 *
 * Numbers are the app's own: a heading, a figure, a table, a formula and a listing carry their
 * number as text, and a reference names it ("Abbildung 3"), so the document says the same in every
 * format, and nothing in it is counted again by the program that opens it.
 */

export interface PandocInput {
  title: string
  /** The project language, for example "de". */
  language: string
  /** The sheets in the export, in export order, as they are on disk. */
  sheets: { path: string; text: string }[]
  titelei: TiteleiInput
  marks: 'hide' | 'show'
  comments: 'remove' | 'note' | 'word'
  /** What the format has for a named paragraph style (see `PANDOC_TRAITS`). */
  styles: Styles
  /** A listing: a figure around the code, or the code with its caption as a paragraph below. */
  listing: 'figure' | 'plain'
  /** Who counts: the app, with every number as text, LaTeX, or Quarto (see `Shared.numbers`). */
  numbers: 'text' | 'latex' | 'quarto'
  /** A caption: with its number as text before it, or its words alone (see `Shared.captions`). */
  captions: 'numbered' | 'plain'
  /** How a citation reaches the output (see `Shared.citations`). */
  citations: 'citeproc' | 'keys' | 'biblatex'
  /** The works of the bibliography by key; null when there is none to look in. */
  works: ReadonlyMap<string, BibEntry> | null
  /** The bibliography file Pandoc reads, or the output names beside it, or null for none. */
  bibliography: string | null
  /** The citation style file (CSL) Pandoc reads, or null for its own. */
  csl: string | null
  /** The style biblatex cites and lists in (`biblatexStyle`), or null for its own. */
  biblioStyle?: string | null
  blockQuoteMarks: boolean
  quoteStyle: QuoteStyle
  /** Headings carry their number ("2.1 Methode"), and a reference names it. */
  numberHeadings: boolean
}

/** What was made of the formulas and images, by `formulaKey` and by the path as written. */
export interface Resolved {
  formulas?: ReadonlyMap<string, FormulaResult>
  images?: ReadonlyMap<string, string>
}

export interface Needs {
  /** Every formula of the export, once. */
  formulas: { source: string; display: boolean }[]
  /** Every image of the export, by its path as written, once. */
  images: string[]
}

export interface PandocBuilt {
  document: PandocDocument
  problems: PandocProblem[]
  needs: Needs
}

export const formulaKey = (source: string, display: boolean): string =>
  `${display ? 'block' : 'inline'}:${source}`

const PART_TITLES = {
  de: { preface: 'Vorwort', acknowledgements: 'Danksagung' },
  en: { preface: 'Preface', acknowledgements: 'Acknowledgements' },
}

/** `2026-10-31` as the title page prints a day. */
const dayText = (iso: string, german: boolean): string =>
  german ? iso.split('-').reverse().join('.') : iso

const inlines = (c: Inline[]): MetaValue => ({ t: 'MetaInlines', c })

/**
 * Builds the document. Without `resolved` the formulas show as their source and the images keep
 * their paths; `needs` lists both, so the caller can convert them and build again.
 */
export function buildPandoc(input: PandocInput, resolved: Resolved = {}): PandocBuilt {
  const german = input.language.toLowerCase().startsWith('de')
  const numbering = input.numberHeadings
    ? DEFAULT_HEADING_NUMBERING
    : { ...DEFAULT_HEADING_NUMBERING, depth: 0 }
  const numbered = numberTargets(
    input.sheets.map((sheet) => ({
      path: sheet.path,
      inExport: true,
      // The whole title: a reference to a heading without a number is written with it.
      targets: scanTargets(parseTypst(sheet.text), sheet.text, {}, Infinity),
    })),
    numbering,
  )
  const byLabel = new Map<string, NumberedTarget>()
  const bySheet = new Map<string, Map<number, NumberedTarget>>()
  for (const target of numbered) {
    if (target.label && !byLabel.has(target.label)) byLabel.set(target.label, target)
    let ofSheet = bySheet.get(target.path)
    if (!ofSheet) bySheet.set(target.path, (ofSheet = new Map()))
    ofSheet.set(target.at, target)
  }

  const formulas = new Map<string, { source: string; display: boolean }>()
  const images = new Set<string>()
  const problems: PandocProblem[] = []
  const shared: Shared = {
    language: input.language,
    marks: input.marks,
    comments: input.comments,
    styles: input.styles,
    listing: input.listing,
    numbers: input.numbers,
    captions: input.captions,
    citations: input.citations,
    commentAuthor: input.titelei.authors.find((author) => author.name !== '')?.name ?? '',
    quotes: quoteMarks(input.language, input.quoteStyle),
    blockQuoteMarks: input.blockQuoteMarks,
    supplements: supplementsFor(input.language),
    target: (label) => byLabel.get(label),
    work: input.works ? (key) => input.works!.get(key) : null,
    formula: (source, display) => {
      const key = formulaKey(source, display)
      formulas.set(key, { source, display })
      return resolved.formulas?.get(key) ?? null
    },
    image: (path) => {
      images.add(path)
      return resolved.images ? (resolved.images.get(path) ?? null) : path
    },
    numberHeadings: input.numberHeadings,
    problems,
    nocite: new Set(),
    cited: new Set(),
    counter: { comments: 0 },
  }
  const convert = (path: string, text: string): Block[] =>
    new SheetConverter(shared, text, bySheet.get(path) ?? new Map(), {
      sheet: path,
      source: text,
      base: 0,
    }).blocks()

  // The Titelei's texts come before the text, in the order the templates print them; the abstract
  // is part of the document's metadata, where every format has a place for it.
  const front: Block[] = []
  let abstract: Block[] | null = null
  for (const slot of TITELEI_SLOTS) {
    const part = input.titelei.parts.find((p) => p.slot === slot)
    if (!part || part.text.trim() === '') continue
    const blocks = convert(slotPath(slot), part.text)
    if (slot === 'abstract') abstract = blocks
    else if (slot === 'dedication') front.push(...styledAs(input.styles, 'Dedication', blocks))
    else
      front.push(
        {
          t: 'Header',
          c: [1, attr('', ['unnumbered']), words(PART_TITLES[german ? 'de' : 'en'][slot])],
        },
        ...blocks,
      )
  }
  const body = input.sheets.flatMap((sheet) => convert(sheet.path, sheet.text))

  const back: Block[] = []
  const listed = shared.cited.size > 0 && input.bibliography !== null
  const listTitle = defaultWord('bibliography', 'title_text', input.language) ?? ''
  // biblatex prints the works and their heading itself.
  if (listed && input.citations !== 'biblatex')
    back.push(
      {
        t: 'Header',
        c: [1, attr('', ['unnumbered']), words(listTitle)],
      },
      // Where Pandoc puts the works it formats.
      div(attr('refs'), []),
    )

  const authors = input.titelei.authors.filter((author) => author.name.trim() !== '')
  const meta: Record<string, MetaValue> = {
    title: inlines(words(input.title)),
    lang: { t: 'MetaString', c: input.language },
  }
  // Quarto numbers the headings when the file's head says so, and only then names one by its number.
  if (input.numbers === 'quarto' && input.numberHeadings)
    meta['number-sections'] = { t: 'MetaBool', c: true }
  if (input.titelei.subtitle.trim() !== '')
    meta['subtitle'] = inlines(words(input.titelei.subtitle))
  if (authors.length > 0)
    meta['author'] = { t: 'MetaList', c: authors.map((author) => inlines(words(author.name))) }
  if (input.titelei.date !== '') meta['date'] = inlines(words(dayText(input.titelei.date, german)))
  if (abstract) meta['abstract'] = { t: 'MetaBlocks', c: abstract }
  if (listed) {
    meta['bibliography'] = { t: 'MetaString', c: input.bibliography! }
    if (input.citations === 'citeproc') meta['link-citations'] = { t: 'MetaBool', c: true }
    if (input.citations === 'biblatex') {
      if (listTitle !== '') meta['biblio-title'] = inlines(words(listTitle))
      if (input.biblioStyle) meta['biblio-style'] = { t: 'MetaString', c: input.biblioStyle }
    }
    if (input.csl !== null) meta['csl'] = { t: 'MetaString', c: input.csl }
    if (shared.nocite.size > 0)
      meta['nocite'] = inlines(
        [...shared.nocite].map((key) => ({
          t: 'Cite' as const,
          c: [
            [
              {
                citationId: key,
                citationPrefix: [],
                citationSuffix: [],
                citationMode: { t: 'NormalCitation' as const },
                citationNoteNum: 0,
                citationHash: 0,
              },
            ],
            [{ t: 'Str' as const, c: `@${key}` }],
          ],
        })),
      )
  }

  return {
    document: {
      'pandoc-api-version': PANDOC_API_VERSION,
      meta,
      blocks: [...front, ...body, ...back],
    },
    problems,
    needs: { formulas: [...formulas.values()], images: [...images] },
  }
}
