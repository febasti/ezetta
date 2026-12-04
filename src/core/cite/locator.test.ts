import { describe, expect, it } from 'vitest'
import { readSupplement, typedKind } from './locator'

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

describe('typedKind', () => {
  it('reads the kind a typed place begins with, and keeps the word as typed', () => {
    expect(typedKind('V. 3')).toEqual({ kind: 'verse', word: 'V.', rest: '3' })
    expect(typedKind('Seiten 5–7')).toEqual({ kind: 'page', word: 'Seiten', rest: '5–7' })
    expect(typedKind('§ 5')).toEqual({ kind: 'section', word: '§', rest: '5' })
    expect(typedKind('V.')).toEqual({ kind: 'verse', word: 'V.', rest: '' })
    expect(typedKind('Vers ')).toEqual({ kind: 'verse', word: 'Vers', rest: '' })
  })

  it('waits while the word may still become a longer one', () => {
    expect(typedKind('S.')).toBeNull()
    expect(typedKind('S. ')).toBeNull()
    expect(typedKind('S. 1')).toEqual({ kind: 'page', word: 'S.', rest: '1' })
    expect(typedKind('s. v')).toBeNull()
    expect(typedKind('s. v. Freiheit')).toEqual({
      kind: 'sub-verbo',
      word: 's. v.',
      rest: 'Freiheit',
    })
    expect(typedKind('Vers')).toBeNull()
    expect(typedKind('Verse 3')).toEqual({ kind: 'verse', word: 'Verse', rest: '3' })
  })

  it('finds no kind in a place that names none', () => {
    expect(typedKind('14')).toBeNull()
    expect(typedKind('Vorwort')).toBeNull()
    expect(typedKind('')).toBeNull()
  })
})
