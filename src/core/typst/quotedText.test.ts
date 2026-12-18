import { describe, expect, it } from 'vitest'
import { cutAtQuoted, quotedIn } from './quotedText'

const passages = (text: string): string[] =>
  quotedIn(text).map(({ from, to }) => text.slice(from, to))

describe('the text in quotation marks', () => {
  it('is found between typed marks, the marks included', () => {
    expect(passages('Er sagte "Komm her", und sie: "Nein."')).toEqual(['"Komm her"', '"Nein."'])
    expect(passages("Das 'Wesen' der Sache.")).toEqual(["'Wesen'"])
  })

  it('takes a quotation inside another as part of the outer one', () => {
    expect(passages(`"Sie rief 'Halt' und ging." Dann`)).toEqual([`"Sie rief 'Halt' und ging."`])
  })

  it('reaches over markup, citations and line breaks', () => {
    expect(passages('"Ein _betontes_ Wort @kant[S. 3] \\\nund mehr" hier')).toEqual([
      '"Ein _betontes_ Wort @kant[S. 3] \\\nund mehr"',
    ])
  })

  it('knows the marks written as such, in every language', () => {
    expect(passages('Er „a“, “b”, «c», »d«, ‚e‘, ‘f’, ‹g›, ›h‹, „i”, 「j」.')).toEqual([
      '„a“',
      '“b”',
      '«c»',
      '»d«',
      '‚e‘',
      '‘f’',
      '‹g›',
      '›h‹',
      '„i”',
      '「j」',
    ])
    expect(passages('Er „sagt ‚ja‘ dazu“.')).toEqual(['„sagt ‚ja‘ dazu“'])
    expect(passages('It ‘isn’t so’ now.')).toEqual(['‘isn’t so’'])
  })

  it('makes nothing of a mark without its partner', () => {
    expect(passages('Er sagte "Komm und ging.')).toEqual([])
    expect(passages('Er sagte „Komm und ging.\n\nDann kam “ er.')).toEqual([])
    expect(passages('Das war\'s, 5" breit, der Maler’s.')).toEqual([])
  })

  it('leaves code, formulas, comments and arguments alone', () => {
    expect(passages('`"a"` und $"b"$ /* „c“ */ #link("https://x.org")[Text] // „d“')).toEqual([])
  })

  it('reads a footnote on its own', () => {
    expect(passages('Wort#footnote[Siehe "Werk".] danach')).toEqual(['"Werk"'])
  })

  it('cuts a stretch where passages begin and end', () => {
    const found = [
      { from: 2, to: 5 },
      { from: 8, to: 12 },
    ]
    expect(cutAtQuoted(found, 0, 10)).toEqual([
      { from: 0, to: 2, quoted: false },
      { from: 2, to: 5, quoted: true },
      { from: 5, to: 8, quoted: false },
      { from: 8, to: 10, quoted: true },
    ])
    expect(cutAtQuoted([], 3, 6)).toEqual([{ from: 3, to: 6, quoted: false }])
    expect(cutAtQuoted(found, 3, 4)).toEqual([{ from: 3, to: 4, quoted: true }])
  })
})
