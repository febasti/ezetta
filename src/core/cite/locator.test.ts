import { describe, expect, it } from 'vitest'
import { readSupplement, kindOfWord, leadingKind, typedPlace } from './locator'

describe('readSupplement', () => {
  it('reads the kind of place from the word before it, in German and English', () => {
    expect(readSupplement('S. 5')).toMatchObject({
      label: 'page',
      word: 'S.',
      locator: '5',
      suffix: '',
    })
    expect(readSupplement('pp. 5–7')).toMatchObject({
      label: 'page',
      word: 'pp.',
      locator: '5–7',
      suffix: '',
    })
    expect(readSupplement('V. 3,16')).toMatchObject({ label: 'verse', locator: '3,16', suffix: '' })
    expect(readSupplement('Z. 980a21')).toMatchObject({
      label: 'line',
      locator: '980a21',
      suffix: '',
    })
    expect(readSupplement('Kap. 3')).toMatchObject({ label: 'chapter', locator: '3', suffix: '' })
    expect(readSupplement('§ 12')).toMatchObject({ label: 'section', locator: '12', suffix: '' })
    expect(readSupplement('s. v. Aufklärung')).toMatchObject({
      label: 'sub-verbo',
      locator: 'Aufklärung',
      suffix: '',
    })
  })

  it('takes a place without a word for a page', () => {
    expect(readSupplement('14')).toEqual({ label: 'page', word: '', locator: '14', suffix: '' })
    expect(readSupplement('xii–xiv')).toMatchObject({
      label: 'page',
      locator: 'xii–xiv',
      suffix: '',
    })
  })

  it('tells the place from the words after it', () => {
    expect(readSupplement('S. 6, dort weitere Belege')).toMatchObject({
      label: 'page',
      locator: '6',
      suffix: ', dort weitere Belege',
    })
    expect(readSupplement('S. 5, 7 und 9')).toMatchObject({
      label: 'page',
      locator: '5, 7 und 9',
      suffix: '',
    })
    expect(readSupplement('S. 5, 2. Aufl.')).toMatchObject({
      label: 'page',
      locator: '5',
      suffix: ', 2. Aufl.',
    })
    expect(readSupplement('S. 5 f.')).toMatchObject({ label: 'page', locator: '5 f.', suffix: '' })
  })

  it('takes what is no place for words after the citation', () => {
    expect(readSupplement('passim')).toEqual({ label: null, locator: null, suffix: ', passim' })
    expect(readSupplement('(mit Abbildung)')).toEqual({
      label: null,
      locator: null,
      suffix: ' (mit Abbildung)',
    })
    expect(readSupplement('Seitenzahl fehlt')).toEqual({
      label: null,
      locator: null,
      suffix: ', Seitenzahl fehlt',
    })
  })

  it('takes words in brackets behind the place for words after it', () => {
    expect(readSupplement('S. 5 (mit Abbildung), auch dort')).toMatchObject({
      locator: '5',
      suffix: ' (mit Abbildung), auch dort',
    })
  })
})

