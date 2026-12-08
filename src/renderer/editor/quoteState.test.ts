import { EditorState } from '@codemirror/state'
import { parseTypst } from '@core/typst/parser'
import { smartQuotes } from '@core/typst/smartQuotes'
import { describe, expect, it } from 'vitest'
import { smartQuoteField } from './quoteState'
import { typstLanguage } from './typst'

const DOC = [
  'Er sagte "Hallo", und sie rief \'nein\'.',
  '',
  '= Kapitel "Eins"',
  'Text mit "einer',
  'Zeile" und #footnote[eine "Note"] dazu.',
  '',
  '- "a',
  '- b"',
  '',
  'Ende "x" 5" y.',
].join('\n')

/** A small random number generator, so a failure can be repeated. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
}

describe('the quotation marks of the editor', () => {
  it('are the same after any edit as when the text is read anew', () => {
    const pieces = ['"', "'", ' ', 'a', '\n', '\n\n', '[', ']', '#', '_', 'Wort ', '5']
    const next = random(7)
    let state = EditorState.create({ doc: DOC, extensions: [typstLanguage, smartQuoteField] })
    for (let step = 0; step < 1000; step += 1) {
      const length = state.doc.length
      const from = Math.floor(next() * (length + 1))
      const to = next() < 0.3 ? Math.min(length, from + Math.floor(next() * 4)) : from
      const insert = next() < 0.8 ? pieces[Math.floor(next() * pieces.length)]! : ''
      state = state.update({ changes: { from, to, insert } }).state
      const text = state.doc.toString()
      expect(state.field(smartQuoteField), `step ${step}: ${JSON.stringify(text)}`).toEqual(
        smartQuotes(parseTypst(text), text),
      )
    }
  })
})
