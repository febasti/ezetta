import { describe, expect, it } from 'vitest'
import { cslLibrary } from './csl'
import { cslJsonToBib, parseCslJson } from './cslJson'
import { readLibrary } from './library'
import { bibTextOf, cslLibraryOf, formatOfPath } from './sources'

const WORKS = JSON.stringify(
  [
    {
      id: 'kant1998',
      type: 'book',
      title: 'Kritik der reinen Vernunft',
      author: [{ family: 'Kant', given: 'Immanuel' }],
      editor: [{ family: 'Timmermann', given: 'Jens' }],
      publisher: 'Meiner',
      'publisher-place': 'Hamburg',
      issued: { 'date-parts': [[1998]] },
      language: 'de-DE',
    },
    {
      id: 'http://zotero.org/users/1/items/ABCD',
      'citation-key': 'beethoven1801',
      type: 'article-journal',
      title: 'A <span class="nocase">DNA</span> study of <i>Faust</i> & more',
      author: [
        { family: 'Beethoven', given: 'Ludwig', 'non-dropping-particle': 'van' },
        { literal: 'World Health Organization' },
      ],
      'container-title': 'Nature',
      volume: 3,
      page: '1-9',
      issued: { 'date-parts': [[1801, 3, 5]] },
      DOI: '10.1000/x_y',
    },
  ],
  null,
  2,
)

describe('parseCslJson', () => {
  it('reads the works with the key a citation is written with', () => {
    const { items, problems } = parseCslJson(WORKS)
    expect(problems).toEqual([])
    // Zotero's citation key where the file has one, else the id.
    expect(items.map((item) => item.id)).toEqual(['kant1998', 'beethoven1801'])
    // A number where words can stand is read as its digits, which is all the processor takes.
    expect(items[1]).toMatchObject({
      type: 'article-journal',
      volume: '3',
      'container-title': 'Nature',
    })
    expect(items[1]!['issued']).toEqual({ 'date-parts': [[1801, 3, 5]] })
  })

  it('says what cannot be cited, with the line the work starts in', () => {
    const text = [
      '[',
      '  {"id": "a", "type": "book", "note": "a brace } and a bracket ] in words"},',
      '  {"type": "book", "title": "Ohne Schlüssel"},',
      '  {"id": "http://zotero.org/users/1/items/XY", "type": "book"},',
      '  {"id": "a", "type": "book"},',
      '  {"id": 15}',
      ']',
    ].join('\n')
    const { items, problems } = parseCslJson(text)
    expect(items).toEqual([
      { id: 'a', type: 'book', note: 'a brace } and a bracket ] in words' },
      // A number is a key, and a work without a kind is a document.
      { id: '15', type: 'document' },
    ])
    expect(problems).toEqual([
      { kind: 'no_key', line: 3 },
      { kind: 'bad_key', line: 4, key: 'http://zotero.org/users/1/items/XY' },
      { kind: 'duplicate', line: 5, key: 'a' },
    ])
  })

  it('holds nothing of a file that is no list of works, and says so', () => {
    for (const text of ['{"items": []}', '[{"id": "a"', '"words"'])
      expect(parseCslJson(text), text).toEqual({
        items: [],
        problems: [{ kind: 'unreadable', line: 1 }],
      })
    // An empty list is a file without works, and so is a file with nothing in it.
    for (const text of ['\uFEFF[]', '', '\uFEFF \n'])
      expect(parseCslJson(text), text).toEqual({ items: [], problems: [] })
  })
})

