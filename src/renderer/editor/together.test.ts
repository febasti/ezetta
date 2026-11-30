import { EditorState } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { footnoteField } from './footnoteState'
import { markupExtension } from './markup'
import { quoteField } from './quoteState'
import { typstLanguage } from './typst'

/** The pieces of text kept on one line, as source. */
function together(doc: string): string[] {
  const state = EditorState.create({
    doc,
    extensions: [
      typstLanguage,
      footnoteField,
      quoteField,
      markupExtension({ showSource: false, labels: { comment: (text) => text } }),
    ],
  })
  const out: string[] = []
  for (const source of state.facet(EditorView.decorations)) {
    if (typeof source === 'function') continue
    ;(source as DecorationSet).between(0, doc.length, (from, to, value: Decoration) => {
      if ((value.spec as { class?: string }).class === 'cm-together') out.push(doc.slice(from, to))
    })
  }
  return out
}

/** The grounds of code in the text and of highlights as they are drawn: the class and the source. */
function grounds(doc: string): string[] {
  const state = EditorState.create({
    doc,
    extensions: [
      typstLanguage,
      footnoteField,
      quoteField,
      markupExtension({ showSource: false, labels: { comment: (text) => text } }),
    ],
  })
  const out: { from: number; text: string }[] = []
  for (const source of state.facet(EditorView.decorations)) {
    if (typeof source === 'function') continue
    ;(source as DecorationSet).between(0, doc.length, (from, to, value: Decoration) => {
      const name = (value.spec as { class?: string }).class ?? ''
      if (/^cm-(raw|highlight)\b/.test(name))
        out.push({ from, text: `${name.replace(/cm-/g, '')}: ${doc.slice(from, to)}` })
    })
  }
  return out.sort((a, b) => a.from - b.from).map((ground) => ground.text)
}

describe('syntax drawn as a widget stays with the text it touches', () => {
  it('keeps the marks of a quote with its first and last letter, not with the spaces outside', () => {
    expect(together('Er sagte #quote[Hallo] dort.')).toEqual(['#quote[H', 'o]'])
    expect(together('Er sagte (#quote[Hallo]).')).toEqual(['(#quote[H', 'o])'])
  })

  it('keeps a footnote marker with the word before it', () => {
    expect(together('Ein Wort#footnote[Text] weiter.')).toEqual(['t#footnote[Text]'])
  })

  it('keeps a word whole that has hidden syntax inside it', () => {
    expect(together('Wasser ist H#sub[2]O.')).toEqual(['H#sub[2]O'])
  })

  it('leaves hidden syntax with a space beside it alone, so a highlight stays in one piece', () => {
    expect(together('Ein ::markiertes Wort:: hier.')).toEqual([])
  })

  it('keeps the last letter of a highlight or of code with the mark after it', () => {
    expect(together('Ein ::Wort::.')).toEqual(['t::.'])
    expect(together('Das ist (`code`).')).toEqual(['(`c', 'e`)'])
  })
})

describe('the item of a term list', () => {
  it('keeps the space between the two parts with the term, and lets the line break behind it', () => {
    expect(together('/ Begriff: Erklärung')).toEqual(['f: '])
    expect(together('/ : Erklärung')).toEqual([])
  })
})

describe('a ground that is cut is drawn as pieces of one box', () => {
  it('leaves a ground whole that nothing cuts', () => {
    expect(grounds('Ein ::markiertes Wort:: und `code` hier.')).toEqual([
      'highlight: markiertes Wort',
      'raw: `code`',
    ])
  })

  it('tells each piece where the ground goes on', () => {
    expect(grounds('Ein ::Wort::.')).toEqual([
      'highlight cut-after: Wor',
      'highlight cut-before: t',
    ])
    expect(grounds('Das ist (`code`).')).toEqual([
      'raw cut-after: `c',
      'raw cut-before cut-after: od',
      'raw cut-before: e`',
    ])
  })

  it('makes no piece of what is not drawn', () => {
    // The hidden backtick before the only letter is cut off, and is nothing to draw.
    expect(grounds('Der Wert `a`.')).toEqual(['raw: `a`'])
  })

  it('joins the pieces around a footnote marker', () => {
    expect(grounds('::Wort#footnote[Text] mehr::')).toEqual([
      'highlight cut-after: Wor',
      'highlight cut-before cut-after: t#footnote[Text]',
      'highlight cut-before:  mehr',
    ])
  })

  it('draws the grounds from a set below the marks of other parts, which then stand inside', () => {
    const other = EditorView.decorations.of(
      Decoration.set([Decoration.mark({ class: 'other' }).range(5, 9)]),
    )
    const state = EditorState.create({
      doc: 'Ein `langer code` hier.',
      extensions: [
        typstLanguage,
        markupExtension({ showSource: false, labels: { comment: (text) => text } }),
        other,
      ],
    })
    const sets = state
      .facet(EditorView.decorations)
      .filter((source): source is DecorationSet => typeof source !== 'function')
    const holds = (name: string): number =>
      sets.findIndex((set) => {
        let found = false
        set.between(0, state.doc.length, (_from, _to, value) => {
          if ((value.spec as { class?: string }).class === name) found = true
        })
        return found
      })
    // A later set has the lower precedence, and its marks are the outer elements.
    expect(holds('cm-raw')).toBeGreaterThan(holds('other'))
  })
})
