import CSL from 'citeproc'
import type { CitationData, CitationItem } from 'citeproc'
import { withoutTags } from '../bib/bibtex'
import type { CslDate, CslItem, CslName } from '../bib/csl'
import { readSupplement } from './locator'
import { namesEdition, shortFormOf } from '../bib/shortForm'
import { PRINTED_LISTS } from '../bib/lists'
import type { PrintedList, WorkList } from '../bib/lists'
import { passageForm, passagePieces, passageText } from './passage'
import { indexMacros } from './styleMacros'
import { cslWords, plainWords, typstPieces } from './words'

/**
 * Citations and the list of works, formatted by a citation style (CSL) with citeproc-js, as data
 * the template sets: runs of text with what is italic, bold and so on. Nothing here is markup of
 * the compiler's, so no title and no name can be read as one.
 */

/** A piece of text with its look. */
export interface Run {
  t: string
  i?: true
  b?: true
  sc?: true
  u?: true
  sup?: true
  sub?: true
  /** An address the piece leads to. */
  url?: string
  /** The piece is the number of a footnote: the one with this number in the app's own count. */
  ref?: number
  /** Where a piece of an entry stands: the number before it (`left`), or a line of its own. */
  part?: 'left' | 'block' | 'indent'
}

/** One citation as it is asked for: the works that print together, and where they stand. */
export interface CiteRequest {
  /** The works, with their place and the words before them as the sheet has them (Typst's markup). */
  works: { key: string; supplement: string | null; prefix: string }[]
  /** `prose`, `author`, `year`, `full`; anything else is the normal form. */
  form: string | null
  /**
   * The footnote it is in, by the app's own count from 1 through the document: the writer's own
   * note, or the one the style makes of it. 0 in the text with a style that makes none.
   */
  unit: number
  /** It stands in a footnote the writer wrote. */
  inNote: boolean
  /** In such a note, the writer's words run on into it: it begins no sentence. */
  led: boolean
}

export interface FormattedCite {
  /** What stands in the text before it: the author's name of a citation in a sentence. */
  lead: Run[]
  runs: Run[]
  /** The style sets it in a footnote of its own, which the template makes. */
  note: boolean
  unit: number
  /** The first of its works that is in the list of works, which it leads to; else null. */
  work: string | null
}

export interface FormattedWorks {
  entries: { key: string; runs: Run[] }[]
  /** The entries hang: every line after the first is indented. */
  hanging: boolean
  /** The entries begin with a number or a mark in a column of its own. */
  numbered: boolean
}

/** One of the lists the works are printed in apart: its works, in the style's order. */
export interface WorksSection {
  list: PrintedList
  entries: { key: string; runs: Run[] }[]
}

/** One line of the list of short forms: the short form, and the work it stands for. */
export interface ShortFormEntry {
  key: string
  short: string
  runs: Run[]
}

export interface Formatted {
  cites: FormattedCite[]
  works: FormattedWorks | null
  /** The style sets citations in footnotes. */
  notes: boolean
  /**
   * The list of short forms, when it is asked for and a work with one is cited: every such work,
   * by its short form. Absent otherwise.
   */
  shortForms?: ShortFormEntry[]
  /**
   * The list of works in parts, the sources apart from the literature, each made by the style on its
   * own: when a cited work is in a list of sources (`FormatInput.lists`). `works` is then all of
   * them in one, for what needs a work's text. Absent otherwise.
   */
  sections?: WorksSection[]
  /**
   * The works are in lists of their own, but the style numbers its works: a number in the text must
   * lead to a work in one list, in order, so there is one.
   */
  sectionsRefused?: true
}

export interface FormatInput {
  /** The citation style, a CSL file's text. */
  style: string
  /** CSL's language files by their language ("de-DE"); "en-US" must be among them. */
  locales: Readonly<Record<string, string>>
  /** The document's language ("de", "en-GB"). */
  language: string
  items: readonly CslItem[]
  cites: readonly CiteRequest[]
  /** Works that are listed without being cited in the text (`form: none`). */
  uncited?: readonly string[]
  /**
   * Works that are cited but not listed. A style that cites by number or by a label lists them all
   * the same: the number in the text must lead to a work.
   */
  unlisted?: ReadonlySet<string>
  /**
   * The works the list may hold, when not every citation is printed (an export of some sheets): the
   * others count for the numbers, the letters after a year and the first mention, and are not listed.
   */
  listed?: ReadonlySet<string>
  /**
   * The list of short forms is printed. The works in it are then not in the list of works, but
   * where the style numbers its works: a number in the list of works may have no gap.
   */
  shortFormsListed?: boolean
  /**
   * The list each work is printed in, when it is not the literature (`bib/lists.ts`). With a work
   * of the document in one, the list of works is printed in parts.
   */
  lists?: ReadonlyMap<string, WorkList>
}

/** The variable a work says its list in to the processor: no style has one of that name. */
const LIST_FIELD = 'ezetta-list'

