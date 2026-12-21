import { describe, expect, it } from 'vitest'
import { readLibrary } from '../../bib/library'
import { EMPTY_TITELEI } from '../build'
import { textOf } from './ast'
import type { Block, Inline } from './ast'
import { buildPandoc, formulaKey } from './document'
import type { PandocInput, Resolved } from './document'

const BIB = [
  '@book{kant1784, author = {Kant, Immanuel}, title = {Aufklärung}, year = {1784}}',
  '@book{eco1977, author = {Eco, Umberto}, title = {Tesi}, year = {1977}}',
].join('\n')

const input = (text: string, more: Partial<PandocInput> = {}): PandocInput => ({
  title: 'Meine Arbeit',
  language: 'de',
  sheets: [{ path: 'a.typ', text }],
  titelei: EMPTY_TITELEI,
  marks: 'hide',
  comments: 'remove',
  styles: 'word',
  listing: 'figure',
  numbers: 'text',
  captions: 'numbered',
  citations: 'keys',
  works: new Map(readLibrary(BIB).entries.map((entry) => [entry.key, entry])),
  bibliography: '/tmp/library.bib',
  csl: null,
  blockQuoteMarks: false,
  quoteStyle: 'auto',
  numberHeadings: true,
  ...more,
})

const build = (text: string, more: Partial<PandocInput> = {}, resolved?: Resolved) =>
  buildPandoc(input(text, more), resolved)

const blocks = (text: string, more: Partial<PandocInput> = {}, resolved?: Resolved): Block[] =>
  build(text, more, resolved).document.blocks

/** The inlines of the first paragraph. */
const first = (text: string, more: Partial<PandocInput> = {}, resolved?: Resolved): Inline[] => {
  const block = blocks(text, more, resolved)[0]
  if (block?.t !== 'Para') throw new Error(`not a paragraph: ${block?.t}`)
  return block.c
}

/** The inlines of a kind (some kinds share a shape, as a link and an image do). */
type OfKind<I, T> = I extends { t: infer K } ? (T extends K ? I : never) : never

/** Every inline of some blocks that is of a kind, at any depth. */
function find<T extends Inline['t']>(nodes: unknown, kind: T): OfKind<Inline, T>[] {
  const out: OfKind<Inline, T>[] = []
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') {
      if ((value as { t?: unknown }).t === kind) out.push(value as OfKind<Inline, T>)
      walk((value as { c?: unknown }).c)
      for (const key of ['citationSuffix', 'citationPrefix'])
        walk((value as Record<string, unknown>)[key])
    }
  }
  walk(nodes)
  return out
}

describe('text', () => {
  it('makes paragraphs of what empty lines part, and a line end a soft break', () => {
    const made = blocks('Eins\nzwei.\n\nDrei.')
    expect(made.map((b) => b.t)).toEqual(['Para', 'Para'])
    expect(made[0]).toEqual({
      t: 'Para',
      c: [{ t: 'Str', c: 'Eins' }, { t: 'SoftBreak' }, { t: 'Str', c: 'zwei.' }],
    })
  })

  it('sets what Typst makes of plain characters: dashes, the ellipsis, quotation marks', () => {
    expect(textOf(first('Er sagte "ja" -- oder ... nein, 3~cm, Peters\' und Peter\'s.'))).toBe(
      'Er sagte „ja“ – oder … nein, 3\u00A0cm, Peters’ und Peter’s.',
    )
    expect(textOf(first('He said "yes".', { language: 'en' }))).toBe('He said “yes”.')
  })

  it('reads emphasis, strong text, escapes, a line break, a link and code in the text', () => {
    const inlines = first('_leise_ und *laut*, \\*kein\\* \\\nneu https://typst.app und `x = 1`.')
    expect(inlines.map((i) => i.t)).toContain('Emph')
    expect(inlines.map((i) => i.t)).toContain('Strong')
    expect(inlines.map((i) => i.t)).toContain('LineBreak')
    expect(find(inlines, 'Link')[0]!.c[2][0]).toBe('https://typst.app')
    expect(find(inlines, 'Code')[0]!.c[1]).toBe('x = 1')
    expect(textOf(inlines)).toContain('*kein*')
  })

  it('shows a highlight only when the export shows them', () => {
    expect(find(first('Ein ::Wort:: hier.'), 'Span')).toHaveLength(0)
    expect(textOf(first('Ein ::Wort:: hier.'))).toBe('Ein Wort hier.')
    const shown = find(first('Ein ::Wort:: hier.', { marks: 'show' }), 'Span')
    expect(shown[0]!.c[0][1]).toEqual(['mark'])
  })

  it('leaves a comment out, or makes it a comment of the Word file', () => {
    expect(textOf(first('Satz. /* prüfen */ Weiter.'))).toBe('Satz. Weiter.')
    const spans = find(first('Satz. /* prüfen */ Weiter.', { comments: 'word' }), 'Span')
    expect(spans.map((s) => s.c[0][1])).toEqual([['comment-start'], ['comment-end']])
    expect(spans[0]!.c[0][0]).toBe('1')
    expect(textOf(spans[0]!.c[1])).toBe('prüfen')
    // The marks of the citations are never shown.
    expect(find(first('Offen/*#cite-needed*/.', { comments: 'word' }), 'Span')).toHaveLength(0)
  })

  it('puts a footnote where it stands, with what it holds', () => {
    const note = find(first('Text#footnote[Eine _Notiz_ mit @kant1784.] weiter.'), 'Note')[0]!
    expect(note.c[0]!.t).toBe('Para')
    expect(find(note.c, 'Emph')).toHaveLength(1)
    expect(find(note.c, 'Cite')).toHaveLength(1)
  })
})

