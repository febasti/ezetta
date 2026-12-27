import { Text } from '@codemirror/state'
import { readExcerpt } from '@core/excerpts/read'
import { parseTypst } from '@core/typst/parser'
import { describe, expect, it } from 'vitest'
import { besideBlock, excerptLayout } from './excerptLayout'

const quote = (n: number): string =>
  `#quote(block: true, attribution: [@a[S. ${n}]])[/*#marked blue AAAA111${n}*/Satz ${n}/*#end*/]`

/** The number of its block for each line; `_` is a line for a note, `-` one that is not drawn. */
function drawn(lines: string[], caretLine: number | null = null): string[] {
  const text = lines.join('\n')
  const doc = Text.of(lines)
  const excerpt = readExcerpt(parseTypst(text), text)
  const caret = caretLine === null ? null : doc.line(caretLine).from
  const { blocks, slots, hidden } = excerptLayout(doc, excerpt, caret)
  return lines.map((_, i) => {
    const line = doc.line(i + 1)
    const block = blocks.findIndex((one) => one.coverFrom <= line.from && line.to <= one.coverTo)
    if (block >= 0) return String(block)
    if (hidden.some((one) => one.from <= line.from && line.to <= one.to)) return '-'
    return slots.some((slot) => slot.from === line.from) ? '_' : 'text'
  })
}
const HEAD = '/*#excerpt a*/'

describe('the lines of an excerpt', () => {
  it('have one line for a note between two passages, however many are empty', () => {
    expect(drawn([HEAD, '', quote(1), '', quote(2), ''])).toEqual(['0', '_', '1', '_', '2', '_'])
    expect(drawn([HEAD, '', quote(1), '', '', '', quote(2)])).toEqual([
      '0',
      '_',
      '1',
      '_',
      '2',
      '2',
      '2',
    ])
    // The one the caret is on.
    expect(drawn([quote(1), '', '', '', quote(2)], 3)).toEqual(['0', '0', '_', '1', '1'])
  })

  it('bring a note close to its passage, and keep one empty line under it', () => {
    expect(drawn([quote(1), '', 'Notiz', '', '', quote(2)])).toEqual([
      '0',
      '0',
      'text',
      'text',
      '1',
      '1',
    ])
    // While the writer starts another paragraph, its line is there.
    expect(drawn([quote(1), '', 'Notiz', '', '', '', quote(2)], 5)).toEqual([
      '0',
      '0',
      'text',
      'text',
      'text',
      '1',
      '1',
    ])
  })

  it('show nothing of a passage that was taken out', () => {
    const out = (n: number): string => `${quote(n)} /*#out*/`
    // Between two others: there is one line for a note as before.
    expect(drawn([HEAD, '', out(1), '', quote(2), ''])).toEqual(['0', '_', '1', '1', '1', '_'])
    expect(drawn([HEAD, '', out(1), '', quote(2), ''], 4)).toEqual(['0', '0', '0', '_', '1', '_'])
    expect(drawn([quote(1), '', out(2)])).toEqual(['0', '_', '-'])
    expect(drawn([quote(1), '', out(2), ''])).toEqual(['0', '_', '-', '-'])
    // Beside notes, which stay as they are.
    expect(drawn([quote(1), '', out(2), '', 'Notiz', '', out(3), '', quote(4)])).toEqual([
      '0',
      '0',
      '0',
      '0',
      'text',
      'text',
      '1',
      '1',
      '1',
    ])
    // Between two notes one gap is left.
    expect(drawn(['Eins', '', out(1), '', 'Zwei', '', out(2)])).toEqual([
      'text',
      'text',
      '-',
      '-',
      'text',
      'text',
      '-',
    ])
    // The line the caret is on is always there.
    expect(drawn(['Eins', '', out(1), '', 'Zwei'], 4)).toEqual([
      'text',
      'text',
      '-',
      'text',
      'text',
    ])
  })

  it('leave what shares a line with something else as it is written', () => {
    expect(drawn([`Davor ${quote(1)}`, '', quote(2)])).toEqual(['text', 'text', '0'])
  })

  it('lead the caret from a passage to the notes beside it', () => {
    const lines = [HEAD, '', quote(1), '', 'Notiz', '', quote(2)]
    const doc = Text.of(lines)
    const text = lines.join('\n')
    const layout = excerptLayout(doc, readExcerpt(parseTypst(text), text), null)
    const [, first, second] = layout.blocks
    expect(besideBlock(doc, layout, first!, true)).toBe(text.indexOf('Notiz'))
    expect(besideBlock(doc, layout, first!, false)).toBe(HEAD.length + 1)
    expect(besideBlock(doc, layout, second!, false)).toBe(text.indexOf('Notiz') + 5)
    expect(besideBlock(doc, layout, second!, true)).toBeNull()
  })
})
