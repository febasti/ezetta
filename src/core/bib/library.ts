import type { BibDetails, BibEntry, BibLibrary, BibName, BibProblem } from './bibtex'
import { bibProblems, withoutTags } from './bibtex'
import type { CslDate, CslItem, CslName } from './csl'
import { cslLibrary } from './csl'
import { parseCslJson } from './cslJson'
import { namesEdition, shortFormOf } from './shortForm'
import type { BibSource } from './sources'

/**
 * The works of a literature file are CSL data, whatever the file is: a file of CSL data is read as
 * it is, a BibTeX file is made into it. Everything the app does with a work starts from there: a
 * citation style formats it, and the editor shows it (`BibEntry`: the chips, the search, the list
 * of works cited).
 */

export interface Works {
  /** The works that can be cited, each key once. */
  items: CslItem[]
  /** Those that stay out of the list of works (BibLaTeX's `skipbib`). */
  unlisted: Set<string>
  /** What of the file is no work that can be cited. */
  problems: BibProblem[]
}

/** One literature file. `language` is the document's, for the words a BibTeX file leaves to it. */
export function readWorks(source: BibSource, language: string): Works {
  if (source.format === 'csl-json') return { ...parseCslJson(source.text), unlisted: new Set() }
  return { ...cslLibrary(source.text, null, language), problems: bibProblems(source.text) }
}

const text = (value: unknown): string | undefined => {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const clean = withoutTags(String(value)).replace(/\s+/g, ' ').trim()
  return clean === '' ? undefined : clean
}

function people(value: unknown): { names: BibName[]; etAl: boolean } {
  const names: BibName[] = []
  let etAl = false
  for (const raw of Array.isArray(value) ? (value as unknown[]) : []) {
    if (raw === null || typeof raw !== 'object') continue
    const name = raw as CslName & Record<string, unknown>
    const literal = text(name.literal)
    if (literal !== undefined) {
      // "and others" at the end of a list.
      if (literal.toLowerCase() === 'others') etAl = true
      else names.push({ family: literal, given: '', literal: true })
      continue
    }
    const family = [text(name['non-dropping-particle']), text(name.family)]
      .filter((part) => part !== undefined)
      .join(' ')
    const given = [text(name.given), text(name['dropping-particle'])]
      .filter((part) => part !== undefined)
      .join(' ')
    if (family !== '') names.push({ family, given, literal: false })
    else if (given !== '') names.push({ family: given, given: '', literal: false })
  }
  return { names, etAl }
}

/** The year a work appeared: the number, or the words the file has for it. */
function yearOf(issued: unknown): string | null {
  const fromWords = (words: string | undefined): string | null =>
    words === undefined ? null : (/\d{4}/.exec(words)?.[0] ?? words)
  if (typeof issued === 'string' || typeof issued === 'number') return fromWords(text(issued))
  if (issued === null || typeof issued !== 'object') return null
  const date = issued as CslDate & { raw?: unknown }
  const year: unknown = date['date-parts']?.[0]?.[0]
  if (typeof year === 'number' || (typeof year === 'string' && year !== '')) return String(year)
  return fromWords(text(date.literal) ?? text(date.raw))
}

/** The kinds of work a full reference tells apart, by CSL's type. */
const KINDS: Record<string, string> = {
  'article-journal': 'article',
  'article-magazine': 'article',
  'article-newspaper': 'article',
  article: 'article',
  review: 'article',
  'review-book': 'article',
  chapter: 'incollection',
  'entry-encyclopedia': 'incollection',
  'entry-dictionary': 'incollection',
  entry: 'incollection',
  'paper-conference': 'inproceedings',
  report: 'report',
}
const IN_A_BOOK = new Set(['incollection', 'inproceedings'])

function kindOf(item: CslItem): string {
  if (item.type !== 'thesis') return KINDS[item.type] ?? item.type
  const genre = text(item['genre'])?.toLowerCase() ?? ''
  if (/master|magister|diplom/.test(genre)) return 'mastersthesis'
  return /diss|ph\.? ?d|doct|dokt/.test(genre) ? 'phdthesis' : 'thesis'
}

/** What the editor shows of a work, and finds it by. */
export function entryOf(item: CslItem): BibEntry {
  const type = kindOf(item)
  const authors = people(item['author'])
  const editors = people(item['editor'])
  const container = text(item['container-title'])
  const publisher = text(item['publisher'])
  // The university of a thesis and the institution of a report bring the work out.
  const fromSchool = item.type === 'thesis' || item.type === 'report'
  const all: BibDetails = {
    journal: IN_A_BOOK.has(type) ? undefined : container,
    booktitle: IN_A_BOOK.has(type) ? container : undefined,
    publisher: fromSchool ? undefined : publisher,
    place: text(item['publisher-place']),
    volume: text(item['volume']),
    number: text(item['issue']) ?? text(item['number']) ?? text(item['collection-number']),
    pages: text(item['page'])?.replace(/(\d)-(?=\d)/g, '$1–'),
    edition: text(item['edition']),
    school: fromSchool ? publisher : undefined,
    doi: text(item['DOI']),
    url: text(item['URL']),
  }
  const present = Object.entries(all).filter(([, value]) => value !== undefined)
  const shortForm = shortFormOf(item)
  return {
    key: item.id,
    type,
    authors: authors.names,
    editors: editors.names,
    etAl: authors.names.length > 0 ? authors.etAl : editors.etAl,
    year: yearOf(item['issued']),
    title: text(item['title']) ?? null,
    container: container ?? publisher ?? null,
    ...(present.length > 0 ? { details: Object.fromEntries(present) as BibDetails } : {}),
    ...(shortForm !== null ? { shortForm } : {}),
    ...(shortForm !== null && !namesEdition(item) ? { noEdition: true as const } : {}),
  }
}

/** A literature file as the editor shows it; a text alone is BibTeX. */
export function readLibrary(source: BibSource | string, language = 'en'): BibLibrary {
  const works = readWorks(
    typeof source === 'string' ? { text: source, format: 'bibtex' } : source,
    language,
  )
  return { entries: works.items.map(entryOf), problems: works.problems }
}
