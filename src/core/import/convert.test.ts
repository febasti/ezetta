import { describe, expect, it } from 'vitest'
import { convertDocument, fillPlaceholders, formulaText, imageText } from './convert'
import type { ConvertedDocument, ImportOptions } from './convert'
import type { Attr, Block, Citation, Inline, MetaValue, Tree } from './tree'
import { readTree } from './tree'

// Pandoc's nodes, written short.
const attr = (id = '', classes: string[] = [], pairs: [string, string][] = []): Attr => [
  id,
  classes,
  pairs,
]
const words = (text: string): Inline[] =>
  text
    .split(' ')
    .flatMap((word, i): Inline[] =>
      i > 0 ? [{ t: 'Space' }, { t: 'Str', c: word }] : [{ t: 'Str', c: word }],
    )
const para = (...inlines: Inline[]): Block => ({ t: 'Para', c: inlines })
const plain = (...inlines: Inline[]): Block => ({ t: 'Plain', c: inlines })
const str = (c: string): Inline => ({ t: 'Str', c })
const space: Inline = { t: 'Space' }
const header = (level: number, text: string, id = ''): Block => ({
  t: 'Header',
  c: [level, attr(id), words(text)],
})
const cite = (
  id: string,
  options: { prefix?: Inline[]; suffix?: Inline[]; mode?: Citation['citationMode']['t'] } = {},
): Citation => ({
  citationId: id,
  citationPrefix: options.prefix ?? [],
  citationSuffix: options.suffix ?? [],
  citationMode: { t: options.mode ?? 'NormalCitation' },
  citationNoteNum: 0,
  citationHash: 0,
})
const cites = (...list: Citation[]): Inline => ({ t: 'Cite', c: [list, []] })
const ref = (id: string, type = 'ref'): Inline => ({
  t: 'Link',
  c: [
    attr(
      '',
      [],
      [
        ['reference-type', type],
        ['reference', id],
      ],
    ),
    [str('1')],
    [`#${id}`, ''],
  ],
})
const image = (src: string, pairs: [string, string][] = [], alt: Inline[] = []): Inline => ({
  t: 'Image',
  c: [attr('', [], pairs), alt, [src, '']],
})

const OPTIONS: ImportOptions = {
  from: 'markdown',
  depth: 1,
  noteStyle: false,
  takenLabels: new Set(),
}

function convert(
  blocks: Block[],
  options: Partial<ImportOptions> = {},
  meta: Record<string, MetaValue> = {},
): ConvertedDocument {
  return convertDocument({ meta, blocks }, { ...OPTIONS, ...options })
}

/** The sheets with formulas as their TeX and pictures as their path, as the main process fills them. */
function filled(doc: ConvertedDocument): string[] {
  return doc.sheets.map((text) =>
    fillPlaceholders(
      text,
      (i) => formulaText(doc.formulas[i]!, doc.formulas[i]!.tex),
      (i) => imageText(doc.images[i]!, `assets/${doc.images[i]!.source}`),
    ),
  )
}

describe('readTree', () => {
  it('reads the format of Pandoc 3 and nothing else', () => {
    const tree = { 'pandoc-api-version': [1, 23, 1, 2], meta: {}, blocks: [] }
    expect(readTree(JSON.stringify(tree))).toEqual({ meta: {}, blocks: [] })
    expect(readTree(JSON.stringify({ ...tree, 'pandoc-api-version': [2, 0] }))).toBeNull()
    expect(readTree(JSON.stringify({ ...tree, blocks: {} }))).toBeNull()
    expect(readTree('not json')).toBeNull()
  })
})

