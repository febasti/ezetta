import type { BibFields, BibName } from './bibtex'
import { latexToText, parseBibFields, parseNameList, withoutTags } from './bibtex'

/**
 * The works of a BibTeX or BibLaTeX file as CSL data (CSL-JSON), which a CSL processor formats
 * citations and the list of works from. Only what a citation style can print is carried over; the
 * mapping follows the one Pandoc and Better BibTeX use.
 */

export interface CslName {
  family?: string
  given?: string
  literal?: string
  /** "van" in "van Beethoven", which stays with the family name. */
  'non-dropping-particle'?: string
  /** A particle that goes with the given name where the family name stands first. */
  'dropping-particle'?: string
  suffix?: string
}

export interface CslDate {
  'date-parts'?: number[][]
  literal?: string
  circa?: boolean
}

/** One work. The fields are CSL's variables, by their names. */
export interface CslItem {
  id: string
  type: string
  [variable: string]: string | number | CslName[] | CslDate | undefined
}

export interface CslLibrary {
  items: CslItem[]
  /** The works that are cited but stay out of the list of works (BibLaTeX's `skipbib`). */
  unlisted: Set<string>
}

const TYPES: Record<string, string> = {
  article: 'article-journal',
  book: 'book',
  mvbook: 'book',
  collection: 'book',
  mvcollection: 'book',
  reference: 'book',
  mvreference: 'book',
  proceedings: 'book',
  mvproceedings: 'book',
  manual: 'book',
  booklet: 'pamphlet',
  inbook: 'chapter',
  incollection: 'chapter',
  bookinbook: 'chapter',
  suppbook: 'chapter',
  inreference: 'entry-encyclopedia',
  inproceedings: 'paper-conference',
  conference: 'paper-conference',
  thesis: 'thesis',
  phdthesis: 'thesis',
  mastersthesis: 'thesis',
  report: 'report',
  techreport: 'report',
  online: 'webpage',
  electronic: 'webpage',
  www: 'webpage',
  unpublished: 'manuscript',
  patent: 'patent',
  periodical: 'periodical',
  dataset: 'dataset',
  software: 'software',
  letter: 'personal_communication',
  review: 'review',
  video: 'motion_picture',
  movie: 'motion_picture',
  audio: 'song',
  music: 'song',
  artwork: 'graphic',
  image: 'graphic',
  legislation: 'legislation',
  jurisdiction: 'legal_case',
  misc: 'document',
}

/** What a chapter or a paper is in. */
const IN_A_BOOK = new Set(['chapter', 'entry-encyclopedia', 'paper-conference'])

/** Babel's and Polyglossia's names of a language, as BCP 47. */
const LANGUAGES: Record<string, string> = {
  german: 'de-DE',
  ngerman: 'de-DE',
  austrian: 'de-AT',
  naustrian: 'de-AT',
  swissgerman: 'de-CH',
  nswissgerman: 'de-CH',
  english: 'en-US',
  american: 'en-US',
  usenglish: 'en-US',
  british: 'en-GB',
  ukenglish: 'en-GB',
  french: 'fr-FR',
  italian: 'it-IT',
  spanish: 'es-ES',
  dutch: 'nl-NL',
  latin: 'la',
  greek: 'el-GR',
  polish: 'pl-PL',
  portuguese: 'pt-PT',
  russian: 'ru-RU',
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
}

const THESIS: Record<string, { de: string; en: string }> = {
  phdthesis: { de: 'Dissertation', en: 'PhD thesis' },
  mastersthesis: { de: 'Masterarbeit', en: 'Master’s thesis' },
}

const nameOf = (name: BibName): CslName =>
  name.literal
    ? { literal: name.family }
    : name.given === ''
      ? { family: name.family }
      : { family: name.family, given: name.given }

function names(value: string | undefined): CslName[] | undefined {
  const { names: list, etAl } = parseNameList(value)
  if (list.length === 0) return undefined
  const out = list.map(nameOf)
  // The processor reads a last name "others" as "et al.".
  if (etAl) out.push({ literal: 'others' })
  return out
}

