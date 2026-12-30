import { describe, expect, it } from 'vitest'
import type { TextChange } from '../typst/edit'
import { parseTypst } from '../typst/parser'
import { analyzeSheet } from '../typst/text'
import { guard } from './lock'
import { ownText, readExcerpt, readPassages } from './read'
import {
  moveBy,
  moveTo,
  namesOf,
  passagesIn,
  placesIn,
  printedText,
  putBetween,
  sectionsIn,
  sortIn,
  textInDocument,
} from './sheet'

/** A passage of an invented work: a sentence around two marks. */
const passage = (key: string, words: string, work = 'simmel1903', page = '188'): string =>
  `#quote(block: true, attribution: [@${work}[S. ${page}]])[/*#around*/Davor steht dies.\n\nUnd das./*#end*/ /*#marked blue ${key}*/${words}/*#end*/, wie er sagt, /*#marked blue ${key}*/noch mehr/*#end*/.]`
const A = passage('AAAA1111', 'Das Leben')
const B = passage('BBBB2222', 'Die Uhr', 'weber1921', '30')
const C = passage('CCCC3333', 'Der Takt', 'simmel1903', '190')

const SHEET = `= Stoffsammlung

Worum es geht.

== Tempo

Die Stadt ist schneller.
${A}

${B}

Ein Gedanke dazwischen.

== Uhren

Der Takt der Uhr.
${C}
`
const read = (doc: string) => readPassages(parseTypst(doc), doc)
const apply = (doc: string, changes: readonly TextChange[]): string =>
  [...changes]
    .sort((a, b) => b.from - a.from)
    .reduce((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), doc)
const noteOf = (doc: string, n: number): string | null => {
  const note = read(doc).passages[n]?.note
  return note ? doc.slice(note.from, note.to) : null
}

describe('the description of a passage', () => {
  it('is the paragraph right above it', () => {
    expect([0, 1, 2].map((n) => noteOf(SHEET, n))).toEqual([
      'Die Stadt ist schneller.',
      null,
      'Der Takt der Uhr.',
    ])
    expect(noteOf(`Zeile eins \\\nund zwei\n${A}`, 0)).toBe('Zeile eins \\\nund zwei')
    expect(noteOf(`== Titel\nDavon.\n${A}`, 0)).toBe('Davon.')
    expect(noteOf(`#emph[Wichtig], sagt er.\n${A}`, 0)).toBe('#emph[Wichtig], sagt er.')
  })
  it('is no paragraph apart from it, no heading, and nothing that touches the passage before', () => {
    for (const above of [
      'Text.\n',
      '== Titel',
      '- ein Punkt',
      '#divider()',
      '$ x $',
      '/* so */',
      A,
    ])
      expect(read(`${above}\n${B}`).passages.at(-1)!.note, above).toBeNull()
    expect(noteOf(`${A}\nZu welcher?\n${B}`, 1)).toBeNull()
    expect(noteOf(`#figure(\n  image("a.png"),\n  caption: [Text],\n) <fig-a>\n${A}`, 0)).toBeNull()
  })
  it('is found in an excerpt, whose first line is for the whole work', () => {
    const doc = `/*#excerpt simmel1903*/\n\nDazu dies.\n${A}\n\n${C}\n`
    const { passages, work } = readExcerpt(parseTypst(doc), doc)
    expect(work).toBe('simmel1903')
    expect(doc.slice(passages[0]!.note!.from, passages[0]!.note!.to)).toBe('Dazu dies.')
    const whole = `/*#excerpt simmel1903*/\nDas Ganze.\n${A}\n`
    expect(readExcerpt(parseTypst(whole), whole).passages[0]!.note).toBeNull()
  })
})