describe('convertDocument', () => {
  it('writes paragraphs with what would be markup escaped', () => {
    const doc = convert([
      para(...words('Preis: 5 $ und #1 mit *Stern* @home')),
      para(str('- kein Punkt')),
    ])
    expect(doc.sheets).toEqual([
      'Preis: 5 \\$ und \\#1 mit \\*Stern\\* \\@home\n\n\\- kein Punkt\n',
    ])
  })

  it('writes emphasis with delimiters, and as a function inside a word', () => {
    const doc = convert([
      para(
        { t: 'Emph', c: [str('ganz')] },
        space,
        str('Wort'),
        { t: 'Emph', c: [str('teil')] },
        space,
        { t: 'Strong', c: [str('stark')] },
        space,
        { t: 'SmallCaps', c: [str('Kant')] },
        space,
        str('H'),
        { t: 'Subscript', c: [str('2')] },
        str('O'),
      ),
    ])
    expect(doc.sheets[0]).toBe('_ganz_ Wort#emph[teil] *stark* #smallcaps[Kant] H#sub[2]O\n')
  })

  it('begins a sheet at every heading of the chosen depth, the levels counted without gaps', () => {
    // A book: \chapter is level 2 in Pandoc's tree, \section 3.
    const blocks = [
      para(str('Vorwort.')),
      header(2, 'Eins'),
      para(str('a')),
      header(3, 'Unter'),
      para(str('b')),
      header(2, 'Zwei'),
    ]
    expect(convert(blocks).sheets).toEqual([
      'Vorwort.\n',
      '= Eins\n\na\n\n== Unter\n\nb\n',
      '= Zwei\n',
    ])
    expect(convert(blocks, { depth: 2 }).sheets).toHaveLength(4)
    expect(convert(blocks, { depth: 0 }).sheets).toHaveLength(1)
  })

  it('writes a heading deeper than four at level 4 and says so', () => {
    const doc = convert(
      [1, 2, 3, 4, 5].map((level) => header(level, `H${level}`)),
      { depth: 0 },
    )
    expect(doc.sheets[0]).toContain('==== H5')
    expect(doc.problems).toEqual([{ kind: 'heading_level', sheet: 0, line: 9, detail: 'H5' }])
  })

  it('takes the number off a heading of Word, which the template numbers', () => {
    const doc = convert(
      [header(1, '2.1 Methoden'), header(1, '3 Schluss'), header(1, '1984 und danach')],
      {
        from: 'docx',
        depth: 0,
      },
    )
    expect(doc.sheets[0]).toBe('= Methoden\n\n= Schluss\n\n= 1984 und danach\n')
  })

  it('gives a heading a label only when something refers to it, and drops the word the chip prints', () => {
    const doc = convert(
      [
        header(1, 'Einleitung', 'sec:intro'),
        header(1, 'Andere', 'other'),
        para(...words('siehe'), space, str('Abschnitt\u00a0'), ref('sec:intro'), str('.')),
      ],
      { depth: 0 },
    )
    expect(doc.sheets[0]).toBe(
      '= Einleitung <sec-einleitung>\n\n= Andere\n\nsiehe @sec-einleitung.\n',
    )
  })

  it('keeps a label free of those the project has', () => {
    const doc = convert([header(1, 'Einleitung', 'intro'), para(ref('intro'))], {
      takenLabels: new Set(['sec-einleitung']),
    })
    expect(doc.sheets[0]).toContain('<sec-einleitung-2>')
    expect(doc.sheets[0]).toContain('@sec-einleitung-2')
  })

  it('writes a reference to a label the document lacks as its text, and says so', () => {
    const doc = convert([para(ref('fig:nirgends'))])
    expect(doc.sheets[0]).toBe('1\n')
    expect(doc.problems[0]).toMatchObject({ kind: 'reference', detail: 'fig:nirgends' })
  })

  it('reads Quarto’s cross-references, which are citations of a label', () => {
    const doc = convert([
      { t: 'Figure', c: [attr('fig-logo'), [null, [plain(str('Logo'))]], [plain(image('a.png'))]] },
      para(cites(cite('fig-logo')), str('.')),
    ])
    expect(doc.sheets[0]).toContain(') <fig-logo>')
    expect(doc.sheets[0]).toContain('\n\n@fig-logo.\n')
    expect(doc.keys).toEqual([])
  })

  describe('citations', () => {
    it('writes the place and the forms', () => {
      const doc = convert([
        para(
          cites(cite('kant', { suffix: [str(','), space, str('S.'), space, str('5')] })),
          space,
          cites(cite('arendt', { mode: 'AuthorInText' })),
          space,
          cites(cite('weber', { mode: 'SuppressAuthor', suffix: words('S. 7') })),
        ),
      ])
      expect(doc.sheets[0]).toBe(
        '@kant[S. 5] #cite(<arendt>, form: "prose") #cite(<weber>, supplement: [S. 7], form: "year")\n',
      )
      expect(doc.keys).toEqual(['kant', 'arendt', 'weber'])
    })

    it('writes words before a citation in a block with the works that print with it', () => {
      const doc = convert([
        para(
          cites(
            cite('kant', { prefix: [str('vgl.')], suffix: words('S. 7') }),
            cite('arendt', { prefix: [str('anders')] }),
          ),
        ),
      ])
      expect(doc.sheets[0]).toBe('#[vgl. @kant[S. 7]; anders @arendt]\n')
    })

    it('writes several works without words next to each other', () => {
      expect(convert([para(cites(cite('a'), cite('b')))]).sheets[0]).toBe('@a @b\n')
    })

    it('keeps a citation from joining the text after it', () => {
      expect(convert([para(cites(cite('kant')), str('s'))]).sheets[0]).toBe('#cite(<kant>)s\n')
    })

    it('writes a key Typst cannot cite as text', () => {
      const doc = convert([para(cites(cite('a/b')))])
      expect(doc.sheets[0]).toBe('a/b\n')
      expect(doc.problems[0]).toMatchObject({ kind: 'citation_key', detail: 'a/b' })
    })

    it('makes a footnote that is only a citation the citation, in a style of footnotes', () => {
      const note: Inline = { t: 'Note', c: [para(cites(cite('kant')), str('.'))] }
      expect(convert([para(str('Text'), note)], { noteStyle: true }).sheets[0]).toBe('Text @kant\n')
      expect(convert([para(str('Text'), note)]).sheets[0]).toBe('Text#footnote[@kant.]\n')
    })
  })

  it('writes footnotes, links, code and quotes', () => {
    const doc = convert([
      para(
        str('a'),
        { t: 'Note', c: [para(...words('eine Anmerkung'))] },
        space,
        { t: 'Link', c: [attr(), words('die Seite'), ['https://typst.app', '']] },
        space,
        { t: 'Code', c: [attr(), 'x = 1'] },
        space,
        { t: 'Code', c: [attr(), 'a`b'] },
        space,
        { t: 'Quoted', c: [{ t: 'DoubleQuote' }, words('so')] },
      ),
    ])
    expect(doc.sheets[0]).toBe(
      'a#footnote[eine Anmerkung] #link("https://typst.app")[die Seite] `x = 1` #raw("a`b") #quote[so]\n',
    )
  })

  it('writes formulas as placeholders, with a block formula’s label', () => {
    const doc = convert([
      para(
        str('mit'),
        space,
        { t: 'Math', c: [{ t: 'InlineMath' }, 'x^2'] },
        space,
        str('und'),
        {
          t: 'Math',
          c: [{ t: 'DisplayMath' }, '\\begin{equation}E=mc^2\\label{eq:1}\\end{equation}'],
        },
        str('also'),
      ),
      para({ t: 'Math', c: [{ t: 'DisplayMath' }, 'a+b'] }, space, str('{#eq-sum}')),
      para(ref('eq:1', 'eqref')),
    ])
    expect(doc.formulas.map((f) => [f.tex, f.display, f.label])).toEqual([
      ['x^2', false, null],
      ['E=mc^2', true, 'eq-1'],
      ['a+b', true, 'eq-sum'],
    ])
    expect(filled(doc)[0]).toBe(
      'mit $x^2$ und\n$ E=mc^2 $ <eq-1>\nalso\n\n$ a+b $ <eq-sum>\n\n@eq-1\n',
    )
  })

  it('writes a formula Pandoc could not read as its TeX in a comment', () => {
    const need = { tex: '\\foo{*/}', display: false, label: null, sheet: 0, line: 1 }
    expect(formulaText(need, null)).toBe('/* TeX: \\foo{* /} */')
  })

  it('writes a figure with its width as a share of the text, and a label', () => {
    const doc = convert([
      {
        t: 'Figure',
        c: [
          attr('fig:a'),
          [null, [plain(...words('Ein Bild'))]],
          [plain(image('a.png', [['width', '.5\\textwidth']]))],
        ],
      },
      {
        t: 'Figure',
        c: [attr(), [null, [plain(str('Word'))]], [plain(image('b.png', [['width', '8cm']]))]],
      },
      para(str('klein'), image('c.png', [['height', '1em']])),
    ])
    expect(filled(doc)[0]).toBe(
      [
        '#figure(\n  image("assets/a.png", width: 50%),\n  caption: [Ein Bild],\n) <fig-ein-bild>',
        '#figure(\n  image("assets/b.png", width: 50%),\n  caption: [Word],\n) <fig-word>',
        'klein#box(image("assets/c.png", height: 1em))',
      ].join('\n\n') + '\n',
    )
    expect(imageText(doc.images[0]!, null)).toBe('rect(width: 100%, height: 6cm)')
    expect(imageText(doc.images[2]!, null)).toBe('')
  })

  it('keeps a star away from a slash, where the two would begin or end a comment', () => {
    const strong = (...c: Inline[]): Inline => ({ t: 'Strong', c })
    const doc = convert([
      para(str('either/'), strong(str('or')), str(' und '), strong(str('a')), str('/b')),
      para(strong(str('/pfad/')), str(' und a/'), { t: 'Span', c: [attr(), [str('/b')]] }),
    ])
    expect(filled(doc)[0]).toBe(
      'either/#strong[or] und #strong[a]/b\n\n#strong[/pfad/] und a/\\/b\n',
    )
  })

  it('ends an expression of code before a bracket or a field that follows it', () => {
    const sup = (...c: Inline[]): Inline => ({ t: 'Superscript', c })
    const note: Inline = { t: 'Note', c: [para(str('Anmerkung'))] }
    const link: Inline = { t: 'Link', c: [attr(), [str('Seite')], ['https://example.org', '']] }
    const doc = convert([
      para(str('Ca'), sup(str('2+')), str('(aq)'), str(' und x'), sup(str('2')), str('.y')),
      para(str('Wort'), note, str('(siehe dort)'), { t: 'Space' }, link, str('(alt)')),
      para(str('klein'), image('c.png', [['height', '1em']]), str('(Bild)')),
      // Text in parentheses after text in parentheses is text.
      para(str('(a)'), str('(b)'), { t: 'Space' }, sup(str('2')), str(' (c)')),
    ])
    expect(filled(doc)[0]).toBe(
      [
        'Ca#super[2+];(aq) und x#super[2];.y',
        'Wort#footnote[Anmerkung];(siehe dort) #link("https://example.org")[Seite];(alt)',
        'klein#box(image("assets/c.png", height: 1em));(Bild)',
        '(a)(b) #super[2] (c)',
      ].join('\n\n') + '\n',
    )
  })

  it('writes a picture that is a paragraph by itself as a block image', () => {
    const doc = convert([
      para(str('Davor.')),
      para(image('a.png', [['width', '8cm']])),
      para({ t: 'Space' }, image('b.png'), { t: 'SoftBreak' }),
      para(str('Danach.')),
    ])
    expect(filled(doc)[0]).toBe(
      [
        'Davor.',
        '#image("assets/a.png", width: 50%)',
        '#image("assets/b.png", width: 75%)',
        'Danach.',
      ].join('\n\n') + '\n',
    )
    expect(doc.images.map((need) => [need.inline, need.alone])).toEqual([
      [false, true],
      [false, true],
    ])
    // A picture that could not be had leaves a frame in its place.
    expect(imageText(doc.images[0]!, null)).toBe(
      '#figure(\n  rect(width: 100%, height: 6cm),\n  caption: [],\n)',
    )
  })

  it('writes a table with its header, merged cells and caption', () => {
    const cell = (
      text: string,
      colspan = 1,
    ): [Attr, { t: 'AlignDefault' }, number, number, Block[]] => [
      attr(),
      { t: 'AlignDefault' },
      1,
      colspan,
      text === '' ? [] : [plain(...words(text))],
    ]
    const table: Block = {
      t: 'Table',
      c: [
        attr('tbl-a'),
        [null, [plain(...words('Eine Tabelle'))]],
        [
          [{ t: 'AlignLeft' }, { t: 'ColWidthDefault' }],
          [{ t: 'AlignRight' }, { t: 'ColWidthDefault' }],
        ],
        [attr(), [[attr(), [cell('A'), cell('B')]]]],
        [
          [
            attr(),
            0,
            [],
            [
              [attr(), [cell('C', 2)]],
              [attr(), [cell('1'), cell('2')]],
            ],
          ],
        ],
        [attr(), [[attr(), [cell('Summe'), cell('3')]]]],
      ],
    }
    expect(convert([table]).sheets[0]).toBe(
      [
        '#figure(',
        '  table(',
        '    columns: 2,',
        '    align: (left, right),',
        '    table.header[A][B],',
        '    table.cell(colspan: 2)[C],',
        '    [1], [2],',
        '    table.footer[Summe][3],',
        '  ),',
        '  caption: [Eine Tabelle],',
        ') <tbl-eine-tabelle>',
        '',
      ].join('\n'),
    )
  })

  it('writes lists, nested and loose, and a term list with a colon in the term', () => {
    const doc = convert([
      {
        t: 'BulletList',
        c: [
          [
            plain(str('eins')),
            {
              t: 'OrderedList',
              c: [
                [3, { t: 'Decimal' }, { t: 'Period' }],
                [[plain(str('a'))], [plain(str('b'))]],
              ],
            },
          ],
          [plain(str('- zwei'))],
        ],
      },
      { t: 'DefinitionList', c: [[words('Zeit: Raum'), [[plain(...words('die Beschreibung'))]]]] },
    ])
    expect(doc.sheets[0]).toBe(
      '- eins\n  3. a\n  + b\n- \\- zwei\n\n/ Zeit\\: Raum: die Beschreibung\n',
    )
  })

  it('writes code blocks, listings, block quotes and dividers', () => {
    const doc = convert([
      { t: 'CodeBlock', c: [attr('', ['python']), 'print(1)\n'] },
      { t: 'CodeBlock', c: [attr('lst-a', ['js'], [['lst-cap', 'Ein Programm']]), 'x()'] },
      { t: 'BlockQuote', c: [para(...words('Ein Zitat'))] },
      { t: 'HorizontalRule' },
    ])
    expect(doc.sheets[0]).toBe(
      '```python\nprint(1)\n```\n\n#figure(caption: [Ein Programm])[\n```js\nx()\n```\n] <lst-ein-programm>\n\n#quote(block: true)[Ein Zitat]\n\n#divider()\n',
    )
  })

  it('reads a block quote’s last line that begins with a dash as its source', () => {
    const doc = convert([
      {
        t: 'BlockQuote',
        c: [para(...words('Habe Mut!')), para(str('—'), space, ...words('Immanuel Kant'))],
      },
      { t: 'BlockQuote', c: [para(str('—'), space, str('allein'))] },
    ])
    expect(doc.sheets[0]).toBe(
      '#quote(block: true, attribution: [Immanuel Kant])[Habe Mut!]\n\n#quote(block: true)[— allein]\n',
    )
  })

  it('makes Word’s comments the app’s, over the words they cover', () => {
    const start = (id: string, text: string): Inline => ({
      t: 'Span',
      c: [attr('', ['comment-start'], [['comment-id', id]]), words(text)],
    })
    const end = (id: string): Inline => ({
      t: 'Span',
      c: [attr('', ['comment-end'], [['comment-id', id]]), []],
    })
    const doc = convert([
      para(
        str('Ein'),
        space,
        start('0', 'Prüfen */ bitte'),
        ...words('wichtiger Satz'),
        end('0'),
        str('.'),
      ),
      para(start('1', 'Offen'), str('hier')),
      para(str('dort'), end('1'), { t: 'Span', c: [attr('', ['deletion']), [str('weg')]] }),
    ])
    expect(doc.sheets[0]).toBe(
      'Ein ::wichtiger Satz:: /* Prüfen * / bitte */.\n\n/* Offen */hier\n\ndort\n',
    )
  })

  it('leaves out LaTeX that only lays out, and says what else was left out', () => {
    const doc = convert([
      { t: 'RawBlock', c: ['latex', '\\newpage'] },
      { t: 'RawBlock', c: ['latex', '\\begin{tikzpicture}\\end{tikzpicture}'] },
      { t: 'RawBlock', c: ['html', '<!-- eine Notiz -->'] },
      { t: 'Div', c: [attr('', ['theorem']), [para(str('Satz.'))]] },
      para({ t: 'Underline', c: [str('unter')] }),
    ])
    expect(doc.sheets[0]).toBe('/* eine Notiz */\n\nSatz.\n\nunter\n')
    expect(doc.problems.map((p) => [p.kind, p.detail])).toEqual([
      ['raw', '\\begin{tikzpicture}\\end{tikzpicture}'],
      ['element', 'theorem'],
      ['element', 'underline'],
    ])
  })

  it('says each problem at its sheet and line', () => {
    const doc = convert([
      header(1, 'Eins'),
      para(str('a')),
      para({ t: 'Strikeout', c: [str('b')] }),
      header(1, 'Zwei'),
      para({ t: 'Underline', c: [str('c')] }),
    ])
    expect(doc.problems.map((p) => [p.sheet, p.line])).toEqual([
      [0, 5],
      [1, 3],
    ])
  })

  it('reads the title, the authors, the date, the abstract and the literature files', () => {
    const meta: Record<string, MetaValue> = {
      title: { t: 'MetaInlines', c: words('Ein Titel') },
      subtitle: { t: 'MetaInlines', c: words('und mehr') },
      author: {
        t: 'MetaList',
        c: [
          {
            t: 'MetaInlines',
            c: [...words('Anna Berg'), { t: 'LineBreak' }, ...words('Uni Freiburg')],
          },
          {
            t: 'MetaMap',
            c: {
              name: { t: 'MetaInlines', c: words('Carl Dorn') },
              affiliation: { t: 'MetaInlines', c: [str('X')] },
            },
          },
        ],
      },
      date: { t: 'MetaInlines', c: [str('2026-03-01')] },
      abstract: { t: 'MetaBlocks', c: [para(...words('Kurz gesagt'))] },
      bibliography: { t: 'MetaInlines', c: [str('lib.bib')] },
    }
    const doc = convert([para(str('Text'))], {}, meta)
    expect(doc.meta).toMatchObject({
      title: 'Ein Titel',
      subtitle: 'und mehr',
      authors: [
        { name: 'Anna Berg', affiliation: 'Uni Freiburg' },
        { name: 'Carl Dorn', affiliation: 'X' },
      ],
      date: '2026-03-01',
      bibliography: ['lib.bib'],
      references: false,
    })
    expect(doc.abstract).toBe('Kurz gesagt\n')
  })

  it('reads a date that is no day as none', () => {
    const tree: Tree = { meta: { date: { t: 'MetaInlines', c: words('Sommer 2026') } }, blocks: [] }
    expect(convertDocument(tree, OPTIONS).meta.date).toBe('')
  })
})