describe('blocks', () => {
  it('numbers headings and names them by their label', () => {
    const made = blocks('= Eins <sec-eins>\n\n== Zwei\n\n= Drei')
    expect(
      made.map((b) => (b.t === 'Header' ? [b.c[0], b.c[1][0], textOf(b.c[2])] : null)),
    ).toEqual([
      [1, 'sec-eins', '1 Eins'],
      [2, '', '1.1 Zwei'],
      [1, '', '2 Drei'],
    ])
    const plain = blocks('= Eins <sec-eins>', { numberHeadings: false })[0]
    expect(plain?.t === 'Header' && textOf(plain.c[2])).toBe('Eins')
  })

  it('makes lists, one inside another by its indent', () => {
    const made = blocks('- Eins\n- Zwei\n  - Tiefer\n\n+ Erstens\n+ Zweitens')
    expect(made.map((b) => b.t)).toEqual(['BulletList', 'OrderedList'])
    const bullets = made[0]!
    if (bullets.t !== 'BulletList') throw new Error('no list')
    expect(bullets.c).toHaveLength(2)
    expect(bullets.c[1]!.map((b) => b.t)).toEqual(['Plain', 'BulletList'])
  })

  it('makes a term list a list of terms, each with what is said of it', () => {
    const made = blocks(
      [
        'Davor.',
        '',
        '/ Abschnitt: Ein _Stück_ Text.',
        '/ 12\\:30 Uhr: Die Zeit.',
        '  - Tiefer',
        '/ Offen: ',
        '',
        '- Punkt',
        '  / Innen: Im Punkt.',
      ].join('\n'),
    )
    expect(made.map((b) => b.t)).toEqual(['Para', 'DefinitionList', 'BulletList'])
    const terms = made[1]!
    if (terms.t !== 'DefinitionList') throw new Error('no term list')
    expect(terms.c.map(([term]) => textOf(term))).toEqual(['Abschnitt', '12:30 Uhr', 'Offen'])
    // One thing is said of each term: its description, and the list that stands deeper under it.
    expect(terms.c.map(([, said]) => said.length)).toEqual([1, 1, 1])
    expect(terms.c.map(([, said]) => said[0]!.map((b) => b.t))).toEqual([
      ['Plain'],
      ['Plain', 'BulletList'],
      [],
    ])
    expect(find(terms.c[0]![1], 'Emph')).toHaveLength(1)
    const points = made[2]!
    if (points.t !== 'BulletList') throw new Error('no list')
    expect(points.c[0]!.map((b) => b.t)).toEqual(['Plain', 'DefinitionList'])
  })

  it('sets a block quote with its citation after the last word, a source in words under it', () => {
    const cited = blocks('#quote(block: true, attribution: [@kant1784[S. 3]])[Habe Mut.]')[0]!
    if (cited.t !== 'BlockQuote') throw new Error('no quote')
    expect(cited.c).toHaveLength(1)
    expect(find(cited.c, 'Cite')).toHaveLength(1)
    const said = blocks('#quote(block: true, attribution: [Goethe, _Faust_])[Zwei Seelen.]')[0]!
    if (said.t !== 'BlockQuote') throw new Error('no quote')
    expect(said.c).toHaveLength(2)
    expect(textOf((said.c[1] as { c: Inline[] }).c)).toBe('— Goethe, Faust')
  })

  it('sets an epigraph in styles of its own, and a quote in the text in marks', () => {
    const made = blocks('#quote(block: true, attribution: [Kant])[Sapere aude.] <epigraph>')
    expect(made.map((b) => (b.t === 'Div' ? b.c[0][2][0]![1] : b.t))).toEqual([
      'Epigraph',
      'Epigraph Source',
    ])
    expect(textOf(first('Er nennt es #quote[Mut, #quote[wirklich] Mut] @kant1784.'))).toContain(
      '„Mut, ‚wirklich‘ Mut“',
    )
  })

  it('makes a figure with its number in the caption, and a bare image a paragraph', () => {
    const made = blocks(
      '#figure(image("assets/a.png", width: 80%), caption: [Ein _Bild_]) <fig-a>\n\n#image("assets/b.png")',
    )
    const figure = made[0]!
    if (figure.t !== 'Figure') throw new Error('no figure')
    expect(textOf((figure.c[1][1][0] as { c: Inline[] }).c)).toBe('Abbildung\u00A01: Ein Bild')
    const picture = find(figure.c[2], 'Image')[0]!
    expect(picture.c[0][2]).toEqual([['width', '80%']])
    expect(picture.c[2][0]).toBe('assets/a.png')
    expect(made[1]!.t).toBe('Para')
    expect(build('#image("assets/b.png")').needs.images).toEqual(['assets/b.png'])
  })

  it('names an image that cannot be used, and leaves it out', () => {
    const built = build(
      '#figure(image("assets/a.svg"), caption: [Bild]) <fig-a>',
      {},
      {
        images: new Map(),
      },
    )
    expect(built.problems).toEqual([
      { kind: 'image', sheet: 'a.typ', line: 1, path: 'assets/a.svg' },
    ])
    expect(find(built.document.blocks, 'Image')).toHaveLength(0)
  })

  it('makes a table with its header, merged cells, alignment and caption', () => {
    const table = blocks(
      [
        '#figure(',
        '  table(',
        '    columns: 2,',
        '    align: (left, right),',
        '    table.header[Gruppe][n],',
        '    table.cell(colspan: 2)[Alle],',
        '    [A], [8],',
        '  ),',
        '  caption: [Werte],',
        ') <tbl-werte>',
      ].join('\n'),
    )[0]!
    if (table.t !== 'Table') throw new Error('no table')
    const [, caption, columns, head, bodies] = table.c
    expect(textOf((caption[1][0] as { c: Inline[] }).c)).toBe('Tabelle\u00A01: Werte')
    expect(columns.map((c) => c[0].t)).toEqual(['AlignLeft', 'AlignRight'])
    expect(head[1]).toHaveLength(1)
    const body = bodies[0]![3]
    expect(body).toHaveLength(2)
    expect(body[0]![1]).toHaveLength(1)
    expect(body[0]![1][0]![3]).toBe(2)
  })

  it('sets an epigraph as a quotation with its source where the format has no styles of Word', () => {
    const text = '#quote(block: true, attribution: [Kant])[Sapere aude.] <epigraph>'
    // A class for a stylesheet around it, or the quotation alone.
    const classed = blocks(text, { styles: 'class' })[0]!
    if (classed.t !== 'Div') throw new Error('no class')
    expect(classed.c[0]).toEqual(['', ['epigraph'], []])
    const plain = blocks(text, { styles: 'none' })
    expect(plain).toEqual(classed.c[1])
    const quote = plain[0]!
    if (quote.t !== 'BlockQuote') throw new Error('no quotation')
    expect(quote.c.map((b) => (b.t === 'Para' ? textOf(b.c) : b.t))).toEqual([
      'Sapere aude.',
      '— Kant',
    ])
  })

  it('sets a listing as code with its caption below where the format has no figure for it', () => {
    const made = blocks('#figure(caption: [Der Wert])[\n```python\ny = 2\n```\n] <lst-wert>', {
      listing: 'plain',
    })
    expect(made[0]).toEqual({ t: 'CodeBlock', c: [['', ['python'], []], 'y = 2'] })
    const caption = made[1]!
    expect(caption.t === 'Para' && textOf(caption.c)).toBe('Listing\u00A01: Der Wert')
  })

  it('makes a code block, and a listing of one with a caption', () => {
    const made = blocks(
      '```python\nx = 1\n```\n\n#figure(caption: [Der Wert])[\n```python\ny = 2\n```\n] <lst-wert>',
    )
    expect(made[0]).toEqual({ t: 'CodeBlock', c: [['', ['python'], []], 'x = 1'] })
    const listing = made[1]!
    if (listing.t !== 'Figure') throw new Error('no listing')
    expect(textOf((listing.c[1][1][0] as { c: Inline[] }).c)).toBe('Listing\u00A01: Der Wert')
    expect(listing.c[2][0]).toEqual({ t: 'CodeBlock', c: [['', ['python'], []], 'y = 2'] })
  })

  it('makes a divider a rule', () => {
    expect(blocks('Davor.\n\n#divider()\n\nDanach.').map((b) => b.t)).toEqual([
      'Para',
      'HorizontalRule',
      'Para',
    ])
  })
})

