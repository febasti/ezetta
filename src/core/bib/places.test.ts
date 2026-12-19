import { describe, expect, it } from 'vitest'
import { asIndex, citedPlaces } from './places'

const at = (doc: string, what: string): number => doc.indexOf(what)

describe('citedPlaces', () => {
  it('reads the place of every citation, however it is written', () => {
    const doc =
      'Erst @kant[S. 7--9, kursiv], dann @kant und #cite(<kant>, supplement: [Kap. 3], form: "prose").\n'
    expect(
      citedPlaces(doc, [at(doc, '@kant[S'), at(doc, '@kant und'), at(doc, '#cite')], false),
    ).toEqual(['S. 7–9', '', 'Kap. 3'])
  })

  it('finds those in a footnote and in a caption', () => {
    const doc =
      'Text.#footnote[Siehe @kant[S. 4].]\n\n#figure(image("a.png"), caption: [Nach @kant[S. 5]]) <fig-a>\n'
    expect(citedPlaces(doc, [at(doc, '@kant[S. 4'), at(doc, '@kant[S. 5')], false)).toEqual([
      'S. 4',
      'S. 5',
    ])
  })

  it('takes all that the brackets of a passage hold', () => {
    const doc = 'So @hdt[1,5, 2].\n'
    expect(citedPlaces(doc, [at(doc, '@hdt')], true)).toEqual(['1,5, 2'])
  })

  it('has no place for a citation that is gone', () => {
    expect(citedPlaces('Nichts.\n', [3], false)).toEqual([''])
  })
})

describe('asIndex', () => {
  it('says the word of a kind once for the places that follow each other', () => {
    expect(asIndex(['S. 42', 'S. 90–94', 'Kap. 5', 'S. 7', '', 'S. 8'])).toEqual([
      'S. 42',
      '90–94',
      'Kap. 5',
      'S. 7',
      '',
      'S. 8',
    ])
  })

  it('leaves bare numbers and passages as they are', () => {
    expect(asIndex(['12', '14', '1,5'])).toEqual(['12', '14', '1,5'])
  })
})
