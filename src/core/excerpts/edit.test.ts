import { describe, expect, it } from 'vitest'
import { parseTypst } from '../typst/parser'
import type { TextChange } from '../typst/edit'
import {
  correctWording,
  firstPage,
  moveEdge,
  partsToCorrect,
  placeAmong,
  placeFrom,
  sentenceSteps,
  takeIn,
  tidy,
  typedOff,
  typeOff,
  withPlace,
} from './edit'
import type { NewBlock, Side } from './edit'
import { marksOf, readExcerpt, shownRuns } from './read'
import type { ExcerptPassage } from './read'
import { excerptSource, HAND, passageSource } from './write'
import type { NewPart } from './write'

const read = (doc: string) => readExcerpt(parseTypst(doc), doc)
const apply = (doc: string, changes: readonly TextChange[]): string =>
  [...changes]
    .sort((a, b) => b.from - a.from)
    .reduce((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), doc)
const sheet = (parts: NewPart[], more: string[] = []): string =>
  excerptSource('a2001', [passageSource('a2001', { place: 'S. 3', parts }), ...more])
const one = (doc: string): ExcerptPassage => read(doc).passages[0]!
/** The words that are shown with their sentence, and all there are. */
const shown = (doc: string): string =>
  shownRuns(one(doc), 'sentence')
    .map((run) => ('gap' in run ? '…' : run.text))
    .join('')
const all = (doc: string): string =>
  one(doc)
    .parts.map((part) => part.text)
    .join('')

const mark = { color: 'blue', keys: ['AAAAAAAA'] }
const LONG = sheet(
  [
    { text: 'Eins [a]. Zwei *b*. ', around: true },
    { text: 'Drei hat ' },
    { text: 'die Marke', mark },
    { text: ' in sich.' },
    { text: ' Vier. Fünf.\n\nSechs.', around: true },
  ],
  ['Eine Notiz.'],
)

describe('a sentence more or less', () => {
  const step = (doc: string, side: Side, more: boolean): string =>
    apply(doc, moveEdge(doc, one(doc), side, more))

  it('is taken in, one after the other, up to what the file has', () => {
    let doc = step(LONG, 'before', true)
    expect(shown(doc)).toBe('Zwei *b*. Drei hat die Marke in sich.')
    doc = step(doc, 'before', true)
    expect(shown(doc)).toBe('Eins [a]. Zwei *b*. Drei hat die Marke in sich.')
    expect(sentenceSteps(one(doc)).before).toEqual({ more: false, less: true })
    expect(step(doc, 'before', true)).toBe(doc)
    for (const text of ['Vier.', 'Vier. Fünf.', 'Vier. Fünf.\n\nSechs.']) {
      doc = step(doc, 'after', true)
      expect(shown(doc)).toBe(`Eins [a]. Zwei *b*. Drei hat die Marke in sich. ${text}`)
    }
    expect(sentenceSteps(one(doc))).toEqual({
      before: { more: false, less: true },
      after: { more: false, less: true },
    })
    expect(all(doc)).toBe(all(LONG))
  })

  it('is left out again, never the one with the mark', () => {
    let doc = LONG
    expect(sentenceSteps(one(doc))).toEqual({
      before: { more: true, less: false },
      after: { more: true, less: false },
    })
    for (const side of ['before', 'before', 'after', 'after', 'after'] as const)
      doc = step(doc, side, true)
    for (let i = 0; i < 5; i += 1) doc = step(step(doc, 'before', false), 'after', false)
    expect(shown(doc)).toBe('Drei hat die Marke in sich.')
    expect(all(doc)).toBe(all(LONG))
    expect(doc).toContain('Eins \\[a\\]. Zwei \\*b\\*. ')
    expect(doc.endsWith('\n\nEine Notiz.\n')).toBe(true)
  })

  it('has nothing to give where there is only the mark', () => {
    const doc = sheet([{ text: 'Nur das.', mark }])
    const none = { more: false, less: false }
    expect(sentenceSteps(one(doc))).toEqual({ before: none, after: none })
  })
})

