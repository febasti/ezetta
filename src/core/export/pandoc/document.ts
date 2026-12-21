import type { BibEntry } from '../../bib/bibtex'
import type { DocumentCitations } from '../../cite/marks'
import { TITELEI_SLOTS, slotPath } from '../../project/paths'
import { parseTypst } from '../../typst/parser'
import { quoteMarks } from '../../typst/quoteStyle'
import type { QuoteStyle } from '../../typst/quoteStyle'
import { numberTargets, scanTargets, supplementsFor } from '../../typst/targets'
import type { NumberedTarget } from '../../typst/targets'
import type { TiteleiInput } from '../build'
import { SHORT_FORMS_OPTION } from '../../cite/marks'
import { defaultWord } from '../elements'
import { DEFAULT_HEADING_NUMBERING } from '../numbering'
import type { ExportSelection } from '../selection'
import { PANDOC_API_VERSION, attr, div, styledAs, words } from './ast'
import type { Block, Inline, MetaValue, PandocDocument, Styles } from './ast'
import { noteNumbers, numberNotes, shortFormsBlock, worksBlock } from './cited'
import { SheetConverter } from './convert'
import type { FormulaResult, PandocProblem, Shared } from './convert'
import { NOTE_BIBLIO_STYLE } from './program'
import { countNotes, latexCounters } from './skipped'

