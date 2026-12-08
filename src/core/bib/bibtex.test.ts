import { describe, expect, it } from 'vitest'
import { cslLibrary } from './csl'
import { latexToText, parseName } from './bibtex'
import { readLibrary } from './library'

describe('latexToText', () => {
  it('keeps the looks and the protected case of a title when asked to', () => {
    expect(latexToText('A {DNA} study of \\emph{Faust}')).toBe('A DNA study of Faust')
    expect(latexToText('A {DNA} study of \\emph{Faust}', true)).toBe(
      'A <span class="nocase">DNA</span> study of <i>Faust</i>',
    )
    expect(
      latexToText('{\\it Sein} und \\textbf{Zeit}, \\enquote{so} H\\textsubscript{2}O', true),
    ).toBe('<i>Sein</i> und <b>Zeit</b>, "so" H<sub>2</sub>O')
    // One span for a group, whatever is in it; an accent in braces is no protected word.
    expect(latexToText('{{B}erlin} und {\\"O}sterreich, {klein}', true)).toBe(
      '<span class="nocase">Berlin</span> und Österreich, klein',
    )
    expect(latexToText('{The }Title', true)).toBe('<span class="nocase">The</span> Title')
  })

  it('turns accents, special letters, and dashes into Unicode', () => {
    expect(latexToText('M{\\"u}ller')).toBe('Müller')
    expect(latexToText('Schr\\"{o}dinger')).toBe('Schrödinger')
    expect(latexToText('Caf\\\'e na\\"ive \\c{c}a \\v{S}koda')).toBe('Café naïve ça Škoda')
    expect(latexToText('Stra{\\ss}e \\o{} \\ae{} \\aa{}')).toBe('Straße ø æ å')
    // TeX swallows the space after a control word.
    expect(latexToText('\\o \\ae')).toBe('øæ')
    expect(latexToText('pages 12--15 and a---b')).toBe('pages 12–15 and a—b')
  })

  it('drops the braces that protect case, and keeps the text of formatting commands', () => {
    expect(latexToText('The {BibTeX} \\emph{format} \\& more \\%')).toBe(
      'The BibTeX format & more %',
    )
    expect(latexToText('a~b')).toBe('a b')
  })

  it('leaves ordinary Unicode alone', () => {
    expect(latexToText('Müller – Größe')).toBe('Müller – Größe')
  })
})

describe('parseName', () => {
  it('reads "Last, First" and "First Last"', () => {
    expect(parseName('Smith, John A.')).toEqual({
      family: 'Smith',
      given: 'John A.',
      literal: false,
    })
    expect(parseName('John A. Smith')).toEqual({
      family: 'Smith',
      given: 'John A.',
      literal: false,
    })
    expect(parseName('Smith')).toEqual({ family: 'Smith', given: '', literal: false })
  })

  it('keeps particles with the family name', () => {
    expect(parseName('Ludwig van Beethoven')).toMatchObject({
      family: 'van Beethoven',
      given: 'Ludwig',
    })
    expect(parseName('de la Cruz, Maria')).toMatchObject({ family: 'de la Cruz', given: 'Maria' })
  })

  it('reads the middle part of "Last, Jr, First" as a suffix and takes the first name last', () => {
    expect(parseName('King, Jr., Martin')).toMatchObject({ family: 'King', given: 'Martin' })
  })

  it('reads a braced name as an institution', () => {
    expect(parseName('{World Health Organization}')).toEqual({
      family: 'World Health Organization',
      given: '',
      literal: true,
    })
    expect(parseName('{A} {B}')?.literal).toBe(false)
  })

  it('reads accents in names', () => {
    expect(parseName('M{\\"u}ller, J{\\"o}rg')).toMatchObject({ family: 'Müller', given: 'Jörg' })
  })
})

