import { describe, expect, it } from 'vitest'
import { passageForm, passagePieces } from './passage'

const text = (pieces: { t: string }[]): string => pieces.map((piece) => piece.t).join('')

describe('passagePieces', () => {
  it('sets the place after the short form', () => {
    expect(text(passagePieces('Hdt.', '1,5'))).toBe('Hdt. 1,5')
    expect(text(passagePieces('KrV', ' A 51/B 75 '))).toBe('KrV A 51/B 75')
    // Words after a comma are a part of the place, as everything in the bracket is.
    expect(text(passagePieces('Arist. EN', '1094a, mit Kommentar'))).toBe(
      'Arist. EN 1094a, mit Kommentar',
    )
  })

  it('sets the place where the short form’s mark is', () => {
    expect(text(passagePieces('*', 'Joh 3,16'))).toBe('Joh 3,16')
    expect(text(passagePieces('* (LUT)', 'Joh 3,16'))).toBe('Joh 3,16 (LUT)')
    expect(text(passagePieces('Bibel, *', 'Joh 3,16'))).toBe('Bibel, Joh 3,16')
  })

  it('is the short form alone without a place, and nothing where only the mark is left', () => {
    expect(text(passagePieces('Hdt.', null))).toBe('Hdt.')
    expect(text(passagePieces('Hdt.', '  '))).toBe('Hdt.')
    expect(text(passagePieces('* (LUT)', null))).toBe('(LUT)')
    expect(passagePieces('*', null)).toEqual([])
    // What parted the place from the words around it goes with it.
    expect(text(passagePieces('StadtAF, C1 Ratsprotokolle 12, *', null))).toBe(
      'StadtAF, C1 Ratsprotokolle 12',
    )
    expect(text(passagePieces('Bibel, * (LUT)', ' '))).toBe('Bibel (LUT)')
    expect(text(passagePieces('*: Vulgata', null))).toBe('Vulgata')
    expect(text(passagePieces('StadtAF, C1 Ratsprotokolle 12, *', 'fol. 4r'))).toBe(
      'StadtAF, C1 Ratsprotokolle 12, fol. 4r',
    )
  })

  it('reads the place as Typst’s markup, which it is in the sheet', () => {
    expect(passagePieces('Hdt.', '1,5--7 _passim_')).toEqual([
      { t: 'Hdt. 1,5–7 ' },
      { t: 'passim', i: true },
    ])
  })
})

describe('passageForm', () => {
  it('leaves a citation without a passage as it is', () => {
    expect(passageForm('year', [false, false])).toEqual({ form: 'year', inText: false })
    expect(passageForm(null, [])).toEqual({ form: null, inText: false })
  })

  it('has the normal form, the sentence’s own words, and nothing for passages alone', () => {
    expect(passageForm(null, [true])).toEqual({ form: null, inText: false })
    expect(passageForm('prose', [true, true])).toEqual({ form: 'prose', inText: true })
    // A passage has no author and no year to name alone.
    for (const form of ['author', 'year', 'full'])
      expect(passageForm(form, [true])).toEqual({ form: 'prose', inText: true })
    expect(passageForm('none', [true])).toEqual({ form: 'none', inText: false })
  })

  it('is the normal form for passages among other works', () => {
    expect(passageForm('prose', [true, false])).toEqual({ form: null, inText: false })
    expect(passageForm('none', [true, false])).toEqual({ form: 'none', inText: false })
  })
})