/**
 * The project as one document in Pandoc's format: the title page fields as its metadata, the
 * Titelei's texts, the sheets in export order, and the list of works. Pandoc writes the file from
 * it; nothing of a template is in it.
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
  citations: 'formatted' | 'keys' | 'biblatex'
  /**
   * The citations and the list of works as the app formatted them with the project's citation
   * style (`core/cite/`), for an output that has them as text (`formatted`).
   */
  cited?: DocumentCitations | null
  /**
   * How the output numbers its footnotes: through the document, or anew in each chapter. A
   * citation that names a footnote ("wie Anm. 3") says the number the reader sees.
   */
  footnotes?: 'document' | 'chapter'
  /** The works of the bibliography by key; null when there is none to look in. */
  works: ReadonlyMap<string, BibEntry> | null
  /** The bibliography file the output names beside it (citations as keys or commands), or null. */
  bibliography: string | null
  /** The citation style file (CSL) the output names beside it, or null for none. */
  csl: string | null
  /** The style biblatex cites and lists in (`biblatexStyle`), or null for its own. */
  biblioStyle?: string | null
  blockQuoteMarks: boolean
  quoteStyle: QuoteStyle
  /** Headings carry their number ("2.1 Methode"), and a reference names it. */
  numberHeadings: boolean
  /**
   * Only these sheets are written, with the numbers the whole document (`sheets`, still all of it)
   * gives them; without `titelei` neither its texts nor the title.
   */
  selection?: ExportSelection | undefined
  /** The output has a title of its own even where it prints none (an e-book). */
  titled?: boolean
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
  const chosen = input.selection ? new Set(input.selection.sheets) : null
  /** The title page's fields and the Titelei's texts are written. */
  const withTitelei = input.selection?.titelei ?? true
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
    formatted: input.citations === 'formatted' ? (input.cited ?? null) : null,
    notes: noteNumbers(),
    commentAuthor: input.titelei.authors.find((author) => author.name !== '')?.name ?? '',
    quotes: quoteMarks(input.language, input.quoteStyle),
    blockQuoteMarks: input.blockQuoteMarks,
    supplements: supplementsFor(input.language),
    target: (label) => byLabel.get(label),
    away: (target) => chosen !== null && !chosen.has(target.path),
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
  const convert = (path: string, text: string, into: Shared = shared): Block[] =>
    new SheetConverter(into, text, bySheet.get(path) ?? new Map(), {
      sheet: path,
      source: text,
      base: 0,
    }).blocks()

  // The Titelei's texts come before the text, in the order the templates print them; the abstract
  // is part of the document's metadata, where every format has a place for it.
  const front: Block[] = []
  let abstract: Block[] | null = null
  for (const slot of withTitelei ? TITELEI_SLOTS : []) {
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
  const body: Block[] = []
  // LaTeX counts for itself: it is told what the sheets left out would have counted.
  const counters =
    chosen !== null && input.numbers === 'latex' ? latexCounters(input.numberHeadings) : null
  for (const sheet of input.sheets) {
    const targets = counters ? [...(bySheet.get(sheet.path)?.values() ?? [])] : []
    if (!chosen || chosen.has(sheet.path)) {
      body.push(
        ...(counters?.printed({ targets, notes: 0 }) ?? []),
        ...convert(sheet.path, sheet.text),
      )
      continue
    }
    if (!counters) continue
    // Its footnotes are those it would have had; nothing else of it is kept.
    const aside: Shared = {
      ...shared,
      problems: [],
      nocite: new Set(),
      cited: new Set(),
      notes: noteNumbers(),
      counter: { comments: 0 },
      formula: () => ({ tex: '' }),
      image: (path) => path,
    }
    counters.leftOut({
      targets,
      notes: countNotes(
        convert(sheet.path, sheet.text, aside),
        input.citations === 'biblatex' && input.biblioStyle === NOTE_BIBLIO_STYLE,
      ),
    })
  }

  const back: Block[] = []
  const works = shared.formatted?.formatted.works ?? null
  // Citations that stay keys or commands need the works at hand, in the file beside the output.
  const listed =
    input.citations !== 'formatted' && shared.cited.size > 0 && input.bibliography !== null
  const listTitle = defaultWord('bibliography', 'title_text', input.language) ?? ''
  const listHead: Block = { t: 'Header', c: [1, attr('', ['unnumbered']), words(listTitle)] }
  // The list of short forms stands before the list of works, as in the PDF.
  const shortForms = shared.formatted?.formatted.shortForms
  if (shortForms)
    back.push(
      {
        t: 'Header',
        c: [
          1,
          attr('', ['unnumbered']),
          words(defaultWord(SHORT_FORMS_OPTION, 'list_title', input.language) ?? ''),
        ],
      },
      shortFormsBlock(shortForms, shared.notes),
    )
  // The works as the app formatted them, each with the name its citations lead to; in parts, the
  // sources apart from the literature, each under a heading of the next level.
  const sections = shared.formatted?.formatted.sections
  if (works && sections) {
    const word = (prop: string): Inline[] =>
      words(defaultWord('bibliography', prop, input.language) ?? '')
    back.push({ t: 'Header', c: [1, attr('', ['unnumbered']), word('whole_title')] })
    for (const section of sections)
      back.push(
        { t: 'Header', c: [2, attr('', ['unnumbered']), word(`${section.list}_title`)] },
        worksBlock(works, shared.notes, section),
      )
  } else if (works) back.push(listHead, worksBlock(works, shared.notes))
  // Where the program that formats the keys puts the works; biblatex prints them and their
  // heading itself.
  else if (listed && input.citations === 'keys') back.push(listHead, div(attr('refs'), []))
  // A citation that names a footnote says its number in the output.
  numberNotes(
    [...(abstract ?? []), ...front, ...body, ...back],
    shared.notes,
    input.footnotes === 'chapter' ? 'chapter' : 'never',
  )

  const authors = input.titelei.authors.filter((author) => author.name.trim() !== '')
  const meta: Record<string, MetaValue> = { lang: { t: 'MetaString', c: input.language } }
  if (withTitelei || input.titled) meta['title'] = inlines(words(input.title))
  // The name of the page in the browser, which stands in no text.
  else meta['pagetitle'] = { t: 'MetaString', c: input.title }
  // Quarto numbers the headings when the file's head says so, and only then names one by its number.
  if (input.numbers === 'quarto' && input.numberHeadings)
    meta['number-sections'] = { t: 'MetaBool', c: true }
  if (withTitelei && input.titelei.subtitle.trim() !== '')
    meta['subtitle'] = inlines(words(input.titelei.subtitle))
  if (withTitelei && authors.length > 0)
    meta['author'] = { t: 'MetaList', c: authors.map((author) => inlines(words(author.name))) }
  if (withTitelei && input.titelei.date !== '')
    meta['date'] = inlines(words(dayText(input.titelei.date, german)))
  if (abstract) meta['abstract'] = { t: 'MetaBlocks', c: abstract }
  if (listed) {
    meta['bibliography'] = { t: 'MetaString', c: input.bibliography! }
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
