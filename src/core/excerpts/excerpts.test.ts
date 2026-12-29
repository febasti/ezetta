import { describe, expect, it } from 'vitest'
import { readLibrary } from '../bib/library'
import { unclosedComment } from '../typst/comments'
import { scanComments } from '../typst/comments'
import type { TextChange } from '../typst/edit'
import { parseTypst } from '../typst/parser'
import type { Passage } from '../zotero/around'
import { excerptHead } from './head'
import { bringBack, guard } from './lock'
import {
  knownMarks,
  noteCount,
  ownText,
  placeInPart,
  plainPassage,
  readExcerpt,
  shownRuns,
} from './read'
import type { ExcerptPassage, PassageRun } from './read'
import {
  colorName,
  colorOf,
  excerptName,
  excerptSource,
  partsOfPassage,
  passageSource,
} from './write'

const readDoc = (doc: string) => readExcerpt(parseTypst(doc), doc)
const apply = (doc: string, changes: readonly TextChange[]): string =>
  [...changes]
    .reverse()
    .reduce((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), doc)

const ONE = passageSource('simmel1903', {
  place: 'S. 188',
  parts: [
    { text: 'Der Satz davor.', around: true },
    { text: ' ' },
    { text: 'Die Großstädte sind', mark: { color: 'blue', keys: ['EF56GH78'] } },
    { text: ', weil es so ist.' },
    { text: ' ' },
    { text: 'Der Satz danach.', around: true },
  ],
})
const TWO = passageSource('simmel1903', {
  place: null,
  parts: [{ text: 'Von Hand.', mark: { color: 'yellow', keys: ['hand'] } }],
})
const DOC = excerptSource('simmel1903', [ONE, 'Meine Notiz.', TWO, 'Noch eine.'])

const words = (runs: readonly PassageRun[]): string =>
  runs.map((run) => ('gap' in run ? '[…]' : run.text)).join('|')

describe('the file of an excerpt', () => {
  it('is written as plain Typst and read back', () => {
    expect(ONE).toBe(
      '#quote(block: true, attribution: [@simmel1903[S. 188]])[/*#around*/Der Satz davor./*#end*/ ' +
        '/*#marked blue EF56GH78*/Die Großstädte sind/*#end*/, weil es so ist. ' +
        '/*#around*/Der Satz danach./*#end*/]',
    )
    const excerpt = readDoc(DOC)
    expect(excerpt).toMatchObject({ work: 'simmel1903', without: [], head: { from: 0 } })
    expect(excerpt.passages).toHaveLength(2)
    expect(excerpt.passages[0]).toMatchObject({
      work: 'simmel1903',
      place: 'S. 188',
      corrected: false,
    })
    expect(excerpt.passages[1]!.parts).toMatchObject([
      { text: 'Von Hand.', mark: { color: 'yellow', keys: [] } },
    ])
    expect(knownMarks(excerpt)).toEqual(new Set(['EF56GH78']))
    expect(ownText(DOC, excerpt).trim().split(/\n+/)).toEqual(['Meine Notiz.', 'Noch eine.'])
  })

  it('has signs that are no comments of the writer', () => {
    expect(scanComments(parseTypst(DOC), DOC)).toEqual([])
  })

  it.each([
    'Mit # @key [a] ] ein *Stern* und _Strich_, $5 ~ `x` <b> \\ und /* */ // Ende',
    'https://example.org/a_b#c',
    'Siehe http://example.org.',
    '= keine Überschrift',
    '- kein Punkt\n\n+ und keiner\n\n1. auch nicht',
    '"Gerade" und „krumme“ Zeichen … --- ::x::',
    'Er schrieb: "Das ist es',
  ])('keeps every sign of a source: %s', (text) => {
    const doc = excerptSource('a', [
      passageSource('a', {
        place: null,
        parts: [
          { text, around: true },
          { text, mark: { color: 'red', keys: [] } },
        ],
      }),
      'Danach.',
    ])
    const { passages } = readDoc(doc)
    expect(passages).toHaveLength(1)
    expect(passages[0]!.parts.map((part) => part.text)).toEqual([text, text])
    expect(unclosedComment(parseTypst(doc), doc)).toBeNull()
  })

  it('is no passage without a mark, or with signs that do not fit: it stays as it is written', () => {
    const quote = (text: string): string => `#quote(block: true, attribution: [@a])[${text}]`
    for (const text of ['Zitat.', '/*#marked blue*/ab', 'a/*#end*/', '/*#around*/a/*#end*/'])
      expect(readDoc(quote(text)).passages).toEqual([])
  })

  it('knows a wording that was corrected, and marks that were taken out', () => {
    const doc = `/*#excerpt a*/\n/*#without AAAAAAAA BBBBBBBB*/\n\n${ONE}/*#corrected*/\n`
    const excerpt = readDoc(doc)
    expect(excerpt.without).toEqual(['AAAAAAAA', 'BBBBBBBB'])
    expect(excerpt.passages[0]).toMatchObject({ corrected: true, to: doc.length - 1 })
  })

  it('shows the marks, their sentences, or everything', () => {
    const [passage] = readDoc(DOC).passages as [ExcerptPassage]
    expect(words(shownRuns(passage, 'marks'))).toBe('Die Großstädte sind')
    expect(words(shownRuns(passage, 'sentence'))).toBe('Die Großstädte sind|, weil es so ist.')
    expect(words(shownRuns(passage, 'paragraph'))).toBe(
      'Der Satz davor.| |Die Großstädte sind|, weil es so ist. |Der Satz danach.',
    )
  })

  it('says where words are left out between two marks', () => {
    const mark = { color: 'red', keys: [] }
    const doc = passageSource('a', {
      place: null,
      parts: [{ text: 'Eins', mark }, { text: ' und ' }, { text: 'zwei', mark }],
    })
    expect(words(shownRuns(readDoc(doc).passages[0]!, 'marks'))).toBe('Eins|[…]|zwei')
  })
})