describe('a figure with a role', () => {
  it('is a figure like any other: the comment that says where it stands leaves nothing', () => {
    const figure = '#figure(image("assets/a.png"), caption: [Ein Bild]) <fig-a>'
    const plain = blocks(`Davor.\n\n${figure}\n\nDanach.`)
    const placed = blocks(`Davor.\n\n${figure} /* #layout: full-page 30% 60% */\n\nDanach.`)
    expect(placed).toEqual(plain)
    // Also with the comments of the writer made notes or comments of a Word document.
    for (const comments of ['note', 'word'] as const)
      expect(blocks(`${figure} /* #layout: margin */`, { comments })).toEqual(
        blocks(figure, { comments }),
      )
  })
})

describe('formulas', () => {
  const resolved: Resolved = {
    formulas: new Map([
      [formulaKey('E = m c^2', true), { tex: 'E = mc^{2}' }],
      [formulaKey('x^2', false), { tex: 'x^{2}' }],
    ]),
  }

  it('lists the formulas, and shows one as its source while it is not converted', () => {
    const built = build('Mit $x^2$ gilt:\n\n$ E = m c^2 $ <eq-e>')
    expect(built.needs.formulas).toEqual([
      { source: 'x^2', display: false },
      { source: 'E = m c^2', display: true },
    ])
    expect(built.problems.map((p) => p.kind)).toEqual(['formula', 'formula'])
    expect(find(built.document.blocks, 'Code').map((c) => c.c[1])).toEqual(['x^2', 'E = m c^2'])
  })

  it('sets a converted formula as math, a block formula with its number', () => {
    const built = build('Mit $x^2$ gilt:\n\n$ E = m c^2 $ <eq-e>\n\nSiehe @eq-e.', {}, resolved)
    expect(built.problems).toEqual([])
    const formulas = find(built.document.blocks, 'Math')
    expect(formulas.map((m) => [m.c[0].t, m.c[1]])).toEqual([
      ['InlineMath', 'x^{2}'],
      ['DisplayMath', 'E = mc^{2} \\qquad (1)'],
    ])
    expect(find(built.document.blocks, 'Span')[0]!.c[0][0]).toBe('eq-e')
    const reference = find(built.document.blocks, 'Link')[0]!
    expect(textOf(reference.c[1])).toBe('Gleichung\u00A0(1)')
    expect(reference.c[2][0]).toBe('#eq-e')
  })

  it('sets a formula that is a picture as an image', () => {
    const built = build(
      '$ E = m c^2 $',
      {},
      {
        formulas: new Map([[formulaKey('E = m c^2', true), { image: '/tmp/f.png' }]]),
      },
    )
    expect(find(built.document.blocks, 'Image')[0]!.c[2][0]).toBe('/tmp/f.png')
  })
})

