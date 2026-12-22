import { own } from '@core/own'

/**
 * The few symbols the card of a group offers before all of them: the plain folder, the number the
 * group has among its neighbours, what fits its name, and its first letter.
 */

/**
 * Words of a group's name that a symbol fits, in the languages of the interface, by their
 * beginnings. The symbols' own names are searched as well, so only what they do not say is here.
 */
const WORDS: Readonly<Record<string, string>> = {
  writing: 'schreib entwurf writing draft',
  notebook: 'notiz tagebuch protokoll notes journal diary',
  book: 'buch manuskript literatur lektüre dissertation thesis manuscript literature reading',
  school: 'dissertation bachelor master studium seminar thesis university course',
  bulb: 'idee einleitung einführung konzept idea introduction concept',
  brain: 'theor denken gedanken thinking thought',
  flask: 'method methode experiment versuch',
  microscope: 'forschung analyse untersuchung research analysis',
  'list-check': 'plan aufgaben vorgehen tasks todo procedure',
  microphone: 'interview gespräch conversation',
  users: 'interview stichprobe teilnehm gruppe sample participant group',
  'chart-bar': 'ergebnis auswertung statistik result findings statistic',
  'chart-line': 'ergebnis entwicklung verlauf result development trend',
  database: 'daten korpus data corpus',
  message: 'diskussion kommentar discussion comment',
  scale: 'recht vergleich abwägung law comparison',
  flag: 'start anfang schluss fazit beginning conclusion',
  target: 'ziel fazit frage goal question aim',
  archive: 'archiv anhang quellen archive appendix sources',
  paperclip: 'anhang material appendix attachment',
  quote: 'zitat quellen quote sources',
  photo: 'abbildung bilder figure image picture',
  table: 'tabelle table',
  timeline: 'geschichte chronik zeit history chronicle time',
  'building-bank': 'geschichte institution museum history',
  globe: 'welt länder world countries',
  language: 'sprache übersetz language translation',
  presentation: 'vortrag präsentation ausgabe talk presentation',
  files: 'alle text blätter all sheets texts',
}
/** What fills the row where the name says nothing. */
const COMMON = ['bulb', 'book', 'star', 'flag', 'users', 'chart-bar']

const wordsOf = (text: string): string[] =>
  text
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 2)

/** Two words that begin alike, as far as the shorter one goes ("Interviews", "interview"). */
const alike = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a)

export function suggestSymbols(options: {
  /** What the row says. */
  name: string
  /** Its place among the groups beside it, from 1; null where that says nothing. */
  position: number | null
  /** The symbol it has: always among them. */
  current: string
  /** Every symbol there is, and what each is called. */
  icons: readonly string[]
  labelOf: (icon: string) => string
  count: number
}): string[] {
  const { name, position, current, icons, labelOf, count } = options
  const words = wordsOf(name)
  const fits = icons.filter((icon) => {
    const known = [...wordsOf(own(WORDS, icon) ?? ''), ...wordsOf(labelOf(icon))]
    return words.some((word) => known.some((other) => alike(word, other)))
  })
  const letter = /^[a-z]/.exec(name.trim().toLowerCase())?.[0]
  const number = position !== null && position >= 1 && position <= 9 ? position : null
  const wanted = [
    'folder',
    ...(number === null ? [] : [`square-number-${number}`]),
    ...fits.slice(0, 3),
    ...(letter === undefined ? [] : [`square-letter-${letter}`]),
    ...(number === null ? [] : [`circle-number-${number}`]),
    ...fits.slice(3),
    ...COMMON,
  ]
  const out = [...new Set(wanted)].filter((icon) => icons.includes(icon)).slice(0, count)
  // What it has now stands where the last one would.
  if (!out.includes(current) && icons.includes(current)) out.splice(count - 1, 1, current)
  return out
}