describe('putting the wording right', () => {
  it('changes the words that were shown, and says so once', () => {
    const passage = one(LONG)
    const { from, to } = partsToCorrect(passage, (part) => !part.around)
    expect(passage.parts.slice(from, to).map((part) => part.text)).toEqual([
      'Drei hat ',
      'die Marke',
      ' in sich.',
    ])
    let doc = apply(
      LONG,
      correctWording(LONG, passage, from, ['Drei hat ', 'das [Mark]', ' in sich.'])!,
    )
    expect(shown(doc)).toBe('Drei hat das [Mark] in sich.')
    expect(one(doc).corrected).toBe(true)
    expect(marksOf(one(doc))).toEqual(['AAAAAAAA'])
    doc = apply(doc, correctWording(doc, one(doc), from, ['Drei hat ', 'das Mark', ' in sich.'])!)
    expect(doc.match(/#corrected/g)).toHaveLength(1)
    // What stands around is as it was written, sign for sign.
    expect(doc).toContain('/*#around*/Eins \\[a\\]. Zwei \\*b\\*. /*#end*/')
    expect(correctWording(doc, one(doc), from, ['Drei hat ', 'das Mark', ' in sich.'])).toEqual([])
  })

  it('forgets no mark, however much is typed over', () => {
    const doc = sheet([
      { text: 'eins', mark },
      { text: ' und ' },
      { text: 'zwei', mark: { color: 'red', keys: ['BBBBBBBB'] } },
    ])
    const after = apply(doc, correctWording(doc, one(doc), 0, ['', ' und ', 'zwei'])!)
    expect(marksOf(one(after))).toEqual(['BBBBBBBB', 'AAAAAAAA'])
    const anew = apply(doc, correctWording(doc, one(doc), 0, ['', 'Alles neu.', ''])!)
    expect(one(anew).parts).toMatchObject([
      { text: 'Alles neu.', mark: { color: 'blue', keys: ['AAAAAAAA', 'BBBBBBBB'] } },
    ])
    expect(correctWording(doc, one(doc), 0, ['', ' ', ''])).toBeNull()
  })

  it('says nothing of a correction in words the writer typed in', () => {
    const doc = sheet([{ text: 'Getipt.', mark: { color: HAND, keys: [] } }])
    const after = apply(doc, correctWording(doc, one(doc), 0, ['Getippt.'])!)
    expect(after).toBe(doc.replace('Getipt', 'Getippt'))
  })

  it('has words as they are typed or pasted on one line for each paragraph', () => {
    expect(tidy('Aus dem \n PDF\nkopiert.\n\n\n Neu.')).toBe('Aus dem PDF kopiert.\n\nNeu.')
  })
})

describe('typing off a picture', () => {
  const picture = { text: '', picture: 'assets/a-3-AAAAAAAA.png', mark }
  it('keeps the picture and writes the words behind it, with the same mark', () => {
    const doc = sheet([picture])
    expect(typedOff(one(doc))).toMatchObject({ picture: { from: expect.any(Number) }, words: null })
    const typed = apply(doc, typeOff(doc, one(doc), '= Ein Satz.'))
    expect(typedOff(one(typed))?.words?.text).toBe('= Ein Satz.')
    expect(one(typed).parts.map((part) => part.picture)).toEqual([picture.picture, null, null])
    expect(new Set(marksOf(one(typed)))).toEqual(new Set(['AAAAAAAA']))
    expect(typeOff(typed, one(typed), '= Ein Satz.')).toEqual([])
    expect(apply(typed, typeOff(typed, one(typed), ''))).toBe(doc)
  })
  it('shows a picture in every view', () => {
    const doc = sheet([picture])
    for (const context of ['marks', 'sentence', 'paragraph'] as const)
      expect(shownRuns(one(doc), context)).toHaveLength(1)
  })
})

describe('the page of a passage', () => {
  it.each([
    ['188', 'S. 188'],
    [' 190-191 ', 'S. 190–191'],
    ['12 – 14', 'S. 12–14'],
    ['xii', 'S. xii'],
    ['12 f.', 'S. 12 f.'],
    ['Kap. 3 [neu]', 'Kap. 3 \\[neu\\]'],
    ['S. 5', 'S. 5'],
    ['  ', null],
  ])('is written as a citation has it: %s', (typed, place) => {
    expect(placeFrom(typed, 'de')).toBe(place)
  })

  it('is set in the citation and nowhere else', () => {
    const changed = apply(LONG, withPlace(one(LONG), 'S. 12–14'))
    expect(changed).toBe(LONG.replace('[S. 3]', '[S. 12–14]'))
    expect(apply(LONG, withPlace(one(LONG), null))).toBe(LONG.replace('[S. 3]', ''))
    expect(withPlace(one(LONG), 'S. 3')).toEqual([])
  })

  it('is a number to sort by, a preface before all else', () => {
    expect(['S. 12–14', 'p. 3', '7', 'S. xiv', 'Kap. 3', null].map(firstPage)).toEqual([
      12,
      3,
      7,
      14 - 10_000,
      null,
      null,
    ])
  })
})

describe('new passages', () => {
  const block = (key: string, place: string | null): NewBlock => ({
    source: passageSource('a2001', {
      place,
      parts: [{ text: `Worte ${key}.`, mark: { color: 'red', keys: [key] } }],
    }),
    keys: [key],
    place,
  })
  const A = block('AAAAAAAA', 'S. 10')
  const C = block('CCCCCCCC', 'S. 20')
  const DOC = excerptSource(
    'a2001',
    [A.source, 'Zu A.', C.source, 'Zu C.'],
    ['BBBBBBBB', 'XXXXXXXX'],
  )
  const order = ['AAAAAAAA', 'BBBBBBBB', 'CCCCCCCC', 'DDDDDDDD']
  const keys = (doc: string): string[] => read(doc).passages.flatMap(marksOf)

  it('go to their place, with the notes left where they are', () => {
    const blocks = [block('BBBBBBBB', null), block('DDDDDDDD', 'S. 21')]
    const doc = apply(DOC, takeIn(DOC, read(DOC), blocks, order))
    expect(keys(doc)).toEqual(order)
    expect(doc).toBe(
      excerptSource(
        'a2001',
        [A.source, 'Zu A.', blocks[0]!.source, C.source, 'Zu C.', blocks[1]!.source],
        ['XXXXXXXX'],
      ),
    )
  })

  it('may be notes of the writer, whose marks are named as taken', () => {
    const note = { source: 'Prüfen. (S. 15)', keys: ['XXXXXXXX'], place: 'S. 15' }
    const doc = apply(DOC, takeIn(DOC, read(DOC), [note], [], note.keys))
    expect(doc).toBe(
      excerptSource(
        'a2001',
        [A.source, 'Zu A.', note.source, C.source, 'Zu C.'],
        ['BBBBBBBB', 'XXXXXXXX'],
      ),
    )
  })

  it('go by their pages when they are no marks', () => {
    const at = (place: string | null): number => placeAmong(read(DOC), { keys: [], place })
    expect(['S. 9', 'S. ix', 'S. 10', 'S. 15', 'S. 20', 'S. 99', null].map(at)).toEqual([
      -1, -1, 0, 0, 1, 1, 1,
    ])
  })

  it('begin an excerpt that has none', () => {
    for (const doc of [excerptSource('a2001', []), excerptSource('a2001', ['Worum es geht.'])])
      expect(apply(doc, takeIn(doc, read(doc), [A]))).toBe(`${doc.trimEnd()}\n\n${A.source}\n`)
  })
})
