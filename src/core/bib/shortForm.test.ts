import { describe, expect, it } from 'vitest'
import { cslLibrary } from './csl'
import { cslJsonToBib, parseCslJson } from './cslJson'
import { namesEdition, shortFormOf } from './shortForm'

describe('shortFormOf', () => {
  it('is the label a work is cited by, and none for a work without one', () => {
    expect(shortFormOf({ id: 'hdt', type: 'classic', 'citation-label': ' Hdt. ' })).toBe('Hdt.')
    expect(shortFormOf({ id: 'kant', type: 'book', title: 'Kritik' })).toBeNull()
    expect(shortFormOf({ id: 'leer', type: 'book', 'citation-label': '  ' })).toBeNull()
    expect(shortFormOf(undefined)).toBeNull()
  })

  it('is not the work’s own key, which some exports write as the label', () => {
    expect(shortFormOf({ id: 'kant1998', type: 'book', 'citation-label': 'kant1998' })).toBeNull()
  })

  it('is read from the line an export leaves in the note', () => {
    const note = 'Type: classic\nCitation Label: * (LUT)\nDOI: 10.1/x'
    expect(shortFormOf({ id: 'bibel', type: 'book', note })).toBe('* (LUT)')
    expect(shortFormOf({ id: 'bibel', type: 'book', note: 'citation-label:KrV' })).toBe('KrV')
    // The variable itself comes first; a note that only speaks of a label is none.
    expect(shortFormOf({ id: 'a', type: 'book', 'citation-label': 'EN', note })).toBe('EN')
    expect(
      shortFormOf({ id: 'a', type: 'book', note: 'Zum citation label: siehe dort' }),
    ).toBeNull()
  })

  it('comes from a BibLaTeX file’s shorthand, and goes back into one', () => {
    const { items } = cslLibrary('@book{krv, author={Kant, Immanuel}, shorthand={KrV}}', null, 'de')
    expect(shortFormOf(items[0])).toBe('KrV')
    const works = parseCslJson(
      JSON.stringify([
        { id: 'hdt', type: 'classic', 'citation-label': 'Hdt.' },
        // BibLaTeX knows no mark for the place: such a work has no shorthand there.
        { id: 'bibel', type: 'book', title: 'Die Bibel', 'citation-label': '*' },
      ]),
    ).items
    const bib = cslJsonToBib(works)
    expect(bib).toContain('shorthand = {Hdt.}')
    expect(bib.match(/shorthand/g)).toHaveLength(1)
  })
})

describe('namesEdition', () => {
  it('is true for a work with an editor, a translator or a publisher, or an archive that keeps it', () => {
    expect(namesEdition({ id: 'a', type: 'classic', author: [{ literal: 'Herodot' }] })).toBe(false)
    expect(namesEdition({ id: 'a', type: 'classic', publisher: ' ' })).toBe(false)
    expect(namesEdition({ id: 'a', type: 'classic', editor: [] })).toBe(false)
    expect(namesEdition({ id: 'a', type: 'classic', publisher: 'Clarendon' })).toBe(true)
    expect(namesEdition({ id: 'a', type: 'classic', translator: [{ family: 'Voß' }] })).toBe(true)
    expect(namesEdition({ id: 'a', type: 'manuscript', archive: 'Stadtarchiv Freiburg' })).toBe(
      true,
    )
    // A shelf mark alone names no archive.
    expect(namesEdition({ id: 'a', type: 'manuscript', archive_location: 'C1 12' })).toBe(false)
    expect(namesEdition(undefined)).toBe(false)
  })
})
