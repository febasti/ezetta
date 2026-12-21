import { describe, expect, it } from 'vitest'
import { libraryMark, markedWork } from '../testing/fakeMarks'
import { stem, suggestIndex } from './suggest'

const works = [
  markedWork('muster2001', [
    libraryMark('UHREN001', 'Wenn alle Uhren in den Großstädten falsch gehen, steht der Verkehr.'),
    libraryMark('PLAN0001', 'Der Fahrplan ist das Gedächtnis der Eisenbahn.'),
    libraryMark('WALD0001', 'Im Wald sind die Bäume höher als die Häuser.'),
    libraryMark('NOTIZ001', '', 3, {
      comment: 'Zur Eisenbahn: Fahrpläne vergleichen',
      kind: 'note',
    }),
  ]),
]
const index = suggestIndex(works)
const keys = (paragraph: string, except: string[] = []) =>
  index.suggest(paragraph, { most: 3, except: new Set(except) }).map(({ key }) => key)

describe('the marks that fit a paragraph', () => {
  it('share words with it, in another form too', () => {
    expect(keys('Der Verkehr der Großstadt hängt an der Uhr.')).toEqual(['UHREN001'])
    expect(keys('Die Fahrpläne der Eisenbahnen waren gedruckt.').sort()).toEqual([
      'NOTIZ001',
      'PLAN0001',
    ])
  })

  it('are none for a paragraph that shares only one word, or common ones', () => {
    expect(keys('Ein Baum steht da.')).toEqual([])
    expect(keys('Wenn das alle so sind, ist das auch für die anderen so.')).toEqual([])
    expect(keys('')).toEqual([])
  })

  it('are none for words that many marks have, in a library of many', () => {
    const many = Array.from({ length: 400 }, (_, i) =>
      libraryMark(`VIELE${i}`, `Heute sagt jemand etwas über Sache${i} und Ding${i}.`),
    )
    const large = suggestIndex([markedWork('viele', many)])
    const ask = (paragraph: string) => large.suggest(paragraph, { most: 3, except: new Set() })
    expect(ask('Heute sagt das jemand.')).toEqual([])
    expect(ask('Heute geht es um Sache7 und Ding7.')[0]?.key).toBe('VIELE7')
  })

  it('leave out those that are used', () => {
    expect(keys('Die Fahrpläne der Eisenbahnen.', ['NOTIZ001'])).toEqual(['PLAN0001'])
  })

  it('show the words they share', () => {
    const [found] = index.suggest('Der Verkehr der Großstadt.', { most: 1, except: new Set() })
    const text = works[0]!.marks[0]!.text
    expect(found?.shared.map(({ from, to }) => text.slice(from, to))).toEqual([
      'Großstädten',
      'Verkehr',
    ])
  })
})

it('compares words without their endings', () => {
  expect(stem('Fahrpläne')).toBe(stem('Fahrplan'))
  expect(stem('Häuser')).toBe(stem('haus'))
  expect(stem('walking')).toBe(stem('walks'))
  for (const none of ['und', 'The', '1903', 'ab']) expect(stem(none)).toBeNull()
})
