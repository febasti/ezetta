import { describe, expect, it } from 'vitest'
import { lastLines } from './lastLines'
import type { LinePiece } from './lastLines'
import { quoteMarks } from './quoteStyle'

const de = quoteMarks('de')
/** The lines before the `|` in the text. */
const before = (marked: string): LinePiece[] => {
  const caret = marked.indexOf('|')
  return lastLines(marked.replace('|', ''), caret, de)
}
/** The same as plain words; a citation is its keys in brackets, a reference its label. */
const read = (marked: string): string =>
  before(marked)
    .map((piece) =>
      piece.kind === 'text'
        ? piece.text
        : piece.kind === 'cite'
          ? `(${piece.works.map((w) => `${w.before} ${w.key} ${w.supplement ?? ''}`.trim()).join('; ')})`
          : `<${piece.label}>`,
    )
    .join('')

describe('lastLines', () => {
  it('reads the paragraph the caret stands in, up to the caret', () => {
    expect(read('Erster Absatz.\n\nZweiter Absatz, hier| geht es weiter.')).toBe(
      'Zweiter Absatz, hier',
    )
    expect(read('Eine Zeile\nund noch eine|')).toBe('Eine Zeile und noch eine')
    expect(read('Wort|')).toBe('Wort')
  })

  it('goes up to the last words above where there are none at the caret', () => {
    expect(read('= Titel\n\nDer Absatz.\n\n== Neu|\n')).toBe('Der Absatz.')
    expect(read('Der Absatz.\n\n|')).toBe('Der Absatz.')
    expect(read('Der Absatz.\n\n|Der nächste.')).toBe('Der Absatz.')
    expect(
      read('Der Absatz.\n\n#figure(\n  image("a.png"),\n  caption: [Bild],\n) <fig-a>\n\n|'),
    ).toBe('Der Absatz.')
    expect(read('Der Absatz.\n\n```js\nlet a = 1\n```\n\n$ x^2 $\n\n#divider()\n|')).toBe(
      'Der Absatz.',
    )
    expect(read('Der Absatz.\n\n// später\n/* auch\n\nnicht */\n|')).toBe('Der Absatz.')
  })

  it('has nothing to say at the start of a sheet or in an empty one', () => {
    expect(before('|Text')).toEqual([])
    expect(before('= Titel|\n\nText')).toEqual([])
    expect(before('|')).toEqual([])
    expect(lastLines('kurz', 999, de)).toEqual([{ kind: 'text', text: 'kurz' }])
  })

  it('keeps emphasis, and cuts inside it', () => {
    expect(before('Das ist _sehr wich|tig_.')).toEqual([
      { kind: 'text', text: 'Das ist ' },
      { kind: 'text', text: 'sehr wich', italic: true },
    ])
    expect(before('*Fett _und kursiv_* Ende|')).toEqual([
      { kind: 'text', text: 'Fett ', bold: true },
      { kind: 'text', text: 'und kursiv', italic: true, bold: true },
      { kind: 'text', text: ' Ende' },
    ])
  })

  it('gives citations with their place and the words before them', () => {
    expect(read('Kant @kant[S. 7] schreibt #[vgl. @weber[S. 5]; anders @arendt].|')).toBe(
      'Kant (kant S. 7) schreibt (vgl. weber S. 5; anders arendt).',
    )
    expect(read('Zwei @a @b Werke|')).toBe('Zwei (a; b) Werke')
    expect(before('So #cite(<kant>, form: "prose")|')).toEqual([
      { kind: 'text', text: 'So ' },
      { kind: 'cite', works: [{ key: 'kant', supplement: null, form: 'prose', before: '' }] },
    ])
    expect(read('siehe @fig-karte.|')).toBe('siehe <fig-karte>.')
  })

  it('leaves out notes, comments and labels, and reads calls by their words', () => {
    expect(
      read('Text#footnote[Eine Note.] mit /* Notiz */ #smallcaps[NASA] und #link("u")[Wort].|'),
    ).toBe('Text mit NASA und Wort.')
    expect(read('50 \\% und ::markiert:: und `code`|')).toBe('50 % und markiert und code')
  })

  it('writes quotation marks, dashes and dots as they print', () => {
    expect(read('Er sagte "ja" -- und ging ...|')).toBe('Er sagte „ja“ – und ging …')
  })

  it('reads list items, terms and block quotes', () => {
    expect(read('- eins\n- zwei und|')).toBe('zwei und')
    expect(read('/ Begriff: Die Erklärung|')).toBe('Begriff Die Erklärung')
    expect(read('Davor.\n\n#quote(block: true, attribution: [@a])[Die Worte selbst|.]')).toBe(
      'Die Worte selbst',
    )
  })

  it('counts a Windows line ending as one character', () => {
    const text = 'Eins.\r\n\r\nZwei drei'
    expect(lastLines(text, 'Eins.\n\nZwei'.length, de)).toEqual([{ kind: 'text', text: 'Zwei' }])
  })

  it('keeps the end of a long paragraph, from the start of a word', () => {
    const words = Array.from({ length: 400 }, (_, i) => `wort${i}`).join(' ')
    const [piece] = lastLines(words, words.length, de)
    expect(piece?.kind === 'text' && piece.text.length).toBeLessThanOrEqual(600)
    expect(piece?.kind === 'text' && piece.text).toMatch(/^wort\d+ .* wort399$/)
  })
})
