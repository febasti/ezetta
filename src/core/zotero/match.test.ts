import { expect, it } from 'vitest'
import { readLibrary } from '../bib/library'
import { matchWorks } from './match'
import type { ZoteroWork } from './model'

const { entries } = readLibrary({
  format: 'csl-json',
  text: JSON.stringify([
    {
      id: 'muster2001',
      type: 'book',
      title: 'Über das Messen der Städte',
      author: [{ family: 'Müster', given: 'A.' }],
      issued: { 'date-parts': [[2001]] },
    },
    { id: 'beispiel1999', type: 'article-journal', title: 'Zweites', DOI: '10.1234/AB.9' },
    {
      id: 'kurz2000',
      type: 'book',
      title: 'Einleitung',
      author: [{ family: 'Kurz' }],
      issued: { 'date-parts': [[2000]] },
    },
  ]),
})
const work = (more: Partial<ZoteroWork>): ZoteroWork => ({
  key: 'WORK0001',
  version: 1,
  collections: [],
  type: 'book',
  citationKey: null,
  doi: null,
  title: '',
  names: [],
  year: null,
  pages: null,
  ...more,
})
const found = (more: Partial<ZoteroWork>) => matchWorks([work(more)], entries).keys.get('WORK0001')

it('finds a work by its citation key, then by its DOI', () => {
  expect(found({ citationKey: 'muster2001' })).toBe('muster2001')
  expect(found({ citationKey: 'other', doi: 'https://doi.org/10.1234/ab.9' })).toBe('beispiel1999')
})

it('does not take the key of a work with another DOI', () => {
  expect(found({ citationKey: 'beispiel1999', doi: '10.1234/other' })).toBeUndefined()
})

it('finds a work by title, name and year together', () => {
  const same = { title: 'Uber das Messen der Stadte.', names: ['Muster'], year: '2001' }
  expect(found(same)).toBe('muster2001')
  expect(found({ ...same, year: '2002' })).toBeUndefined()
  expect(found({ ...same, names: ['Andere'] })).toBeUndefined()
  expect(found({ ...same, names: [] })).toBeUndefined()
})

it('does not guess by a short title, and names what it did not find', () => {
  const short = work({ title: 'Einleitung', names: ['Kurz'], year: '2000' })
  expect(matchWorks([short], entries)).toEqual({ keys: new Map(), unmatched: ['WORK0001'] })
})

it('does not choose between two works that look alike', () => {
  const twice = [entries[0]!, { ...entries[0]!, key: 'muster2001a' }]
  const same = work({ title: 'Über das Messen der Städte', names: ['Müster'], year: '2001' })
  expect(matchWorks([same], twice).unmatched).toEqual(['WORK0001'])
})
