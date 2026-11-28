import { describe, expect, it } from 'vitest'
import { CODE_LANGUAGES } from '@core/typst/code'
import { highlightCode } from './codeHighlight'

const coloured = (lang: string, code: string): [string, string][] =>
  highlightCode(lang, code).map((t) => [code.slice(t.from, t.to), t.className])

describe('the colours of code', () => {
  it('tell keywords, names, numbers, strings and comments apart', () => {
    expect(coloured('python', 'def mean(x):\n    return 1  # one\n\ns = "a"')).toEqual([
      ['def', 'cm-code-keyword'],
      ['mean', 'cm-code-name'],
      ['return', 'cm-code-keyword'],
      ['1', 'cm-code-number'],
      ['# one', 'cm-code-comment'],
      ['"a"', 'cm-code-string'],
    ])
  })

  it('are the same for a tag that means the language', () => {
    expect(highlightCode('py', 'x = 1')).toEqual(highlightCode('python', 'x = 1'))
    expect(highlightCode('JS', 'let x')).toEqual(highlightCode('js', 'let x'))
  })

  it('keep a comment over several lines', () => {
    expect(coloured('c', '/* a\nb */ int x;')).toEqual([
      ['/* a', 'cm-code-comment'],
      ['b */', 'cm-code-comment'],
      ['int', 'cm-code-type'],
    ])
  })

  it('are none without a language, for one not known, and for empty code', () => {
    expect(highlightCode('', 'x = 1')).toEqual([])
    expect(highlightCode('brainfuck', '+++')).toEqual([])
    expect(highlightCode('python', '')).toEqual([])
  })

  it('read every language the editor offers without failing', () => {
    const code =
      'if x == 1 { return "a" } // c\n# c\n\n<a b="c">d</a>\nkey: "v"\n[t]\n\\begin{x} % y\n'
    for (const { tag } of CODE_LANGUAGES)
      for (const t of highlightCode(tag, code)) {
        expect(t.to).toBeGreaterThan(t.from)
        expect(t.to).toBeLessThanOrEqual(code.length)
      }
    const plain = ['markdown', 'typ']
    for (const { tag } of CODE_LANGUAGES)
      if (!plain.includes(tag)) expect(highlightCode(tag, code).length).toBeGreaterThan(0)
  })
})
