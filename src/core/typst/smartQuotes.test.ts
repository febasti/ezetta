import { describe, expect, it } from 'vitest'
import { parseTypst } from './parser'
import { quoteMarks } from './quoteStyle'
import { smartGlyph, smartQuotes } from './smartQuotes'

const DE = quoteMarks('de')

/** The text with each smart quote as the PDF prints it, in German marks. */
function printed(doc: string, from?: number, to?: number): string {
  const marks = smartQuotes(parseTypst(doc), doc, from, to)
  let out = ''
  let at = 0
  for (const mark of marks) {
    out += doc.slice(at, mark.at) + smartGlyph(mark, DE)
    at = mark.at + 1
  }
  return out + doc.slice(at)
}

describe('smart quotes as Typst sets them', () => {
  it('pairs the marks of a paragraph', () => {
    expect(printed('Er sagte "Ja" und ging.')).toBe('Er sagte „Ja“ und ging.')
    expect(printed("Sie nannte es 'Kunst'.")).toBe('Sie nannte es ‚Kunst‘.')
  })

  it('opens a mark after a letter when nothing is open', () => {
    expect(printed('x"Ja"')).toBe('x„Ja“')
  })

  it('opens a second double quotation inside the first', () => {
    expect(printed('"a "b" c"')).toBe('„a „b“ c“')
  })

  it('makes an apostrophe after a letter and a prime after a digit', () => {
    expect(printed("Peter's Hund")).toBe('Peter’s Hund')
    expect(printed('5" breit')).toBe('5″ breit')
    expect(printed("5' lang")).toBe('5′ lang')
  })

  it('reads a character outside the BMP as one, as Typst does', () => {
    // 𝐀 and 𠀀 are letters, 𝟓 a digit, each written with two units.
    expect(printed("𝐀's und 𠀀's")).toBe('𝐀’s und 𠀀’s')
    expect(printed('𝟓" lang')).toBe('𝟓″ lang')
    expect(printed("`𝐀`'s")).toBe('`𝐀`’s')
  })

  it('opens a single quotation for an elision at the start of a word, as Typst does', () => {
    expect(printed("und 's Haus")).toBe('und ‚s Haus')
  })

  it('reads the marks after brackets, dashes and formatting', () => {
    expect(printed('("a") ["b"] -"d"- –"e"– _"g"_ *"h"*')).toBe(
      '(„a“) [„b“] -„d“- –„e“– _„g“_ *„h“*',
    )
  })

  it('starts again in every paragraph, heading and list item', () => {
    expect(printed('"offen\n\n"neu"')).toBe('„offen\n\n„neu“')
    expect(printed('= "Titel"\n"Text"')).toBe('= „Titel“\n„Text“')
    expect(printed('- "a\n- b"')).toBe('- „a\n- b„')
  })

  it('opens after a line break or a new line in the paragraph', () => {
    expect(printed('"Zeilen\\\n"neu" Ende.')).toBe('„Zeilen\\\n„neu“ Ende.')
    expect(printed('"un\n"zwei"')).toBe('„un\n„zwei“')
  })

  it('leaves escaped marks, code, formulas and comments alone', () => {
    expect(printed('\\"lit\\" `"x"` $"y"$ // "z"')).toBe('\\"lit\\" `"x"` $"y"$ // "z"')
  })

  it('reads a footnote as a digit and its text as a paragraph of its own', () => {
    expect(printed('"Zitat"#footnote["Note"]" ok')).toBe('„Zitat“#footnote[„Note“]″ ok')
  })

  it('reads a formula and a box as an object', () => {
    expect(printed('$x$\' und $x$" ok')).toBe('$x$’ und $x$„ ok')
    expect(printed('"a #box[b]" c"')).toBe('„a #box[b]“ c„')
  })

  it('keeps the paragraph across inline functions and a quote', () => {
    expect(printed('#text(red)["a]"')).toBe('#text(red)[„a]“')
    expect(printed('#quote[Hallo "x" da] "y"')).toBe('#quote[Hallo „x“ da] „y“')
  })

  it('pairs the marks with each other', () => {
    const doc = 'a "b \'c\' d" e'
    const marks = smartQuotes(parseTypst(doc), doc)
    expect(marks.map((m) => [m.at, m.role, m.partner])).toEqual([
      [2, 'open', 10],
      [5, 'open', 7],
      [7, 'close', 5],
      [10, 'close', 2],
    ])
  })

  it('reads a range from the start of its paragraph', () => {
    const doc = 'Eins.\n\nZwei "drei\nvier" fünf.\n\nSechs "x"'
    const at = doc.indexOf('vier')
    const marks = smartQuotes(parseTypst(doc), doc, at, at + 6)
    expect(marks).toEqual([
      { at: doc.indexOf('vier"') + 4, double: true, role: 'close', partner: doc.indexOf('"drei') },
    ])
  })

  it('does not end a paragraph at a blank line inside an element', () => {
    const doc = '#quote(block: true)[\n"a\n\nb"\n]'
    const at = doc.indexOf('b"') + 1
    expect(smartQuotes(parseTypst(doc), doc, at, at + 1)).toEqual([
      { at, double: true, role: 'open', partner: null },
    ])
  })
})
