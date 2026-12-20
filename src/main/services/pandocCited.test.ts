import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readLibrary } from '@core/bib/library'
import type { WorkList } from '@core/bib/lists'
import { citeDocument } from '@core/cite/document'
import { EMPTY_TITELEI } from '@core/export/build'
import type { Block, Inline } from '@core/export/pandoc/ast'
import { buildPandoc } from '@core/export/pandoc/document'
import type { PandocInput } from '@core/export/pandoc/document'

/**
 * The export through Pandoc with the citations the app formats (Word, HTML, EPUB): what the
 * document Pandoc is given holds, with the app's own citation styles. Pandoc itself is not
 * needed here; `pandocExporter.test.ts` reads the files it writes.
 */

const csl = (name: string): string => readFileSync(resolve('templates/csl', name), 'utf8')
const locales = { 'de-DE': csl('locales-de-DE.xml'), 'en-US': csl('locales-en-US.xml') }
const BIB = [
  '@book{kant, author={Kant, Immanuel}, title={Kritik der reinen Vernunft}, year={1998}, publisher={Meiner}, location={Hamburg}}',
  '@book{arendt, author={Arendt, Hannah}, title={Vita activa}, year={1960}, publisher={Kohlhammer}, location={Stuttgart}}',
  '@book{weber, author={Weber, Max}, title={Wissenschaft als Beruf}, year={1988}, publisher={Mohr}, location={Tübingen}}',
  // A work that is cited by a short form: a citation of it is a passage.
  '@book{hdt, author={Herodot}, shorthand={Hdt.}}',
].join('\n')
const library = readLibrary(BIB)
const works = new Map(library.entries.map((entry) => [entry.key, entry]))

function built(
  style: string,
  text: string,
  more: Partial<PandocInput> = {},
  shortForms = false,
  lists?: ReadonlyMap<string, WorkList>,
) {
  const sheets = more.sheets ?? [{ path: 'a.typ', text }]
  const cited = citeDocument({
    sheets,
    bibliography: BIB,
    works: new Set(works.keys()),
    style: csl(style),
    locales,
    language: 'de',
    ...(shortForms ? { shortFormsListed: true } : {}),
    ...(lists ? { lists } : {}),
  })
  return buildPandoc({
    title: 'Arbeit',
    language: 'de',
    sheets,
    titelei: EMPTY_TITELEI,
    marks: 'hide',
    comments: 'remove',
    styles: 'word',
    listing: 'figure',
    numbers: 'text',
    captions: 'numbered',
    citations: 'formatted',
    cited,
    works,
    bibliography: null,
    csl: null,
    blockQuoteMarks: false,
    quoteStyle: 'auto',
    numberHeadings: false,
    ...more,
  })
}

/** The text of inlines as a reader sees it: a footnote in braces where its mark stands. */
function flat(nodes: readonly (Inline | Block)[] | undefined): string {
  let out = ''
  for (const node of nodes ?? []) {
    switch (node.t) {
      case 'Str':
        out += node.c
        break
      case 'Space':
      case 'SoftBreak':
        out += ' '
        break
      case 'Cite':
      case 'Link':
      case 'Span':
        out += flat(node.c[1] as Inline[])
        break
      case 'Note':
        out += `{${flat(node.c)}}`
        break
      case 'Para':
      case 'Plain':
      case 'Emph':
      case 'Strong':
      case 'SmallCaps':
      case 'Superscript':
      case 'Subscript':
      case 'Underline':
        out += flat(node.c as Inline[])
        break
      case 'BlockQuote':
        out += flat(node.c)
        break
      case 'Div':
        out += flat(node.c[1])
        break
      default:
        break
    }
  }
  return out
}

/** Every element of a kind, at any depth. */
function find(nodes: unknown, kind: string): { t: string; c: unknown }[] {
  const out: { t: string; c: unknown }[] = []
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') {
      const node = value as { t?: unknown; c?: unknown }
      if (node.t === kind) out.push(node as { t: string; c: unknown })
      walk(node.c)
    }
  }
  walk(nodes)
  return out
}

const paragraphs = (blocks: readonly Block[]): string[] =>
  blocks.filter((block) => block.t === 'Para').map((block) => flat([block]))

