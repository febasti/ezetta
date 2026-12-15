import { describe, expect, it } from 'vitest'
import { inlineSearch, needsLimit, runSearchJob } from './job'
import { MATCH_LIMIT } from './search'
import type { SearchOptions } from './search'

const query = (text: string, more: Partial<SearchOptions> = {}): SearchOptions => ({
  query: text,
  caseSensitive: false,
  wholeWord: false,
  regexp: false,
  ...more,
})

describe('runSearchJob', () => {
  it('finds the matches of a text, the first of them or all', () => {
    const text = 'a '.repeat(MATCH_LIMIT + 10)
    const first = runSearchJob({ kind: 'find', text, options: query('a') })
    expect(first.matches).toHaveLength(MATCH_LIMIT)
    expect(first.truncated).toBe(true)
    const all = runSearchJob({ kind: 'find', text, options: query('a'), all: true })
    expect(all.matches).toHaveLength(MATCH_LIMIT + 10)
    expect(all.truncated).toBe(false)
  })

  it('lists what several sheets hold, leaving out those without a match', () => {
    const found = runSearchJob({
      kind: 'sheets',
      sheets: [
        { path: 'a.typ', text: 'Eine Idee.' },
        { path: 'b.typ', text: 'Nichts.' },
        { path: 'c.typ', text: 'Idee und Idee.' },
      ],
      options: query('idee'),
    })
    expect(found.map((sheet) => [sheet.path, sheet.count])).toEqual([
      ['a.typ', 1],
      ['c.typ', 2],
    ])
    expect(found[0]!.hits[0]).toMatchObject({ before: 'Eine ', match: 'Idee', after: '.' })
  })

  it('replaces in every text, each with its count', () => {
    const out = runSearchJob({
      kind: 'replace',
      texts: ['Jahr 1999 und 2001', 'kein Jahr'],
      options: query('(\\d\\d)(\\d\\d)', { regexp: true }),
      replacement: '$2$1',
    })
    expect(out).toEqual([
      { text: 'Jahr 9919 und 0120', count: 2, skipped: 0 },
      { text: 'kein Jahr', count: 0, skipped: 0 },
    ])
  })

  it('leaves what is not a text’s words when asked to', () => {
    const out = runSearchJob({
      kind: 'replace',
      texts: ['kant und @kant[S. 1]'],
      options: query('kant'),
      replacement: 'Kant',
      wordsOnly: true,
    })
    expect(out).toEqual([{ text: 'Kant und @kant[S. 1]', count: 1, skipped: 1 }])
  })

  it('is what the engine without a worker does', async () => {
    const job = { kind: 'find', text: 'abc', options: query('b') } as const
    expect(await inlineSearch.run(job)).toEqual(runSearchJob(job))
  })
})

describe('needsLimit', () => {
  it('holds for a regular expression only: a plain query cannot run away', () => {
    expect(needsLimit(query('(a+)+$', { regexp: true }))).toBe(true)
    expect(needsLimit(query('(a+)+$'))).toBe(false)
    expect(needsLimit(query('wort', { wholeWord: true }))).toBe(false)
  })
})
