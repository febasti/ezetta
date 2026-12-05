import { describe, expect, it } from 'vitest'
import { entryOf, readLibrary, readWorks } from './library'

describe('what the editor shows of a work', () => {
  it('is made from CSL data: names with their parts, the year, where the work appeared', () => {
    expect(
      entryOf({
        id: 'beethoven1996',
        type: 'article-journal',
        title: 'A <span class="nocase">DNA</span> study of <i>Faust</i>',
        author: [
          { family: 'Beethoven', given: 'Ludwig', 'non-dropping-particle': 'van' },
          { literal: 'World Health Organization' },
          { literal: 'others' },
        ],
        'container-title': 'Nature',
        volume: 3,
        issue: '2',
        page: '1-9',
        issued: { 'date-parts': [[1996, 4]] },
        DOI: '10.1000/x',
      }),
    ).toEqual({
      key: 'beethoven1996',
      type: 'article',
      authors: [
        { family: 'van Beethoven', given: 'Ludwig', literal: false },
        { family: 'World Health Organization', given: '', literal: true },
      ],
      editors: [],
      etAl: true,
      year: '1996',
      title: 'A DNA study of Faust',
      container: 'Nature',
      details: { journal: 'Nature', volume: '3', number: '2', pages: '1–9', doi: '10.1000/x' },
    })
  })

  it('tells the kinds of work a full reference sets differently', () => {
    const kind = (item: Record<string, unknown>) => entryOf({ id: 'x', type: 'book', ...item })
    expect(kind({ type: 'chapter', 'container-title': 'Handbuch' })).toMatchObject({
      type: 'incollection',
      details: { booktitle: 'Handbuch' },
    })
    // The university of a thesis is where it was written, not a publisher.
    expect(
      kind({ type: 'thesis', genre: 'Dissertation', publisher: 'Uni Freiburg' }),
    ).toMatchObject({
      type: 'phdthesis',
      details: { school: 'Uni Freiburg' },
    })
    expect(kind({ type: 'thesis', genre: 'Master’s thesis' }).type).toBe('mastersthesis')
    expect(kind({ type: 'thesis' }).type).toBe('thesis')
    expect(kind({ type: 'webpage', 'container-title': 'Seite' })).toMatchObject({
      type: 'webpage',
      container: 'Seite',
    })
    // A year in words stays words; a work without one has none.
    expect(kind({ issued: { literal: 'im Druck' } }).year).toBe('im Druck')
    expect(kind({ issued: { raw: 'Frühjahr 2020' } }).year).toBe('2020')
    expect(kind({}).year).toBeNull()
    expect(kind({}).title).toBeNull()
  })
})

describe('a literature file', () => {
  const BIB = [
    '@phdthesis{diss, author={Roe, Max}, title={Eine Arbeit}, subtitle={Mit Untertitel}, school={Uni Freiburg}, year={2020}}',
    '@incollection{kapitel, author={Lee, Ann}, title={Kapitel}, crossref={band}}',
    '@collection{band, editor={Klein, Peter}, title={Handbuch}, year={2018}, publisher={Verlag}}',
    '@book{offen, title={Kaputt, year={2004}',
  ].join('\n')

  it('of BibTeX is read as CSL data, and shown from that', () => {
    const works = readWorks({ text: BIB, format: 'bibtex' }, 'de')
    expect(works.items.map((item) => [item.id, item.type])).toEqual([
      ['diss', 'thesis'],
      ['kapitel', 'chapter'],
      ['band', 'book'],
    ])
    expect(works.problems).toEqual([{ kind: 'unclosed', line: 4 }])
    const [diss, kapitel] = readLibrary(BIB, 'de').entries
    // In either language of the project a doctoral thesis is one.
    expect(diss).toMatchObject({
      type: 'phdthesis',
      title: 'Eine Arbeit: Mit Untertitel',
      details: { school: 'Uni Freiburg' },
    })
    expect(readLibrary(BIB, 'en').entries[0]!.type).toBe('phdthesis')
    // A chapter has the book it names as its parent, with the book's year.
    expect(kapitel).toMatchObject({
      type: 'incollection',
      year: '2018',
      container: 'Handbuch',
      details: { booktitle: 'Handbuch', publisher: 'Verlag' },
    })
  })

  it('of CSL data is read as it is', () => {
    const works = readWorks(
      { text: '[{"id": "a", "type": "book", "title": "A"}, {"type": "book"}]', format: 'csl-json' },
      'de',
    )
    expect(works.items).toEqual([{ id: 'a', type: 'book', title: 'A' }])
    expect(works.problems).toEqual([{ kind: 'no_key', line: 1 }])
  })
})

describe('the short form of a work', () => {
  it('is among what the editor knows of it, from either kind of file', () => {
    expect(entryOf({ id: 'hdt', type: 'classic', 'citation-label': 'Hdt.' }).shortForm).toBe('Hdt.')
    expect(readLibrary('@book{krv, title={Kritik}, shorthand={KrV}}').entries[0]!.shortForm).toBe(
      'KrV',
    )
    expect('shortForm' in entryOf({ id: 'kant', type: 'book', title: 'Kritik' })).toBe(false)
  })
})