describe('citations in the text (APA)', () => {
  const text = [
    'Ein Beleg @kant[S. 5] und #cite(<arendt>, form: "prose") sagt es.',
    '',
    'Mit Worten #[vgl. @weber[S. 590--595]; anders @kant], und zwei @kant @arendt[S. 3].',
    '',
    'Nur das Jahr #cite(<kant>, form: "year"), nur der Name #cite(<weber>, form: "author").',
  ].join('\n')
  const { document, problems } = built('apa.csl', text)

  it('writes each citation as the citation style has it, the same text as the PDF', () => {
    expect(problems).toEqual([])
    expect(paragraphs(document.blocks)).toEqual([
      'Ein Beleg (Kant, 1998, S. 5) und Arendt (1960) sagt es.',
      // The words before a work are a part of the citation, and the works keep their order.
      'Mit Worten (vgl. Weber, 1988, S. 590–595; anders Kant, 1998), und zwei (Arendt, 1960, S. 3; Kant, 1998).',
      'Nur das Jahr 1998, nur der Name Weber.',
    ])
  })

  it('writes several works in one form author by author, in every format', () => {
    const several = ['prose', 'year', 'author']
      .map(
        (form) =>
          `#cite(<kant>, form: "${form}", supplement: [S. 5]) #cite(<arendt>, form: "${form}")`,
      )
      .join('\n\n')
    // `class` is what HTML and EPUB are given.
    for (const styles of ['word', 'class'] as const)
      expect(paragraphs(built('apa.csl', several, { styles }).document.blocks)).toEqual([
        'Arendt (1960) und Kant (1998, S. 5)',
        '1960; 1998, S. 5',
        'Arendt und Kant',
      ])
  })

  it('keeps the works a citation names, and leads from it to its entry in the list', () => {
    const cites = find(document.blocks, 'Cite') as { c: [{ citationId: string }[], Inline[]] }[]
    expect(cites.map((cite) => cite.c[0].map((work) => work.citationId))).toEqual([
      ['kant'],
      ['arendt'],
      ['weber', 'kant'],
      ['kant', 'arendt'],
      ['kant'],
      ['weber'],
    ])
    const links = find(cites[0], 'Link') as { c: [unknown, Inline[], [string, string]] }[]
    expect(links.map((link) => [flat(link.c[1]), link.c[2][0]])).toEqual([
      ['(Kant, 1998, S. 5)', '#ref-kant'],
    ])
  })

  it('writes the list of works, each entry under the name its citations lead to', () => {
    expect(document.blocks.slice(-2).map((block) => block.t)).toEqual(['Header', 'Div'])
    const list = document.blocks.at(-1) as Extract<Block, { t: 'Div' }>
    expect(list.c[0]).toEqual(['refs', ['references', 'csl-bib-body', 'hanging-indent'], []])
    expect(
      list.c[1].map((entry) => (entry.t === 'Div' ? [entry.c[0][0], entry.c[0][1]] : null)),
    ).toEqual([
      ['ref-arendt', ['csl-entry']],
      ['ref-kant', ['csl-entry']],
      ['ref-weber', ['csl-entry']],
    ])
    expect(flat([list.c[1][1]!])).toBe('Kant, I. (1998). Kritik der reinen Vernunft. Meiner.')
    // The title is set as the style sets it.
    expect(flat(find(list.c[1][1], 'Emph')[0]!.c as Inline[])).toBe('Kritik der reinen Vernunft')
    // Nothing is left for Pandoc to format.
    expect(document.meta['bibliography']).toBeUndefined()
    expect(document.meta['csl']).toBeUndefined()
    expect(document.meta['nocite']).toBeUndefined()
  })

  it('writes no list when nothing is cited', () => {
    expect(built('apa.csl', 'Kein Beleg.').document.blocks.map((block) => block.t)).toEqual([
      'Para',
    ])
  })

  it('lists a work that is cited without a word in the text', () => {
    const made = built('apa.csl', 'Nichts zu sehen. #cite(<arendt>, form: none)').document
    expect(paragraphs(made.blocks)[0]).toBe('Nichts zu sehen.')
    expect(flat([made.blocks.at(-1)!])).toContain('Arendt, H. (1960).')
  })

  it('does not end a sentence twice behind a citation that ends in a full stop', () => {
    const made = built('apa.csl', 'Das Werk ist #cite(<kant>, form: "full"). Weiter.').document
    expect(paragraphs(made.blocks)[0]).toBe(
      'Das Werk ist Kant, I. (1998). Kritik der reinen Vernunft. Meiner. Weiter.',
    )
  })
})