/** One day as BibLaTeX writes it (`2020`, `2020-03`, `2020-03-15`), as its parts. */
function dayParts(text: string): number[] | null {
  const match = /^(-?\d{1,4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(text.trim())
  if (!match) return null
  const parts = [Number(match[1])]
  if (match[2]) {
    const month = Number(match[2])
    if (month < 1 || month > 12) return parts
    parts.push(month)
    if (match[3]) {
      const day = Number(match[3])
      if (day >= 1 && day <= 31) parts.push(day)
    }
  }
  return parts
}

/** A date field: a day, a range of two (`2019/2020`), "circa 1900", or words that are kept as they are. */
function dateOf(value: string | undefined, month?: string): CslDate | undefined {
  if (!value) return undefined
  const text = latexToText(value)
  if (text === '') return undefined
  const [from, to] = text.split('/')
  const start = dayParts(from ?? '')
  if (start) {
    if (start.length === 1 && month) {
      const number = /^\d{1,2}$/.test(month.trim())
        ? Number(month)
        : MONTHS[month.trim().slice(0, 3).toLowerCase()]
      if (number && number >= 1 && number <= 12) start.push(number)
    }
    const end = to ? dayParts(to) : null
    return { 'date-parts': end ? [start, end] : [start] }
  }
  const year = /\d{4}/.exec(text)?.[0]
  if (year && /^(?:c(?:irc)?a?\.?|um|ungefähr|about)\s*\d{4}$/i.test(text))
    return { 'date-parts': [[Number(year)]], circa: true }
  return year && text.length <= 6 ? { 'date-parts': [[Number(year)]] } : { literal: text }
}

/** A title with its subtitle: "Title: Subtitle", or with a space after a title that ends a sentence. */
function titled(title: string | undefined, subtitle: string | undefined): string | undefined {
  // A title keeps its looks (what is italic in it) and the words whose case is protected.
  const main = title ? latexToText(title, true) : ''
  const sub = subtitle ? latexToText(subtitle, true) : ''
  if (main === '') return sub === '' ? undefined : sub
  if (sub === '') return main
  return /[?!.:]$/.test(withoutTags(main)) ? `${main} ${sub}` : `${main}: ${sub}`
}

/** What a child takes from the entry it names with `crossref`, by the child's field names. */
const INHERITED: [parent: string, child: string][] = [
  ['title', 'booktitle'],
  ['subtitle', 'booksubtitle'],
  ['shorttitle', 'shortbooktitle'],
]

function withParent(entry: BibFields, byKey: Map<string, BibFields>): Map<string, string> {
  const parentKey = entry.fields.get('crossref')?.trim() ?? entry.fields.get('xdata')?.trim()
  const parent = parentKey ? byKey.get(parentKey) : undefined
  if (!parent || parent === entry) return entry.fields
  const fields = new Map(entry.fields)
  const inBook = IN_A_BOOK.has(TYPES[entry.type] ?? '')
  for (const [name, value] of parent.fields) {
    const renamed = INHERITED.find(([from]) => from === name)
    if (renamed && entry.fields.has('crossref')) {
      if (inBook && !fields.has(renamed[1])) fields.set(renamed[1], value)
      continue
    }
    if (name === 'author' && inBook && entry.fields.has('crossref')) continue
    if (!fields.has(name)) fields.set(name, value)
  }
  return fields
}

function itemOf(
  entry: BibFields,
  fields: Map<string, string>,
  language: string,
  classic: boolean,
): CslItem {
  const text = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = fields.get(key)
      if (value) {
        const clean = latexToText(value)
        if (clean !== '') return clean
      }
    }
    return undefined
  }
  const raw = (key: string): string | undefined => fields.get(key)?.trim() || undefined
  const subtype = text('entrysubtype')?.toLowerCase()
  let type = TYPES[entry.type] ?? 'document'
  if (subtype === 'classical' && classic) type = 'classic'
  else if (type === 'article-journal' && subtype === 'magazine') type = 'article-magazine'
  else if (type === 'article-journal' && subtype === 'newspaper') type = 'article-newspaper'

  const item: CslItem = { id: entry.key, type }
  const set = (variable: string, value: CslItem[string]): void => {
    if (value !== undefined && value !== '') item[variable] = value
  }
  set('author', names(fields.get('author')))
  set('editor', names(fields.get('editor')))
  set('translator', names(fields.get('translator')))
  set('container-author', names(fields.get('bookauthor')))
  set('title', titled(fields.get('title'), fields.get('subtitle')))
  set(
    'title-short',
    fields.get('shorttitle') ? latexToText(fields.get('shorttitle')!, true) : undefined,
  )
  if (type.startsWith('article') || type === 'review') {
    set('container-title', text('journaltitle', 'journal'))
    set('container-title-short', text('shortjournal'))
    set('issue', text('number', 'issue'))
  } else if (IN_A_BOOK.has(type)) {
    set('container-title', titled(fields.get('booktitle'), fields.get('booksubtitle')))
    set('collection-number', text('number'))
  } else if (type === 'report' || type === 'patent') {
    set('number', text('number'))
  } else {
    set('collection-number', text('number'))
  }
  if (!type.startsWith('article')) set('collection-title', text('series'))
  set('volume', text('volume'))
  set('number-of-volumes', text('volumes'))
  set('page', text('pages')?.replace(/\s*[–—]\s*|\s*--?\s*/g, '-'))
  set('number-of-pages', text('pagetotal'))
  set('chapter-number', text('chapter'))
  // Who brought it out: the publisher, the university of a thesis, the institution of a report;
  // failing that the organization behind it.
  set(
    'publisher',
    text('publisher') ??
      (type === 'thesis' || type === 'report' || type === 'paper-conference'
        ? text('institution', 'school', 'organization')
        : text('organization')),
  )
  set('publisher-place', text('location', 'address'))
  set('edition', text('edition'))
  const thesis = THESIS[entry.type] ?? THESIS[(text('type') ?? '').toLowerCase()]
  set('genre', thesis ? (language.startsWith('de') ? thesis.de : thesis.en) : text('type'))
  set('event-title', text('eventtitle'))
  set('event-place', text('venue'))
  set('note', text('note'))
  // The short form a work is cited by ("Hdt.", "KrV"): a citation of it is a passage.
  set('citation-label', text('shorthand'))
  set('DOI', raw('doi'))
  set('URL', raw('url'))
  set('ISBN', text('isbn'))
  set('ISSN', text('issn'))
  set('issued', dateOf(fields.get('date') ?? fields.get('year'), fields.get('month')))
  set('accessed', dateOf(fields.get('urldate')))
  set('original-date', dateOf(fields.get('origdate')))
  set('event-date', dateOf(fields.get('eventdate')))
  const lang = text('langid', 'language')?.toLowerCase()
  if (lang)
    set('language', LANGUAGES[lang] ?? (/^[a-z]{2}(-[a-z]{2})?$/i.test(lang) ? lang : undefined))
  return item
}

/** True for an entry that says it stays out of the list of works: `options = {skipbib}`. */
const skipped = (fields: Map<string, string>): boolean =>
  /(?:^|,)\s*skipbib\s*(?:=\s*true\s*)?(?:,|$)/i.test(fields.get('options') ?? '')

/**
 * The works with these keys (and no others) as CSL data; all the file's works without keys. `language` is the document's, for the
 * words the file leaves to it (the kind of a thesis).
 * A classical work (`entrysubtype = classical`) is CSL's `classic` unless `classic` is false: a
 * citation style without rules for that kind prints less of it than of the book it is.
 */
export function cslLibrary(
  text: string,
  keys: ReadonlySet<string> | null,
  language: string,
  options: { classic?: boolean } = {},
): CslLibrary {
  const entries = parseBibFields(text)
  const byKey = new Map(entries.map((entry) => [entry.key, entry]))
  const items: CslItem[] = []
  const unlisted = new Set<string>()
  for (const entry of entries) {
    if (keys && !keys.has(entry.key)) continue
    const fields = withParent(entry, byKey)
    items.push(itemOf(entry, fields, language, options.classic ?? true))
    if (skipped(fields)) unlisted.add(entry.key)
  }
  return { items, unlisted }
}
