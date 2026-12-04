import { describe, expect, it } from 'vitest'
import { cslWords, plainWords, typstPieces } from './words'

describe('the words of a citation as a citation style gets them', () => {
  it('reads the shorthands as the signs they print', () => {
    expect(plainWords('S. 5--7')).toBe('S. 5–7')
    expect(plainWords('S.~5 f.')).toBe('S.\u00A05 f.')
    expect(plainWords('a --- b ...')).toBe('a — b …')
  })

  it('takes the backslash off an escaped character', () => {
    expect(plainWords('S. 5\\, 7 \\@ \\# \\[x\\] \\u{41}')).toBe('S. 5, 7 @ # [x] A')
  })

  it('reads what is emphasised as a look, when it is closed', () => {
    expect(typstPieces('vgl. _etwa_ hier')).toEqual([
      { t: 'vgl. ' },
      { t: 'etwa', i: true },
      { t: ' hier' },
    ])
    expect(cslWords('*fett* und #emph[kursiv], #smallcaps[Kant] 1#super[2]')).toBe(
      '<b>fett</b> und <i>kursiv</i>, <sc>Kant</sc> 1<sup>2</sup>',
    )
    expect(cslWords('_a *b*_')).toBe('<i>a </i><b><i>b</i></b>')
    // A star that nothing closes is a star, an underscore in a word a letter.
    expect(cslWords('S. 5* und a_b, c_d')).toBe('S. 5* und a_b, c_d')
  })

  it('leaves what it does not know as it is written', () => {
    expect(plainWords('S. 5 #link("x")[y] $a$')).toBe('S. 5 #link("x")[y] $a$')
  })
})
