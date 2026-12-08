import { describe, expect, it } from 'vitest'
import { parseTypst } from './parser'
import { quoteMarks } from './quoteStyle'
import {
  elisionAt,
  citedPair,
  longPair,
  markAt,
  markToWrite,
  setMark,
  togglePair,
  typedMark,
  wrapInMarks,
} from './quoteTyping'
import { smartQuotes } from './smartQuotes'

const DE = quoteMarks('de')
const FR = quoteMarks('fr', 'fr')

/** The text with `|` for the caret, or `[` and `]` around a selection. */
function input(marked: string) {
  const from = marked.search(/[|[]/)
  const to = marked.includes(']') ? marked.indexOf(']') - 1 : from
  const doc = marked.replace(/[|[\]]/g, '')
  return { doc, tree: parseTypst(doc), from, to }
}

function applied(doc: string, changes: { from: number; to: number; insert: string }[]): string {
  let out = doc
  for (const c of [...changes].sort((a, b) => b.from - a.from))
    out = out.slice(0, c.from) + c.insert + out.slice(c.to)
  return out
}

describe('typing quotation marks', () => {
  it('writes the marks of every kind as straight marks', () => {
    expect(['"', '„', '“', '”', '«', '»'].map(typedMark)).toEqual(Array(6).fill('"'))
    expect(["'", '‚', '‘', '‹', '›'].map(typedMark)).toEqual(Array(5).fill("'"))
    expect(typedMark('’')).toBeNull()
    expect(typedMark('a')).toBeNull()
  })

  it('writes a single mark for a quotation inside a double one', () => {
    const at = (marked: string): string => {
      const { doc, tree, from } = input(marked)
      return markToWrite(tree, doc, from, '"')
    }
    expect(at('Er sagte |')).toBe('"')
    expect(at('Er sagte "Sie rief |')).toBe("'")
    expect(at('Er sagte "Sie rief \'Halt|')).toBe("'")
    expect(at("Er sagte \"Sie rief 'Halt' |")).toBe("'")
    expect(at("Er sagte \"Sie rief 'Halt' laut|")).toBe('"')
    expect(at('Er sagte "Ja|')).toBe('"')
    expect(at('"Eins" und |')).toBe('"')
    expect(at('"Offen\n\nNeu |')).toBe('"')
  })

  it('makes an elided word begin with an apostrophe', () => {
    const at = (marked: string, typed: string): number | null => {
      const { doc, tree, from } = input(marked)
      return elisionAt(tree, doc, from, typed)
    }
    expect(at("So 's|", ' ')).toBe(3)
    expect(at("Gib mir 'ne|", ',')).toBe(8)
    expect(at("Im Jahr '|", '8')).toBe(8)
    expect(at("rock 'n|", "'")).toBe(5)
    expect(at("Er sagte 'em|", "'")).toBeNull()
    expect(at("Er sagte 'Haus|", ' ')).toBeNull()
    expect(at("Peter's|", ' ')).toBeNull()
    expect(at("'Er' und 's|", 'a')).toBeNull()
  })

  it('puts a selection in quotation marks', () => {
    const wrapped = (marked: string, typed: '"' | "'" = '"'): string | null => {
      const made = wrapInMarks(input(marked), typed)
      return made ? applied(input(marked).doc, made.changes) : null
    }
    expect(wrapped('Er sagte [Ja ] und ging.')).toBe('Er sagte "Ja"  und ging.')
    expect(wrapped('"Er sagte [Ja] und ging."')).toBe('"Er sagte \'Ja\' und ging."')
    expect(wrapped('Ein [Wort]', "'")).toBe("Ein 'Wort'")
    expect(wrapped('Eins [zwei\n\ndrei] vier')).toBeNull()
  })
})

describe('the Zitat tool for the text', () => {
  const toggled = (marked: string): string | null => {
    const made = togglePair(input(marked))
    return made ? applied(input(marked).doc, made.changes) : null
  }

  it('writes a pair, wraps a selection, and takes a pair off', () => {
    expect(toggled('Er sagte |')).toBe('Er sagte ""')
    expect(toggled('Er sagte [Ja].')).toBe('Er sagte "Ja".')
    expect(toggled('Er sagte "J|a".')).toBe('Er sagte Ja.')
    expect(toggled('Er sagte "[Ja]".')).toBe('Er sagte Ja.')
    expect(toggled('Er sagte "Ja [und] nein".')).toBe('Er sagte "Ja \'und\' nein".')
  })
})

describe('correcting a mark', () => {
  const mark = (doc: string, pos: number, marks = DE) => markAt(parseTypst(doc), doc, pos, marks)

  it('reads a smart quote, a fixed mark and a straight one', () => {
    expect(mark('a "b" c', 2)).toEqual({
      from: 2,
      to: 3,
      double: true,
      state: 'auto',
      role: 'open',
    })
    expect(mark('a "b" c', 4)).toMatchObject({ from: 4, state: 'auto', role: 'close' })
    expect(mark('a "b" c', 3)).toBeNull()
    expect(mark('a „b“ c', 2)).toMatchObject({ from: 2, double: true, state: 'open' })
    expect(mark('a „b“ c', 4)).toMatchObject({ from: 4, double: true, state: 'close' })
    expect(mark('a »b« c', 2)).toMatchObject({ double: true, state: 'other' })
    expect(mark('Peter’s', 5)).toMatchObject({ double: false, state: 'apostrophe' })
    expect(mark('a \\"b', 2)).toEqual({
      from: 2,
      to: 4,
      double: true,
      state: 'straight',
      role: null,
    })
    expect(mark('a \\"b', 3)).toMatchObject({ from: 2, state: 'straight' })
    expect(mark('a `"b"`', 3)).toBeNull()
    expect(mark('a b', 1)).toBeNull()
  })

  it('writes the mark the writer chose', () => {
    const doc = 'a "b" c'
    const found = mark(doc, 2)!
    expect(setMark(found, 'open', DE)).toEqual({ from: 2, to: 3, insert: '„' })
    expect(setMark(found, 'close', DE)).toEqual({ from: 2, to: 3, insert: '“' })
    expect(setMark(found, 'straight', DE)).toEqual({ from: 2, to: 3, insert: '\\"' })
    expect(setMark(mark('a „b', 2)!, 'auto', DE)).toEqual({ from: 2, to: 3, insert: '"' })
    expect(setMark(mark("x 's", 2)!, 'apostrophe', DE)).toEqual({ from: 2, to: 3, insert: '’' })
  })

  it('takes the narrow space of French marks with the mark', () => {
    const doc = 'a « b » c'
    expect(mark(doc, 2, FR)).toMatchObject({ from: 2, to: 4, state: 'open' })
    expect(mark(doc, 3, FR)).toMatchObject({ from: 2, to: 4, state: 'open' })
    expect(mark(doc, 6, FR)).toMatchObject({ from: 5, to: 7, state: 'close' })
    expect(mark(doc, 5, FR)).toMatchObject({ from: 5, to: 7, state: 'close' })
  })
})

describe('a long quotation', () => {
  it('offers a block quote from the number of words, with a citation behind it or not', () => {
    const words = Array(40).fill('Wort').join(' ')
    const doc = `Er schrieb "${words}" @kant1781 dazu, und "${words}" ohne, 'auch ${words}'.`
    const marks = smartQuotes(parseTypst(doc), doc)
    expect(longPair(doc, marks[0]!, 40)).toBe(40)
    expect(longPair(doc, marks[0]!, 41)).toBeNull()
    expect(longPair(doc, marks[2]!, 40)).toBe(40)
    // Single marks are a quotation inside one, never a block of its own.
    expect(longPair(doc, marks[4]!, 1)).toBeNull()
  })

  it('knows a pair with its source behind it', () => {
    const doc = `Er schrieb "kurz"  @kant1781 dazu, und "ohne" hier.`
    const marks = smartQuotes(parseTypst(doc), doc)
    const at = doc.indexOf('@kant')
    expect(citedPair(doc, marks[0]!, [{ from: at }])).toBe(true)
    expect(citedPair(doc, marks[2]!, [{ from: at }])).toBe(false)
  })
})
