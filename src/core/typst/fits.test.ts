import { describe, expect, it } from 'vitest'
import { fitsIn, madeToFit } from './fits'

describe('fitsIn content', () => {
  const fits = (text: string): boolean => fitsIn('content', text)

  it('takes plain text, an empty field and paragraphs', () => {
    expect(fits('')).toBe(true)
    expect(fits('Ein Text, 5 € und 3 < 4.')).toBe(true)
    expect(fits('Absatz\n\nzweiter')).toBe(true)
  })

  it('refuses a lone backtick, but takes raw text that closes', () => {
    expect(fits('A `a')).toBe(false)
    expect(fits('A `a` Z')).toBe(true)
    expect(fits('A `` Z')).toBe(true)
    expect(fits('```\nx\n```')).toBe(true)
    expect(fits('```\nx\n`` ]')).toBe(false)
    expect(fits('A `]` Z')).toBe(true)
  })

  it('refuses a lone dollar sign, but takes a formula that closes', () => {
    expect(fits('A $')).toBe(false)
    expect(fits('A $a')).toBe(false)
    expect(fits('A $a$ Z')).toBe(true)
    expect(fits('A $x \\$ y$ Z')).toBe(true)
    expect(fits('A \\$ Z')).toBe(true)
  })

  it('refuses a bracket that does not pair up', () => {
    expect(fits('[')).toBe(false)
    expect(fits(']')).toBe(false)
    expect(fits('a [b')).toBe(false)
    expect(fits('a ]b')).toBe(false)
    expect(fits('] [')).toBe(false)
    expect(fits('[sic]')).toBe(true)
    expect(fits('a [b [c] d] e')).toBe(true)
  })

  it('takes an escaped bracket as text', () => {
    expect(fits('a \\] b')).toBe(true)
    expect(fits('a \\[ b')).toBe(true)
    expect(fits('\\[sic')).toBe(true)
  })

  it('refuses a backslash that would escape the closing bracket', () => {
    expect(fits('5\\')).toBe(false)
    expect(fits('5\\\\')).toBe(true)
    expect(fits('5\\\\\\')).toBe(false)
    expect(fits('a\\ b')).toBe(true)
    expect(fits('a \\u{41} b')).toBe(true)
    expect(fits('a \\u{41')).toBe(false)
  })

  it('refuses a comment that runs over the closing bracket or does not close', () => {
    expect(fits('a // b')).toBe(false)
    expect(fits('a // b\nc')).toBe(true)
    expect(fits('a /* b')).toBe(false)
    expect(fits('a /* b */ c')).toBe(true)
    expect(fits('a /* /* b */ c')).toBe(false)
    expect(fits('a */ b')).toBe(false)
  })

  it('reads links as Typst reads them', () => {
    expect(fits('siehe https://example.org/a_(b) und mehr')).toBe(true)
    expect(fits('siehe https://example.org/a.')).toBe(true)
    expect(fits('siehe https://example.org/]a')).toBe(false)
    expect(fits('siehe https://example.org/[a')).toBe(false)
    expect(fits('a://b c')).toBe(false)
  })

  it('reads embedded code', () => {
    expect(fits('#emph[x] y')).toBe(true)
    expect(fits('#footnote[Eine [Anmerkung].]')).toBe(true)
    expect(fits('5 #h(1em) 6 #sym.arrow.r x')).toBe(true)
    expect(fits('#link("https://example.org")[Seite]')).toBe(true)
    expect(fits('#cite(<kant>, form: "prose")')).toBe(true)
    expect(fits('#emph[a')).toBe(false)
    expect(fits('#f(')).toBe(false)
    expect(fits('#f(a]')).toBe(false)
    expect(fits('#"a')).toBe(false)
    expect(fits('#1 b')).toBe(true)
  })

  it('refuses a # that starts no expression, which takes the closing bracket at the end', () => {
    expect(fits('a#')).toBe(false)
    expect(fits('#emph[a]#')).toBe(false)
    expect(fits('x # y')).toBe(false)
  })

  it('reads a reference and a label by their names, which hold a colon', () => {
    expect(fits('@kant: b')).toBe(true)
    expect(fits('a <b> c')).toBe(true)
    expect(fits('@kanthttps://example.org/')).toBe(false)
    expect(fits('<https://example.org/')).toBe(false)
    expect(fits('ahttps://example.org/ b')).toBe(true)
  })

  it('reads a citation with a bracket as Typst does', () => {
    expect(fits('@kant[S. 5]')).toBe(true)
    expect(fits('@kant[S. 5')).toBe(false)
    expect(fits('#[vgl. @kant[S. 7]; anders @arendt]')).toBe(true)
  })

  it('refuses a text the app would read otherwise than Typst', () => {
    // Typst reads the bracket as part of the string, the app's argument reader as the closer.
    expect(fits('#"a]"')).toBe(false)
  })

  it('takes a lone star or underscore, which stays inside the block', () => {
    expect(fits('a *b')).toBe(true)
    expect(fits('a _b')).toBe(true)
  })
})

