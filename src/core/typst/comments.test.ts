import { describe, expect, it } from 'vitest'
import {
  commentSource,
  commentWords,
  removeComment,
  scanComments,
  unclosedComment,
} from './comments'
import { parseTypst } from './parser'

const scan = (doc: string) => scanComments(parseTypst(doc), doc)
const removed = (doc: string, source: string): string => {
  const from = doc.indexOf(source)
  const change = removeComment(doc, { from, to: from + source.length })
  return doc.slice(0, change.from) + change.insert + doc.slice(change.to)
}

describe('scanComments', () => {
  it('finds the block comments in order, with their words', () => {
    const doc = 'Eins /* erster */ zwei.\n\nDrei/*  zweiter\n  Kommentar */ vier.'
    expect(scan(doc).map(({ from, to, text }) => [doc.slice(from, to), text])).toEqual([
      ['/* erster */', 'erster'],
      ['/*  zweiter\n  Kommentar */', 'zweiter Kommentar'],
    ])
  })

  it('finds an empty comment, and one in a block quote or a list', () => {
    expect(scan('A /*  */ B').map((c) => c.text)).toEqual([''])
    expect(scan('#quote(block: true)[Wort /* im Zitat */]').map((c) => c.text)).toEqual([
      'im Zitat',
    ])
    expect(scan('- Punkt /* in der Liste */').map((c) => c.text)).toEqual(['in der Liste'])
  })

  it('leaves out what the app writes itself, a line comment, and a comment in a footnote', () => {
    for (const doc of [
      'Zahl/*#cite-needed*/.',
      '#image("a.png") /* #layout: full-page 30% 60% */',
      '/* #layout: margin */',
      '@knuth1984/*#check: Seite prüfen*/',
      '@knuth1984/*#check*/',
      '// eine Zeile',
      'Text#footnote[Notiz /* darin */]',
      '`/* roh */`',
    ])
      expect(scan(doc), doc).toEqual([])
  })
})

describe('commentSource', () => {
  it('writes the words between the delimiters, as one run', () => {
    expect(commentSource('  noch\nprüfen  ')).toBe('/* noch prüfen */')
  })

  it('pulls apart what would end the comment or open another', () => {
    const source = commentSource('a */ b /* c')
    expect(source).toBe('/* a * / b / * c */')
    expect(scan(`X ${source} Y`).map((c) => c.text)).toEqual(['a * / b / * c'])
  })

  it('gives back the words it was written from', () => {
    expect(commentWords(commentSource('Quelle suchen'))).toBe('Quelle suchen')
  })
})

describe('removeComment', () => {
  it('takes the comment out and leaves one space where two would stand', () => {
    expect(removed('Eins /* x */ zwei', '/* x */')).toBe('Eins zwei')
    expect(removed('Eins /* x */. Zwei', '/* x */')).toBe('Eins. Zwei')
    expect(removed('Eins /* x */\nZwei', '/* x */')).toBe('Eins\nZwei')
    expect(removed('Eins /* x */', '/* x */')).toBe('Eins')
  })

  it('keeps the spaces of a comment that stands against a word', () => {
    expect(removed('Eins/* x */ zwei', '/* x */')).toBe('Eins zwei')
    expect(removed('Eins /* x */zwei', '/* x */')).toBe('Eins zwei')
    expect(removed('/* x */ zwei', '/* x */')).toBe(' zwei')
  })
})

describe('unclosedComment', () => {
  const open = (doc: string): number | null => unclosedComment(parseTypst(doc), doc)

  it('finds a comment that is opened and not closed', () => {
    expect(open('Das ist und/*oder* ein Versehen.\n\nNoch ein Absatz.')).toBe(11)
    expect(open('Text /* offen')).toBe(5)
  })

  it('takes none where the comment closes, or where there is none', () => {
    expect(open('Text /* zu */ weiter.')).toBeNull()
    expect(open('Text /* außen /* innen */ zu */ weiter.')).toBeNull()
    expect(open('Ein Bruch 3/4 und *wichtig*.')).toBeNull()
    expect(open('')).toBeNull()
  })

  it('finds the one that stays open behind a closed one', () => {
    expect(open('A /* zu */ B /* offen')).toBe(13)
  })

  it('leaves out raw text, formulas, code, line comments and an escaped sign', () => {
    expect(open('Code `a /* b` hier.')).toBeNull()
    expect(open('```\na /* b\n```\n')).toBeNull()
    expect(open('Formel $a /* b$ hier.')).toBeNull()
    expect(open('// eine Zeile /* nur Kommentar\nText.')).toBeNull()
    expect(open('Gedruckt: \\/*oder*.')).toBeNull()
    expect(open('#image("a/*.png")')).toBeNull()
  })
})
