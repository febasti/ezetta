import type { BibProblem } from './bibtex'
import type { CslDate, CslItem, CslName } from './csl'
import { PLACE_MARK, shortFormOf } from './shortForm'

/**
 * A literature file as CSL data (CSL-JSON): a list of works with CSL's variables, as Zotero writes
 * it ("CSL JSON", or "Better CSL JSON" with the citation keys as ids). A citation style formats
 * from these works as they are. Where a BibTeX file is still needed (the editor's reader, a
 * template that cites for itself, Pandoc), the works are written as one (`cslJsonToBib`).
 *
 * The reader never throws: a file that is no list of works holds nothing and says so, and a work
 * that cannot be cited is left out and said.
 */

export const isCslJsonPath = (path: string): boolean => /\.json$/i.test(path)

export interface CslJsonFile {
  /** The works that can be cited, each key once, with the key as its `id`. */
  items: CslItem[]
  problems: BibProblem[]
}

/** A key a citation can be written with: `@key`. */
const KEY = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_:.-]*[\p{L}\p{N}_-])?$/u

/** The lines the works of the list start in: each `{` that opens an element of the outer list. */
function elementLines(text: string): number[] {
  const lines: number[] = []
  let line = 1
  let depth = 0
  let inString = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (ch === '\n') line += 1
    if (inString) {
      if (ch === '\\') i += 1
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '[' || ch === '{') {
      if (ch === '{' && depth === 1) lines.push(line)
      depth += 1
    } else if (ch === ']' || ch === '}') depth -= 1
  }
  return lines
}

export function parseCslJson(text: string): CslJsonFile {
  // A file with nothing in it has no works, and nothing is wrong with it.
  if (text.replace(/^\uFEFF/, '').trim() === '') return { items: [], problems: [] }
  let data: unknown
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { items: [], problems: [{ kind: 'unreadable', line: 1 }] }
  }
  if (!Array.isArray(data)) return { items: [], problems: [{ kind: 'unreadable', line: 1 }] }
  const lines = elementLines(text)
  const items: CslItem[] = []
  const problems: BibProblem[] = []
  const seen = new Set<string>()
  let objects = 0
  for (const element of data as unknown[]) {
    if (element === null || typeof element !== 'object' || Array.isArray(element)) continue
    const line = lines[objects] ?? 1
    objects += 1
    const work = element as Record<string, unknown>
    // Zotero's citation key, where the file has one; else the id, which Better CSL JSON makes the key.
    const named = work['citation-key']
    const id = typeof named === 'string' && named.trim() !== '' ? named : work['id']
    const key = typeof id === 'string' || typeof id === 'number' ? String(id).trim() : ''
    if (key === '') {
      problems.push({ kind: 'no_key', line })
      continue
    }
    if (!KEY.test(key)) {
      problems.push({ kind: 'bad_key', line, key })
      continue
    }
    if (seen.has(key)) {
      problems.push({ kind: 'duplicate', line, key })
      continue
    }
    seen.add(key)
    // A number where words can stand (`"volume": 12`, which the format allows) is its digits: the
    // processor takes text only, and one such field would stop the formatting of every citation.
    const fields = Object.entries(work).map(([name, value]): [string, unknown] => [
      name,
      typeof value === 'number' && Number.isFinite(value) ? String(value) : value,
    ])
    items.push({
      ...(Object.fromEntries(fields) as CslItem),
      id: key,
      type: typeof work['type'] === 'string' && work['type'] !== '' ? work['type'] : 'document',
    })
  }
  return { items, problems }
}

// --- as BibTeX -------------------------------------------------------------------------------

