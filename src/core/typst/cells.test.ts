import { describe, expect, it } from 'vitest'
import { cellSegments } from './cells'

describe('cellSegments', () => {
  it('splits plain text, emphasis, strong, and citations, and says where the text starts', () => {
    expect(cellSegments('a _b_ *c* @k[S. 1] d')).toEqual([
      { kind: 'text', text: 'a ', from: 0 },
      { kind: 'emphasis', children: [{ kind: 'text', text: 'b', from: 3 }] },
      { kind: 'text', text: ' ', from: 5 },
      { kind: 'strong', children: [{ kind: 'text', text: 'c', from: 7 }] },
      { kind: 'text', text: ' ', from: 9 },
      { kind: 'cite', key: 'k', supplement: 'S. 1', form: null, from: 10 },
      { kind: 'text', text: ' d', from: 18 },
    ])
  })

  it('takes a citation with words as one piece, and a group where it is asked to', () => {
    const cites = (text: string, grouped: boolean) =>
      cellSegments(text, 0, 0, undefined, grouped).map((segment) =>
        segment.kind === 'cites'
          ? segment.citations.map((c) => [c.prefix ?? '', c.key, c.supplement ?? ''])
          : segment.kind,
      )
    const block = 'a #[vgl. @k[S. 1]; anders @m] b'
    const both = [
      ['vgl.', 'k', 'S. 1'],
      ['anders', 'm', ''],
    ]
    expect(cites(block, false)).toEqual(['text', both, 'text'])
    expect(cites(block, true)).toEqual(['text', both, 'text'])
    expect(cites('a @k @m', false)).toEqual(['text', 'cite', 'text', 'cite'])
    expect(cites('_a @k b_', true)).toEqual(['emphasis'])
    expect(cites('a @k @m', true)).toEqual([
      'text',
      [
        ['', 'k', ''],
        ['', 'm', ''],
      ],
    ])
  })

  it('nests emphasis in strong, and shows what it cannot draw as written', () => {
    expect(cellSegments('*a _b_*')).toEqual([
      {
        kind: 'strong',
        children: [
          { kind: 'text', text: 'a ', from: 1 },
          { kind: 'emphasis', children: [{ kind: 'text', text: 'b', from: 4 }] },
        ],
      },
    ])
    expect(cellSegments('#link("u")[t] und #strong[x]')).toEqual([
      { kind: 'text', text: '#link("u")[t] und #strong[x]', from: 0 },
    ])
  })

  it('reads cross-references, formulas, code and a highlight', () => {
    expect(cellSegments('@fig-a und @tbl-b[oben]')).toEqual([
      { kind: 'ref', label: 'fig-a', supplement: null, from: 0 },
      { kind: 'text', text: ' und ', from: 6 },
      { kind: 'ref', label: 'tbl-b', supplement: 'oben', from: 11 },
    ])
    expect(cellSegments('$x^2$, $ sum_i a_i $ und `mean(x)`')).toEqual([
      { kind: 'math', source: 'x^2', display: false, from: 0 },
      { kind: 'text', text: ', ', from: 5 },
      { kind: 'math', source: 'sum_i a_i', display: true, from: 7 },
      { kind: 'text', text: ' und ', from: 20 },
      { kind: 'code', text: 'mean(x)' },
    ])
    expect(cellSegments('ein ::wichtiger:: Wert')).toEqual([
      { kind: 'text', text: 'ein ', from: 0 },
      { kind: 'highlight', children: [{ kind: 'text', text: 'wichtiger', from: 6 }] },
      { kind: 'text', text: ' Wert', from: 17 },
    ])
    // An empty formula and code over several backticks stay as written.
    expect(cellSegments('$$')).toEqual([{ kind: 'text', text: '$$', from: 0 }])
  })

  it('shows an escaped character without its backslash, and an empty cell as nothing', () => {
    // After the backslash the source is one character ahead of what is drawn.
    expect(cellSegments('50 \\% und \\_')).toEqual([
      { kind: 'text', text: '50 ', from: 0 },
      { kind: 'text', text: '% und ', from: 4 },
      { kind: 'text', text: '_', from: 11 },
    ])
    expect(cellSegments('')).toEqual([])
  })

  it('reads a citation and a cross-reference in their long form, and a footnote', () => {
    expect(
      cellSegments('#cite(<kant1784>)Text und #cite(<k>, form: "prose", supplement: [S. 3])'),
    ).toEqual([
      { kind: 'cite', key: 'kant1784', supplement: null, form: null, from: 0 },
      { kind: 'text', text: 'Text und ', from: 17 },
      { kind: 'cite', key: 'k', supplement: 'S. 3', form: 'prose', from: 26 },
    ])
    expect(cellSegments('#ref(<fig-a>)s')).toEqual([
      { kind: 'ref', label: 'fig-a', supplement: null, from: 0 },
      { kind: 'text', text: 's', from: 13 },
    ])
    expect(cellSegments('Wert#footnote[Eine _Notiz_ dazu.] hier')).toEqual([
      { kind: 'text', text: 'Wert', from: 0 },
      { kind: 'note', text: 'Eine _Notiz_ dazu.', from: 4 },
      { kind: 'text', text: ' hier', from: 33 },
    ])
  })

  it('reads a quote in the text with what is in it, and a code block with its language', () => {
    expect(cellSegments('Sie sagt #quote[das _ist_ so] dazu')).toEqual([
      { kind: 'text', text: 'Sie sagt ', from: 0 },
      {
        kind: 'quote',
        children: [
          { kind: 'text', text: 'das ', from: 16 },
          { kind: 'emphasis', children: [{ kind: 'text', text: 'ist', from: 21 }] },
          { kind: 'text', text: ' so', from: 25 },
        ],
      },
      { kind: 'text', text: ' dazu', from: 29 },
    ])
    // A block quote is not a quote in the line: it stays as written.
    expect(cellSegments('#quote(block: true)[x]')).toEqual([
      { kind: 'text', text: '#quote(block: true)[x]', from: 0 },
    ])
    expect(cellSegments('Aufruf:\n\n```python\ndef f(x):\n    return x[0]\n```\n')).toEqual([
      { kind: 'text', text: 'Aufruf:\n\n', from: 0 },
      { kind: 'codeblock', lang: 'python', text: 'def f(x):\n    return x[0]' },
      { kind: 'text', text: '\n', from: 48 },
    ])
    expect(cellSegments('```\nx = 1\n```')).toEqual([
      { kind: 'codeblock', lang: '', text: 'x = 1' },
    ])
  })
})
