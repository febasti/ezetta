import { describe, expect, it } from 'vitest'
import { hiddenRanges, inWords } from './hidden'
import { findMatches } from './search'
import { replaceInText } from './sheets'

const hidden = (text: string): string[] => hiddenRanges(text).map((r) => text.slice(r.from, r.to))
const plain = { query: '', caseSensitive: false, wholeWord: false, regexp: false }

describe('what of a sheet is not its words', () => {
  it('is nothing in plain text', () => {
    expect(hidden('Ein Satz mit _Betonung_ und *Wichtigem*.\n\n= Titel\n')).toEqual([])
  })

  it('is the name of a function and what it is given, but not its text', () => {
    expect(hidden('Siehe #link("https://x.org/figure")[die figure] hier.')).toEqual([
      '#link("https://x.org/figure")[',
      ']',
    ])
    expect(hidden('H#sub[2]O')).toEqual(['#sub[', ']'])
  })

  it('leaves a caption and the cells of a table as words, and hides what is called in them', () => {
    const figure =
      '#figure(\n  image("assets/figure.png", width: 75%),\n  caption: [Eine figure mit #emph[Ton]],\n) <fig-figure>'
    const parts = hidden(figure)
    expect(parts.join('|')).not.toContain('Eine figure mit ')
    expect(parts.join('|')).not.toContain('Ton')
    expect(parts.some((p) => p.includes('image("assets/figure.png"'))).toBe(true)
    expect(parts.some((p) => p.includes('#emph['))).toBe(true)
    expect(parts.at(-1)).toContain('<fig-figure>')
    const table = '#table(columns: 2, [figure], [zwei])'
    expect(hidden(table).join('|')).not.toContain('figure]')
    expect(hidden(table)[0]).toBe('#table(columns: 2, [')
  })

  it('is a label, the key of a citation or a reference, a bare address and the app’s own marks', () => {
    expect(hidden('= Titel <sec-titel>')).toEqual(['<sec-titel>'])
    expect(hidden('Wie @kant1781[S. 12] und @fig-a zeigen.')).toEqual(['@kant1781', '@fig-a'])
    expect(hidden('Siehe https://example.org/kant dort.')).toEqual(['https://example.org/kant'])
    expect(hidden('Text/*#cite-needed*/ und /* ein Kommentar */.')).toEqual(['/*#cite-needed*/'])
  })
})

describe('replacing in words only', () => {
  it('counts the matches that reach into what is hidden, and keeps the others', () => {
    const text = 'Eine figure. #figure(image("a.png"), caption: [Die figure]) <fig-figure>'
    const { matches } = findMatches(text, { ...plain, query: 'figure' }, 100)
    const { kept, skipped } = inWords(text, matches)
    expect(kept.map((m) => m.from)).toEqual([text.indexOf('figure'), text.indexOf('figure])')])
    expect(skipped).toBe(2)
  })

  it('replaces every match unless asked to leave what is hidden', () => {
    const text = 'kant und @kant[S. 1] und #link("https://kant.org")[kant].'
    expect(replaceInText(text, { ...plain, query: 'kant' }, 'Kant')).toEqual({
      text: 'Kant und @Kant[S. 1] und #link("https://Kant.org")[Kant].',
      count: 4,
      skipped: 0,
    })
    expect(replaceInText(text, { ...plain, query: 'kant' }, 'Kant', true)).toEqual({
      text: 'Kant und @kant[S. 1] und #link("https://kant.org")[Kant].',
      count: 2,
      skipped: 2,
    })
  })
})