describe('references and citations', () => {
  it('names what a reference points at, across sheets', () => {
    const built = buildPandoc({
      ...input('= Eins <sec-eins>\n\nSiehe @fig-b und @sec-zwei[Kap.].'),
      sheets: [
        { path: 'a.typ', text: '= Eins <sec-eins>\n\nSiehe @fig-b und @sec-zwei[Kap.].' },
        {
          path: 'b.typ',
          text: '= Zwei <sec-zwei>\n\n#figure(image("b.png"), caption: [B]) <fig-b>\n\nZurück zu #ref(<sec-eins>).',
        },
      ],
    })
    const links = find(built.document.blocks, 'Link')
    expect(links.map((l) => [textOf(l.c[1]), l.c[2][0]])).toEqual([
      ['Abbildung\u00A01', '#fig-b'],
      ['Kap.\u00A02', '#sec-zwei'],
      ['Abschnitt\u00A01', '#sec-eins'],
    ])
  })

  it('names a heading by its title when headings carry no numbers', () => {
    const links = find(
      blocks('= Eins <sec-eins>\n\nSiehe @sec-eins.', { numberHeadings: false }),
      'Link',
    )
    expect(textOf(links[0]!.c[1])).toBe('„Eins“')
  })

  it('names a long heading by its whole title', () => {
    const title =
      'Die Rolle der institutionellen Rahmenbedingungen für die Entwicklung der beruflichen Bildung seit 1990'
    const links = find(
      blocks(`= ${title} <sec-eins>\n\nSiehe @sec-eins.`, { numberHeadings: false }),
      'Link',
    )
    expect(textOf(links[0]!.c[1])).toBe(`„${title}“`)
  })

  it('marks a reference to nothing', () => {
    const built = build('Siehe @fig-nichts.')
    expect(textOf(first('Siehe @fig-nichts.'))).toBe('Siehe [fig-nichts?].')
    expect(built.problems).toEqual([
      { kind: 'reference', sheet: 'a.typ', line: 1, label: 'fig-nichts' },
    ])
  })

  it('makes citations that stand together one, each with its page reference', () => {
    const cites = find(first('Wie gesagt @kant1784[S. 3] @eco1977.'), 'Cite')
    expect(cites).toHaveLength(1)
    expect(
      cites[0]!.c[0].map((c) => [c.citationId, c.citationMode.t, textOf(c.citationSuffix)]),
    ).toEqual([
      ['kant1784', 'NormalCitation', ', S. 3'],
      ['eco1977', 'NormalCitation', ''],
    ])
  })

  it('makes a block of citations one, with the words before each work', () => {
    const inlines = first(
      'So #[vgl. @kant1784[S. 3--5]; anders @eco1977] und in einer Fußnote.#footnote[Siehe #[bes. @eco1977[S.~9]].]',
    )
    const cites = find(inlines, 'Cite')
    expect(
      cites.map((cite) =>
        cite.c[0].map((c) => [textOf(c.citationPrefix), c.citationId, textOf(c.citationSuffix)]),
      ),
    ).toEqual([
      [
        // The place is what the markup prints: the dash, not two hyphens.
        ['vgl.', 'kant1784', ', S. 3–5'],
        ['anders', 'eco1977', ''],
      ],
      [['bes.', 'eco1977', ', S. 9']],
    ])
    // Nothing of the block is left as text.
    expect(textOf(inlines.filter((inline) => inline.t !== 'Cite' && inline.t !== 'Note'))).toBe(
      'So  und in einer Fußnote.',
    )
  })

  it('knows the forms: in the text, the year, the author, and listed only', () => {
    const built = build(
      '#cite(<kant1784>, form: "prose") sagt es, im Jahr #cite(<eco1977>, form: "year"), so #cite(<eco1977>, form: "author", supplement: [S. 9]). #cite(<kant1784>, form: none)',
    )
    const inlines = (built.document.blocks[0] as { c: Inline[] }).c
    const cites = find(inlines, 'Cite')
    expect(cites.map((c) => c.c[0][0]!.citationMode.t)).toEqual(['AuthorInText'])
    expect(textOf(inlines.filter((i) => i.t !== 'Cite'))).toContain('im Jahr 1977, so Eco, S. 9.')
    const nocite = built.document.meta['nocite']
    expect(
      nocite?.t === 'MetaInlines' && find(nocite.c, 'Cite').map((c) => c.c[0][0]!.citationId),
    ).toEqual(['eco1977', 'kant1784'])
  })

  it('marks a citation of a work the bibliography does not have', () => {
    const built = build('Siehe @niemand2000.')
    expect(textOf((built.document.blocks[0] as { c: Inline[] }).c)).toBe('Siehe [niemand2000?].')
    expect(built.problems).toEqual([
      { kind: 'citation', sheet: 'a.typ', line: 1, key: 'niemand2000' },
    ])
  })

  it('names the citation style the writer chose, only when something is cited', () => {
    const style = { csl: '/styles/journal.csl' }
    expect(build('Ein Beleg @kant1784.', style).document.meta['csl']).toEqual({
      t: 'MetaString',
      c: '/styles/journal.csl',
    })
    expect(build('Kein Beleg.', style).document.meta['csl']).toBeUndefined()
  })

  it('gives the bibliography a heading and a place, only when something is cited', () => {
    const cited = build('Text @kant1784.').document
    expect(cited.blocks.slice(-2).map((b) => b.t)).toEqual(['Header', 'Div'])
    expect(cited.meta['bibliography']).toEqual({ t: 'MetaString', c: '/tmp/library.bib' })
    const none = build('Text.').document
    expect(none.blocks.map((b) => b.t)).toEqual(['Para'])
    expect(none.meta['bibliography']).toBeUndefined()
  })
})

