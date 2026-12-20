/**
 * What the brackets after a citation say, `@kant[S. 5, dort weitere Belege]`, as a citation style
 * needs it: the kind of place (a page, a verse, a line), the place, and the words after it. The
 * kind is the word at the start, in German or English; a place without a word is a page. What is
 * no place at all is words after the citation.
 */

export interface Located {
  /** The kind of place, by CSL's name for it; null without a place. */
  label: string | null
  /** The word that names the kind, as it is written ("S.", "pp."); empty for a bare number. */
  word?: string
  locator: string | null
  /** The words after the place, as they are printed (with the comma before them). */
  suffix: string
}

/** The words that name a kind of place, by CSL's name for the kind. */
const WORDS: Record<string, string[]> = {
  page: ['S.', 'Seite', 'Seiten', 'p.', 'pp.', 'page', 'pages'],
  verse: ['V.', 'Vers', 'Verse', 'vv.', 'verse', 'verses'],
  line: ['Z.', 'Zeile', 'Zeilen', 'l.', 'll.', 'line', 'lines'],
  chapter: ['Kap.', 'Kapitel', 'ch.', 'chap.', 'chapter', 'chapters'],
  section: ['Abschn.', 'Abschnitt', '§§', '§', 'sec.', 'sect.', 'section', 'sections'],
  volume: ['Bd.', 'Bde.', 'Band', 'Bände', 'vol.', 'vols.', 'volume', 'volumes'],
  column: ['Sp.', 'Spalte', 'Spalten', 'col.', 'cols.', 'column', 'columns'],
  paragraph: ['Abs.', 'Absatz', '¶¶', '¶', 'para.', 'paras.', 'paragraph', 'paragraphs'],
  note: ['Anm.', 'Anmerkung', 'Fn.', 'Fußnote', 'n.', 'nn.', 'note', 'notes'],
  figure: ['Abb.', 'Abbildung', 'fig.', 'figs.', 'figure', 'figures'],
  folio: ['fol.', 'fols.', 'Bl.', 'Blatt', 'folio', 'folios'],
  issue: ['Nr.', 'Nummer', 'H.', 'Heft', 'no.', 'nos.'],
  book: ['Buch', 'bk.', 'book', 'books'],
  part: ['Teil', 'pt.', 'part', 'parts'],
  opus: ['op.', 'opus'],
  'sub-verbo': ['s. v.', 's.v.', 'sub verbo'],
  table: ['Tab.', 'Tabelle', 'tbl.', 'table', 'tables'],
}

/** Longest first, so that "pp." is not read as "p." and a word not as its beginning. */
const BY_WORD: [word: string, label: string][] = Object.entries(WORDS)
  .flatMap(([label, words]) => words.map((word) => [word.toLowerCase(), label] as [string, string]))
  .sort((a, b) => b[0].length - a[0].length)

/** The kind a text starts with, and how much of the text names it. */
function leadingLabel(text: string): { label: string; length: number } | null {
  const lower = text.toLowerCase()
  for (const [word, label] of BY_WORD) {
    if (!lower.startsWith(word)) continue
    // A whole word: "S." before anything, "Seite" only before a space.
    const after = text[word.length] ?? ''
    if (/[.§¶]$/.test(word) ? true : after === '' || /\s/.test(after))
      return { label, length: word.length }
  }
  return null
}

/** Roman numerals as a place is written in them: well formed, and a single letter only i, v or x. */
const ROMAN = /^m{0,4}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i

/** True if a text begins with a Roman numeral: "xii–xiv", "IV", but not "im", "d." or "Chr.". */
function startsRoman(text: string): boolean {
  const letters = /^\p{L}+/u.exec(text)?.[0] ?? ''
  return letters !== '' && ROMAN.test(letters) && (letters.length > 1 || /[ivx]/i.test(letters))
}

/** The words as the table spells them: "S." is the page, "s." may be "siehe". */
const AS_SPELLED = new Set(Object.values(WORDS).flat())

/**
 * Whether what follows a kind's word is its place. A word of one letter in the other case than a
 * kind is spelled with begins many other things ("s. auch", "z. B.", "v. a.", "N. N."): it names
 * the kind only before a number, in digits somewhere in the first word ("s. 5", "s. A-12") or in
 * Roman numerals ("P. xii"). Every other word names its kind before anything, so that a place of
 * words is one too ("S. Vorwort", "Kap. A", "s. v. Aufklärung").
 */
function placeAfter(word: string, part: string): boolean {
  if (part === '') return false
  if (!/^\p{L}\.$/u.test(word) || AS_SPELLED.has(word)) return true
  return /\d/.test(/^\S+/.exec(part)?.[0] ?? '') || startsRoman(part)
}

/** True for a part that is still the place: it begins with a number and has no words of its own. */
const isPlace = (part: string): boolean =>
  (/^\d/.test(part) || startsRoman(part)) &&
  !part
    // The tags of a look ("5 <i>f.</i>") are no words.
    .replace(/<\/?[a-z]+>/g, '')
    .split(/[^\p{L}]+/u)
    .some((word) => word.length > 2 && !/^(?:und|and|bis|[ivxlcdm]+)$/i.test(word))

