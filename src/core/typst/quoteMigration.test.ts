import { describe, expect, it } from 'vitest'
import { convertOldQuotes } from './quoteMigration'

const convert = (doc: string, blockMarks = false): string =>
  convertOldQuotes(doc, { blockMarks }).text

describe('old quotes written as quotation marks', () => {
  it('writes a quote in the text in double marks', () => {
    expect(convertOldQuotes('Kant: #quote[Sapere aude] @kant1784.', { blockMarks: false })).toEqual(
      { text: 'Kant: "Sapere aude" @kant1784.', converted: 1, kept: 0 },
    )
  })

  it('writes a quote in a quote in single marks, as Typst nested them', () => {
    expect(convert('Er sagte #quote[a #quote[b] c] dort.')).toBe(`Er sagte "a 'b' c" dort.`)
    expect(convert('#quote[a #quote[b #quote[c] d] e]')).toBe(`"a 'b "c" d' e"`)
    expect(convert('#quote[a #quote[b]] x')).toBe(`"a 'b'" x`)
  })

  it('keeps the double marks of an old quote inside typed marks, as Typst printed them', () => {
    expect(convert('"a #quote[b] c"')).toBe('"a "b" c"')
    expect(convert("'x #quote[a] y'")).toBe(`'x "a" y'`)
    expect(convert('#quote[a "b" c]')).toBe('"a "b" c"')
  })

  it('reads the marks around a quote as they stand', () => {
    expect(convert('x#quote[a]y')).toBe('x"a"y')
    expect(convert('12" und #quote[a] x')).toBe('12" und "a" x')
    expect(convert('(#quote[a])')).toBe('("a")')
    expect(convert('#quote[a]. und #quote[b], dann')).toBe('"a". und "b", dann')
    expect(convert('#quote[1989] x')).toBe('"1989" x')
    expect(convert('#quote[] x')).toBe('"" x')
    expect(convert('#quote[a\nb] x')).toBe('"a\nb" x')
  })

  it('puts space at the edges of a quote outside its marks', () => {
    expect(convert('x #quote[ a ] y')).toBe('x  "a"  y')
  })

  it('starts afresh in a note, and nests in a block quote only when it has marks', () => {
    expect(convert('#quote[a#footnote[n #quote[f]] c]')).toBe('"a#footnote[n "f"] c"')
    const block = '#quote(block: true)[x #quote[y] z]'
    expect(convert(block)).toBe('#quote(block: true)[x "y" z]')
    expect(convert(block, true)).toBe(`#quote(block: true)[x 'y' z]`)
    expect(convert(`${block} <epigraph>`, true)).toBe('#quote(block: true)[x "y" z] <epigraph>')
  })

  it('writes the quotes in table cells and captions, each a text of its own', () => {
    expect(convert('#table(columns: 2, [#quote[A]], table.cell(colspan: 2)[x #quote[B]])')).toBe(
      '#table(columns: 2, ["A"], table.cell(colspan: 2)[x "B"])',
    )
    expect(convert('#figure(image("a.png"), caption: [Nach #quote[Kant]]) <fig-a>')).toBe(
      '#figure(image("a.png"), caption: [Nach "Kant"]) <fig-a>',
    )
  })

  it('leaves a quote that would not print the same, and says so', () => {
    // An apostrophe right behind the opening mark would open a single quotation.
    expect(convertOldQuotes("#quote['s Haus] x", { blockMarks: false })).toEqual({
      text: "#quote['s Haus] x",
      converted: 0,
      kept: 1,
    })
    // A closing mark right after an opening bracket would open a quotation.
    const bracket = '#quote[siehe (] x'
    expect(convert(bracket)).toBe(bracket)
    // A paragraph inside the quote ends the marks' pairing.
    const broken = '#quote[a\n\nb] x'
    expect(convert(broken)).toBe(broken)
  })

  it('leaves only what cannot print the same, and writes the rest', () => {
    const doc = "#quote[a] und #quote['s b]\n\nDann #quote[c]."
    expect(convertOldQuotes(doc, { blockMarks: false })).toEqual({
      text: `"a" und #quote['s b]\n\nDann "c".`,
      converted: 2,
      kept: 1,
    })
  })

  it('leaves quotes with arguments or a label, and other forms', () => {
    for (const doc of [
      '#quote(attribution: [Kant])[a] x',
      '#quote[a] <q> x',
      '#quote[a][b] x',
      '$#quote[a]$',
      '`#quote[a]`',
      '/* #quote[a] */',
      '#quote(block: true)[a]',
    ])
      expect(convert(doc)).toBe(doc)
  })

  it('writes nothing in a text without old quotes', () => {
    const doc = 'Er sagte "Hallo" und ging.'
    expect(convertOldQuotes(doc, { blockMarks: false })).toEqual({
      text: doc,
      converted: 0,
      kept: 0,
    })
  })

  it('leaves no mark of the text printing otherwise', () => {
    const doc = `Sie rief #quote[Halt!], und er: #quote[Nein, #quote[nie] wieder] — 'so' sei's.`
    expect(convert(doc)).toBe(`Sie rief "Halt!", und er: "Nein, 'nie' wieder" — 'so' sei's.`)
  })
})