const TYPES: Record<string, string> = {
  'article-journal': 'article',
  'article-magazine': 'article',
  'article-newspaper': 'article',
  article: 'article',
  book: 'book',
  classic: 'book',
  chapter: 'incollection',
  'entry-encyclopedia': 'inreference',
  'entry-dictionary': 'inreference',
  entry: 'inreference',
  'paper-conference': 'inproceedings',
  thesis: 'thesis',
  report: 'report',
  webpage: 'online',
  post: 'online',
  'post-weblog': 'online',
  manuscript: 'unpublished',
  patent: 'patent',
  periodical: 'periodical',
  dataset: 'dataset',
  software: 'software',
  personal_communication: 'letter',
  review: 'review',
  'review-book': 'review',
  motion_picture: 'video',
  broadcast: 'video',
  song: 'audio',
  graphic: 'artwork',
  legislation: 'legislation',
  bill: 'legislation',
  legal_case: 'jurisdiction',
  pamphlet: 'booklet',
}
const SUBTYPES: Record<string, string> = {
  'article-magazine': 'magazine',
  'article-newspaper': 'newspaper',
  classic: 'classical',
}
const IN_A_BOOK = new Set(['incollection', 'inreference', 'inproceedings'])

const ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '%': '\\%',
  '&': '\\&',
  '#': '\\#',
  $: '\\$',
  _: '\\_',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
}
const escaped = (text: string): string => text.replace(/[\\{}%&#$_~^]/g, (ch) => ESCAPES[ch]!)

/** The tags CSL data has for a look, and what LaTeX writes for it. */
const OPENING: [tag: RegExp, command: string][] = [
  [/^<i>$/, '\\emph{'],
  [/^<b>$/, '\\textbf{'],
  [/^<sc>$/, '\\textsc{'],
  [/^<sup>$/, '\\textsuperscript{'],
  [/^<sub>$/, '\\textsubscript{'],
  [/^<span class="nocase">$/, '{'],
  [/^<span style="font-variant: ?small-caps;?">$/, '\\textsc{'],
]
const TAG = /(<\/?(?:i|b|sc|sup|sub)>|<span [^<>]*>|<\/span>)/

/** A value of CSL data as LaTeX: its characters escaped, its looks as commands. */
function tex(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  let open = 0
  let out = ''
  for (const part of String(value).split(TAG)) {
    if (!TAG.test(part)) out += escaped(part)
    else if (part.startsWith('</')) {
      if (open > 0) {
        out += '}'
        open -= 1
      }
    } else {
      const command = OPENING.find(([tag]) => tag.test(part))?.[1]
      // A tag that is none of CSL's is text.
      if (command === undefined) out += escaped(part)
      else {
        out += command
        open += 1
      }
    }
  }
  return (out + '}'.repeat(open)).replace(/\s+/g, ' ').trim()
}

function nameOf(name: CslName & Record<string, unknown>): string {
  if (typeof name.literal === 'string' && name.literal !== '') return `{${tex(name.literal)}}`
  const particle = tex(name['non-dropping-particle'])
  const family = [particle, tex(name.family)].filter((part) => part !== '').join(' ')
  const given = [tex(name.given), tex(name['dropping-particle'])]
    .filter((part) => part !== '')
    .join(' ')
  const suffix = tex(name['suffix'])
  if (family === '') return given === '' ? '' : `{${given}}`
  // A family name with "and" in it is one name.
  const last = / and /i.test(family) ? `{${family}}` : family
  return [last, suffix, given].filter((part) => part !== '').join(', ')
}

function names(value: unknown): string {
  if (!Array.isArray(value)) return ''
  return (value as (CslName & Record<string, unknown>)[])
    .filter((name) => name !== null && typeof name === 'object')
    .map(nameOf)
    .filter((name) => name !== '')
    .join(' and ')
}

const padded = (parts: unknown): string | null => {
  if (!Array.isArray(parts) || parts.length === 0) return null
  const [year, month, day] = (parts as unknown[]).map(Number)
  if (year === undefined || !Number.isInteger(year)) return null
  const y = `${year < 0 ? '-' : ''}${String(Math.abs(year)).padStart(4, '0')}`
  if (!month || month < 1 || month > 12) return y
  const m = String(month).padStart(2, '0')
  return day && day >= 1 && day <= 31 ? `${y}-${m}-${String(day).padStart(2, '0')}` : `${y}-${m}`
}

/** A date of CSL data as BibLaTeX writes one, or the words it is given in. */
function dateOf(value: unknown): { date?: string; year?: string } {
  if (typeof value === 'string' || typeof value === 'number')
    return /^-?\d{1,4}(-\d{2}(-\d{2})?)?$/.test(String(value))
      ? { date: String(value) }
      : { year: tex(value) }
  if (value === null || typeof value !== 'object') return {}
  const date = value as CslDate & { raw?: unknown }
  const [from, to] = (date['date-parts'] ?? []).map(padded)
  if (from) return { date: to ? `${from}/${to}` : from }
  const words = date.literal ?? date.raw
  return typeof words === 'string' && words.trim() !== '' ? dateOf(words.trim()) : {}
}

/** The works as a BibLaTeX file: what the editor shows of a work, and what a compiler can cite. */
export function cslJsonToBib(items: readonly CslItem[]): string {
  const out: string[] = []
  for (const item of items) {
    const work = item as Record<string, unknown>
    const type = TYPES[item.type] ?? 'misc'
    const fields: [name: string, value: string][] = []
    const set = (name: string, value: string): void => {
      if (value !== '') fields.push([name, value])
    }
    set('author', names(work['author']))
    set('editor', names(work['editor']))
    set('translator', names(work['translator']))
    set('bookauthor', names(work['container-author']))
    set('title', tex(work['title']))
    set('shorttitle', tex(work['title-short']))
    const container = tex(work['container-title'])
    if (IN_A_BOOK.has(type)) set('booktitle', container)
    else set('journaltitle', container)
    set('series', tex(work['collection-title']))
    set('volume', tex(work['volume']))
    set('number', tex(work['issue']) || tex(work['number']) || tex(work['collection-number']))
    set('volumes', tex(work['number-of-volumes']))
    set('pages', tex(work['page']).replace(/\s*[-–]\s*/g, '--'))
    set('pagetotal', tex(work['number-of-pages']))
    set('chapter', tex(work['chapter-number']))
    set(
      type === 'thesis' || type === 'report' ? 'institution' : 'publisher',
      tex(work['publisher']),
    )
    set('location', tex(work['publisher-place']))
    set('edition', tex(work['edition']))
    set('type', tex(work['genre']))
    set('eventtitle', tex(work['event-title'] ?? work['event']))
    set('venue', tex(work['event-place']))
    set('note', tex(work['note']))
    // BibLaTeX cites a work by its shorthand itself, but knows no mark for the place in one.
    const short = shortFormOf(item)
    if (short !== null && !short.includes(PLACE_MARK)) set('shorthand', tex(short))
    const issued = dateOf(work['issued'])
    set('date', issued.date ?? '')
    set('year', issued.year ?? '')
    set('urldate', dateOf(work['accessed']).date ?? '')
    set('origdate', dateOf(work['original-date']).date ?? '')
    set('eventdate', dateOf(work['event-date']).date ?? '')
    // An address is written as it is: its signs are no LaTeX.
    for (const [name, variable] of [
      ['doi', 'DOI'],
      ['url', 'URL'],
    ] as const) {
      const value = work[variable]
      if (typeof value === 'string' && !/[{}\s]/.test(value.trim())) set(name, value.trim())
    }
    set('isbn', tex(work['ISBN']))
    set('issn', tex(work['ISSN']))
    set('langid', tex(work['language']))
    set('entrysubtype', SUBTYPES[item.type] ?? '')
    out.push(
      `@${type}{${item.id},\n${fields.map(([name, value]) => `  ${name} = {${value}},`).join('\n')}\n}`,
    )
  }
  return out.length === 0 ? '' : `${out.join('\n\n')}\n`
}
