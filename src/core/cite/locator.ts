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

/** True for a part that is still the place: it begins with a number and has no words of its own. */
const isPlace = (part: string): boolean =>
  /^(?:\d|[ivxlcdm]+\b)/i.test(part) &&
  !part
    .split(/[^\p{L}]+/u)
    .some((word) => word.length > 2 && !/^(?:und|and|bis|[ivxlcdm]+)$/i.test(word))

export function readSupplement(supplement: string): Located {
  const text = supplement.trim()
  if (text === '') return { label: null, locator: null, suffix: '' }
  const lead = leadingLabel(text)
  const rest = lead ? text.slice(lead.length).trim() : text
  const parts = rest.split(/,\s+/)
  // The place: the first part after a word that names its kind, or one that begins with a number;
  // and what follows it as long as it is numbers too ("5, 7").
  let taken = 0
  if (lead ? parts[0] !== '' : isPlace(parts[0]!)) {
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
 * The brackets of a citation from their parts: the kind of place, the place, and the words after
 * it. `before` is what the brackets held, so that a word that is there is kept as it is written
 * ("pp.", "Seite") while the kind stays the same, and a page that had no word gets none.
 * Null for nothing at all.
 */
export function writeSupplement(
  parts: { kind: LocatorKind; place: string; after: string },
  language: string,
  before?: Located,
): string | null {
  const place = parts.place.trim()
  const after = parts.after.trim()
  if (place === '') return after === '' ? null : after
  const kept = before && before.label === parts.kind && before.locator !== null
  const word = kept ? (before.word ?? '') : kindWord(parts.kind, language)
  const lead = word === '' ? place : `${word} ${place}`
  if (after === '') return lead
  return /^[(,;]/.test(after)
    ? `${lead}${after.startsWith('(') ? ' ' : ''}${after}`
    : `${lead}, ${after}`
}

/** The words after a place as a field shows them: without the comma that parts them from it. */
export const wordsAfter = (located: Located): string => located.suffix.replace(/^,?\s*/, '')

/** Words after a citation: with a comma before them, unless they bring their own opening. */
const afterCitation = (text: string): string => (/^[,;.:([]/.test(text) ? ` ${text}` : `, ${text}`)
