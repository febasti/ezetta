import type { BibEntry } from '../bib/bibtex'
import type { ZoteroWork } from './model'

/**
 * Finds a work of the Zotero library in the project's literature. The citation key says it, or the
 * DOI; where neither does, the title, the first name and the year have to agree, and only one work
 * may be meant. What is not found is not guessed at: it is counted, and the writer sees how many.
 */

const fold = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ß/g, 'ss')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

const doiOf = (value: string | null | undefined): string | null =>
  /10\.\d{4,9}\/\S+/
    .exec(value ?? '')?.[0]
    .toLowerCase()
    .replace(/[.,;)]+$/, '') ?? null

/** A title too short to tell a work by ("Einleitung"). */
const TITLE_LENGTH = 12

const sign = (title: string | null, name: string | undefined, year: string | null) => {
  const words = fold(title ?? '')
  return words.length >= TITLE_LENGTH && name !== undefined && fold(name) !== '' && year
    ? `${words}|${fold(name)}|${year}`
    : null
}

export interface Matches {
  /** The citation key each work of the library has in the project's literature, by Zotero's key. */
  keys: Map<string, string>
  /** The works of the library the project's literature does not have. */
  unmatched: string[]
}

/** Adds a work to those a sign stands for; two different ones make it no sign. */
const note = (signs: Map<string, string | null>, name: string | null, key: string): void => {
  if (name !== null) signs.set(name, signs.has(name) && signs.get(name) !== key ? null : key)
}

export function matchWorks(works: readonly ZoteroWork[], entries: readonly BibEntry[]): Matches {
  const byKey = new Map(entries.map((entry) => [entry.key, entry]))
  const byDoi = new Map<string, string | null>()
  const bySign = new Map<string, string | null>()
  for (const entry of entries) {
    note(byDoi, doiOf(entry.details?.doi), entry.key)
    const first = entry.authors[0] ?? entry.editors[0]
    note(bySign, sign(entry.title, first?.family, entry.year), entry.key)
  }
  const keys = new Map<string, string>()
  const unmatched: string[] = []
  for (const work of works) {
    const doi = doiOf(work.doi)
    const named = work.citationKey === null ? undefined : byKey.get(work.citationKey)
    // The same key for a work with another DOI is another work's key, from another library.
    const namedDoi = doiOf(named?.details?.doi)
    const found =
      (named && !(doi && namedDoi && doi !== namedDoi) ? named.key : null) ??
      (doi ? byDoi.get(doi) : null) ??
      bySign.get(sign(work.title, work.names[0], work.year) ?? '') ??
      null
    if (found === null) unmatched.push(work.key)
    else keys.set(work.key, found)
  }
  return { keys, unmatched }
}