describe('fitsIn math', () => {
  const fits = (text: string): boolean => fitsIn('math', text)

  it('takes a formula with a command typed as in LaTeX', () => {
    expect(fits('x')).toBe(true)
    expect(fits('x \\alpha')).toBe(true)
    expect(fits('\\alpha + beta')).toBe(true)
  })

  it('refuses a backslash that would escape the closing dollar sign', () => {
    expect(fits('x \\')).toBe(false)
    expect(fits('x \\\\')).toBe(true)
    expect(fits('x\\ y')).toBe(true)
  })

  it('refuses a dollar sign inside', () => {
    expect(fits('a $ b')).toBe(false)
    expect(fits('a \\$ b')).toBe(true)
    // Typst reads it as a string; the app's parser ends the formula there.
    expect(fits('"a$"')).toBe(false)
  })

  it('takes brackets and backticks, which pair nothing in a formula', () => {
    expect(fits('[0, 1)')).toBe(true)
    expect(fits('a ] b')).toBe(true)
    expect(fits('`a')).toBe(true)
  })

  it('refuses a string, a comment or code that does not close', () => {
    expect(fits('"a')).toBe(false)
    expect(fits('"a" b')).toBe(true)
    expect(fits('a // b')).toBe(false)
    expect(fits('a /* b */ c')).toBe(true)
    expect(fits('#h(1em')).toBe(false)
    expect(fits('#h(1em) x')).toBe(true)
  })
})

describe('madeToFit', () => {
  const made = (text: string): string => {
    const out = madeToFit(text)
    expect(fitsIn('content', out)).toBe(true)
    return out
  }

  it('leaves a text that fits as it is', () => {
    expect(made('Ein Preis von $x$ und [so].')).toBe('Ein Preis von $x$ und [so].')
    expect(made('')).toBe('')
  })

  it('escapes a dollar sign that opens no formula', () => {
    expect(made('Der Preis betrug 5 $ pro Stück.')).toBe('Der Preis betrug 5 \\$ pro Stück.')
  })

  it('escapes a bracket without its partner, and keeps a pair', () => {
    expect(made('Kurz [sic und weiter')).toBe('Kurz \\[sic und weiter')
    expect(made('Kurz sic] und weiter')).toBe('Kurz sic\\] und weiter')
    expect(made('Goethe, [Faust] [Teil 1')).toBe('Goethe, [Faust] \\[Teil 1')
  })

  it('escapes a lone backtick and keeps raw text that closes', () => {
    expect(made('Die Taste ` hier')).toBe('Die Taste \\` hier')
    expect(made('`code` und ` allein')).toBe('`code` und \\` allein')
  })

  it('doubles a backslash at the end', () => {
    expect(made('a 5\\')).toBe('a 5\\\\')
  })

  it('escapes the start of a comment that does not close', () => {
    expect(made('und/*oder')).toBe('und\\/*oder')
    expect(made('siehe // hier')).toBe('siehe \\// hier')
  })

  it('escapes several signs where one is not enough', () => {
    expect(made('a [ b $ c')).toBe('a \\[ b \\$ c')
    expect(made('5 $ und ` und [')).toBe('5 \\$ und \\` und \\[')
  })

  it('makes a # fit that starts no expression at the end', () => {
    made('Nummer #')
  })
})