describe('what is typed at passages', () => {
  const chosen = (doc: string, n: number, insert: string, inSheet = true): string => {
    const excerpt = read(doc)
    const { from, to } = excerpt.passages[n]!
    const guarded = guard(excerpt, doc, [{ from, to, insert }], inSheet)!
    return apply(doc, guarded.changes)
  }
  it('is the description of the chosen one', () => {
    expect(noteOf(chosen(SHEET, 1, 'N'), 1)).toBe('N')
    expect(noteOf(chosen(SHEET, 0, 'Oder?'), 0)).toBe('Die Stadt ist schneller. Oder?')
    expect(noteOf(chosen(`${A}\n${B}\n`, 1, 'N'), 1)).toBe('N')
    expect(chosen(SHEET, 1, ' ')).toBe(SHEET)
  })
  it('stands behind the caret that goes on', () => {
    const excerpt = read(SHEET)
    const { from, to } = excerpt.passages[1]!
    const { changes, caret } = guard(excerpt, SHEET, [{ from, to, insert: 'N' }], true)!
    expect(apply(SHEET, changes).slice(0, caret!)).toMatch(/\n\nN$/)
  })
  it('removes one from a sheet with its description, and keeps it unseen in an excerpt', () => {
    expect(chosen(SHEET, 0, '')).toBe(SHEET.replace(`Die Stadt ist schneller.\n${A}\n\n`, ''))
    expect(chosen(SHEET, 2, '')).toBe(SHEET.replace(`\n\nDer Takt der Uhr.\n${C}`, ''))
    const out = chosen(SHEET, 0, '', false)
    expect(out).toBe(SHEET.replace(A, `${A} /*#out*/`))
    // Its description is as little to be seen, counted or changed as it is.
    const doc = `/*#excerpt simmel1903*/\n\nDazu dies.\n${A} /*#out*/\n`
    const excerpt = readExcerpt(parseTypst(doc), doc)
    expect(ownText(doc, excerpt)).not.toContain('Dazu')
    const at = doc.indexOf('dies')
    expect(guard(excerpt, doc, [{ from: at, to: at + 4, insert: 'x' }])!.changes).toEqual([])
  })
  it('never changes a part of its words', () => {
    const excerpt = read(SHEET)
    const at = SHEET.indexOf('Das Leben')
    const change = { from: at, to: at + 3, insert: 'Ein' }
    expect(guard(excerpt, SHEET, [change], true)!.changes).toEqual([])
    // A longer deletion takes what it covers, and leaves what it only begins.
    const from = SHEET.indexOf('Die Stadt')
    const to = SHEET.indexOf('Die Uhr')
    const left = apply(SHEET, guard(excerpt, SHEET, [{ from, to, insert: '' }], true)!.changes)
    expect(left).not.toContain('Das Leben')
    expect(left).toContain(`\n${B}\n`)
  })
  it('keeps apart what belongs to two passages', () => {
    const doc = `${A}\n\nDazu.\n${B}\n`
    const at = doc.indexOf('Dazu')
    const joined = guard(read(doc), doc, [{ from: at - 2, to: at, insert: '' }], true)!
    expect(apply(doc, joined.changes)).toBe(doc)
  })
  it('on the free line of an excerpt is about the passage under it', () => {
    const doc = `/*#excerpt simmel1903*/\n\n${A}\n\n${C}\n`
    const excerpt = readExcerpt(parseTypst(doc), doc)
    const type = (text: string, at: number, insert: string): string => {
      const guarded = guard(readExcerpt(parseTypst(text), text), text, [
        { from: at, to: at, insert },
      ])
      return guarded ? apply(text, guarded.changes) : apply(text, [{ from: at, to: at, insert }])
    }
    const between = excerpt.passages[0]!.to + 1
    const typed = type(doc, between, 'N')
    expect(typed).toBe(doc.replace(`\n\n${C}`, `\n\nN\n${C}`))
    // The first line is for the whole work, also when the first passage has a description.
    const intro = excerpt.head!.to + 1
    expect(type(doc, intro, 'I')).toBe(doc.replace(`\n\n${A}`, `\nI\n${A}`))
    const described = doc.replace(A, `D\n${A}`)
    expect(type(described, intro, 'I')).toBe(doc.replace(`\n\n${A}`, `\nI\n\nD\n${A}`))
  })
})