describe('a word of one letter in the other case than a kind is spelled with', () => {
  const words = (text: string) => ({ label: null, locator: null, suffix: `, ${text}` })

  it('is words after the citation, unless a number follows it', () => {
    expect(readSupplement('s. auch Anm. 3')).toEqual(words('s. auch Anm. 3'))
    expect(readSupplement('s. dort')).toEqual(words('s. dort'))
    expect(readSupplement('s. o.')).toEqual(words('s. o.'))
    expect(readSupplement('s. d.')).toEqual(words('s. d.'))
    expect(readSupplement('s. im Anhang')).toEqual(words('s. im Anhang'))
    expect(readSupplement('z. B. S. 5')).toEqual(words('z. B. S. 5'))
    expect(readSupplement('v. a. Kap. 3')).toEqual(words('v. a. Kap. 3'))
    expect(readSupplement('v. Chr. verfasst')).toEqual(words('v. Chr. verfasst'))
    expect(readSupplement('N. N.')).toEqual(words('N. N.'))
  })

  it('is the kind before a number, in digits or in Roman numerals', () => {
    expect(readSupplement('s. 5')).toMatchObject({ label: 'page', word: 's.', locator: '5' })
    expect(readSupplement('s. A-12')).toMatchObject({ label: 'page', locator: 'A-12' })
    expect(readSupplement('P. xii')).toMatchObject({ label: 'page', locator: 'xii' })
    expect(readSupplement('s. IX, dort mehr')).toMatchObject({
      label: 'page',
      locator: 'IX',
      suffix: ', dort mehr',
    })
    expect(readSupplement('z. 3 f.')).toMatchObject({ label: 'line', locator: '3 f.' })
  })

  it('a word as its kind is spelled names the kind before anything', () => {
    expect(readSupplement('S. Vorwort')).toMatchObject({ label: 'page', locator: 'Vorwort' })
    expect(readSupplement('Kap. A')).toMatchObject({ label: 'chapter', locator: 'A' })
    expect(readSupplement('Buch Λ')).toMatchObject({ label: 'book', locator: 'Λ' })
    expect(readSupplement('Bl. A ij')).toMatchObject({ label: 'folio', locator: 'A ij' })
    expect(readSupplement('S.')).toEqual(words('S.'))
  })

  it("words spelled with a numeral's letters are no place by themselves", () => {
    expect(readSupplement('im Anhang')).toEqual(words('im Anhang'))
    expect(readSupplement('d. h.')).toEqual(words('d. h.'))
    expect(readSupplement('xii–xiv')).toMatchObject({ label: 'page', locator: 'xii–xiv' })
    expect(readSupplement('IV')).toMatchObject({ label: 'page', locator: 'IV' })
  })
})

describe('leadingKind', () => {
  it('reads the kind a place begins with, and how much of it names the kind', () => {
    expect(leadingKind('S. 7')).toEqual({ kind: 'page', length: 2 })
    expect(leadingKind('Verse 3–5')).toEqual({ kind: 'verse', length: 5 })
    expect(leadingKind('§ 5')).toEqual({ kind: 'section', length: 1 })
    expect(leadingKind('S. Vorwort')).toEqual({ kind: 'page', length: 2 })
  })

  it('knows a whole word while its place is still to come', () => {
    expect(leadingKind('S.')).toEqual({ kind: 'page', length: 2 })
    expect(leadingKind('Kap. ')).toEqual({ kind: 'chapter', length: 4 })
    expect(leadingKind('Seite ')).toEqual({ kind: 'page', length: 5 })
    expect(leadingKind('Seite')).toBeNull()
  })

  it('finds no kind in a number or in words', () => {
    for (const text of ['14', 'Vorwort', 'passim', '', 's. auch'])
      expect(leadingKind(text)).toBeNull()
  })
})

describe('kindOfWord', () => {
  it('is the kind a word names, with its full stop or without', () => {
    expect(kindOfWord('kap')).toBe('chapter')
    expect(kindOfWord('Kap. ')).toBe('chapter')
    expect(kindOfWord('s')).toBe('page')
    expect(kindOfWord('Seiten')).toBe('page')
    expect(kindOfWord('§')).toBe('section')
    expect(kindOfWord('kant')).toBeNull()
    expect(kindOfWord('')).toBeNull()
  })
})

describe('typedPlace', () => {
  it('takes a number for the place of the work it is typed behind', () => {
    for (const text of ['19', ' 19 ', '12–14, 20', '5 f.', '1977'])
      expect(typedPlace(text)).toBe(true)
  })

  it("takes a kind's word with its place, and an abbreviation that waits for its place", () => {
    for (const text of [
      'S. 19',
      'pp. 5–7',
      'Kap. A',
      '§ 5',
      'Seite 5',
      'Buch IV',
      'V. 3',
      'V. xii',
    ])
      expect(typedPlace(text)).toBe(true)
    for (const text of ['S.', 'Kap.', '§', 's. v.']) expect(typedPlace(text)).toBe(true)
  })

  it('leaves to the search what may be the name of a work', () => {
    for (const text of ['', 'kant', 'mc', 'xii', 'Vers', 'Seite', '1977 Eco', 's. auch Kant'])
      expect(typedPlace(text)).toBe(false)
    // A word spelled out, or of one letter, names a place only before a number.
    for (const text of ['Buch der Lieder', 'V. Woolf', 'Notes on Nationalism', 'p. bourdieu'])
      expect(typedPlace(text)).toBe(false)
  })
})
