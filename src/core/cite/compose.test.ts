import { describe, expect, it } from 'vitest'
import {
  afterText,
  asTyped,
  composeSupplement,
  gapTexts,
  placeText,
  worksFromGaps,
} from './compose'

describe('the words between the chips of a citation', () => {
  it('are the words before the chip behind them, and after a semicolon the words after the one before', () => {
    const works = [
      { before: 'vgl.', after: 'dort mehr' },
      { before: 'anders', after: '' },
      { before: '', after: 'passim' },
    ]
    const gaps = gapTexts(works)
    expect(gaps).toEqual(['vgl.', 'dort mehr; anders', '', 'passim'])
    expect(worksFromGaps(gaps)).toEqual(works)
    expect(
      gapTexts([
        { before: '', after: 'dort mehr' },
        { before: '', after: '' },
      ]),
    ).toEqual(['', 'dort mehr;', ''])
    expect(worksFromGaps(['', 'dort mehr;', ''])).toEqual([
      { before: '', after: 'dort mehr' },
      { before: '', after: '' },
    ])
    expect(worksFromGaps(['  weitere   Belege bei '])).toEqual([])
    expect(gapTexts([])).toEqual([''])
  })
})

describe('the place in a chip', () => {
  it('is what the brackets hold without the words after it, and the brackets are both again', () => {
    expect(placeText('S. 7, dort mehr')).toBe('S. 7')
    expect(afterText('S. 7, dort mehr')).toBe('dort mehr')
    expect(placeText('14')).toBe('14')
    expect(placeText('passim')).toBe('')
    expect(afterText('passim')).toBe('passim')
    expect(placeText(null)).toBe('')
    expect(composeSupplement('S. 7', 'dort mehr')).toBe('S. 7, dort mehr')
    expect(composeSupplement('S. 7', '(mit Abbildung)')).toBe('S. 7 (mit Abbildung)')
    expect(composeSupplement('', 'passim')).toBe('passim')
    expect(composeSupplement(' ', '')).toBeNull()
    // A bracket without its partner is written as the character it is, not lost with the words.
    expect(composeSupplement('S. 7', 'dort mehr [S. 5')).toBe('S. 7, dort mehr \\[S. 5')
    expect(composeSupplement('', 'so] oder [so')).toBe('so\\] oder \\[so')
    expect(composeSupplement('S. 7', 'siehe [sic]')).toBe('S. 7, siehe [sic]')
  })

  it('shows a bracket that had to be escaped as it was typed, and leaves one that was meant', () => {
    expect(asTyped('dort mehr \\[S. 5')).toBe('dort mehr [S. 5')
    expect(asTyped('\\[sic\\]')).toBe('\\[sic\\]')
    expect(asTyped('S. 7')).toBe('S. 7')
  })
})

describe('the place of a passage', () => {
  it('is all the brackets hold, as it is written: no kind, and no words after it', () => {
    expect(placeText('Joh 3,16, mit Parallelen', true)).toBe('Joh 3,16, mit Parallelen')
    expect(afterText('1,5, dort mehr', true)).toBe('')
    expect(placeText(null, true)).toBe('')
  })
})
