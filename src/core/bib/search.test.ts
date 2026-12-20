import { describe, expect, it } from 'vitest'
import type { BibEntry } from './bibtex'
import { isSomebody, recentWorks, searchWorks } from './search'

const work = (key: string, family: string, year: string, title: string): BibEntry => ({
  key,
  type: 'book',
  authors: [{ family, given: 'Jürgen', literal: false }],
  editors: [],
  etAl: false,
  year,
  title,
  container: 'Suhrkamp',
})
const WORKS = [
  work('koselleck1979', 'Koselleck', '1979', 'Vergangene Zukunft'),
  work('mueller2001', 'Müller', '2001', 'Zeit und Zukunft der Geschichte'),
  work('anders1956', 'Anders', '1956', 'Die Antiquiertheit des Menschen'),
  { ...work('bibel', 'Luther', '2017', 'Die Bibel'), shortForm: '* (LUT)' },
]
const keys = (query: string) => searchWorks(WORKS, query).map((entry) => entry.key)

describe('searchWorks', () => {
  it('finds a work by the beginning of a name, a year, a key or a short form', () => {
    expect(keys('kos')).toEqual(['koselleck1979'])
    expect(keys('195')).toEqual(['anders1956'])
    expect(keys('mueller')).toEqual(['mueller2001'])
    expect(keys('lut')).toEqual(['bibel'])
    expect(keys('selleck')).toEqual([])
    expect(keys('')).toHaveLength(WORKS.length)
  })

  it('finds it by a longer word of its title too, behind the works of that name', () => {
    expect(keys('zuk')).toEqual([])
    expect(keys('zukunft')).toEqual(['koselleck1979', 'mueller2001'])
    const called = [...WORKS, work('zukunft1990', 'Zukunft', '1990', 'Ein Buch')]
    expect(searchWorks(called, 'zukunft').map((e) => e.key)[0]).toBe('zukunft1990')
  })

  it('wants every word, and does not mind accents', () => {
    expect(keys('muller')).toEqual(['mueller2001'])
    expect(keys('müller zeit')).toEqual(['mueller2001'])
    expect(keys('müller kant')).toEqual([])
  })

  it('forgives a slip where nothing is written so', () => {
    expect(keys('kosseleck')).toEqual(['koselleck1979'])
    expect(keys('kosel')).toEqual(['koselleck1979'])
    expect(keys('belege')).toEqual([])
  })

  it('knows whether somebody is called as a common word', () => {
    expect(isSomebody(WORKS, 'anders')).toBe(true)
    expect(isSomebody(WORKS, 'siehe')).toBe(false)
  })
})

describe('recentWorks', () => {
  it('has the work cited last before the caret first, each work once', () => {
    const works = [
      ['a', 10],
      ['b', 20],
      ['a', 30],
      ['c', 50],
      ['d', 60],
    ] as const
    expect(recentWorks(works, 40)).toEqual(['a', 'b', 'c', 'd'])
    expect(recentWorks(works, 0)).toEqual(['a', 'b', 'c', 'd'])
    expect(recentWorks([], 5)).toEqual([])
  })
})
