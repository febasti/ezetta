/**
 * Search and replace across sheets: what a sheet holds of a query, with a line of its text around
 * each match for a list, and a sheet's text with every match replaced. Pure functions over the
 * rules of `search.ts`, so a sheet that is not open is searched exactly as the open one.
 */
import { inWords, readText } from './hidden'
import { findMatches, MATCH_LIMIT, replacementsFor } from './search'
import type { SearchOptions, TextMatch } from './search'

/** A match with the words around it, as a list shows it. */
export interface Hit {
  from: number
  to: number
  /** The text of the line before the match, cut at its start when it is long. */
  before: string
  /** The match itself, on one line. */
  match: string
  /** The text of the line after the match, cut at its end when it is long. */
  after: string
}

/** What one sheet holds of a query. */
export interface SheetHits {
  path: string
  /** How many matches the sheet has; `hits` lists the first of them. */
  count: number
  /** The sheet has more matches than are counted. */
  truncated: boolean
  hits: Hit[]
}

/** Matches of one sheet a list shows at most. */
export const HITS_PER_SHEET = 100
/** Matches a search of many sheets lists at most, over all of them. */
export const HITS_LISTED = 1000

const BEFORE = 28
const AFTER = 90
const MATCH = 120

const oneLine = (text: string): string => text.replace(/\s+/g, ' ')
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff

/** The match with the rest of its line, shortened to what a row of a list can show. */
export function excerpt(text: string, match: TextMatch): Hit {
  let start = text.lastIndexOf('\n', match.from - 1) + 1
  let end = text.indexOf('\n', match.to)
  if (end < 0) end = text.length
  let cutBefore = false
  let cutAfter = false
  if (match.from - start > BEFORE) {
    start = match.from - BEFORE
    // Not in the middle of a character, and from the start of a word where one begins nearby.
    if (isLowSurrogate(text.charCodeAt(start))) start += 1
    const space = text.indexOf(' ', start)
    if (space >= 0 && space < match.from - BEFORE / 2) start = space + 1
    cutBefore = true
  }
  if (end - match.to > AFTER) {
    end = match.to + AFTER
    if (isLowSurrogate(text.charCodeAt(end))) end -= 1
    cutAfter = true
  }
  let found = oneLine(text.slice(match.from, match.to))
  if (found.length > MATCH) {
    let cut = MATCH
    if (isLowSurrogate(found.charCodeAt(cut))) cut -= 1
    found = `${found.slice(0, cut)}…`
  }
  return {
    from: match.from,
    to: match.to,
    before: (cutBefore ? '…' : '') + oneLine(text.slice(start, match.from)).trimStart(),
    match: found,
    after: oneLine(text.slice(match.to, end)).trimEnd() + (cutAfter ? '…' : ''),
  }
}

/**
 * The first matches of a list of matches, as rows. With `asRead` a row has its line as it is read;
 * a match in what is not read (a function's name, a path) has its line as it is written.
 */
export function hitsOf(
  text: string,
  matches: readonly TextMatch[],
  listed = HITS_PER_SHEET,
  asRead = false,
): Hit[] {
  const shown = matches.slice(0, Math.max(0, listed))
  if (!asRead || shown.length === 0) return shown.map((match) => excerpt(text, match))
  const read = readText(text)
  return shown.map((match) => {
    const [from, last] = [read.at(match.from), read.at(match.to - 1)]
    if (from === null || last === null || last < from) return excerpt(text, match)
    return { ...excerpt(read.text, { from, to: last + 1 }), from: match.from, to: match.to }
  })
}

/** What a sheet's text holds of the query. Null for a query that is empty or not valid. */
export function searchSheet(
  path: string,
  text: string,
  options: SearchOptions,
  listed = HITS_PER_SHEET,
): SheetHits | null {
  const found = findMatches(text, options, MATCH_LIMIT)
  if (found.invalid || options.query === '') return null
  return {
    path,
    count: found.matches.length,
    truncated: found.truncated,
    hits: hitsOf(text, found.matches, listed, options.asRead),
  }
}

/**
 * What several sheets hold of a query, in the order given: the sheets with a match, each with its
 * count and its first matches, of which `HITS_LISTED` are listed over all sheets.
 */
export function searchSheets(
  sheets: readonly { path: string; text: string }[],
  options: SearchOptions,
): SheetHits[] {
  const out: SheetHits[] = []
  let room = HITS_LISTED
  for (const sheet of sheets) {
    const found = searchSheet(sheet.path, sheet.text, options, Math.min(HITS_PER_SHEET, room))
    if (!found || found.count === 0) continue
    room -= found.hits.length
    out.push(found)
  }
  return out
}

/**
 * The text with every match replaced, and how many there were. With `wordsOnly`, a match that
 * reaches into what is not the sheet's words (a function's name, a label, a key, an address;
 * `hidden.ts`) is left as it is and counted in `skipped`.
 */
export function replaceInText(
  text: string,
  options: SearchOptions,
  replacement: string,
  wordsOnly = false,
): { text: string; count: number; skipped: number } {
  const found = findMatches(text, options, Number.POSITIVE_INFINITY).matches
  const { kept: matches, skipped } = wordsOnly ? inWords(text, found) : { kept: found, skipped: 0 }
  if (matches.length === 0) return { text, count: 0, skipped }
  const parts: string[] = []
  let at = 0
  for (const change of replacementsFor(text, matches, options, replacement)) {
    parts.push(text.slice(at, change.from), change.insert)
    at = change.to
  }
  parts.push(text.slice(at))
  return { text: parts.join(''), count: matches.length, skipped }
}

/** A place among the matches of several sheets. */
export interface Place {
  path: string
  /** The match's number in its sheet, from 0; -1 for the sheet's last match. */
  index: number
}

/**
 * Where a step from the open sheet's matches leads when it leaves the sheet: the first match of
 * the next sheet that has one, or the last match of the one before, around the ends of the list.
 * `sheets` are the sheets with matches in the order of the project, `order` all sheets looked at
 * (the open one need not have a match). Null when no other sheet has a match.
 */
export function neighbour(
  order: readonly string[],
  sheets: readonly Pick<SheetHits, 'path' | 'count'>[],
  open: string | null,
  forward: boolean,
): Place | null {
  const withMatches = new Set(sheets.filter((s) => s.count > 0).map((s) => s.path))
  const others = order.filter((path) => path !== open && withMatches.has(path))
  if (others.length === 0) return null
  const at = open === null ? -1 : order.indexOf(open)
  const rank = (path: string): number => order.indexOf(path)
  let target: string | undefined
  if (forward) target = others.find((path) => rank(path) > at) ?? others[0]
  else target = others.findLast((path) => at < 0 || rank(path) < at) ?? others[others.length - 1]
  return target === undefined ? null : { path: target, index: forward ? 0 : -1 }
}