// The marks of the output format: private-use characters, which no text has (they are taken out
// of the text before it is formatted).
const OPEN = '\uE000'
const ARG = '\uE001'
const CLOSE = '\uE002'
/** Stands for the writer's words before a citation in a note; taken out again. */
const LED = '\uE003'
const MARKS = /[\uE000-\uE003]/g
/** The marks of the looks, which a text must not have; the mark of the writer's words is kept until the end. */
const LOOK_MARKS = /[\uE000-\uE002]/g
const LED_MARK = /\uE003 ?/g
/** The tags of a look in the words given to the processor (`cslWords`). */
const LOOK_TAGS = /<\/?(?:i|b|sc|sup|sub)>/g
/** What the processor writes for a work the style has nothing to say of. */
const NOTHING = '[NO_PRINTED_FORM]'
/** The app's count of the footnotes is given to the processor from here on, to find it in its text. */
const NOTE_BASE = 8_100_000
/** A number of that size standing for itself, not a part of a longer one (an address, a DOI). */
const NOTE_NUMBER = /(?<!\d)81\d{5}(?!\d)/g

const wrap =
  (code: string) =>
  (_state: unknown, text: string): string =>
    `${OPEN}${code}${ARG}${text}${CLOSE}`

let registered = false
function register(): void {
  if (registered) return
  registered = true
  indexMacros()
  const text = CSL.Output.Formats['text']!
  CSL.Output.Formats['ezetta'] = {
    ...text,
    text_escape: (value: string | undefined): string => (value ?? '').replace(LOOK_MARKS, ''),
    '@font-style/italic': wrap('i'),
    '@font-style/oblique': wrap('i'),
    '@font-style/normal': wrap('I'),
    '@font-variant/small-caps': wrap('c'),
    '@font-variant/normal': wrap('C'),
    '@font-weight/bold': wrap('b'),
    '@font-weight/normal': wrap('B'),
    '@text-decoration/underline': wrap('u'),
    '@text-decoration/none': wrap('U'),
    '@vertical-align/sup': wrap('s'),
    '@vertical-align/sub': wrap('d'),
    '@vertical-align/baseline': wrap('S'),
    '@cite/entry': (_state: unknown, value: string): string => value,
    '@bibliography/entry': (_state: unknown, value: string): string => value,
    '@display/block': wrap('k'),
    '@display/left-margin': wrap('l'),
    '@display/right-inline': (_state: unknown, value: string): string => value,
    '@display/indent': wrap('n'),
    '@URL/true': wrap('w'),
    '@DOI/true': wrap('o'),
  }
}

type Look = Omit<Run, 't'>

const LOOKS: Record<string, (look: Look) => Look> = {
  i: (look) => ({ ...look, i: true }),
  I: ({ i: _, ...look }) => look,
  c: (look) => ({ ...look, sc: true }),
  C: ({ sc: _, ...look }) => look,
  b: (look) => ({ ...look, b: true }),
  B: ({ b: _, ...look }) => look,
  u: (look) => ({ ...look, u: true }),
  U: ({ u: _, ...look }) => look,
  s: ({ sub: _, ...look }) => ({ ...look, sup: true }),
  d: ({ sup: _, ...look }) => ({ ...look, sub: true }),
  S: ({ sup: _, sub: __, ...look }) => look,
  k: (look) => ({ ...look, part: 'block' }),
  l: (look) => ({ ...look, part: 'left' }),
  n: (look) => ({ ...look, part: 'indent' }),
}

const sameLook = (a: Look, b: Look): boolean => JSON.stringify(a) === JSON.stringify(b)

/** The processor's text with its marks, as runs. */
export function runsOf(text: string): Run[] {
  const runs: Run[] = []
  const push = (t: string, look: Look): void => {
    if (t === '') return
    const last = runs.at(-1)
    if (last && sameLook((({ t: _, ...rest }) => rest)(last), look)) last.t += t
    else runs.push({ t, ...look })
  }
  let at = 0
  const read = (look: Look): void => {
    while (at < text.length) {
      const ch = text[at]!
      if (ch === CLOSE) {
        at += 1
        return
      }
      if (ch === OPEN) {
        const code = text[at + 1]!
        at += 3 // the mark, its letter, and the mark after it
        if (code === 'w' || code === 'o') {
          // An address: its text is the address itself, or a DOI.
          const start = runs.length
          const before = at
          read(look)
          const shown = text.slice(before, at - 1).replace(MARKS, '')
          const url = code === 'o' ? `https://doi.org/${shown}` : shown
          for (const run of runs.slice(start)) run.url = url
        } else read(LOOKS[code]?.(look) ?? look)
        continue
      }
      const next = text.slice(at).search(/[\uE000\uE002]/)
      const end = next < 0 ? text.length : at + next
      push(text.slice(at, end), look)
      at = end
    }
  }
  read({})
  return runs
}

/** Runs of one look that follow one another, as one run. */
function joined(runs: readonly Run[]): Run[] {
  const lookOf = ({ t: _, ...look }: Run): Look => look
  const out: Run[] = []
  for (const run of runs) {
    const last = out.at(-1)
    if (last && sameLook(lookOf(last), lookOf(run))) last.t += run.t
    else out.push({ ...run })
  }
  return out
}

