import { expect, it } from 'vitest'
import { excerptOf, wordSearch } from './search'

const TWO = 'Am Ende steht die Pause.\n\nDanach beginnt der Plan (S. 3).'

it('finds words across the end of a paragraph', () => {
  const search = wordSearch('Pause. Danach')!
  expect(search.has(TWO)).toBe(true)
  expect(search.places(TWO).map(({ from, to }) => TWO.slice(from, to))).toEqual([
    'Pause.\n\nDanach',
  ])
  expect(wordSearch('  pause.  \n danach ')!.has(TWO)).toBe(true)
})

it('does not find words that are only written together', () => {
  expect(wordSearch('und er')!.has('Ein Wunder')).toBe(false)
  expect(wordSearch('wund')!.has('Ein Wunder')).toBe(true)
})

it('takes signs as signs, and compares without accents and capitals', () => {
  expect(wordSearch('(s. 3)')!.has(TWO)).toBe(true)
  expect(wordSearch('.*')!.has(TWO)).toBe(false)
  expect(wordSearch('ETUDE')!.places('Eine Étude, noch eine Étude')).toHaveLength(2)
  // "ß" is folded to two letters: found, and not shown bold.
  expect(wordSearch('strasse')!.has('Die Straße')).toBe(true)
  expect(wordSearch('strasse')!.places('Die Straße')).toEqual([])
})

it('looks for nothing without words', () => expect(wordSearch(' \n')).toBeNull())

it('shows the piece of a text that was found, in whole words', () => {
  const words = Array.from({ length: 60 }, (_, i) => `wort${i}`).join(' ')
  const places = wordSearch('wort30')!.places(words)
  const excerpt = excerptOf(words, places)
  expect(excerpt.text).toMatch(/^… wort2\d .*wort30 .* wort\d+ …$/)
  expect(excerpt.places.map(({ from, to }) => excerpt.text.slice(from, to))).toEqual(['wort30'])
  expect(excerptOf('Nur dies.', [{ from: 0, to: 3 }]).text).toBe('Nur dies.')
  expect(excerptOf('Nichts.', []).text).toBe('')
})