describe('what was read around the marks', () => {
  const text = 'Eins ist da. Zwei auch. Drei nicht. Vier schon.'
  const span = (part: string) => ({
    from: text.indexOf(part),
    to: text.indexOf(part) + part.length,
  })
  const passage = (marks: Passage['marks']): Passage => ({
    text,
    sentences: ['Eins ist da.', 'Zwei auch.', 'Drei nicht.', 'Vier schon.'].map(span),
    marks,
    whole: true,
  })

  it('is parted into marks, their sentences and the rest', () => {
    const parts = partsOfPassage(passage([{ key: 'A', ...span('Zwei') }]), () => '#2ea8e5')
    expect(parts).toEqual([
      { text: 'Eins ist da.', around: true },
      { text: ' ' },
      { text: 'Zwei', mark: { color: 'blue', keys: ['A'] } },
      { text: ' auch.' },
      { text: ' ' },
      { text: 'Drei nicht. Vier schon.', around: true },
    ])
    expect(parts.map((part) => part.text).join('')).toBe(text)
  })

  it('loses no mark where two lie over one another or reach over a sentence', () => {
    const parts = partsOfPassage(
      passage([
        { key: 'A', ...span('da. Zwei auch') },
        { key: 'B', ...span('Zwei') },
        { key: 'C', ...span('auch. Drei') },
      ]),
      () => '#123456',
    )
    expect(parts.map((part) => part.text).join('')).toBe(text)
    expect(parts.filter((part) => part.mark)).toEqual([
      { text: 'da. Zwei auch', mark: { color: '#123456', keys: ['A', 'B'] } },
      { text: '. Drei', mark: { color: '#123456', keys: ['C'] } },
    ])
  })
})

