import { describe, expect, it } from 'vitest'
import { cslLibrary } from './csl'

const one = (bib: string, language = 'de') => {
  const key = /@\w+\{([^,]+),/.exec(bib)![1]!
  return cslLibrary(bib, new Set([key]), language).items[0]!
}

describe('cslLibrary', () => {
  it('reads a book with its people, place and year', () => {
    expect(
      one(
        '@book{kant, author={Kant, Immanuel}, editor={Timmermann, Jens}, title={Kritik der reinen Vernunft}, year={1998}, publisher={Meiner}, location={Hamburg}, langid={ngerman}}',
      ),
    ).toEqual({
      id: 'kant',
      type: 'book',
      author: [{ family: 'Kant', given: 'Immanuel' }],
      editor: [{ family: 'Timmermann', given: 'Jens' }],
      title: 'Kritik der reinen Vernunft',
      publisher: 'Meiner',
      'publisher-place': 'Hamburg',
      issued: { 'date-parts': [[1998]] },
      language: 'de-DE',
    })
  })

  it('keeps what is italic in a title, and the words whose case is protected', () => {
    const item = one(
      '@book{x, title={Goethes \\emph{Faust}?}, subtitle={Eine {DNA}-Analyse}, shorttitle={\\emph{Faust}}, year={2020}}',
    )
    expect(item.title).toBe('Goethes <i>Faust</i>? Eine <span class="nocase">DNA</span>-Analyse')
    expect(item['title-short']).toBe('<i>Faust</i>')
  })

  it('reads a chapter: the book it is in, its pages, a subtitle', () => {
    const item = one(
      '@incollection{weber, author={Weber, Max}, title={Wissenschaft als Beruf}, subtitle={Ein Vortrag}, booktitle={Gesammelte Aufs{\\"a}tze}, pages={582--613}, date={1988-03}}',
    )
    expect(item).toMatchObject({
      type: 'chapter',
      title: 'Wissenschaft als Beruf: Ein Vortrag',
      'container-title': 'Gesammelte Aufsätze',
      page: '582-613',
      issued: { 'date-parts': [[1988, 3]] },
    })
  })

  it('reads an article: journal, volume, issue, and a DOI as written', () => {
    expect(
      one(
        '@article{a, author={{World Health Organization} and Smith, Jo and others}, title={T}, journaltitle={Journal}, volume={12}, number={3}, year=2020, month=mar, doi={10.1000/a_b}}',
      ),
    ).toMatchObject({
      type: 'article-journal',
      author: [
        { literal: 'World Health Organization' },
        { family: 'Smith', given: 'Jo' },
        { literal: 'others' },
      ],
      'container-title': 'Journal',
      volume: '12',
      issue: '3',
      issued: { 'date-parts': [[2020, 3]] },
      DOI: '10.1000/a_b',
    })
  })

  it('reads dates: a range, an uncertain year, and words that are no date', () => {
    expect(one('@book{a, title={T}, date={2019/2020}}')['issued']).toEqual({
      'date-parts': [[2019], [2020]],
    })
    expect(one('@book{a, title={T}, year={circa 1900}}')['issued']).toEqual({
      'date-parts': [[1900]],
      circa: true,
    })
    expect(one('@book{a, title={T}, year={im Erscheinen}}')['issued']).toEqual({
      literal: 'im Erscheinen',
    })
  })

  it('knows a classical work, a thesis in the document’s language, and a work kept out of the list', () => {
    expect(one('@book{a, title={Metaphysik}, entrysubtype={classical}}').type).toBe('classic')
    expect(one('@phdthesis{a, title={T}, school={Uni}}')).toMatchObject({
      type: 'thesis',
      genre: 'Dissertation',
      publisher: 'Uni',
    })
    expect(one('@phdthesis{a, title={T}}', 'en')['genre']).toBe('PhD thesis')
    const library = cslLibrary(
      '@book{bibel, title={Die Bibel}, options={skipbib}}\n@book{b, title={B}}',
      new Set(['bibel', 'b']),
      'de',
    )
    expect([...library.unlisted]).toEqual(['bibel'])
  })

  it('gives a chapter the book it names with crossref, and only the works asked for', () => {
    const library = cslLibrary(
      [
        '@incollection{teil, author={A, B}, title={Teil}, crossref={band}}',
        '@collection{band, editor={C, D}, title={Band}, year={2001}, publisher={Verlag}}',
        '@book{fremd, title={Nicht zitiert}}',
      ].join('\n'),
      new Set(['teil']),
      'de',
    )
    expect(library.items).toHaveLength(1)
    expect(library.items[0]).toMatchObject({
      title: 'Teil',
      'container-title': 'Band',
      editor: [{ family: 'C', given: 'D' }],
      publisher: 'Verlag',
      issued: { 'date-parts': [[2001]] },
    })
  })
})