const SAMPLE = `
% a comment line
@string{jcp = "Journal of Computational Physics"}
@comment{ignored @article{x, title={y}}}
@preamble{"\\newcommand{\\x}{y}"}

@article{smith2020,
  author  = {Smith, John and Jones, Mary and M{\\"u}ller, Jörg},
  title   = {A {Study} of Things: Part {II}},
  journal = jcp,
  year    = 2020,
  pages   = {1--10}
}

@book{doe2019,
  author = "Doe, Jane",
  title = "Short, titled",
  publisher = {Beispiel Verlag},
  date = {2019-05-03},
}

@techreport{who2021, author = {{World Health Organization}}, title = {Report}, year = {2021}}
@misc{many, author = {A, B and others}, title = {T}, year = {2018}}
@book{editors, editor = {Eder, Eva}, title = {Sammelband}, year = {2001}}
@online{noauthor, organization = {Amt}, title = {Seite}, year = {n.d.}}
`

describe('a BibTeX file as the editor shows it', () => {
  const { entries, problems } = readLibrary(SAMPLE)
  const get = (key: string) => entries.find((e) => e.key === key)!

  it('reads every entry and ignores comments, preambles, and strings', () => {
    expect(entries.map((e) => e.key)).toEqual([
      'smith2020',
      'doe2019',
      'who2021',
      'many',
      'editors',
      'noauthor',
    ])
    expect(problems).toEqual([])
  })

  it('reads authors, year, title, and where the work appeared', () => {
    expect(get('smith2020')).toMatchObject({
      type: 'article',
      year: '2020',
      title: 'A Study of Things: Part II',
      container: 'Journal of Computational Physics',
      etAl: false,
    })
    expect(get('smith2020').authors.map((a) => a.family)).toEqual(['Smith', 'Jones', 'Müller'])
  })

  it('reads a # in a quoted value as a character, and joins values with one outside', () => {
    const { items } = cslLibrary(
      '@string{jcp = "Journal of Physics"}\n@article{a, title = "T", journal = jcp # " B", url = "https://example.org/page#section", year = 2020}',
      new Set(['a']),
      'en',
    )
    expect(items[0]).toMatchObject({
      URL: 'https://example.org/page#section',
      'container-title': 'Journal of Physics B',
    })
  })

  it('reads quoted values with commas, and the year from a date', () => {
    expect(get('doe2019')).toMatchObject({
      title: 'Short, titled',
      year: '2019',
      container: 'Beispiel Verlag',
    })
  })

  it('reads institutions, "and others", editors, and organizations', () => {
    expect(get('who2021').authors).toEqual([
      { family: 'World Health Organization', given: '', literal: true },
    ])
    expect(get('many')).toMatchObject({ etAl: true })
    expect(get('many').authors).toHaveLength(1)
    expect(get('editors').authors).toEqual([])
    expect(get('editors').editors[0]!.family).toBe('Eder')
    // An organization brings a work out; it is its author only where the file says so.
    expect(get('noauthor').authors).toEqual([])
    expect(get('noauthor').container).toBe('Amt')
  })

  it('keeps a year that is not a number', () => {
    expect(get('noauthor').year).toBe('n.d.')
  })

  it('skips a damaged entry and a repeated key, and says where', () => {
    const result = readLibrary(
      '@article{a, title={Ok}, year={2000}}\n@article{b, title={Open\n@article{a, title={Twice}}\n@book{c, title={Fine}}',
    )
    expect(result.entries.map((e) => e.key)).toEqual(['a', 'c'])
    expect(result.problems).toEqual([
      { kind: 'unclosed', line: 2 },
      { kind: 'duplicate', line: 3, key: 'a' },
    ])
  })

  it('reads an empty or meaningless file as an empty library', () => {
    expect(readLibrary('')).toEqual({ entries: [], problems: [] })
    expect(readLibrary('just some text with an @ sign')).toEqual({ entries: [], problems: [] })
  })

  it('handles entries in round brackets and keys with colons', () => {
    const result = readLibrary('@book(key:1, title = {X}, year = {1999})')
    expect(result.entries[0]).toMatchObject({ key: 'key:1', year: '1999' })
  })
})
