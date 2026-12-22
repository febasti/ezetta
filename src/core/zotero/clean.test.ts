import { describe, expect, it } from 'vitest'
import { cleanText } from './clean'

const text = (raw: string): string => cleanText(raw).text

describe('cleaning the words of a mark', () => {
  it('puts a word together that a line had divided, and says which', () => {
    expect(cleanText('die Öffent- lichkeit der Städte')).toEqual({
      text: 'die Öffentlichkeit der Städte',
      joined: ['Öffentlichkeit'],
      digits: [],
    })
    expect(text('die Öffent-\nlichkeit')).toBe('die Öffentlichkeit')
    expect(text('das Ver¬ halten')).toBe('das Verhalten')
    expect(text('das Ver\u00ad halten')).toBe('das Verhalten')
  })

  it('leaves a hyphen that stands for a part to come', () => {
    for (const phrase of [
      'Vor- und Nachteile',
      'Ein- oder Ausgang',
      'Haupt- bzw. Nebensatz',
      'two- or threefold',
      'zwei- bis dreimal',
      'Vor-, Haupt- und Nebensatz',
    ])
      expect(cleanText(phrase)).toEqual({ text: phrase, joined: [], digits: [] })
  })

  it('does not take the beginning of a longer word for such a part', () => {
    expect(text('die Ge- oderstraße')).toBe('die Geoderstraße')
  })

  it('takes only the space out of a compound of two names', () => {
    expect(cleanText('der Nord- Süd-Konflikt')).toMatchObject({
      text: 'der Nord-Süd-Konflikt',
      joined: [],
    })
  })

  it('makes one space of several, and of a line break', () => {
    expect(text('  zwei  Worte\nund\u00a0 noch\r\neins ')).toBe('zwei Worte und noch eins')
    expect(text('ein Absatz\n \n der nächste')).toBe('ein Absatz\n\nder nächste')
    expect(text('ein\u200bWort')).toBe('einWort')
  })

  it('tells a number that sticks to a word, and leaves it', () => {
    const { text: clean, digits } = cleanText('So sah es die  Stadt12 selbst.3 Danach')
    expect(clean).toBe('So sah es die Stadt12 selbst.3 Danach')
    expect(digits.map(({ at, length }) => clean.slice(at, at + length))).toEqual(['12', '3'])
    expect(cleanText('„ein Zitat“7').digits).toHaveLength(1)
  })

  it('does not take numbers of the text for marks of notes', () => {
    for (const phrase of ['im Jahr 1903.', '3.14 und 1,5', 'siehe Abb.3', 'pp.12', 'von 12 Uhr'])
      expect(cleanText(phrase).digits, phrase).toEqual([])
  })
})
