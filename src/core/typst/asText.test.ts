import { describe, expect, it } from 'vitest'
import { textMarks } from './asText'
import { parseTypst } from './parser'

/** `doc` with a backslash at every place found, as the export writes its copy. */
const escaped = (doc: string): string => {
  let out = doc
  for (const at of textMarks(parseTypst(doc), doc).reverse())
    out = `${out.slice(0, at)}\\${out.slice(at)}`
  return out
}

describe('textMarks', () => {
  it('finds the @ of an e-mail address, and none of a citation or a reference', () => {
    expect(escaped('Mail an name@example.com bitte.')).toBe('Mail an name\\@example.com bitte.')
    expect(escaped('Siehe @kant1781[S. 5] und (@weber).')).toBe(
      'Siehe @kant1781[S. 5] und (@weber).',
    )
    expect(escaped('Schon so: name\\@example.com')).toBe('Schon so: name\\@example.com')
    expect(escaped('a@ b und a @b')).toBe('a@ b und a @b')
  })

  it('finds the slashes of an address that is no web address', () => {
    expect(escaped('Siehe ftp://host/pub und mehr.')).toBe('Siehe ftp:\\//host/pub und mehr.')
    expect(escaped('Lokal: file:///Users/x')).toBe('Lokal: file:\\///Users/x')
    expect(escaped('Im Netz: https://example.org/a//b und http://b.c')).toBe(
      'Im Netz: https://example.org/a//b und http://b.c',
    )
    // A comment stays a comment.
    expect(escaped('Text // eine Notiz: //mehr')).toBe('Text // eine Notiz: //mehr')
  })

  it('finds what is markup behind the link Typst makes of an address', () => {
    expect(escaped('Siehe https://de.wikipedia.org/wiki/Köln#Geschichte und mehr.')).toBe(
      'Siehe https://de.wikipedia.org/wiki/Köln\\#Geschichte und mehr.',
    )
    expect(escaped('https://example.org/a_b#c*d und https://example.org/ü_x*y')).toBe(
      'https://example.org/a_b#c*d und https://example.org/ü\\_x\\*y',
    )
  })

  it('leaves code, math, raw text and comments as they are', () => {
    for (const doc of [
      '`name@example.com und ftp://x`',
      '$a@b$',
      '/* name@example.com ftp://x */',
      '#link("mailto:name@example.com")[Post]',
      '#image("smb://server/a@b.png")',
    ])
      expect(escaped(doc)).toBe(doc)
    // In the words of a link and of a footnote it is text again.
    expect(escaped('#link("mailto:a@b.de")[a@b.de]')).toBe('#link("mailto:a@b.de")[a\\@b.de]')
    expect(escaped('Wort#footnote[Frag bei x@y.org]')).toBe('Wort#footnote[Frag bei x\\@y.org]')
  })
})
