import { describe, expect, it } from 'vitest'
import { afterText, placeText } from './compose'
import {
  gapsIn,
  idleSpaces,
  isLine,
  lineOf,
  partsOf,
  plainText,
  seekAt,
  typedInPlace,
  withKind,
  withoutWork,
  withWork,
  workSign,
  workText,
  worksIn,
} from './line'
import type { LineEdit, LinePart } from './line'

const [A, B, C] = [workSign(0), workSign(1), workSign(2)]
const split = (_: string, supplement: string | null) => ({
  place: placeText(supplement),
  after: afterText(supplement),
})
const part = (sign: string, supplement: string | null = null, before = ''): LinePart => ({
  sign,
  supplement,
  before,
})
/** The line as it reads: a work as its letter in brackets with its place. */
const read = (line: string): string =>
  worksIn(line).reduceRight(
    (text, work) =>
      `${text.slice(0, work.from)}[${'ABC'[[A, B, C].indexOf(work.sign)]}${work.place ? ` ${work.place}` : ''}]${text.slice(work.to)}`,
    line,
  )
const apply = (line: string, edit: LineEdit): string =>
  line.slice(0, edit.from) + edit.insert + line.slice(edit.to)

describe('the line of a citation', () => {
  it('holds the words and the works of the sheet, and gives them back', () => {
    const parts = [
      part(A, 'S. 7, dort mehr', 'vgl.'),
      part(B, null, 'anders'),
      part(C, 'Kap. 2, passim'),
    ]
    const line = lineOf(parts, split)
    expect(read(line)).toBe('vgl. [A S. 7] dort mehr; anders [B][C Kap. 2] passim')
    expect(isLine(line)).toBe(true)
    expect(partsOf(line)).toEqual(parts)
  })

  it('reads words between two works as the words before the second', () => {
    expect(partsOf(`${workText(A, 'S. 7')} siehe auch${workText(B)}`)).toEqual([
      part(A, 'S. 7'),
      part(B, null, 'siehe auch'),
    ])
    // Behind the last work they are its own.
    expect(partsOf(`${workText(A)}passim`)).toEqual([part(A, 'passim')])
  })

  it('keeps all that stands in a place there, and writes only what is one', () => {
    expect(partsOf(workText(A, 'S. 12, 14–16 ff.'))).toEqual([part(A, 'S. 12, 14–16 ff.')])
    // Half typed: what would go on is not there yet, and a kind alone is no place.
    expect(partsOf(workText(A, 'S. 12, '))).toEqual([part(A, 'S. 12')])
    expect(partsOf(workText(A, 'S. 12–'))).toEqual([part(A, 'S. 12')])
    expect(partsOf(workText(A, 'Kap. '))).toEqual([part(A)])
    // A bracket without its partner is written as a character, and shown as it was typed.
    const [written] = partsOf(`${workText(A, 'S. 7')} dort [S. 5`)
    expect(written!.supplement).toBe('S. 7, dort \\[S. 5')
    expect(read(lineOf([written!], split))).toBe('[A S. 7] dort [S. 5')
  })

  it('knows the kind of a place by its word, but not that of a passage', () => {
    const kinds = (place: string, plain = false) =>
      worksIn(workText(A, place), () => plain).map(({ kind, number }) => [kind, number])
    expect(kinds('S. 7')).toEqual([['page', 4]])
    expect(kinds('Kap. ')).toEqual([['chapter', 6]])
    expect(kinds('14')).toEqual([[null, 1]])
    expect(kinds('passim')).toEqual([[null, 1]])
    expect(kinds('')).toEqual([[null, 1]])
    expect(kinds('S. 7', true)).toEqual([[null, 1]])
  })

  it('refuses a work without its end, an end without a work, and a second line', () => {
    expect(isLine('vgl.')).toBe(true)
    expect(isLine(A)).toBe(false)
    expect(isLine(workText(A).slice(1))).toBe(false)
    expect(isLine(`${A}${workText(B)}`)).toBe(false)
    expect(isLine('a\nb')).toBe(false)
    expect(plainText(`ein\n${workText(A, 'S. 7')}  Text`)).toBe('ein S. 7 Text')
  })

  it('has room before the first work, between two, and behind the last', () => {
    expect(gapsIn(`${workText(A)}${workText(B)}`)).toEqual([
      { at: 0, where: 'first' },
      { at: 2, where: 'between' },
      { at: 4, where: 'last' },
    ])
    expect(gapsIn(`vgl. ${workText(A)} dort`)).toEqual([])
    expect(idleSpaces(` ${workText(A)} ${workText(B)} `)).toEqual([
      { from: 0, to: 1 },
      { from: 3, to: 4 },
      { from: 6, to: 7 },
    ])
    expect(idleSpaces(`vgl. ${workText(A)}`)).toEqual([])
  })

  it('takes a work out with its own words, and leaves the others theirs', () => {
    const line = lineOf(
      [part(A, 'S. 7, dort mehr', 'vgl.'), part(B, 'S. 3, passim', 'anders'), part(C, null, 'und')],
      split,
    )
    const without = (n: number) => read(apply(line, withoutWork(line, worksIn(line)[n]!)))
    expect(without(0)).toBe(' anders [B S. 3] passim; und [C]')
    expect(without(1)).toBe('vgl. [A S. 7] dort mehr; und [C]')
    expect(without(2)).toBe('vgl. [A S. 7] dort mehr; anders [B S. 3] passim')
    const only = `vgl. ${workText(A)} dort`
    expect(apply(only, withoutWork(only, worksIn(only)[0]!))).toBe('')
  })

  it('puts a work where its name was typed, also between words', () => {
    const line = `${workText(A, 'S. 7')} dazu kant kritisch`
    const from = line.indexOf('kant')
    const edit = withWork({ from, to: from + 4 }, B)
    expect(read(apply(line, edit))).toBe('[A S. 7] dazu [B] kritisch')
    expect(edit.caret).toBe(from + 1)
  })
})

