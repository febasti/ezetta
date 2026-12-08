import { describe, expect, it } from 'vitest'
import { linkEnd } from './links'

const link = (text: string): string => text.slice(0, linkEnd(text, 0))

describe('linkEnd', () => {
  it('ends the link where Typst does', () => {
    expect(link('https://example.org/a_b#c?d=1&e=2 und')).toBe('https://example.org/a_b#c?d=1&e=2')
    expect(link('https://example.org/seite. Dann')).toBe('https://example.org/seite')
    expect(link('https://de.wikipedia.org/wiki/Köln#Geschichte')).toBe(
      'https://de.wikipedia.org/wiki/K',
    )
    expect(link('https://en.wikipedia.org/wiki/Foo_(bar)) und')).toBe(
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    )
    expect(link('https://example.org/a]b')).toBe('https://example.org/a')
  })
})