describe('the lock', () => {
  const excerpt = readDoc(DOC)
  const [first, second] = excerpt.passages as [ExcerptPassage, ExcerptPassage]
  const done = (...changes: TextChange[]): string => {
    const guarded = guard(excerpt, DOC, changes)
    return apply(DOC, guarded?.changes ?? changes)
  }
  const at = DOC.indexOf('Meine')

  it('leaves the notes to the writer', () => {
    expect(guard(excerpt, DOC, [{ from: at, to: at + 5, insert: 'Eine' }])).toBeNull()
    expect(guard(excerpt, DOC, [{ from: DOC.length, to: DOC.length, insert: 'x' }])).toBeNull()
  })

  it('keeps the words of the source and does the rest of a change', () => {
    const inside = DOC.indexOf('Großstädte')
    expect(done({ from: inside, to: inside + 3, insert: 'x' })).toBe(DOC)
    expect(done({ from: inside, to: inside, insert: 'x' })).toBe(DOC)
    expect(
      done({ from: inside, to: inside + 1, insert: 'x' }, { from: at, to: at, insert: 'y' }),
    ).toBe(DOC.replace('Meine', 'yMeine'))
    const all = done({ from: 0, to: DOC.length, insert: '' })
    expect(readDoc(all).passages).toHaveLength(2)
    expect(ownText(all, readDoc(all)).trim()).toBe('')
  })

  it('makes a description of what is typed at a chosen passage', () => {
    const typed = guard(excerpt, DOC, [{ from: first.from, to: first.to, insert: 'Neu' }])!
    const text = apply(DOC, typed.changes)
    expect(text).toBe(DOC.replace(ONE, `Neu\n${ONE}`))
    expect(text.slice(0, typed.caret!)).toMatch(/Neu$/)
    const under = guard(excerpt, DOC, [{ from: first.to, to: first.to, insert: 'Neu' }])!
    expect(apply(DOC, under.changes)).toBe(DOC.replace(ONE, `${ONE}\n\nNeu`))
    const before = guard(excerpt, DOC, [{ from: first.from, to: first.from, insert: 'Neu' }])!
    expect(apply(DOC, before.changes)).toBe(DOC.replace(ONE, `Neu\n\n${ONE}`))
    expect(before.caret).toBe(first.from + 3)
  })

  it('takes a chosen passage out, where it stays with a sign, and brings it back', () => {
    const guarded = guard(excerpt, DOC, [{ from: first.from, to: first.to, insert: '' }])!
    const text = apply(DOC, guarded.changes)
    expect(text).toBe(DOC.replace(ONE, `${ONE} /*#out*/`))
    // The caret goes to the note under it.
    expect(text.slice(guarded.caret!)).toMatch(/^Meine/)
    const after = readDoc(text)
    expect(after.passages.map((one) => one.from)).toEqual([second.from + 9])
    expect(after.out).toHaveLength(1)
    expect(knownMarks(after)).toContain('EF56GH78')
    expect(ownText(text, after).trim().split(/\s+/)).toEqual(
      ownText(DOC, excerpt).trim().split(/\s+/),
    )
    expect(noteCount(text, after)).toBe(noteCount(DOC, excerpt))
    expect(apply(text, bringBack(after.out[0]!))).toBe(DOC)
    // One that was typed in by hand too.
    const hand = done({ from: second.from, to: second.to, insert: '' })
    expect(hand).toBe(DOC.replace(TWO, `${TWO} /*#out*/`))
    expect(apply(hand, bringBack(readDoc(hand).out[0]!))).toBe(DOC)
    expect(bringBack(first)).toEqual([])
  })

  it('keeps that a passage was put right when it is taken out, and locks it there', () => {
    const put = DOC.replace(ONE, `${ONE} /*#corrected*/`)
    const [passage] = readDoc(put).passages as [ExcerptPassage]
    const { changes } = guard(readDoc(put), put, [
      { from: passage.from, to: passage.to, insert: '' },
    ])!
    const text = apply(put, changes)
    expect(text).toBe(DOC.replace(ONE, `${ONE} /*#corrected*/ /*#out*/`))
    const after = readDoc(text)
    expect(after.out[0]).toMatchObject({ corrected: true, from: first.from })
    expect(apply(text, bringBack(after.out[0]!))).toBe(put)
    const all = guard(after, text, [{ from: 0, to: text.length, insert: '' }])!
    expect(readDoc(apply(text, all.changes)).out).toHaveLength(1)
  })

  it('has a place for the caret where no note is', () => {
    const one = excerptSource('simmel1903', [ONE])
    const { passages } = readDoc(one)
    const { changes, caret } = guard(readDoc(one), one, [
      { from: passages[0]!.from, to: passages[0]!.to, insert: '' },
    ])!
    const text = apply(one, changes)
    expect(caret).toBe(text.length)
  })

  it('holds against any change', () => {
    let seed = 7
    const random = (below: number): number =>
      (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % below
    for (let i = 0; i < 3000; i += 1) {
      const one = random(DOC.length + 1)
      const two = random(DOC.length + 1)
      const change = {
        from: Math.min(one, two),
        to: random(3) === 0 ? Math.min(one, two) : Math.max(one, two),
        insert: ['', 'x', '\n', '\n\n', 'ab\n\ncd'][random(5)]!,
      }
      const guarded = guard(excerpt, DOC, [change])
      const text = apply(DOC, guarded?.changes ?? [change])
      const after = readDoc(text)
      const sources = after.passages.map((passage) => text.slice(passage.from, passage.to))
      // One that was chosen and deleted is only out.
      expect(after.out.length).toBeLessThanOrEqual(change.insert === '' ? 1 : 0)
      expect(sources.length + after.out.length).toBe(2)
      for (const source of sources) expect([ONE, TWO]).toContain(source)
      expect(after.work).toBe('simmel1903')
      // A passage stands on lines of its own.
      for (const passage of after.passages) {
        expect(text[passage.from - 1]).toBe('\n')
        expect(text[passage.to]).toBe('\n')
      }
    }
  })
})

it('names a file after the work', () => {
  expect(excerptName('simmel1903', new Set())).toBe('simmel1903')
  expect(excerptName('Simmel1903', new Set(['simmel1903', 'simmel1903-2']))).toBe('Simmel1903-3')
  expect(excerptName('doi:10.1/x', new Set())).toBe('doi-10.1-x')
  expect(excerptName('::', new Set())).toBe('exzerpt')
  expect(excerptName('con', new Set())).toBe('exzerpt')
})

it('writes a colour by its name and shows an unknown one as yellow', () => {
  expect(colorName('#2EA8E5')).toBe('blue')
  expect(colorName('#123ABC')).toBe('#123abc')
  expect(colorName('url(x)')).toBe('yellow')
  expect(colorOf('blue')).toBe('#2ea8e5')
  expect(colorOf('constructor')).toBe('#ffd400')
})

describe('what is said of an excerpt', () => {
  const passage =
    '#quote(block: true, attribution: [@simmel1903[S. 188]])[/*#around*/Davor. /*#end*/' +
    '/*#marked blue AAAA1111*/Der \\[eine\\]/*#end*/ und mehr. /*#around*/Danach./*#end*/]'
  const doc = `/*#excerpt simmel1903*/\n\nOben.\n\n${passage}\n\n${passage}\n\nUnten.\n`
  const excerpt = readExcerpt(parseTypst(doc), doc)

  it('counts the notes, and has the writer’s words where they are', () => {
    expect(noteCount(doc, excerpt)).toBe(2)
    const own = ownText(doc, excerpt)
    expect(own.trim().split(/\s+/)).toEqual(['Oben.', 'Unten.'])
    expect(own.indexOf('Unten.')).toBe(doc.indexOf('Unten.'))
  })

  it('finds a place of the file in the words that are shown', () => {
    const part = excerpt.passages[0]!.parts[1]!
    expect(part.text).toBe('Der [eine]')
    expect(placeInPart(doc, part, doc.indexOf('eine'))).toBe(5)
    expect(placeInPart(doc, part, 0)).toBe(0)
  })

  it('gives a passage as a block quote without the signs, as much as is shown', () => {
    const one = excerpt.passages[0]!
    const start = '#quote(block: true, attribution: [@simmel1903[S. 188]])['
    expect(plainPassage(doc, one, 'marks')).toBe(`${start}Der \\[eine\\]]`)
    expect(plainPassage(doc, one, 'sentence')).toBe(`${start}Der \\[eine\\] und mehr.]`)
    expect(plainPassage(doc, one, 'paragraph')).toBe(
      `${start}Davor. Der \\[eine\\] und mehr. Danach.]`,
    )
  })

  it('names its work, without its title said twice', () => {
    const { entries } = readLibrary({
      format: 'bibtex',
      text: '@article{a, title = {Das Geistesleben}, author = {Simmel, Georg}, year = {1903}, journal = {Jahrbuch}, volume = {9}}\n@book{b, title = {Ohne Namen}, year = {1950}}',
    })
    const said = (key: string) => {
      const { title, reference } = excerptHead(
        entries.find((one) => one.key === key)!,
        'de',
      )
      return [title, reference.map((piece) => piece.text).join('')]
    }
    expect(said('a')).toEqual(['Das Geistesleben', 'Simmel, G. (1903). Jahrbuch, 9.'])
    expect(said('b')[0]).toBe('Ohne Namen')
  })
})
