import { describe, expect, it } from 'vitest'
import { argumentContents } from './argumentContents'

const pieces = (text: string): string[] =>
  argumentContents(text).map((piece) => text.slice(piece.from, piece.to))

describe('argumentContents', () => {
  it('gives the caption and every cell of a table in a figure', () => {
    const text =
      '#figure(\n  table(\n    columns: 2,\n    table.header[Was][Wo],\n    [A], [@fig-a],\n    table.cell(colspan: 2)[beide],\n  ),\n  caption: [Die Tabelle],\n) <tbl-x>\n'
    expect(pieces(text)).toEqual(['Was', 'Wo', 'A', '@fig-a', 'beide', 'Die Tabelle'])
  })

  it('gives the source of a quote, and no text that the tree reads itself', () => {
    const text =
      'Text mit #footnote[einer Notiz].\n\n#quote(block: true, attribution: [@kant[S. 5]])[Zitat]\n'
    expect(pieces(text)).toEqual(['@kant[S. 5]'])
  })

  it('reads a piece for the pieces in it', () => {
    const text = '#figure(caption: [Oben #box(stroke: 1pt, [innen])])[#image("a.png")]\n'
    expect(pieces(text)).toEqual(['Oben #box(stroke: 1pt, [innen])', 'innen'])
  })

  it('takes nothing from values that are no content', () => {
    expect(pieces('#image("assets/a[1].png", width: 50%)\n')).toEqual([])
    expect(pieces('Kein Aufruf, nur [Klammern].')).toEqual([])
  })
})