describe('where a citation can stand', () => {
  it('is formatted in a footnote, a caption, a table’s cell and the source of a quote', () => {
    const text = [
      'Eine Fußnote.#footnote[Siehe @kant[S. 7].]',
      '',
      '#figure(table(columns: 2, [A], [nach @arendt]), caption: [Werte nach @weber]) <tbl-werte>',
      '',
      '#quote(block: true, attribution: [@kant[S. 3]])[Ein langes Zitat.]',
      '',
      '#quote(block: true, attribution: <arendt>)[Noch ein Zitat.]',
    ].join('\n')
    const { document, problems } = built('apa.csl', text)
    expect(problems).toEqual([])
    expect(paragraphs(document.blocks)[0]).toBe('Eine Fußnote.{Siehe (Kant, 1998, S. 7).}')
    const table = find(document.blocks, 'Table')[0]
    expect(find(table, 'Cite').map((cite) => flat([cite as Inline]))).toEqual([
      '(Weber, 1988)',
      '(Arendt, 1960)',
    ])
    const quotes = document.blocks.filter((block) => block.t === 'BlockQuote')
    expect(quotes.map((quote) => flat([quote]))).toEqual([
      'Ein langes Zitat. (Kant, 1998, S. 3)',
      'Noch ein Zitat. (Arendt, 1960)',
    ])
  })

  it('marks a work the literature does not have, and reads a label as a reference', () => {
    const text = ['= Anfang <sec-anfang>', '', 'Siehe @niemand und @sec-anfang und @kant.'].join(
      '\n',
    )
    const { document, problems } = built('apa.csl', text, { numberHeadings: true })
    expect(paragraphs(document.blocks)[0]).toBe(
      'Siehe [niemand?] und Abschnitt 1 und (Kant, 1998).',
    )
    expect(problems).toEqual([{ kind: 'citation', sheet: 'a.typ', line: 3, key: 'niemand' }])
  })
})

describe('a style that sets footnotes (Chicago)', () => {
  const text = [
    'Der erste Beleg @kant[S. 5]. Gleich noch einer @kant[S. 6], und #cite(<arendt>, form: "prose") sagt es.',
    '',
    'In der eigenen Fußnote.#footnote[Vgl. @weber[S. 590].]',
  ].join('\n')
  const { document } = built('chicago-notes-bibliography.csl', text)

  it('makes a footnote of a citation in the text, its mark at the word before it', () => {
    const [first, second] = paragraphs(document.blocks)
    expect(first).toBe(
      'Der erste Beleg{Immanuel Kant, Kritik der reinen Vernunft (Meiner, 1998), 5.}. ' +
        'Gleich noch einer{Kant, Kritik der reinen Vernunft, 6.}, und Arendt{Hannah Arendt, Vita activa (Kohlhammer, 1960).} sagt es.',
    )
    // In the writer's own footnote the citation is a part of the sentence.
    expect(second).toBe(
      'In der eigenen Fußnote.{Vgl. Max Weber, Wissenschaft als Beruf (Mohr, 1988), 590.}',
    )
  })

  it('lists the works as the style does', () => {
    expect(flat([document.blocks.at(-1)!])).toContain(
      'Kant, Immanuel. Kritik der reinen Vernunft. Meiner, 1998.',
    )
  })
})

describe('a style that numbers its works (IEEE)', () => {
  const { document } = built('ieee.csl', 'Zwei Belege @kant[S. 5] und @arendt, dann wieder @kant.')

  it('cites by the number, and sets each number of the list in a column of its own', () => {
    expect(paragraphs(document.blocks)[0]).toBe('Zwei Belege [1, S. 5] und [2], dann wieder [1].')
    const list = document.blocks.at(-1) as Extract<Block, { t: 'Div' }>
    expect(list.c[0][1]).toEqual(['references', 'csl-bib-body'])
    const entry = list.c[1][0] as Extract<Block, { t: 'Div' }>
    const spans = find(entry, 'Span') as { c: [[string, string[], unknown], Inline[]] }[]
    expect(spans.map((span) => [span.c[0][1], flat(span.c[1])])).toEqual([
      [['csl-left-margin'], '[1] '],
      [['csl-right-inline'], 'I. Kant, Kritik der reinen Vernunft. Hamburg: Meiner, 1998.'],
    ])
  })
})