describe('cslJsonToBib', () => {
  it('writes the works as BibTeX the editor reads', () => {
    const bib = cslJsonToBib(parseCslJson(WORKS).items)
    const { entries, problems } = readLibrary(bib)
    expect(problems).toEqual([])
    expect(entries.map((entry) => [entry.key, entry.type, entry.year, entry.title])).toEqual([
      ['kant1998', 'book', '1998', 'Kritik der reinen Vernunft'],
      ['beethoven1801', 'article', '1801', 'A DNA study of Faust & more'],
    ])
    expect(entries[0]!.authors).toEqual([{ family: 'Kant', given: 'Immanuel', literal: false }])
    expect(entries[0]!.details).toMatchObject({ publisher: 'Meiner', place: 'Hamburg' })
    expect(entries[1]!.authors).toEqual([
      { family: 'van Beethoven', given: 'Ludwig', literal: false },
      { family: 'World Health Organization', given: '', literal: true },
    ])
    expect(entries[1]!.container).toBe('Nature')
    expect(entries[1]!.details).toMatchObject({ volume: '3', pages: '1–9', doi: '10.1000/x_y' })
  })

  it('writes the looks and the signs of a title as LaTeX', () => {
    const bib = cslJsonToBib([
      {
        id: 'x',
        type: 'chapter',
        title: '50 % <i>mehr</i> {so} ~ a_b <b>fett',
        'container-title': 'Buch',
      },
    ])
    expect(bib).toContain(
      'title = {50 \\% \\emph{mehr} \\{so\\} \\textasciitilde{} a\\_b \\textbf{fett}},',
    )
    expect(bib).toContain('@incollection{x,')
    expect(bib).toContain('booktitle = {Buch},')
    // Read back, it is the text again, with what was italic.
    const [item] = cslLibrary(bib, new Set(['x']), 'de').items
    expect(item!.title).toBe('50 % <i>mehr</i> {so} ~ a_b <b>fett</b>')
  })

  it('writes a date as a day, a span, or the year in its words', () => {
    const dated = (issued: unknown): string =>
      cslJsonToBib([{ id: 'x', type: 'book', issued } as never])
    expect(dated({ 'date-parts': [[2020, 3, 5]] })).toContain('date = {2020-03-05},')
    expect(dated({ 'date-parts': [[2019], [2020, 2]] })).toContain('date = {2019/2020-02},')
    expect(dated({ raw: '2020-03' })).toContain('date = {2020-03},')
    expect(dated({ literal: 'circa 1900' })).toContain('year = {circa 1900},')
    expect(dated(undefined)).not.toContain('date')
  })
})

describe('literature files of both kinds', () => {
  const BIB =
    '@book{kant1998, author={Anders, Autor}, title={Aus der anderen Datei}, year={2001}}\n@book{eco, author={Eco, Umberto}, title={Zeichen}, year={1977}}'
  const keys = new Set(['kant1998', 'beethoven1801', 'eco'])

  it('tells them apart by the name of the file', () => {
    expect(formatOfPath('/home/me/Zotero/library.json')).toBe('csl-json')
    expect(formatOfPath('library.bib')).toBe('bibtex')
    expect(bibTextOf({ text: BIB, format: 'bibtex' })).toBe(BIB)
    expect(bibTextOf({ text: WORKS, format: 'csl-json' })).toContain('@book{kant1998,')
  })

  it('reads them as one library: a work of CSL data as it is, the first file’s work for a key', () => {
    const library = cslLibraryOf(
      [
        { text: WORKS, format: 'csl-json' },
        { text: BIB, format: 'bibtex' },
      ],
      keys,
      'de',
    )
    expect(library.items.map((item) => [item.id, item.title])).toEqual([
      ['kant1998', 'Kritik der reinen Vernunft'],
      ['beethoven1801', 'A <span class="nocase">DNA</span> study of <i>Faust</i> & more'],
      ['eco', 'Zeichen'],
    ])
    // The name keeps its parts, which BibTeX has no place for.
    expect(library.items[1]!.author).toEqual([
      { family: 'Beethoven', given: 'Ludwig', 'non-dropping-particle': 'van' },
      { literal: 'World Health Organization' },
    ])
    const other = cslLibraryOf(
      [
        { text: BIB, format: 'bibtex' },
        { text: WORKS, format: 'csl-json' },
      ],
      keys,
      'de',
    )
    expect(other.items.map((item) => [item.id, item.title])).toEqual([
      ['kant1998', 'Aus der anderen Datei'],
      ['eco', 'Zeichen'],
      ['beethoven1801', 'A <span class="nocase">DNA</span> study of <i>Faust</i> & more'],
    ])
  })

  it('gives a classical work as a book to a style without rules for the kind', () => {
    const classic = [
      { text: '[{"id": "en", "type": "classic", "title": "EN"}]', format: 'csl-json' as const },
    ]
    const only = new Set(['en'])
    expect(cslLibraryOf(classic, only, 'de').items[0]!.type).toBe('classic')
    expect(cslLibraryOf(classic, only, 'de', { classic: false }).items[0]!.type).toBe('book')
  })
})