describe('a passage where the document is concerned', () => {
  it('prints as a quotation of its marked words, in a text of the same length and lines', () => {
    const text = printedText(SHEET, read(SHEET))
    expect(text).toHaveLength(SHEET.length)
    expect(text.split('\n')).toHaveLength(SHEET.split('\n').length)
    expect(text).toContain(
      '#quote(block: true, attribution: [@simmel1903[S. 188]])[Das Leben […] noch mehr]',
    )
    expect(text).not.toMatch(/#marked|#around|Davor|wie er sagt/)
    expect(text.indexOf('== Uhren')).toBe(SHEET.indexOf('== Uhren'))
    const stats = analyzeSheet(text)
    expect(stats.citations.map(([key]) => key)).toEqual(['simmel1903', 'weber1921', 'simmel1903'])
    expect(stats.annotations).toEqual([])
  })
  it('counts for nothing in a scrapsheet', () => {
    const stats = analyzeSheet(textInDocument(SHEET, false))
    expect(stats.citations).toEqual([])
    expect(stats.words).toBe(17)
    expect(textInDocument('Nichts davon.')).toBe('Nichts davon.')
  })
  it('leaves no trace of one that was taken out, and makes no list of a dash', () => {
    const doc = `Dazu.\n${A} /*#out*/\n\nEnde.\n`
    expect(printedText(doc, read(doc)).trim()).toBe('Ende.')
    const dash = passage('AAAA1111', '- und dann')
    expect(printedText(dash, read(dash))).toContain('[#[]- und dann […]')
  })
})

describe('sections', () => {
  it('are the headings under the title', () => {
    const { targets } = analyzeSheet(SHEET)
    expect(sectionsIn(targets).map((one) => one.title)).toEqual(['Tempo', 'Uhren'])
    expect(sectionsIn(analyzeSheet('= A\n\n= B\n').targets).map((one) => one.title)).toEqual([
      'A',
      'B',
    ])
    expect(passagesIn(parseTypst(SHEET), SHEET, read(SHEET)).map((one) => one.section)).toEqual([
      'Tempo',
      'Tempo',
      'Uhren',
    ])
  })
})

describe('moving', () => {
  const tree = parseTypst(SHEET)
  const move = (n: number, down: boolean, doc = SHEET): string | null => {
    const excerpt = read(doc)
    const placed = moveBy(parseTypst(doc), doc, excerpt, excerpt.passages[n]!, down)
    if (!placed) return null
    const text = apply(doc, placed.changes)
    expect(text.slice(placed.at)).toMatch(/^#quote/)
    expect(namesOf(read(text).passages.find((one) => one.from === placed.at)!)).toEqual(
      namesOf(excerpt.passages[n]!),
    )
    return text
  }
  const order = (doc: string | null): string[] =>
    (doc ?? '')
      .split('\n')
      .flatMap(
        (line) => /BBBB|AAAA|CCCC|==? .*|Ein Ged|Die Stadt|Der Takt der|Worum/.exec(line) ?? [],
      )
  it('goes past one thing at a time, with the description', () => {
    const under = move(0, true)
    expect(order(under)).toEqual([
      '= Stoffsammlung',
      'Worum',
      '== Tempo',
      'BBBB',
      'Die Stadt',
      'AAAA',
      'Ein Ged',
      '== Uhren',
      'Der Takt der',
      'CCCC',
    ])
    expect(noteOf(under!, 1)).toBe('Die Stadt ist schneller.')
    expect(move(1, false, under!.replace(/$/, ''))).toBe(SHEET)
    expect(order(move(0, false))).toEqual([
      '= Stoffsammlung',
      'Worum',
      'Die Stadt',
      'AAAA',
      '== Tempo',
      'BBBB',
      'Ein Ged',
      '== Uhren',
      'Der Takt der',
      'CCCC',
    ])
  })
  it('ends at the title and at the end', () => {
    expect(move(2, true)).toBeNull()
    expect(move(0, false, `= Titel\n\n${A}\n`)).toBeNull()
    expect(placesIn(tree, SHEET, read(SHEET)).filter((one) => !one.free)).toEqual([
      { at: 0, free: false },
    ])
    const last = moveTo(SHEET, read(SHEET).passages[0]!, SHEET.length)!
    expect(apply(SHEET, last.changes)).toBe(
      SHEET.replace(`Die Stadt ist schneller.\n${A}\n\n`, '') +
        `\nDie Stadt ist schneller.\n${A}\n`,
    )
  })
  it('goes over something with empty lines in it, not into it', () => {
    const doc = `${A}\n\n\`\`\`\na\n\nb\n\`\`\`\n\nEnde.\n`
    expect(move(0, true, doc)).toBe(`\`\`\`\na\n\nb\n\`\`\`\n\n${A}\n\nEnde.\n`)
  })
})

describe('sorting in', () => {
  const D = `Wozu.\n${passage('DDDD4444', 'Die Masse', 'tarde1890', '5')}`
  const tempo = { title: 'Tempo', at: SHEET.indexOf('== Tempo') }
  it('puts it at the end of the section', () => {
    const { text, at } = sortIn(SHEET, D, tempo)!
    expect(text).toBe(
      SHEET.replace('Ein Gedanke dazwischen.\n\n', `Ein Gedanke dazwischen.\n\n${D}\n\n`),
    )
    expect(text.slice(at)).toMatch(/^#quote/)
    expect(sortIn(SHEET, D, { title: 'Uhren', at: 0 })!.text).toBe(`${SHEET}\n${D}\n`)
    expect(sortIn(SHEET, D, null)!.text).toBe(SHEET.replace('== Tempo', `${D}\n\n== Tempo`))
    expect(sortIn('', D, null)!.text).toBe(`${D}\n`)
  })
  it('makes a section that is not there, once', () => {
    const text = sortIn(SHEET, D, { heading: 'Die Masse  & ihr Ort' })!.text
    expect(text).toBe(`${SHEET}\n== Die Masse & ihr Ort\n\n${D}\n`)
    const again = sortIn(text, B, { heading: 'Die Masse & ihr Ort' })!.text
    expect(again.match(/== Die Masse/g)).toHaveLength(1)
    expect(sortIn('= Titel\n', D, { heading: 'Eins' })!.text).toBe(`= Titel\n\n== Eins\n\n${D}\n`)
  })
  it('moves one that is there, which keeps its description', () => {
    const other = `Ganz anders.\n${A}`
    const text = sortIn(SHEET, other, { title: 'Uhren', at: 0 })!.text
    expect(text).not.toContain('Ganz anders')
    expect(read(text).passages).toHaveLength(3)
    expect(noteOf(text, 2)).toBe('Die Stadt ist schneller.')
    // One typed in by hand is known by its words.
    const hand = A.replaceAll('blue AAAA1111', 'hand')
    const once = sortIn(SHEET, hand, null)!.text
    expect(read(sortIn(once, hand, tempo)!.text).passages).toHaveLength(4)
  })
  it('takes nothing else', () => {
    for (const wrong of [
      'Text',
      `${A}\n\n${B}`,
      `${A}\n\nmehr`,
      `#import "x.typ"\n\n${A}`,
      '#quote(block: true)[x]',
    ])
      expect(sortIn(SHEET, wrong, null), wrong).toBeNull()
    expect(sortIn(SHEET, D, { title: 'Weg', at: 3 })).toBeNull()
  })
})

describe('pasting a passage', () => {
  const D = `Wozu.\n${passage('DDDD4444', 'Die Masse', 'tarde1890', '5')}`
  const put = (doc: string, from: number, to = from): string => {
    const { changes, at } = putBetween(doc, from, to, `${D}\n`)
    const [{ insert, from: start, to: end }] = changes as [TextChange]
    const text = doc.slice(0, start) + insert + doc.slice(end)
    expect(text.slice(0, at).endsWith(D)).toBe(true)
    return text
  }
  it('is a paragraph of its own wherever it goes', () => {
    expect(put('', 0)).toBe(`${D}\n`)
    expect(put('Eins.', 5)).toBe(`Eins.\n\n${D}\n`)
    expect(put('Eins.\n\n\n\nZwei.', 7)).toBe(`Eins.\n\n${D}\n\nZwei.`)
    expect(put('Eins.\n\nZwei.', 7)).toBe(`Eins.\n\n${D}\n\nZwei.`)
    expect(put('Eins weg.', 4, 9)).toBe(`Eins\n\n${D}\n`)
  })
})
