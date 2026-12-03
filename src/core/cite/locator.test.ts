import { describe, expect, it } from 'vitest'
import { readSupplement } from './locator'

describe('readSupplement', () => {
  it('reads the kind of place from the word before it, in German and English', () => {
    expect(readSupplement('S. 5')).toEqual({ label: 'page', locator: '5', suffix: '' })
    expect(readSupplement('pp. 5–7')).toEqual({ label: 'page', locator: '5–7', suffix: '' })
    expect(readSupplement('V. 3,16')).toEqual({ label: 'verse', locator: '3,16', suffix: '' })
    expect(readSupplement('Z. 980a21')).toEqual({ label: 'line', locator: '980a21', suffix: '' })
    expect(readSupplement('Kap. 3')).toEqual({ label: 'chapter', locator: '3', suffix: '' })
    expect(readSupplement('§ 12')).toEqual({ label: 'section', locator: '12', suffix: '' })
    expect(readSupplement('s. v. Aufklärung')).toEqual({
      label: 'sub-verbo',
      locator: 'Aufklärung',
      suffix: '',
    })
  })

  it('takes a place without a word for a page', () => {
    expect(readSupplement('14')).toEqual({ label: 'page', locator: '14', suffix: '' })
    expect(readSupplement('xii–xiv')).toEqual({ label: 'page', locator: 'xii–xiv', suffix: '' })
  })

  it('tells the place from the words after it', () => {
    expect(readSupplement('S. 6, dort weitere Belege')).toEqual({
      label: 'page',
      locator: '6',
      suffix: ', dort weitere Belege',
    })
    expect(readSupplement('S. 5, 7 und 9')).toEqual({
      label: 'page',
      locator: '5, 7 und 9',
      suffix: '',
    })
    expect(readSupplement('S. 5, 2. Aufl.')).toEqual({
      label: 'page',
      locator: '5',
      suffix: ', 2. Aufl.',
    })
    expect(readSupplement('S. 5 f.')).toEqual({ label: 'page', locator: '5 f.', suffix: '' })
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
})