describe('an output that is processed further (Markdown)', () => {
  const MARKDOWN = {
    numbers: 'quarto',
    captions: 'plain',
    listing: 'plain',
    styles: 'none',
    citations: 'keys',
  } as const
  /** The keys of the citations, each with how it is written. */
  const keys = (nodes: unknown): string[] =>
    find(nodes, 'Cite').map((cite) => {
      const key = cite.c[0][0]!
      const prefix = textOf(key.citationPrefix)
      return `${key.citationMode.t}:${prefix === '' ? '' : `${prefix} `}@${key.citationId}`
    })

  it('leaves the number out of a caption, and puts the label at the figure, table or listing', () => {
    const made = blocks(
      [
        '#figure(image("a.png"), caption: [Ein Bild]) <fig-bild>',
        '',
        '#figure(table(columns: 1, [1]), caption: [Werte]) <tbl-werte>',
        '',
        '#figure(caption: [Der _Wert_])[\n```python\ny = 2\n```\n] <lst-wert>',
      ].join('\n'),
      MARKDOWN,
    )
    const [figure, table, code] = made
    if (figure?.t !== 'Figure' || table?.t !== 'Table') throw new Error('no figure or table')
    expect(figure.c[0][0]).toBe('fig-bild')
    expect(textOf((figure.c[1][1][0] as { c: Inline[] }).c)).toBe('Ein Bild')
    expect(table.c[0][0]).toBe('tbl-werte')
    expect(textOf((table.c[1][1][0] as { c: Inline[] }).c)).toBe('Werte')
    // Quarto has the caption of a listing at the code.
    expect(made).toHaveLength(3)
    expect(code).toEqual({
      t: 'CodeBlock',
      c: [['lst-wert', ['python'], [['lst-cap', 'Der Wert']]], 'y = 2'],
    })
  })

  it('refers by the key Quarto reads, with a word of the writer’s own before it', () => {
    const text = [
      '= Methode <sec-methode>',
      '',
      '#figure(image("a.png"), caption: [Ein Bild]) <fig-bild>',
      '',
      'Siehe @sec-methode, @fig-bild, @fig-bild[Abb.] und @fig-bild[].',
    ].join('\n')
    const made = blocks(text, MARKDOWN)
    // The heading carries no number, and the head of the file has Quarto number the headings.
    const heading = made[0]!
    expect(heading.t === 'Header' && textOf(heading.c[2])).toBe('Methode')
    expect(build(text, MARKDOWN).document.meta['number-sections']).toEqual({
      t: 'MetaBool',
      c: true,
    })
    expect(keys(made[2])).toEqual([
      'AuthorInText:@sec-methode',
      'AuthorInText:@fig-bild',
      'NormalCitation:Abb. @fig-bild',
      'SuppressAuthor:@fig-bild',
    ])
    expect(find(made[2], 'Link')).toHaveLength(0)
    // A reference is no citation of a work.
    expect(build(text, MARKDOWN).document.meta['bibliography']).toBeUndefined()
  })

  it('names a heading by its title when the headings carry no numbers', () => {
    const text = '= Methode <sec-methode>\n\nSiehe @sec-methode.'
    const built = build(text, { ...MARKDOWN, numberHeadings: false })
    expect(built.document.meta['number-sections']).toBeUndefined()
    expect(keys(built.document.blocks)).toEqual([])
    expect(find(built.document.blocks, 'Link').map((link) => textOf(link.c[1]))).toEqual([
      '„Methode“',
    ])
  })

  it('keeps the number as text for a label Quarto would not know', () => {
    const made = blocks(
      '#figure(image("a.png"), caption: [Ein Bild]) <bild-eins>\n\nSiehe @bild-eins.',
      MARKDOWN,
    )
    expect(keys(made)).toEqual([])
    expect(find(made, 'Link').map((link) => textOf(link.c[1]))).toEqual(['Abbildung\u00A01'])
  })

  it('sets a numbered formula without its number, the label behind it', () => {
    const resolved: Resolved = {
      formulas: new Map([[formulaKey('a = b', true), { tex: 'a = b' }]]),
    }
    const formula = blocks('$ a = b $ <eq-a>', MARKDOWN, resolved)[0]!
    expect(formula).toEqual({
      t: 'Para',
      c: [
        { t: 'Math', c: [{ t: 'DisplayMath' }, 'a = b'] },
        { t: 'Space' },
        { t: 'RawInline', c: ['markdown', '{#eq-a}'] },
      ],
    })
  })
})

