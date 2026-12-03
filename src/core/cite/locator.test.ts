import { describe, expect, it } from 'vitest'
import { readSupplement, wordsAfter, writeSupplement } from './locator'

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

describe('writeSupplement', () => {
  const write = (kind: 'page' | 'verse' | 'line', place: string, after = '', before?: string) =>
    writeSupplement(
      { kind, place, after },
      'de',
      before === undefined ? undefined : readSupplement(before),
    )

  it('writes the kind of place as its word in the document’s language', () => {
    expect(write('page', '5')).toBe('S. 5')
    expect(write('verse', '3,16')).toBe('V. 3,16')
    expect(writeSupplement({ kind: 'line', place: '12', after: '' }, 'en')).toBe('l. 12')
  })

  it('keeps the word that is written while the kind stays, and writes a new kind’s own', () => {
    expect(write('page', '6–8', '', 'pp. 5')).toBe('pp. 6–8')
    expect(write('page', '15', '', '14')).toBe('15')
    expect(write('verse', '14', '', '14')).toBe('V. 14')
    expect(write('page', '14', '', 'Z. 14')).toBe('S. 14')
  })

  it('writes the words after the place behind it, and alone when there is no place', () => {
    expect(write('page', '5', 'dort weitere Belege')).toBe('S. 5, dort weitere Belege')
    expect(write('page', '5', '(mit Abbildung)')).toBe('S. 5 (mit Abbildung)')
    expect(write('page', '', 'passim')).toBe('passim')
    expect(write('page', ' ', '')).toBeNull()
  })

  it('gives back what it reads', () => {
    for (const text of [
      'S. 5',
      '14',
      'pp. 5–7',
      'S. 6, dort weitere Belege',
      'V. 3,16',
      'passim',
    ]) {
      const read = readSupplement(text)
      expect(
        writeSupplement(
          {
            kind: (read.label ?? 'page') as 'page',
            place: read.locator ?? '',
            after: wordsAfter(read),
          },
          'de',
          read,
        ),
      ).toBe(text)
    }
  })
})