describe('a citation that names a footnote', () => {
  const style = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="note" version="1.0" default-locale="de-DE">
  <info><title>wie Anm.</title><id>anm</id><updated>2026-12-03T00:00:00+00:00</updated></info>
  <citation><layout suffix="."><choose>
    <if position="subsequent"><text value="wie Anm. "/><text variable="first-reference-note-number"/></if>
    <else><text variable="title"/></else>
  </choose></layout></citation>
  <bibliography><layout><text variable="title"/></layout></bibliography>
</style>`
  const sheets = [
    { path: 'a.typ', text: '= Eins\n\nEine Notiz. /* offen */ Der Beleg @kant.' },
    {
      path: 'b.typ',
      text: '= Zwei\n\nNoch eine.#footnote[Ohne Beleg.] Wieder @kant, und @arendt, und @arendt.',
    },
  ]
  const made = (more: Partial<PandocInput>) => {
    const cited = citeDocument({
      sheets,
      bibliography: BIB,
      works: new Set(works.keys()),
      style,
      locales,
      language: 'de',
    })
    const { document } = built('apa.csl', '', { sheets, cited, ...more })
    return paragraphs(document.blocks)
  }

  it('says the number the output gives the footnote: a comment set as a footnote counts', () => {
    expect(made({})).toEqual([
      'Eine Notiz. Der Beleg{Kritik der reinen Vernunft.}.',
      'Noch eine.{Ohne Beleg.} Wieder{Wie Anm. 1.}, und{Vita activa.}, und{Wie Anm. 4.}.',
    ])
    // With the comments as footnotes, every note after the first comment is one further on.
    expect(made({ comments: 'note' })).toEqual([
      'Eine Notiz. {offen} Der Beleg{Kritik der reinen Vernunft.}.',
      'Noch eine.{Ohne Beleg.} Wieder{Wie Anm. 2.}, und{Vita activa.}, und{Wie Anm. 5.}.',
    ])
  })

  it('counts anew in each chapter where the output does (an e-book)', () => {
    expect(made({ footnotes: 'chapter' })[1]).toBe(
      // Kant's note is the first of its chapter, Arendt's the third of this one.
      'Noch eine.{Ohne Beleg.} Wieder{Wie Anm. 1.}, und{Vita activa.}, und{Wie Anm. 3.}.',
    )
  })
})

describe('a passage', () => {
  const text = 'Eine Stelle @hdt[1,5]. Mit Worten #[vgl. @hdt[2,1]; anders @kant[S. 5]].'

  it('is written by its short form, the same text as the PDF', () => {
    const { document, problems } = built('apa.csl', text)
    expect(problems).toEqual([])
    expect(paragraphs(document.blocks)).toEqual([
      'Eine Stelle (Hdt. 1,5). Mit Worten (vgl. Hdt. 2,1; anders Kant, 1998, S. 5).',
    ])
    // A work without an edition is in no list, and its citation leads nowhere.
    const links = find(document.blocks, 'Link') as { c: [unknown, Inline[], [string, string]] }[]
    expect(links.map((link) => link.c[2][0])).toEqual(['#ref-kant'])
  })

  it('stands in the footnote a style of footnotes makes', () => {
    const { document } = built('chicago-notes-bibliography.csl', text)
    expect(paragraphs(document.blocks)).toEqual([
      'Eine Stelle{Hdt. 1,5.}. Mit Worten{Vgl. Hdt. 2,1; anders Immanuel Kant, Kritik der reinen Vernunft (Meiner, 1998), 5.}.',
    ])
  })

  it('is in the list of short forms where that is printed, and its citation leads there', () => {
    const { document } = built('apa.csl', text, {}, true)
    const heads = (find(document.blocks, 'Header') as { c: [number, unknown, Inline[]] }[]).map(
      (head) => flat(head.c[2]),
    )
    expect(heads).toEqual(['Siglenverzeichnis', 'Literaturverzeichnis'])
    const [list] = find(document.blocks, 'DefinitionList') as {
      c: [Inline[], Block[][]][]
    }[]
    expect(list!.c.map(([term, about]) => [flat(term), flat(about.flat())])).toEqual([
      ['Hdt.', 'Herodot'],
    ])
    const links = find(document.blocks, 'Link') as { c: [unknown, Inline[], [string, string]] }[]
    // A citation leads to the first of its works that is listed: here the passage, in this list.
    expect(links.map((link) => link.c[2][0])).toEqual(['#ref-hdt', '#ref-hdt'])
    expect(JSON.stringify(list)).toContain('"ref-hdt"')
  })
})

describe('the list of works in parts', () => {
  it('writes the sources apart from the literature, each part under its heading', () => {
    const { document } = built(
      'apa.csl',
      'Nach @kant, @weber und @arendt.',
      {},
      false,
      new Map([['kant', 'printed']]),
    )
    const back = document.blocks.slice(-5)
    expect(back.map((block) => block.t)).toEqual(['Header', 'Header', 'Div', 'Header', 'Div'])
    expect(
      back.filter((b) => b.t === 'Header').map((b) => [b.c[0], flat(b.c[2] as Inline[])]),
    ).toEqual([
      [1, 'Quellen- und Literaturverzeichnis'],
      [2, 'Gedruckte Quellen'],
      [2, 'Literatur'],
    ])
    const parts = back.filter((b): b is Extract<Block, { t: 'Div' }> => b.t === 'Div')
    // Each part has a name of its own and Word's style for the list.
    expect(parts.map((part) => part.c[0])).toEqual([
      [
        'refs-printed',
        ['references', 'csl-bib-body', 'hanging-indent'],
        [['custom-style', 'Bibliography']],
      ],
      [
        'refs-literature',
        ['references', 'csl-bib-body', 'hanging-indent'],
        [['custom-style', 'Bibliography']],
      ],
    ])
    expect(
      parts.map((part) => part.c[1].map((entry) => (entry.t === 'Div' ? entry.c[0][0] : null))),
    ).toEqual([['ref-kant'], ['ref-arendt', 'ref-weber']])
  })
})
