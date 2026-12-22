import { describe, expect, it } from 'vitest'
import { libraryMark, markedWork } from '../testing/fakeMarks'
import { markFinder, pagesOfPlace, usedMarks } from './used'

const works = [
  markedWork('muster2001', [
    libraryMark(
      'UHREN001',
      'Wenn alle Uhren der Stadt auf einmal falsch gehen, steht der Verkehr.',
      12,
    ),
    libraryMark(
      'PLAN0001',
      'Der Fahrplan ist das Gedächtnis der Eisenbahn und ihrer Reisenden.',
      12,
    ),
    libraryMark('SPAET001', 'Eine Verspätung stört viele, die einander nicht kennen.', 40),
    libraryMark('OFFEN001', 'Niemand weiß, wie spät es auf dem Land wirklich war.', null),
  ]),
  markedWork('anders2002', [
    libraryMark('ANDERS01', 'Die Glocke schlägt für alle, die sie hören.', 12),
  ]),
]
const used = (...sheets: string[]) => {
  const finder = markFinder(works)
  return [
    ...usedMarks(
      works,
      sheets.map((sheet) => finder.find(sheet)),
    ),
  ].sort()
}

describe('the marks that are used', () => {
  it('are those whose words stand in the text, however they are written there', () => {
    expect(
      used(
        'Man sagt: "Wenn alle _Uhren_ der Stadt auf einmal falsch\ngehen, …" @muster2001[S. 99].',
      ),
    ).toEqual(['UHREN001'])
    // Also a part of them, and of a page that is not known.
    expect(used('"wie spät es auf dem Land wirklich war" @muster2001')).toEqual(['OFFEN001'])
  })

  it('are not those of a work the sheet does not cite', () => {
    expect(used('Wenn alle Uhren der Stadt auf einmal falsch gehen, steht der Verkehr.')).toEqual(
      [],
    )
    expect(used('Die Glocke schlägt für alle, die sie hören @muster2001.')).toEqual([])
  })

  it('are those on a page that is cited', () => {
    expect(used('Das ist belegt @muster2001[S. 38–41].')).toEqual(['SPAET001'])
    expect(used('Das ist belegt @muster2001[S. 12].')).toEqual(['PLAN0001', 'UHREN001'])
    expect(used('Das ist belegt @muster2001[Kap. 12].')).toEqual([])
    expect(used('Das ist belegt @muster2001.')).toEqual([])
  })

  it('leave the neighbours on the page open when the words of one are there', () => {
    expect(used('"Der Fahrplan ist das Gedächtnis der Eisenbahn" @muster2001[S. 12]')).toEqual([
      'PLAN0001',
    ])
    // In whichever sheet.
    expect(
      used(
        'Siehe @muster2001[S. 12].',
        '"Der Fahrplan ist das Gedächtnis der Eisenbahn" @muster2001',
      ),
    ).toEqual(['PLAN0001'])
  })

  it('are found in notes, captions and block quotes', () => {
    expect(used('Text.#footnote[Siehe @muster2001[S. 40].]')).toEqual(['SPAET001'])
    expect(
      used('#quote(block: true, attribution: [@muster2001[S. 40]])[Eine Verspätung stört viele.]'),
    ).toEqual(['SPAET001'])
  })
})

it('reads the pages a place names', () => {
  expect(pagesOfPlace('S. 12')).toEqual([[12, 12]])
  expect(pagesOfPlace('12–14, 20')).toEqual([
    [12, 14],
    [20, 20],
  ])
  expect(pagesOfPlace('S. 12 f.')).toEqual([[12, 13]])
  expect(pagesOfPlace('S. 12ff.')).toEqual([[12, 14]])
  for (const none of ['', 'Kap. 3', 'passim']) expect(pagesOfPlace(none)).toEqual([])
})

it('says where each mark stands, and which pages are cited', () => {
  const sheet =
    'Erst @anders2002[S. 3]. "Wenn alle Uhren der Stadt auf einmal falsch gehen" @muster2001. Dann @muster2001[S. 38–41].'
  const found = markFinder(works).find(sheet)
  // The words at the first citation of their work, the page at the citation that names it.
  expect(found.at).toEqual({
    UHREN001: sheet.indexOf('@muster2001.'),
    SPAET001: sheet.indexOf('@muster2001[S. 38'),
  })
  expect(found.cited).toEqual([
    ['anders2002', 3, 3],
    ['muster2001', 38, 41],
  ])
})

it('knows a picture by its file, wherever it was put', () => {
  const picture = { kind: 'image' as const, picture: { width: 10, height: 10, id: null } }
  const works = [
    markedWork('muster2001', [
      libraryMark('BILD0001', '', null, picture),
      libraryMark('BILD0002', '', 7, picture),
      libraryMark('MARK0001', 'Auf derselben Seite steht dies.', 7),
    ]),
  ]
  const find = (sheet: string) => [...usedMarks(works, [markFinder(works).find(sheet)])].sort()
  expect(find('#image("assets/muster2001-BILD0001.png")')).toEqual(['BILD0001'])
  // The page in its caption is the picture's: the mark beside it is still open.
  expect(find('#image("assets/muster2001-7-BILD0002.png") @muster2001[S. 7]')).toEqual(['BILD0002'])
  expect(find('#image("assets/anderes-FREMD001.png")')).toEqual([])
})