describe('an output that counts for itself (LaTeX)', () => {
  const LATEX = { numbers: 'latex', captions: 'plain', citations: 'biblatex' } as const
  /** The LaTeX that is written as it is, in order. */
  const raw = (nodes: unknown): string[] => find(nodes, 'RawInline').map((inline) => inline.c[1])

  it('leaves the number out of a heading and a caption, and puts the label at the thing', () => {
    const made = blocks(
      [
        '= Methode <sec-methode>',
        '',
        '#figure(image("a.png"), caption: [Ein Bild]) <fig-bild>',
        '',
        '#figure(table(columns: 1, [1]), caption: [Werte]) <tbl-werte>',
      ].join('\n'),
      LATEX,
    )
    const [heading, figure, table] = made
    expect(heading?.t === 'Header' && [heading.c[1][0], textOf(heading.c[2])]).toEqual([
      'sec-methode',
      'Methode',
    ])
    if (figure?.t !== 'Figure' || table?.t !== 'Table') throw new Error('no figure or table')
    expect(figure.c[0][0]).toBe('fig-bild')
    expect(textOf((figure.c[1][1][0] as { c: Inline[] }).c)).toBe('Ein Bild')
    expect(table.c[0][0]).toBe('tbl-werte')
    expect(textOf((table.c[1][1][0] as { c: Inline[] }).c)).toBe('Werte')
  })

  it('refers with the word and a reference LaTeX fills in', () => {
    const text = [
      '= Methode <sec-methode>',
      '',
      '$ a = b $ <eq-a>',
      '',
      'Siehe @sec-methode, @eq-a und @eq-a[Formel].',
    ].join('\n')
    const paragraph = blocks(text, LATEX)[2]!
    if (paragraph.t !== 'Para') throw new Error('no paragraph')
    expect(raw(paragraph.c)).toEqual(['\\ref{sec-methode}', '\\eqref{eq-a}', '\\eqref{eq-a}'])
    expect(textOf(paragraph.c)).toBe('Siehe Abschnitt\u00A0, Gleichung\u00A0 und Formel\u00A0.')
    expect(find(paragraph.c, 'Link')).toHaveLength(0)
  })

  it('sets a numbered formula as an equation with its label', () => {
    const resolved: Resolved = {
      formulas: new Map([[formulaKey('a = b', true), { tex: 'a = b' }]]),
    }
    const formula = blocks('$ a = b $ <eq-a>', LATEX, resolved)[0]!
    if (formula.t !== 'Para') throw new Error('no paragraph')
    expect(raw(formula.c).join('')).toBe('\\begin{equation}\\label{eq-a}\na = b\n\\end{equation}')
    expect(find(formula.c, 'Math')).toHaveLength(0)
  })

  it('sets a listing in an environment of its own, the caption under the code', () => {
    const made = blocks('#figure(caption: [Der Wert])[\n```python\ny = 2\n```\n] <lst-wert>', LATEX)
    expect(made.map((b) => b.t)).toEqual(['RawBlock', 'CodeBlock', 'Plain', 'RawBlock'])
    expect(made[0]).toEqual({ t: 'RawBlock', c: ['latex', '\\begin{listing}'] })
    const caption = made[2]!
    if (caption.t !== 'Plain') throw new Error('no caption')
    expect(raw(caption.c)).toEqual(['\\caption{', '}\\label{lst-wert}'])
    expect(textOf(caption.c)).toBe('Der Wert')
  })

  it('leaves the works and their heading to biblatex, with the name and the year as its commands', () => {
    const { document } = build(
      'Schon #cite(<kant1784>, form: "author") schrieb #cite(<kant1784>, form: "year", supplement: [S. 3]) davon @eco1977[S. 4].',
      { ...LATEX, biblioStyle: 'authoryear' },
    )
    const paragraph = document.blocks[0]!
    if (paragraph.t !== 'Para') throw new Error('no paragraph')
    expect(raw(paragraph.c)).toEqual(['\\citeauthor{kant1784}', '\\citeyear[', ']{kant1784}'])
    expect(find(paragraph.c, 'Cite').map((cite) => cite.c[0][0]!.citationId)).toEqual(['eco1977'])
    // No heading and no place for the works: biblatex prints both.
    expect(document.blocks).toHaveLength(1)
    expect(document.meta['biblio-title']).toEqual({
      t: 'MetaInlines',
      c: [{ t: 'Str', c: 'Literaturverzeichnis' }],
    })
    expect(document.meta['biblio-style']).toEqual({ t: 'MetaString', c: 'authoryear' })
    expect(document.meta['bibliography']).toEqual({ t: 'MetaString', c: '/tmp/library.bib' })
    expect(document.meta['nocite']).toBeUndefined()
    expect(document.meta['link-citations']).toBeUndefined()
  })
})