describe('what of a line looks for a work', () => {
  const works = ['kant kritik der reinen vernunft 1998', 'anders die antiquiertheit 1956']
  const options = {
    finds: (query: string) =>
      works.some((work) =>
        query
          .toLowerCase()
          .split(/\s+/)
          .every((word) => work.split(' ').some((w) => w.startsWith(word))),
      ),
    named: (word: string) => word === 'anders',
  }
  const seek = (line: string, at = line.length, from?: number) => {
    const found = seekAt(line, at, { ...options, ...(from === undefined ? {} : { from }) })
    return found && line.slice(found.from, found.to)
  }

  it('is the last words that find one, right before the caret', () => {
    expect(seek('vgl. kant')).toBe('kant')
    expect(seek('kant 1998')).toBe('kant 1998')
    expect(seek('weitere Belege finden')).toBeNull()
    expect(seek(`${workText(A)} dort mehr; kant`)).toBe('kant')
    // Whatever stands behind it.
    expect(seek('vgl. kant kritisch', 9)).toBe('kant')
    expect(seek(`vgl. kant ${workText(A)}`, 9)).toBe('kant')
  })

  it('is no common word, nor the start of one, unless somebody is called so', () => {
    expect(seek('vgl')).toBeNull()
    expect(seek('siehe')).toBeNull()
    expect(seek('ande')).toBeNull()
    expect(seek('anders')).toBe('anders')
    expect(seek('ka')).toBeNull()
  })

  it('is everything after an @, and everything typed over a work', () => {
    expect(seek('vgl. @kritik vernunft')).toBe('@kritik vernunft')
    expect(seekAt('@', 1, options)).toEqual({ from: 0, to: 1, query: '' })
    expect(seek('ka', 2, 0)).toBe('ka')
  })

  it('is nothing in the place of a work', () => {
    const line = workText(A, 'kant')
    expect(seekAt(line, 5, options)).toBeNull()
    // Nor is a place typed right behind it.
    expect(seek(`${workText(A)}1998`)).toBeNull()
    expect(seek('1998')).toBe('1998')
  })
})

describe('a place as it is typed', () => {
  /** Types into the place of the one work, a character at a time. */
  const type = (text: string, language = 'de', start = ''): string => {
    let line = workText(A, start)
    let caret = line.length - 1
    for (const char of text) {
      const work = worksIn(line)[0]!
      const edit = typedInPlace(line, work, char, { from: caret, to: caret }, language) ?? {
        from: caret,
        to: caret,
        insert: char,
        caret: caret + 1,
      }
      line = apply(line, edit)
      caret = edit.caret
    }
    return line.slice(1, -1)
  }

  it('is a page when it is a number', () => {
    expect(type('349')).toBe('S. 349')
    expect(type('349', 'en')).toBe('p. 349')
    expect(type('352, 14-16 ff.')).toBe('S. 352, 14–16 ff.')
  })

  it('has the kind its word names, written as it is cited', () => {
    expect(type('kap 3')).toBe('Kap. 3')
    expect(type('kap. 3')).toBe('Kap. 3')
    expect(type('Kapitel 3')).toBe('Kap. 3')
    expect(type('v3')).toBe('V. 3')
    expect(type('s.12')).toBe('S. 12')
    expect(type('ch 3', 'en')).toBe('ch. 3')
  })

  it('stays as it is typed when it is neither', () => {
    expect(type('passim')).toBe('passim')
    expect(type('Vorwort')).toBe('Vorwort')
  })

  it('takes another kind from the menu and keeps its number', () => {
    const line = workText(A, 'S. 349')
    const edit = withKind(worksIn(line)[0]!, 'chapter', 'de')
    expect(apply(line, edit)).toBe(workText(A, 'Kap. 349'))
    expect(edit.caret).toBe(1 + 'Kap. 349'.length)
    // A bare number, as older sheets have it, gets its word.
    const bare = workText(A, '14')
    expect(apply(bare, withKind(worksIn(bare)[0]!, 'page', 'de'))).toBe(workText(A, 'S. 14'))
  })
})