/**
 * The number of a footnote in a citation's text becomes a piece of its own, which the template can
 * count again. Only a number that was given to the processor (`handed`) is one: the same digits in
 * a title or an address are the work's own and stay.
 */
function withNoteNumbers(runs: Run[], handed: ReadonlySet<number>): Run[] {
  if (handed.size === 0) return runs
  return runs.flatMap((run) => {
    if (run.url !== undefined) return [run]
    const out: Run[] = []
    let at = 0
    for (const match of run.t.matchAll(NOTE_NUMBER)) {
      if (!handed.has(Number(match[0]))) continue
      const unit = Number(match[0]) - NOTE_BASE
      if (match.index > at) out.push({ ...run, t: run.t.slice(at, match.index) })
      out.push({ ...run, t: String(unit), ref: unit })
      at = match.index + match[0].length
    }
    if (at === 0) return [run]
    if (at < run.t.length) out.push({ ...run, t: run.t.slice(at) })
    return out
  })
}

/** Takes `text` off the end (or the start) of the runs, if they end (or start) with it. */
function without(runs: Run[], text: string, where: 'start' | 'end'): Run[] {
  if (text === '') return runs
  const index = where === 'end' ? runs.length - 1 : 0
  const run = runs[index]
  if (!run || !(where === 'end' ? run.t.endsWith(text) : run.t.startsWith(text))) return runs
  const t = where === 'end' ? run.t.slice(0, -text.length) : run.t.slice(text.length)
  const out = [...runs]
  if (t === '') out.splice(index, 1)
  else out[index] = { ...run, t }
  return out
}

/** The language file's name for a document language: "de" is "de-DE", what is not there is "en-US". */
function localeFor(language: string, locales: Readonly<Record<string, string>>): string {
  const wanted = language.toLowerCase()
  const names = Object.keys(locales)
  return (
    names.find((name) => name.toLowerCase() === wanted) ??
    names.find((name) => name.toLowerCase().startsWith(`${wanted.slice(0, 2)}-`)) ??
    'en-US'
  )
}

/**
 * An attribute of the `<layout>` in the style's `<citation>`: what stands around every citation,
 * and between its works. Null for one the style does not have.
 */
