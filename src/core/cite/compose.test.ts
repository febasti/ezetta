import { describe, expect, it } from 'vitest'
import {
  afterText,
  composeSupplement,
  gapTexts,
  placeParts,
  placeText,
  placeUnder,
  searchIn,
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

describe('searchIn', () => {
  const works = ['kant kritik der reinen vernunft 1998', 'anders die antiquiertheit 1956']
  const finds = (query: string): boolean =>
    query !== '' &&
    works.some((work) =>
      query
        .toLowerCase()
        .split(/\s+/)
        .every((w) => work.includes(w)),
    )

  it('searches with the last words that find a work, and leaves the words before them', () => {
    expect(searchIn('vgl. kant', finds)).toEqual({ query: 'kant', lead: 'vgl. ' })
    expect(searchIn('kant 1998', finds)).toEqual({ query: 'kant 1998', lead: '' })
    expect(searchIn('weitere Belege bei', finds)).toBeNull()
    expect(searchIn('dort mehr; anders kant', finds)).toEqual({
      query: 'kant',
      lead: 'dort mehr; anders ',
    })
    // A word that is a name too finds its work, until more is typed.
    expect(searchIn('anders', finds)).toEqual({ query: 'anders', lead: '' })
  })

  it('takes everything after an @ for the search', () => {
    expect(searchIn('vgl. @kritik vernunft', finds)).toEqual({
      query: 'kritik vernunft',
      lead: 'vgl. ',
    })
    expect(searchIn('@', finds)).toEqual({ query: '', lead: '' })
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

  it('is shown in its parts: the kind, the word as written, and the place', () => {
    expect(placeParts('S. 7, dort mehr')).toEqual({ kind: 'page', word: 'S.', place: '7' })
    expect(placeParts('Verse 3–5')).toEqual({ kind: 'verse', word: 'Verse', place: '3–5' })
    expect(placeParts('14')).toEqual({ kind: 'page', word: '', place: '14' })
    expect(placeParts('passim')).toEqual({ kind: 'page', word: '', place: '' })
    expect(placeParts(null)).toEqual({ kind: 'page', word: '', place: '' })
  })

  it('is written with the word of its kind, so that it is read as a place again', () => {
    expect(placeUnder('S.', '14', 'de')).toBe('S. 14')
    expect(placeUnder('V.', '3,16', 'de')).toBe('V. 3,16')
    // A bare number stays bare; what is no number gets the page's word.
    expect(placeUnder('', '15', 'de')).toBe('15')
    expect(placeUnder('', 'Vorwort', 'de')).toBe('S. Vorwort')
    expect(placeUnder('', 'Vorwort', 'en')).toBe('p. Vorwort')
    expect(placeUnder('S.', ' ', 'de')).toBe('')
    // Half-typed places are places too: nothing of them becomes words after the work.
    for (const typed of ['S', 'S.', 'x', 'Vorw']) {
      const written = composeSupplement(placeUnder('S.', typed, 'de'), 'dort mehr')
      expect(placeParts(written).place).toBe(typed)
      expect(afterText(written)).toBe('dort mehr')
    }
  })
})

describe('the place of a passage', () => {
  it('is all the brackets hold, as it is written: no kind, and no words after it', () => {
    expect(placeText('Joh 3,16, mit Parallelen', true)).toBe('Joh 3,16, mit Parallelen')
    expect(placeParts(' A 51/B 75 ', true)).toEqual({ kind: 'page', word: '', place: 'A 51/B 75' })
    expect(afterText('1,5, dort mehr', true)).toBe('')
    expect(placeText(null, true)).toBe('')
  })

  it('is written as it is typed, with no word of a kind before it', () => {
    // A place that is no number would get the page's word in an ordinary citation.
    expect(placeUnder('', 'Joh 3,16', 'de')).toBe('S. Joh 3,16')
    expect(placeUnder('', ' Joh 3,16 ', 'de', true)).toBe('Joh 3,16')
    expect(placeUnder('V.', '1,5', 'de', true)).toBe('1,5')
    expect(placeUnder('', '  ', 'de', true)).toBe('')
  })
})