describe('what the export does not know', () => {
  it('keeps the words of a function it does not know, and lists it', () => {
    const built = build('Ein #neu(1)[Wort] hier.\n\n#set text(red)\n\nEnde.')
    expect(textOf((built.document.blocks[0] as { c: Inline[] }).c)).toBe('Ein Wort hier.')
    expect(built.problems).toEqual([
      { kind: 'function', sheet: 'a.typ', line: 1, name: 'neu' },
      { kind: 'code', sheet: 'a.typ', line: 3 },
    ])
    expect(built.document.blocks.map((b) => b.t)).toEqual(['Para', 'Para'])
  })
})

describe('the document', () => {
  it('carries the title page fields and the texts of the Titelei', () => {
    const { document } = build('= Text', {
      titelei: {
        subtitle: 'Ein Versuch',
        authors: [
          { name: 'Ada Beispiel', affiliation: 'Uni' },
          { name: '', affiliation: '' },
        ],
        date: '2026-10-31',
        version: '',
        head: '',
        foot: '',
        image: '',
        parts: [
          { slot: 'abstract', text: 'Kurz gesagt.' },
          { slot: 'preface', text: 'Vorab.' },
          { slot: 'dedication', text: 'Für alle.' },
        ],
      },
    })
    expect(document['pandoc-api-version']).toEqual([1, 23, 1])
    expect(document.meta['title']).toEqual({
      t: 'MetaInlines',
      c: [{ t: 'Str', c: 'Meine' }, { t: 'Space' }, { t: 'Str', c: 'Arbeit' }],
    })
    expect(document.meta['lang']).toEqual({ t: 'MetaString', c: 'de' })
    expect(document.meta['author']?.t === 'MetaList' && document.meta['author'].c).toHaveLength(1)
    expect(document.meta['date']).toEqual({ t: 'MetaInlines', c: [{ t: 'Str', c: '31.10.2026' }] })
    expect(document.meta['abstract']?.t).toBe('MetaBlocks')
    // The dedication, then the preface under its word, then the text.
    expect(document.blocks.map((b) => b.t)).toEqual(['Div', 'Header', 'Para', 'Header'])
    const preface = document.blocks[1]!
    expect(preface.t === 'Header' && textOf(preface.c[2])).toBe('Vorwort')
  })

  it('sets the dedication in a style of Word, in a class, or as it is', () => {
    const titelei = {
      subtitle: '',
      authors: [],
      date: '',
      version: '',
      head: '',
      foot: '',
      image: '',
      parts: [{ slot: 'dedication' as const, text: 'Für alle.' }],
    }
    const head = (styles: PandocInput['styles']) =>
      build('Text.', { titelei, styles }).document.blocks[0]!
    const word = head('word')
    expect(word.t === 'Div' && word.c[0]).toEqual(['', [], [['custom-style', 'Dedication']]])
    const classed = head('class')
    expect(classed.t === 'Div' && classed.c[0]).toEqual(['', ['dedication'], []])
    const plain = head('none')
    expect(plain.t === 'Para' && textOf(plain.c)).toBe('Für alle.')
  })
})