function layoutValue(style: string, name: 'prefix' | 'suffix' | 'delimiter'): string | null {
  const citation = style.indexOf('<citation')
  const layout = /<layout\b[^>]*>/.exec(style.slice(Math.max(citation, 0)))?.[0] ?? ''
  const value = new RegExp(`\\b${name}="([^"]*)"`).exec(layout)?.[1]
  if (value === undefined) return null
  return value
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

const layoutAffix = (style: string, name: 'prefix' | 'suffix'): string =>
  layoutValue(style, name) ?? ''

export const isNoteStyle = (style: string): boolean =>
  /<style\b[^>]*\bclass="note"/.test(style.slice(0, style.indexOf('<info') + 1 || 2000))

/**
 * True for a style that names author and year in the text ("Kant 1998"). Only there does the
 * processor write the forms that stand in a sentence ("Kant (1998)", "Kant") well: with a style
 * that sets footnotes or numbers it doubles the name or prints none, so the app writes the name
 * and the year itself there.
 */
const namesAuthors = (style: string): boolean =>
  /<category\b[^>]*citation-format="(?:author-date|author)"/.test(style)

/** True for a style that names the year too: only there can a year have a letter ("1977a"). */
const namesYears = (style: string): boolean =>
  /<category\b[^>]*citation-format="author-date"/.test(style)

/** True for a style that cites by a number or a label, which the list of works resolves. */
const citesByNumber = (style: string): boolean =>
  /<category\b[^>]*citation-format="(?:numeric|label)"/.test(style)

/**
 * True for a style that has rules of its own for a kind of work (CSL's `type`, as `classic`). A
 * style without them sets such a work by its rules for anything else, which print less of it.
 */
export const knowsType = (style: string, type: string): boolean =>
  new RegExp(`<(?:if|else-if)\\b[^>]*\\btype="[^"]*(?<![\\w-])${type}(?![\\w-])[^"]*"`).test(style)

type Kind = 'normal' | 'prose' | 'author' | 'year' | 'full'

/** How one citation is made: by the processor (in a `mode`, or as it is), or by the app (`own`). */
interface Plan {
  /** The whole citation, written by the app. */
  own?: string
  mode?: 'composite' | 'author-only' | 'suppress-author'
  /** The author's name, which stands in the sentence before the citation. */
  lead?: string
  /** Without what the style puts around a citation (its brackets). */
  bare?: true
  /** The works as the list of works has them, in the text. */
  full?: true
  /**
   * The citation holds passages (`passage.ts`): which of its works are one. The app writes those
   * itself, and the processor the works between them.
   */
  passages?: boolean[]
  /** The citation stands in the sentence author by author (`authorParts`). */
  parts?: AuthorPart[]
  /** What each of the `parts` says: the name, the year, or both. */
  says?: 'prose' | 'author' | 'year'
}

/**
 * The works of one author in a citation whose form names the author or the year ("Habermas (1962,
 * 1981)"), with the writer's words before them.
 */
interface AuthorPart {
  works: CiteRequest['works']
  words: string
  /** What the app writes itself, where the style has nothing to say. */
  own?: string
}

/** A stretch of a citation that holds passages: one passage, or the works between two. */
interface Part {
  from: number
  to: number
  passage: boolean
}

function partsOf(passages: readonly boolean[]): Part[] {
  const parts: Part[] = []
  passages.forEach((passage, at) => {
    const last = parts.at(-1)
    if (!passage && last && !last.passage) last.to = at + 1
    else parts.push({ from: at, to: at + 1, passage })
  })
  return parts
}

/**
 * A citation's works by author, in the order of each author's first work. Words of the writer's
 * before a work begin a new part, which no later work goes back behind.
 */
function authorParts(
  works: CiteRequest['works'],
  items: ReadonlyMap<string, CslItem>,
): AuthorPart[] {
  const parts: AuthorPart[] = []
  let open = new Map<string, AuthorPart>()
  for (const work of works) {
    const item = items.get(work.key)
    const author = JSON.stringify(item?.['author'] ?? item?.['editor'] ?? work.key)
    const words = work.prefix.trim()
    if (words !== '') open = new Map()
    const part = open.get(author)
    if (part) part.works.push(work)
    else {
      const made: AuthorPart = { works: [work], words }
      open.set(author, made)
      parts.push(made)
    }
  }
  return parts
}

const kindOf = (form: string | null): Kind =>
  form === 'prose' || form === 'author' || form === 'year' || form === 'full' ? form : 'normal'

/** A work's authors as a sentence names them: "Kant", "Adorno und Horkheimer", "Smith et al.". */
function authorsOf(item: CslItem | undefined, key: string, german: boolean): string {
  const list = (item?.['author'] ?? item?.['editor']) as CslName[] | undefined
  const names = (list ?? []).map((name) => name.family ?? name.literal ?? '')
  const others = names.includes('others')
  const known = names.filter((name) => name !== '' && name !== 'others')
  if (known.length === 0)
    return withoutTags(String(item?.['title-short'] ?? item?.['title'] ?? key))
  if (known.length === 1) return others ? `${known[0]} et al.` : known[0]!
  if (known.length === 2 && !others) return `${known[0]} ${german ? 'und' : 'and'} ${known[1]}`
  return `${known[0]} et al.`
}

/** The year a work appeared, or the words for none. */
function yearOf(item: CslItem | undefined, german: boolean): string {
  const date = item?.['issued'] as CslDate | undefined
  const year = date?.['date-parts']?.[0]?.[0]
  return year !== undefined ? String(year) : (date?.literal ?? (german ? 'o. J.' : 'n.d.'))
}

/** Several names or years in a row: "A, B und C". */
const listed = (parts: string[], german: boolean): string =>
  parts.length <= 1
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} ${german ? 'und' : 'and'} ${parts.at(-1)}`

/** The same of pieces that have a look; parted by `between` alone where it is given. */
function listedRuns(parts: Run[][], german: boolean, between: string | null): Run[] {
  return parts.flatMap((part, at) => {
    if (at === 0) return part
    const last = at === parts.length - 1
    return [{ t: between ?? (last ? ` ${german ? 'und' : 'and'} ` : ', ') }, ...part]
  })
}

/** True for a work that is cited with a place. */
const placed = (work: { supplement: string | null }): boolean =>
  work.supplement !== null && readSupplement(plainWords(work.supplement)).locator !== null

/** True for a work with words of the writer's before it or behind its place. */
const worded = (work: CiteRequest['works'][number]): boolean =>
  work.prefix.trim() !== '' ||
  (work.supplement !== null && readSupplement(cslWords(work.supplement)).suffix !== '')

/**
 * A work whose entry names no edition, as the list of short forms has it: whose it is, and what it
 * is called. A citation style would print a year that is missing.
 */
function plainWork(item: CslItem | undefined, key: string, german: boolean): Run[] {
  const people = ((item?.['author'] ?? []) as CslName[])
    .map((name) => name.literal ?? [name.given, name.family].filter(Boolean).join(' '))
    .filter((name) => name !== '')
  const title = withoutTags(String(item?.['title'] ?? ''))
  const names = listed(people, german)
  if (names === '') return [title === '' ? { t: key } : { t: title, i: true }]
  return title === '' ? [{ t: names }] : [{ t: `${names}, ` }, { t: title, i: true }]
}

/** The first letter of the runs as a capital: a footnote begins a sentence. */
function capitalized(runs: Run[]): Run[] {
  const first = runs[0]
  if (!first || first.ref !== undefined) return runs
  const t = first.t.replace(/^(\P{L}*)(\p{Ll})/u, (_, lead: string, letter: string) =>
    /\d/.test(lead) ? lead + letter : lead + letter.toUpperCase(),
  )
  return t === first.t ? runs : [{ ...first, t }, ...runs.slice(1)]
}

export function formatCitations(input: FormatInput): Formatted {
  register()
  const notes = isNoteStyle(input.style)
  const items = new Map(input.items.map((item) => [item.id, item]))
  const lang = localeFor(input.language, input.locales)
  // Each work says its list to the processor in a variable no style knows, by which each part of
  // the list of works is chosen (`makeBibliography` with `select`).
  const lists = input.lists && input.lists.size > 0 ? input.lists : null
  const engine = new CSL.Engine(
    {
      retrieveLocale: (name) => input.locales[name] ?? input.locales['en-US'] ?? false,
      retrieveItem: (id) => {
        const item = items.get(id)
        return item && lists ? { ...item, [LIST_FIELD]: lists.get(id) ?? 'literature' } : item
      },
    },
    input.style,
    lang,
    true,
  )
  engine.opt.development_extensions['wrap_url_and_doi'] = true

  const german = input.language.toLowerCase().startsWith('de')
  const authorDate = !notes && namesAuthors(input.style)
  const byNumber = citesByNumber(input.style)
  // The works that are cited by a short form: a citation of one is a passage.
  const shortForms = new Map<string, string>()
  for (const item of input.items) {
    const form = shortFormOf(item)
    if (form !== null) shortForms.set(item.id, form)
  }
  // A passage is made known to the processor all the same, so that the work is in the list and a
  // citation after it is no "ebd." to the one before. Not a work without an edition where the
  // style numbers its works: it is not listed, and would leave a gap in the numbers.
  const known = (key: string): boolean =>
    !shortForms.has(key) || !byNumber || namesEdition(items.get(key))
  // What is asked of the processor for each citation, and what the app writes itself: the
  // author's name and the year alone, where the style has no way to say them in a sentence.
  const plan = input.cites.map((cite): Plan => {
    const passages = cite.works.map((work) => shortForms.has(work.key))
    if (passages.some(Boolean))
      return { passages, ...(passageForm(cite.form, passages).inText ? { bare: true } : {}) }
    const kind = kindOf(cite.form)
    const names = (): string =>
      listed(
        cite.works.map((work) => authorsOf(items.get(work.key), work.key, german)),
        german,
      )
    const yearAndPlace = (work: CiteRequest['works'][number]): string => {
      const year = yearOf(items.get(work.key), german)
      return work.supplement ? `${year}, ${plainWords(work.supplement)}` : year
    }
    // The processor knows these forms for the first work of a citation only, and would write the
    // others as ever ("Habermas (1962; Koselleck, 1979)"); and it says the words around a work
    // twice, before the name and in the brackets. So several works, and a work with words, are
    // written author by author.
    if (
      authorDate &&
      (kind === 'prose' || kind === 'author' || kind === 'year') &&
      (cite.works.length > 1 || cite.works.some(worded))
    ) {
      const years = namesYears(input.style)
      const parts = authorParts(cite.works, items).flatMap((part): AuthorPart[] => {
        if (years || kind === 'author') return [part]
        // A style that names the author alone (MLA) has no year, and nothing to say after the
        // name in a sentence but a place.
        if (kind === 'year')
          return part.works.map((work, at) => ({
            works: [work],
            words: at === 0 ? part.words : '',
            own: yearAndPlace(work),
          }))
        const work = part.works[0]!
        return part.works.some(placed)
          ? [part]
          : [{ ...part, own: authorsOf(items.get(work.key), work.key, german) }]
      })
      return { parts, says: kind }
    }
    // The year alone: the style's own where it names years, with the letter it gives a year that
    // two works of an author share; else the year as the work has it, and the place behind it.
    if (kind === 'year')
      return authorDate && namesYears(input.style)
        ? { mode: 'suppress-author', bare: true }
        : {
            own: listed(cite.works.map(yearAndPlace), german),
          }
    if (kind === 'author') return authorDate ? { mode: 'author-only' } : { own: names() }
    if (kind === 'full') return { full: true }
    // A style that names the author alone (MLA) has nothing to say after the name in a sentence
    // but a place.
    if (kind === 'prose' && authorDate && !namesYears(input.style) && !cite.works.some(placed))
      return { own: names() }
    if (kind === 'prose' && authorDate) return { mode: 'composite' }
    // In a sentence with a style of footnotes or numbers: the name, then the citation as it is. In
    // the writer's own footnote a style of footnotes names the author itself.
    if (kind === 'prose' && !(cite.inNote && notes)) return { lead: names() }
    return {}
  })
  // A citation in the writer's own footnote is in that note; one in the text is, with a style that
  // sets footnotes, in a note the style makes, unless it is only a name or a year.
  const makesNote = (cite: CiteRequest, index: number): boolean =>
    notes &&
    !cite.inNote &&
    plan[index]!.own === undefined &&
    !plan[index]!.full &&
    !(plan[index]!.passages && plan[index]!.bare)
  const uncited = new Set((input.uncited ?? []).filter(known))
  /** A work as the processor is asked for it; `led` for the one the writer's words run on into. */
  const asked = (work: CiteRequest['works'][number], led: boolean): CitationItem => {
    const place = work.supplement === null ? null : readSupplement(cslWords(work.supplement))
    // The writer's words before it stand for themselves; the processor only learns of them.
    const prefix = work.prefix !== '' ? cslWords(work.prefix) : led ? `${LED} ` : ''
    return {
      id: work.key,
      // The processor reads no look in a place: it is text alone there.
      ...(place?.locator
        ? { locator: place.locator.replace(LOOK_TAGS, ''), label: place.label ?? 'page' }
        : {}),
      ...(prefix !== '' ? { prefix } : {}),
      ...(place && place.suffix !== '' ? { suffix: place.suffix } : {}),
    }
  }
  /**
   * The works of one author as the processor is asked for what stands in the brackets: at once where
   * the style names years, which it may draw together ("1962, 1981"), and one by one where nothing
   * but places stands there, which the processor would run into one another ("(12)" for "(1; 2)").
   */
  const inBrackets = (works: CitationItem[]): CitationItem[][] =>
    namesYears(input.style) ? [works] : works.map((work) => [work])
  /** The numbers of footnotes the processor was given, which its text can name again. */
  const handed = new Set<number>()
  const requests: CitationData[] = input.cites.flatMap((cite, index) => {
    const planned = plan[index]!
    if (planned.own !== undefined || planned.full) {
      // The work is not cited by the processor, but it is a work of the document.
      for (const work of cite.works) uncited.add(work.key)
      return []
    }
    const noteIndex = cite.inNote || makesNote(cite, index) ? NOTE_BASE + cite.unit : 0
    if (noteIndex !== 0) handed.add(noteIndex)
    if (planned.parts) {
      const { says } = planned
      // Words before a work keep the writer's order, as in the normal form.
      const order = cite.works.some((work) => work.prefix !== '') ? { unsorted: true } : {}
      // A name alone is no citation of the work: the next one is still the first. The processor
      // has it so only for what stands in no footnote.
      const named = { noteIndex: 0, mode: 'author-only' as const }
      const parts = planned.parts.flatMap((part, at): CitationData[] => {
        if (part.own !== undefined) return []
        // The words before a work are the app's to write, and the processor learns of them; those
        // behind its place stand in the brackets, not behind the name.
        const led = (at === 0 && cite.led) || part.words !== ''
        const works = part.works.map((work, i) => asked({ ...work, prefix: '' }, i === 0 && led))
        const withoutSuffix = ({ suffix: _, ...work }: CitationItem): CitationItem => work
        const name = {
          citationID: `c${index}.${at}.name`,
          citationItems: [withoutSuffix(works[0]!)],
          properties: named,
        }
        const brackets = inBrackets(works).map((items, i) => ({
          citationID: `c${index}.${at}.${i}`,
          // The mode is for the first work; the others are told one by one.
          citationItems: items.map((item, n) =>
            n === 0 ? item : { ...item, 'suppress-author': true },
          ),
          properties: { noteIndex, mode: 'suppress-author' as const, ...order },
        }))
        return [...(says === 'year' ? [] : [name]), ...(says === 'author' ? [] : brackets)]
      })
      if (cite.works.length === 1) return parts
      // And the citation as a whole, whose text is not used: its works in the style's order, which
      // the parts stand in, and the last the processor saw before the next citation.
      const whole = {
        citationID: `c${index}`,
        citationItems: cite.works.map((work, at) => asked(work, at === 0 && cite.led)),
        properties: { ...(says === 'author' ? named : { noteIndex }), ...order },
      }
      return [...parts, whole]
    }
    if (planned.passages)
      // Each passage and each stretch of works between two is a citation of its own in the same
      // place: the processor sees every work in its turn, and what it makes of a passage is not used.
      return partsOf(planned.passages).flatMap((part, at): CitationData[] => {
        const works = cite.works.slice(part.from, part.to)
        if (part.passage && !known(works[0]!.key)) return []
        return [
          {
            citationID: `c${index}.${at}`,
            citationItems: part.passage
              ? [{ id: works[0]!.key }]
              : works.map((work, i) => asked(work, part.from + i === 0 && cite.led)),
            properties: { noteIndex, unsorted: true },
          },
        ]
      })
    return [
      {
        citationID: `c${index}`,
        citationItems: cite.works.map((work, at) => asked(work, at === 0 && cite.led)),
        properties: {
          noteIndex,
          ...(planned.mode ? { mode: planned.mode } : {}),
          // Words before a work say how the works stand to one another ("vgl. …; anders …"): the
          // order is the writer's, where a style would sort the works by name or year.
          ...(cite.works.some((work) => work.prefix !== '') ? { unsorted: true } : {}),
        },
      },
    ]
  })
  const done = engine.rebuildProcessorState(requests, 'ezetta', [...uncited])
  if (uncited.size > 0) engine.updateUncitedItems([...uncited])
  const byId = new Map(done.map(([id, , text]) => [id, text]))
  const [before, after] = [layoutAffix(input.style, 'prefix'), layoutAffix(input.style, 'suffix')]
  // What parts the works of one citation. A style that cites by number parts numbers, with a
  // comma; words are parted by a semicolon there too.
  const between = byNumber ? '; ' : (layoutValue(input.style, 'delimiter') ?? '; ')

  /** A citation that holds passages: each written by the app, the works between by the style. */
  const withPassages = (cite: CiteRequest, index: number, passages: boolean[]): FormattedCite => {
    const made = makesNote(cite, index)
    let runs: Run[] = []
    // A short form begins a footnote as it is written; other words begin it with a capital.
    let asWritten = false
    partsOf(passages).forEach((part, at) => {
      let piece: Run[]
      if (part.passage) {
        const work = cite.works[part.from]!
        const said = work.prefix.trim()
        const words = said === '' ? [] : [...typstPieces(said), { t: ' ' }]
        piece = [...words, ...passagePieces(shortForms.get(work.key)!, work.supplement)]
        if (at === 0 && words.length === 0) asWritten = true
      } else {
        // What the style puts around a whole citation stands around this one once, below.
        const styled = runsOf((byId.get(`c${index}.${at}`) ?? '').replace(LED_MARK, ''))
        piece = without(without(styled, after, 'end'), before, 'start')
      }
      if (piece.length === 0) return
      if (runs.length > 0) runs.push({ t: between })
      runs.push(...piece)
    })
    // In the sentence itself, and in the writer's own note with a style of footnotes, the citation
    // is a part of the writer's words. Elsewhere it has what the style puts around a citation;
    // passages alone get parentheses in the text of a style that has nothing of its own there.
    const inWords = plan[index]!.bare || (cite.inNote && notes)
    if (!inWords && runs.length > 0) {
      const own = made || before !== '' || after !== ''
      const [open, close] = own ? [before, after] : passages.every(Boolean) ? ['(', ')'] : ['', '']
      // "Hdt." at the end of a footnote takes no second full stop.
      const doubled = close.startsWith('.') && (runs.at(-1)?.t ?? '').endsWith('.')
      runs = [
        ...(open !== '' ? [{ t: open }] : []),
        ...runs,
        ...(close.slice(doubled ? 1 : 0) !== '' ? [{ t: close.slice(doubled ? 1 : 0) }] : []),
      ]
    }
    if (made && !asWritten) runs = capitalized(runs)
    return {
      lead: [],
      runs: withNoteNumbers(joined(runs), handed),
      note: made,
      unit: cite.unit,
      work: null,
    }
  }

  /** A citation that stands in the sentence author by author: "Habermas (1962) und Koselleck (1979)". */
  const withAuthors = (cite: CiteRequest, index: number, parts: AuthorPart[]): FormattedCite => {
    const { says } = plan[index]!
    const written = (id: string): Run[] => runsOf((byId.get(id) ?? '').replace(LED_MARK, ''))
    // The order is the style's, as it has the works in brackets.
    const sorted = engine.registry.citationreg.citationById[`c${index}`]?.sortedItems ?? []
    const place = (part: AuthorPart): number =>
      sorted.findIndex(([, item]) => part.works.some((work) => work.key === item.id))
    const bare = (runs: Run[]): Run[] => without(without(runs, after, 'end'), before, 'start')
    const around = (text: string): Run[] => (text === '' ? [] : [{ t: text }])
    const pieces = parts
      .map((part, at) => {
        const words = part.words === '' ? [] : [...typstPieces(part.words), { t: ' ' }]
        if (part.own !== undefined) return { part, runs: [...words, { t: part.own }] }
        const name = written(`c${index}.${at}.name`)
        const rest = listedRuns(
          part.works
            .map((_, i) => bare(written(`c${index}.${at}.${i}`)))
            .filter((runs) => runs.length > 0 && runs[0]!.t !== NOTHING),
          german,
          between,
        )
        const brackets =
          says === 'year' || rest.length === 0
            ? rest
            : [...around(before), ...rest, ...around(after)]
        const space = name.length > 0 && brackets.length > 0 ? [{ t: ' ' }] : []
        return { part, runs: [...words, ...name, ...space, ...brackets] }
      })
      .filter((piece) => piece.runs.length > 0)
    if (!cite.works.some((work) => work.prefix !== ''))
      pieces.sort((a, b) => place(a.part) - place(b.part))
    // Years follow one another as the style parts works; names and whole citations are listed as
    // a sentence does, unless words of the writer's say how they stand to one another.
    const related = pieces.some(({ part }, at) => at > 0 && part.words !== '')
    const byStyle = related || (says === 'year' && namesYears(input.style))
    const runs = listedRuns(
      pieces.map((piece) => piece.runs),
      german,
      byStyle ? between : null,
    )
    return {
      lead: [],
      runs: withNoteNumbers(joined(runs), handed),
      note: false,
      unit: cite.unit,
      work: null,
    }
  }

  const cites = input.cites.map((cite, index): FormattedCite => {
    const planned = plan[index]!
    if (planned.parts) return withAuthors(cite, index, planned.parts)
    if (planned.passages) return withPassages(cite, index, planned.passages)
    if (planned.own !== undefined || planned.full)
      return { lead: [], runs: [{ t: planned.own ?? '' }], note: false, unit: 0, work: null }
    const made = makesNote(cite, index)
    // The mark that stood for the writer's words goes, with its space.
    let runs = runsOf((byId.get(`c${index}`) ?? '').replace(LED_MARK, ''))
    // In the writer's own note the citation is a part of the writer's sentence: what a style with
    // footnotes puts around a whole note (its full stop) is the writer's to write.
    if ((cite.inNote && notes) || planned.bare)
      runs = without(without(runs, after, 'end'), before, 'start')
    if (made) runs = capitalized(runs)
    const lead = planned.lead === undefined ? '' : made ? planned.lead : `${planned.lead} `
    return {
      lead: lead === '' ? [] : [{ t: lead }],
      runs: withNoteNumbers(runs, handed),
      note: made,
      unit: cite.unit,
      work: null,
    }
  })

  engine.setOutputFormat('ezetta')
  const list = engine.makeBibliography()
  // The works of the list of short forms: every work of the document that is cited by one.
  const inShortForms = new Set<string>()
  if (input.shortFormsListed)
    for (const key of [
      ...input.cites.flatMap((cite) => cite.works.map((work) => work.key)),
      ...(input.uncited ?? []),
    ]) {
      const form = shortForms.get(key)
      // A short form that is only the mark for the place names nothing to list.
      if (form === undefined || passageText(form, null) === '') continue
      if (!input.listed || input.listed.has(key)) inShortForms.add(key)
    }
  let whole = new Map<string, Run[]>()
  let works: FormattedWorks | null = null
  const sections: WorksSection[] = []
  let refused = false
  if (list) {
    const [params, texts] = list
    const all = texts.map((text, index) => ({
      key: String(params.entry_ids[index]?.[0] ?? ''),
      // No style names a footnote in the list of works: its digits are the works' own.
      runs: runsOf(text.replace(/\s+$/, '')),
    }))
    // A citation in the full form is its works as the list has them, without the list's number.
    whole = new Map(all.map((entry) => [entry.key, entry.runs]))
    plan.forEach((planned, index) => {
      if (!planned.full) return
      cites[index]!.runs = input.cites[index]!.works.flatMap((work, at) => [
        ...(at > 0 ? [{ t: '; ' }] : []),
        ...(whole.get(work.key) ?? [])
          .filter((run) => run.part !== 'left')
          .map(({ part: _, ...run }): Run => run),
      ])
    })
    const listed = (entry: { key: string; runs: Run[] }): boolean =>
      entry.runs.length > 0 &&
      // A work that is cited by a short form is listed when its entry names an edition.
      (!shortForms.has(entry.key) || namesEdition(items.get(entry.key))) &&
      // And not twice: while the list of short forms is printed, it is there.
      (byNumber || !inShortForms.has(entry.key)) &&
      (byNumber || !input.unlisted?.has(entry.key)) &&
      (!input.listed || input.listed.has(entry.key))
    const entries = all.filter(listed)
    if (entries.length > 0)
      works = {
        entries,
        hanging: Boolean(params.hangingindent),
        numbered: Boolean(params['second-field-align']),
      }
    // The lists apart, when a work that is printed is in a list of sources.
    if (lists && entries.some((entry) => lists.has(entry.key))) {
      if (byNumber) refused = true
      else
        for (const name of PRINTED_LISTS) {
          const part = engine.makeBibliography({ select: [{ field: LIST_FIELD, value: name }] })
          if (!part) continue
          const [partParams, partTexts] = part
          const partEntries = partTexts
            .map((text, index) => ({
              key: String(partParams.entry_ids[index]?.[0] ?? ''),
              runs: runsOf(text.replace(/\s+$/, '')),
            }))
            .filter(listed)
          if (partEntries.length > 0) sections.push({ list: name, entries: partEntries })
        }
    }
  }
  const collator = new Intl.Collator(german ? 'de' : 'en', { sensitivity: 'base' })
  const short: ShortFormEntry[] = [...inShortForms]
    .map((key) => {
      const entry = namesEdition(items.get(key)) ? whole.get(key) : undefined
      return {
        key,
        short: passageText(shortForms.get(key)!, null),
        // The work as the style writes it, without a number; without an edition, by its name.
        runs: entry
          ? entry.filter((run) => run.part !== 'left').map(({ part: _, ...run }): Run => run)
          : plainWork(items.get(key), key, german),
      }
    })
    .sort((a, b) => collator.compare(a.short, b.short) || a.key.localeCompare(b.key))
  // A citation leads to its work where the work is listed: in the list of works, or in this one.
  const inList = new Set([
    ...(works?.entries.map((entry) => entry.key) ?? []),
    ...short.map((entry) => entry.key),
  ])
  input.cites.forEach((cite, index) => {
    cites[index]!.work = cite.works.find((work) => inList.has(work.key))?.key ?? null
  })
  return {
    cites,
    works,
    notes,
    ...(short.length > 0 ? { shortForms: short } : {}),
    ...(sections.length > 0 ? { sections } : {}),
    ...(refused ? { sectionsRefused: true as const } : {}),
  }
}
