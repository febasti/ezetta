import { describe, expect, it } from 'vitest'
import { findTargets, fitWord, inBookOrder, nearestFirst, placeAmong } from './targetSearch'
import type { Findable } from './targetSearch'

const t = (kind: Findable['kind'], text: string, title: string, sheet = 'Bilder'): Findable => ({
  kind,
  text,
  title,
  sheet,
})

const TARGETS = [
  t('sec', 'Abschnitt 8', 'Abbildungen, Tabellen und Formeln'),
  t('fig', 'Abbildung 3', 'Das Zeichen von Ezetta'),
  t('fig', 'Abbildung 4', 'Zwei Fenster'),
  t('fig', 'Abbildung 4a', 'Die Versionen'),
  t('sec', 'Abschnitt 8.1', 'Tabellen'),
  t('tbl', 'Tabelle 1', 'Die Abbildungen dieses Projekts'),
  t('tbl', 'Tabelle 2', 'Mittelwerte und Standardabweichungen'),
  t('eq', 'Gleichung (1)', 'x = 1/n'),
  t('lst', 'Listing 1', 'Der Mittelwert einer Liste'),
]

describe('fitWord', () => {
  it('fits the start of a word best, then the inside, then a slip of the keys', () => {
    expect(fitWord('zeich', TARGETS[1]!)).toBe(0)
    expect(fitWord('eichen', TARGETS[1]!)).toBe(1)
    expect(fitWord('mitelwert', TARGETS[6]!)).toBe(2)
    expect(fitWord('ezeta', TARGETS[1]!)).toBe(2)
    expect(fitWord('fenster', TARGETS[1]!)).toBe(-1)
  })
  it('reads a number as the number the reference prints', () => {
    expect(fitWord('4', TARGETS[2]!)).toBe(0)
    expect(fitWord('4', TARGETS[3]!)).toBe(1)
    expect(fitWord('4a', TARGETS[3]!)).toBe(0)
    expect(fitWord('(1)', TARGETS[7]!)).toBe(0)
    expect(fitWord('8.1', TARGETS[4]!)).toBe(0)
    expect(fitWord('8.1', TARGETS[0]!)).toBe(-1)
  })
  it('counts a word of the sheet less than one of the target itself', () => {
    expect(fitWord('bilder', TARGETS[1]!)).toBe(3)
    expect(fitWord('abbildungen', TARGETS[0]!)).toBe(0)
  })
  it('does not mind accents or case', () => {
    expect(fitWord('UBUNG', t('tbl', 'Tabelle 2', 'Vor und nach der Übung'))).toBe(0)
  })
})

describe('findTargets', () => {
  it('finds by the words of all, in one kind or every kind', () => {
    expect(findTargets(TARGETS, 'mitelwert', 'all').map((x) => x.text)).toEqual([
      'Tabelle 2',
      'Listing 1',
    ])
    expect(findTargets(TARGETS, 'mitelwert', 'tbl').map((x) => x.text)).toEqual(['Tabelle 2'])
    expect(findTargets(TARGETS, 'tab', 'tbl').map((x) => x.text)).toEqual([
      'Tabelle 1',
      'Tabelle 2',
    ])
  })
  it('puts the better fit first, and the nearer among equal fits', () => {
    expect(findTargets(TARGETS, 'abbildung 4', 'fig').map((x) => x.text)).toEqual([
      'Abbildung 4',
      'Abbildung 4a',
    ])
    const near = (_: Findable, index: number): number => Math.abs(index - 6)
    expect(findTargets(TARGETS, 'tabelle', 'tbl', near).map((x) => x.text)).toEqual([
      'Tabelle 2',
      'Tabelle 1',
    ])
  })
  it('finds nothing without words', () => {
    expect(findTargets(TARGETS, '  ', 'all')).toEqual([])
  })
})

describe('the order of the book and the writer in it', () => {
  const paths = ['a.typ', 'b.typ', 'c.typ']
  const all = [
    { path: 'b.typ', at: 40 },
    { path: 'a.typ', at: 5 },
    { path: 'b.typ', at: 10 },
    { path: 'c.typ', at: 0 },
  ]
  it('orders by the sheets, then by place', () => {
    expect(inBookOrder(all, paths)).toEqual([
      { path: 'a.typ', at: 5 },
      { path: 'b.typ', at: 10 },
      { path: 'b.typ', at: 40 },
      { path: 'c.typ', at: 0 },
    ])
  })
  it('places the writer before the first target after them', () => {
    const sorted = inBookOrder(all, paths)
    expect(placeAmong(sorted, paths, 'b.typ', 20)).toBe(2)
    expect(placeAmong(sorted, paths, 'b.typ', 0)).toBe(1)
    expect(placeAmong(sorted, paths, 'c.typ', 1)).toBe(4)
    expect(placeAmong(sorted, paths, 'a.typ', 0)).toBe(0)
  })
})

describe('nearestFirst', () => {
  it('begins at the writer and goes out to both sides', () => {
    expect(nearestFirst(['a', 'b', 'c', 'd', 'e'], 3)).toEqual(['d', 'c', 'e', 'b', 'a'])
    expect(nearestFirst(['a', 'b', 'c'], 3)).toEqual(['c', 'b', 'a'])
    expect(nearestFirst(['a', 'b', 'c'], -1)).toEqual(['a', 'b', 'c'])
  })
})

describe('a search that writes a label', () => {
  it('finds the kind by its prefix, and the target by the beginning of its label', () => {
    const labelled = { ...TARGETS[5]!, label: 'tbl-projekt' }
    expect(fitWord('tbl', labelled)).toBe(0)
    expect(fitWord('fig', labelled)).toBe(-1)
    expect(fitWord('tbl-pro', labelled)).toBe(0)
    expect(fitWord('tbl-x', labelled)).toBe(-1)
  })
})
