import { describe, expect, it } from 'vitest'
import { scanHighlights, withoutHighlighted } from './marked'

describe('scanHighlights', () => {
  it('finds a highlight in the text, a note, a caption, a cell and a source', () => {
    const text = [
      'Ein ::Wort::.#footnote[Eine ::Notiz::.]',
      '',
      '#figure(',
      '  table(columns: 2, [::a::], [b]),',
      '  caption: [Das ::ist:: so],',
      ')',
      '',
      '#quote(block: true, attribution: [::vgl.:: @k])[Text]',
    ].join('\n')
    expect(scanHighlights(text).map(({ from, to }) => text.slice(from, to))).toEqual([
      '::Wort::',
      '::Notiz::',
      '::a::',
      '::ist::',
      '::vgl.::',
    ])
  })

  it('leaves code, formulas and an open mark alone', () => {
    expect(scanHighlights('`::a::` und $x :: y$ und ::offen')).toEqual([])
  })
})

describe('withoutHighlighted', () => {
  const cases: [name: string, text: string, left: string][] = [
    ['nothing', 'Ein Satz.', 'Ein Satz.'],
    ['a word between others', 'Das ist ::sehr:: gut.', 'Das ist gut.'],
    ['the last word', 'Das ist gut ::so::.', 'Das ist gut.'],
    ['the first word', '::Heute:: ist es gut.', 'ist es gut.'],
    ['a part of a word', 'Haus::boot::fahrt', 'Hausfahrt'],
    ['the first word in brackets', 'Gut (::sehr:: gut).', 'Gut (gut).'],
    ['the last word in brackets', 'Gut (gut ::so::).', 'Gut (gut).'],
    ['words in quotation marks', 'Er sagt "::sehr:: gut ::so::".', 'Er sagt "gut".'],
    ['two in a row', 'Das ::ist:: ::sehr:: gut.', 'Das gut.'],
    ['a list’s only words', '- ::a::\n- b', '/*#omitted*/\n- b'],
    ['a heading with its label', '= ::Titel:: <sec-x>\n\nText', '/*#omitted*/\n\nText'],
    ['a part of a heading', '= Ein ::Titel:: <sec-x>', '= Ein <sec-x>'],
    ['a line in a paragraph', 'Eins\n::zwei::\ndrei', 'Eins\n/*#omitted*/\ndrei'],
    ['a line break inside', 'Eins ::zwei\ndrei:: vier', 'Eins /*#omitted\n*/vier'],
    ['before what would be an item', '::a:: - b', '\\- b'],
    ['before what would be a heading', '::a:: = b', '\\= b'],
    ['before what would be a number', '::a:: 1. b', '1\\. b'],
    ['a footnote’s only words', 'Text#footnote[::x::] weiter.', 'Text weiter.'],
    ['an emphasis’ only words', 'Ein *_::x::_* Wort', 'Ein Wort'],
    ['a quote with its label', '#quote(block: true)[::x::] <epigraph>', '/*#omitted*/'],
    ['a citation', 'Text ::(vgl. @kant[S. 1])::.', 'Text.'],
    ['one with another in a note', '::a#footnote[b ::c:: d] e:: f', 'f'],
    ['between a key and a letter', 'siehe @kant::x::s', 'siehe @kant/*#omitted*/s'],
    ['before a line break', 'Eins ::zwei:: \\\ndrei', 'Eins \\\ndrei'],
    ['a line break of Windows', 'Eins\r\n::zwei::\r\ndrei', 'Eins\r\n/*#omitted*/\r\ndrei'],
    ['a cell', '#table(columns: 2, [::a::], [::b:: - c])', '#table(columns: 2, [], [\\- c])'],
  ]
  it.each(cases)('leaves out %s', (_name, text, left) => {
    expect(withoutHighlighted(text)).toBe(left)
    expect(left.split('\n')).toHaveLength(text.split('\n').length)
  })
})
