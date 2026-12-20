import type { BibEntry } from './bibtex'

/**
 * The search for a work while a citation is composed. It runs with every key, over words that may
 * be a name or may just be words, so it looks at the beginnings: of a name, a year, a short form, a
 * key, or of a longer word of the title. Accents do not matter, and a name with a slip of the
 * finger is found when nothing is written as it was typed.
 */

interface Known {
  /** Everything of the work, as it is compared. */
  all: string
  /** The words one looks a work up by: names, year, short form, key. */
  names: string[]
  title: string[]
}

/** The families of the authors and editors, to know a name that is a common word too. */
const familiesOf = (entry: BibEntry): string[] =>
  [...entry.authors, ...entry.editors].map((person) => fold(person.family))

export const fold = (text: string): string =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
const wordsOf = (text: string): string[] =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

const known = new WeakMap<BibEntry, Known>()
function knownOf(entry: BibEntry): Known {
  const before = known.get(entry)
  if (before) return before
  const people = [...entry.authors, ...entry.editors].map((p) => `${p.family} ${p.given}`).join(' ')
  const lookup = `${people} ${entry.year ?? ''} ${entry.shortForm ?? ''} ${entry.key}`
  const value: Known = {
    all: fold(`${lookup} ${entry.title ?? ''} ${entry.container ?? ''}`),
    names: [...wordsOf(lookup), fold(entry.key), fold(entry.shortForm ?? '')],
    title: wordsOf(entry.title ?? ''),
  }
  known.set(entry, value)
  return value
}

/** A word of the title is looked up by from here on: shorter ones are in every other title. */
const TITLE_WORD = 4

/** True if `typed` is `word`'s beginning but for a slip or, in a long word, two. */
export function nearly(typed: string, word: string): boolean {
  if (typed.length < 5) return false
  const slips = typed.length > 7 ? 2 : 1
  const start = word.slice(0, typed.length + slips)
  let row = Array.from({ length: start.length + 1 }, (_, i) => i)
  for (let i = 1; i <= typed.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= start.length; j += 1)
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (typed[i - 1] === start[j - 1] ? 0 : 1),
      )
    row = next
  }
  return Math.min(...row) <= slips
}

/** The works a query finds, those whose name it begins first; in the order given otherwise. */
export function searchWorks(entries: readonly BibEntry[], query: string): BibEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  const first = words[0]
  if (first === undefined) return [...entries]
  const byName: BibEntry[] = []
  const byTitle: BibEntry[] = []
  for (const entry of entries) {
    const { all, names, title } = knownOf(entry)
    if (!words.every((word) => all.includes(word))) continue
    if (names.some((name) => name.startsWith(first))) byName.push(entry)
    else if (first.length >= TITLE_WORD && title.some((word) => word.startsWith(first)))
      byTitle.push(entry)
  }
  if (byName.length + byTitle.length > 0) return [...byName, ...byTitle]
  return entries.filter((entry) => {
    const { names, title } = knownOf(entry)
    const all = first.length >= TITLE_WORD ? [...names, ...title] : names
    return words.every((word) => all.some((other) => other.startsWith(word) || nearly(word, other)))
  })
}

/** True if somebody who wrote or edited one of the works is called so. */
export const isSomebody = (entries: readonly BibEntry[], word: string): boolean =>
  entries.some((entry) => familiesOf(entry).includes(fold(word)))

/**
 * The works a text cites, the one cited last before `at` first, and those cited only after it
 * behind them. `works` are the keys with their places, in any order.
 */
export function recentWorks(
  works: readonly (readonly [key: string, at: number])[],
  at: number,
): string[] {
  const before = works.filter(([, place]) => place < at).sort((a, b) => b[1] - a[1])
  const behind = works.filter(([, place]) => place >= at).sort((a, b) => a[1] - b[1])
  return [...new Set([...before, ...behind].map(([key]) => key))]
}

/** How often each work is cited, over the citations of several texts. */
export function countWorks(
  texts: readonly (readonly (readonly [key: string, at: number])[])[],
): Map<string, number> {
  const out = new Map<string, number>()
  for (const [key] of texts.flat()) out.set(key, (out.get(key) ?? 0) + 1)
  return out
}