describe('a selection of the sheets', () => {
  const SHEETS = [
    {
      path: 'a.typ',
      text: [
        '= Anfang <sec-anfang>',
        '',
        '== Fragen',
        '',
        'Text#footnote[Eine.] mit @kant1784 /* offen */.',
        '',
        '#figure(image("a.png"), caption: [Eins]) <fig-eins>',
        '',
        '$ x $ <eq-x>',
      ].join('\n'),
    },
    {
      path: 'b.typ',
      text: [
        '= Mitte <sec-mitte>',
        '',
        'Siehe @sec-anfang, @fig-eins, @eq-x[Formel] und @fig-zwei.#footnote[Zwei.]',
        '',
        '#figure(image("b.png"), caption: [Zwei]) <fig-zwei>',
      ].join('\n'),
    },
    { path: 'c.typ', text: '== Mehr\n\n#neu[Etwas] mit @eco1977.' },
    { path: 'd.typ', text: '== Ende\n\nSiehe @sec-mitte.' },
  ]
  const titelei = {
    ...EMPTY_TITELEI,
    subtitle: 'Untertitel',
    parts: [{ slot: 'preface' as const, text: 'Ein Vorwort.' }],
  }
  const of = (sheets: string[], more: Partial<PandocInput> = {}) =>
    buildPandoc({
      ...input('', more),
      sheets: SHEETS,
      titelei,
      selection: { sheets, titelei: false },
      ...more,
    })
  const text = (nodes: unknown): string =>
    find(nodes, 'Str')
      .map((one) => one.c)
      .join(' ')
  const raw = (made: Block[]): string[] =>
    made.flatMap((block) => (block.t === 'RawBlock' ? [block.c[1]] : []))

  it('writes only the chosen sheets, with the numbers of the whole document', () => {
    const { document, problems, needs } = of(['b.typ'])
    const headers = document.blocks.filter((block) => block.t === 'Header')
    expect(headers.map((block) => text(block))).toEqual(['2 Mitte'])
    expect(text(document.blocks)).toContain('Abbildung\u00A02:')
    // What refers to a sheet that is left out is text; what stays leads on.
    expect(text(document.blocks)).toContain('Abschnitt\u00A01')
    expect(text(document.blocks)).toContain('Formel\u00A0(1)')
    expect(find(document.blocks, 'Link').map((one) => one.c[2][0])).toEqual(['#fig-zwei'])
    // Nothing of the others is asked for, or said.
    expect(needs.images).toEqual(['b.png'])
    expect(needs.formulas).toEqual([])
    expect(problems).toEqual([])
  })

  it('leaves the Titelei out until it is asked for', () => {
    const { document } = of(['b.typ'])
    expect(document.meta).not.toHaveProperty('title')
    expect(document.meta).not.toHaveProperty('subtitle')
    expect(document.meta['pagetitle']).toEqual({ t: 'MetaString', c: 'Meine Arbeit' })
    expect(text(document.blocks)).not.toContain('Vorwort')
    // An e-book has its title all the same: a reading device lists it under that.
    expect(of(['b.typ'], { titled: true }).document.meta).toHaveProperty('title')
    const all = of(['b.typ'], { selection: { sheets: ['b.typ'], titelei: true } }).document
    expect(all.meta).toHaveProperty('subtitle')
    expect(text(all.blocks)).toContain('Vorwort')
  })

  it('moves the counters of LaTeX on by what is left out', () => {
    const latex: Partial<PandocInput> = {
      styles: 'class',
      numbers: 'latex',
      captions: 'plain',
      citations: 'biblatex',
    }
    const made = of(['b.typ', 'd.typ'], { ...latex, comments: 'note' }).document.blocks
    // The footnote and the comment of the first sheet; `== Mehr` before the last one.
    expect(raw(made)).toEqual([
      [
        '\\setcounter{section}{1}',
        '\\setcounter{subsection}{1}',
        '\\setcounter{subsubsection}{0}',
        '\\setcounter{paragraph}{0}',
        '\\setcounter{subparagraph}{0}',
        '\\addtocounter{figure}{1}',
        '\\addtocounter{equation}{1}',
        '\\addtocounter{footnote}{2}',
      ].join('\n'),
      [
        '\\setcounter{section}{2}',
        '\\setcounter{subsection}{1}',
        '\\setcounter{subsubsection}{0}',
        '\\setcounter{paragraph}{0}',
        '\\setcounter{subparagraph}{0}',
      ].join('\n'),
    ])
    // Its own numbers are LaTeX's, those of the others text.
    expect(find(made, 'RawInline').map((one) => one.c[1])).toEqual([
      '\\ref{fig-zwei}',
      '\\ref{sec-mitte}',
    ])
    expect(text(made)).toContain('Abschnitt\u00A01')
    // A style of footnotes makes one of the citation too.
    const notes = of(['b.typ'], { ...latex, biblioStyle: 'verbose' }).document.blocks
    expect(raw(notes)[0]).toContain('\\addtocounter{footnote}{2}')
    // Without numbers the headings are not counted; and a whole document needs none of it.
    expect(
      raw(of(['b.typ'], { ...latex, numberHeadings: false }).document.blocks)[0],
    ).not.toContain('section')
    expect(raw(of([], { ...latex, selection: undefined }).document.blocks)).toEqual([])
  })

  it('writes a reference to a left-out sheet in Markdown as text, not as a key', () => {
    const made = of(['b.typ'], { numbers: 'quarto', captions: 'plain' }).document.blocks
    const keys = find(made, 'Cite').flatMap((one) => one.c[0].map((key) => key.citationId))
    expect(keys).toEqual(['fig-zwei'])
    expect(text(made)).toContain('Abschnitt\u00A01')
  })
})
