/**
 * A search as a piece of work that can be handed to another thread: what to look for and in which
 * texts, and what comes back. A regular expression the writer typed can take very long on a text it
 * nearly matches (`(a+)+$` doubles its time with every letter), and nothing but ending its thread
 * stops it. So a search by regular expression is done by a worker, under a time limit
 * (`limited.ts`); the page and the main process each have one, and both run `runSearchJob`.
 */
import { findMatches, MATCH_LIMIT } from './search'
import type { SearchOptions, SearchResult } from './search'
import { replaceInText, searchSheets } from './sheets'
import type { SheetHits } from './sheets'

export type SearchJob =
  /** The matches of one text; `all` for every one of them, else the first `MATCH_LIMIT`. */
  | { kind: 'find'; text: string; options: SearchOptions; all?: boolean }
  /** What several sheets hold of a query, as a list shows it. */
  | { kind: 'sheets'; sheets: { path: string; text: string }[]; options: SearchOptions }
  /**
   * The texts with every match replaced; with `wordsOnly`, without the matches in what is not a
   * text's words (`hidden.ts`), which are counted.
   */
  | {
      kind: 'replace'
      texts: string[]
      options: SearchOptions
      replacement: string
      wordsOnly?: boolean
    }

export interface SearchAnswers {
  find: SearchResult
  sheets: SheetHits[]
  replace: { text: string; count: number; skipped: number }[]
}

export type AnswerOf<J extends SearchJob> = SearchAnswers[J['kind']]

export function runSearchJob<J extends SearchJob>(job: J): AnswerOf<J>
export function runSearchJob(job: SearchJob): SearchAnswers[keyof SearchAnswers] {
  switch (job.kind) {
    case 'find':
      return findMatches(job.text, job.options, job.all ? Number.POSITIVE_INFINITY : MATCH_LIMIT)
    case 'sheets':
      return searchSheets(job.sheets, job.options)
    case 'replace':
      return job.texts.map((text) =>
        replaceInText(text, job.options, job.replacement, job.wordsOnly === true),
      )
  }
}

/** The search took longer than its limit and was stopped. */
export const SLOW = 'slow'
/** A newer search of the same kind was asked for before this one began. */
export const SUPERSEDED = 'superseded'

/**
 * Does searches, each to its end or to its limit. What several sheets hold may also end with
 * `SUPERSEDED`: the same was asked again meanwhile, and only the newest answer is wanted.
 */
export interface SearchEngine {
  run<J extends SearchJob>(job: J): Promise<AnswerOf<J> | typeof SLOW | typeof SUPERSEDED>
}

/** Does every search at once, where it is asked. */
export const inlineSearch: SearchEngine = {
  run: (job) => Promise.resolve(runSearchJob(job)),
}

/**
 * Whether a query can take long at all: only a regular expression can. A plain query is searched
 * for as its letters, with nothing to try twice.
 */
export const needsLimit = (options: SearchOptions): boolean => options.regexp