export function readSupplement(supplement: string): Located {
  const text = supplement.trim()
  if (text === '') return { label: null, locator: null, suffix: '' }
  const found = leadingLabel(text)
  const lead =
    found && placeAfter(text.slice(0, found.length), text.slice(found.length).trim()) ? found : null
  const rest = lead ? text.slice(lead.length).trim() : text
  const parts = rest.split(/,\s+/)
  // The place: the first part after a word that names its kind, or one that begins with a number;
  // and what follows it as long as it is numbers too ("5, 7").
  let taken = 0
  if (lead || isPlace(parts[0]!)) {
    taken = 1
    while (taken < parts.length && isPlace(parts[taken]!)) taken += 1
  }
  if (taken === 0) return { label: null, locator: null, suffix: afterCitation(text) }
  let place = parts.slice(0, taken).join(', ')
  let after = parts.slice(taken).join(', ')
  after = after === '' ? '' : `, ${after}`
  // Words in brackets right behind the place are words after it: "S. 5 (mit Abbildung)".
  const bracket = place.indexOf(' (')
  if (bracket > 0) {
    after = place.slice(bracket) + after
    place = place.slice(0, bracket)
  }
  return {
    label: lead?.label ?? 'page',
    word: lead ? text.slice(0, lead.length) : '',
    locator: place,
    suffix: after,
  }
}

/** The kinds of place a citation can name, by CSL's names, in the order a list offers them. */
export const LOCATOR_KINDS = [
  'page',
  'chapter',
  'section',
  'paragraph',
  'volume',
  'book',
  'part',
  'verse',
  'line',
  'column',
  'folio',
  'note',
  'figure',
  'table',
  'issue',
  'opus',
  'sub-verbo',
] as const
export type LocatorKind = (typeof LOCATOR_KINDS)[number]

/** The word a kind of place is written with, in German and in English. */
const KIND_WORDS: Record<LocatorKind, { de: string; en: string }> = {
  page: { de: 'S.', en: 'p.' },
  chapter: { de: 'Kap.', en: 'ch.' },
  section: { de: '§', en: '§' },
  paragraph: { de: 'Abs.', en: 'para.' },
  volume: { de: 'Bd.', en: 'vol.' },
  book: { de: 'Buch', en: 'bk.' },
  part: { de: 'Teil', en: 'pt.' },
  verse: { de: 'V.', en: 'v.' },
  line: { de: 'Z.', en: 'l.' },
  column: { de: 'Sp.', en: 'col.' },
  folio: { de: 'fol.', en: 'fol.' },
  note: { de: 'Anm.', en: 'n.' },
  figure: { de: 'Abb.', en: 'fig.' },
  table: { de: 'Tab.', en: 'tbl.' },
  issue: { de: 'Nr.', en: 'no.' },
  opus: { de: 'op.', en: 'op.' },
  'sub-verbo': { de: 's. v.', en: 's.v.' },
}

export const kindWord = (kind: LocatorKind, language: string): string =>
  KIND_WORDS[kind][language.toLowerCase().startsWith('de') ? 'de' : 'en']

/**
 * The kind a place begins with ("S. 7", "Kap. A"), and how much of it names the kind. A kind's word
 * alone is one too, once it is whole ("S.", "Seite "), so that it is known while its place is still
 * to come. Null for a bare number and for words.
 */
export function leadingKind(place: string): { kind: LocatorKind; length: number } | null {
  const found = leadingLabel(place)
  if (!found) return null
  const word = place.slice(0, found.length)
  const rest = place.slice(found.length)
  const names =
    rest.trim() === '' ? /[.§¶]$/.test(word) || rest !== '' : placeAfter(word, rest.trim())
  return names ? { kind: found.label as LocatorKind, length: found.length } : null
}

/** The kind a word names as it is typed, with its full stop or without: "kap", "Seiten", "§". */
export function kindOfWord(word: string): LocatorKind | null {
  const bare = (text: string): string => text.toLowerCase().replace(/\.$/, '')
  const typed = bare(word.trim())
  if (typed === '') return null
  return (BY_WORD.find(([name]) => bare(name) === typed)?.[1] as LocatorKind | undefined) ?? null
}

/**
 * True for words typed right behind a work that are its place, or the start of it: a number
 * ("19", "12–14, 20"), a kind's word with its place ("S. 19", "Kap. A", "Buch IV"), or a kind's
 * abbreviation that still waits for its place ("S.", "Kap."). Such words are not a search for
 * another work, although nearly every number is some work's year.
 *
 * Kept for the search: Roman numerals alone ("mc" may become "McLuhan"), and words that only may
 * name a kind, a word spelled out or of one letter before something that is no number ("Buch der
 * Lieder", "V. Woolf").
 */
export function typedPlace(text: string): boolean {
  const words = text.trim()
  if (words === '') return false
  const located = readSupplement(words)
  if (located.locator === null)
    return leadingLabel(words)?.length === words.length && /[.§¶]$/.test(words)
  if (!located.word) return /^\d/.test(words)
  const letters = located.word.replace(/[^\p{L}]/gu, '').length
  if (/[§¶]/.test(located.word) || (/\.$/.test(located.word) && letters > 1)) return true
  return /\d/.test(/^\S+/.exec(located.locator)?.[0] ?? '') || startsRoman(located.locator)
}

/** The words after a place as a field shows them: without the comma that parts them from it. */
export const wordsAfter = (located: Located): string => located.suffix.replace(/^,?\s*/, '')

/** Words after a citation: with a comma before them, unless they bring their own opening. */
const afterCitation = (text: string): string => (/^[,;.:([]/.test(text) ? ` ${text}` : `, ${text}`)
