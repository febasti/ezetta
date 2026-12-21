import { describe, expect, it } from 'vitest'
import { readLibrary } from '../bib/library'
import { asksForTarget, atQuery, firstRows } from './atMenu'

const keys = new Set(['smith2020', 'tbl-werte'])
const ask = (before: string) => atQuery(before, (name) => keys.has(name))

describe('what the @ menu looks for', () => {
  it('is what stands behind the @, over spaces too', () => {
    expect(ask('Vgl. @')).toEqual({ at: 5, query: '' })
    expect(ask('Vgl. @kos')).toEqual({ at: 5, query: 'kos' })
    expect(ask('Vgl. @tab mittel')).toEqual({ at: 5, query: 'tab mittel' })
    expect(ask('(@Gleichung (4)')).toEqual({ at: 1, query: 'Gleichung (4)' })
    expect(ask('@abb. 3')).toEqual({ at: 0, query: 'abb 3' })
    expect(ask('@8.1')).toEqual({ at: 0, query: '8.1' })
  })

  it('is the last @ of the line', () => {
    expect(ask('@smith2020 und @jo')).toEqual({ at: 15, query: 'jo' })
  })

  it('is nothing behind a whole key or label: the sentence goes on', () => {
    expect(ask('Wie @smith2020')).toEqual({ at: 4, query: 'smith2020' })
    expect(ask('Wie @smith2020 ')).toBeNull()
    expect(ask('Wie @smith2020 zeigt')).toBeNull()
    expect(ask('Wie @smith2020.')).toBeNull()
    expect(ask('Wie @tbl-werte ')).toBeNull()
    expect(ask('Wie @fig-gibt-es-nicht ')).toBeNull()
  })

  it('is nothing in an address, behind a backslash, and after too many words', () => {
    expect(ask('name@example')).toBeNull()
    expect(ask('\\@kant')).toBeNull()
    expect(ask('@ und')).toBeNull()
    expect(ask('@eins zwei drei vier fünf sechs')).toBeNull()
    expect(ask('@smith2020[S. 4')).toBeNull()
  })
})

const NAMES = ['Abschnitt', 'Abbildung', 'Tabelle', 'Gleichung', 'Listing']
const { entries } = readLibrary(
  '@book{lindt, author = {Lindt, Eva}, title = {Tabellen}, year = {1999}}',
)

describe('which group of the @ menu comes first', () => {
  const targets = (query: string): boolean => asksForTarget(query, NAMES, [...entries.values()])

  it('is the references for a number, a label, or the beginning of what one prints', () => {
    for (const query of ['3', '8.1', 'abb', 'ab', 'tab mittel', 'gl', 'fig', 'fig-w'])
      expect(targets(query), query).toBe(true)
  })

  it('is the works for everything else, and for the beginning of a name', () => {
    for (const query of ['', 'a', 'kant', 'li', 'tabak']) expect(targets(query), query).toBe(false)
  })
})

it('has four rows to a group, and a fifth where it would be the only one left', () => {
  const rows = (n: number): number => firstRows(Array.from({ length: n })).length
  expect([0, 3, 4, 5, 6, 40].map(rows)).toEqual([0, 3, 4, 5, 4, 4])
})
