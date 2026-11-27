import { describe, expect, it } from 'vitest'
import { ANNOTATION_TEXT_MAX, scanAnnotations } from './annotations'
import { parseTypst } from './parser'

const scan = (doc: string) =>
  scanAnnotations(parseTypst(doc), doc).map(({ kind, text, comment }) =>
    comment ? [kind, text, comment] : [kind, text],
  )

describe('scanAnnotations', () => {
  it('lists highlights and comments in the order of the text', () => {
    const doc = 'Eins /* erster */ und ::markiert:: hier.\n\n// eine Zeile\n\nZwei/*zweiter*/.'
    expect(scan(doc)).toEqual([
      ['comment', 'erster'],
      ['highlight', 'markiert'],
      ['comment', 'eine Zeile'],
      ['comment', 'zweiter'],
    ])
    expect(scanAnnotations(parseTypst(doc), doc).map((a) => doc.slice(a.at, a.at + 2))).toEqual([
      '/*',
      '::',
      '//',
      '/*',
    ])
  })

  it('gives a highlight the comment right behind it', () => {
    expect(scan('Die ::These:: /* belegen */ steht.')).toEqual([['highlight', 'These', 'belegen']])
    expect(scan('Die ::These::/* belegen */ steht.')).toEqual([['highlight', 'These', 'belegen']])
    // Words between them, or a new line: the comment stands alone.
    expect(scan('Die ::These:: steht /* belegen */.')).toEqual([
      ['highlight', 'These'],
      ['comment', 'belegen'],
    ])
    expect(scan('Die ::These::\n/* belegen */')).toEqual([
      ['highlight', 'These'],
      ['comment', 'belegen'],
    ])
  })

  it('shows the words of a highlight without their markup', () => {
    expect(scan('::Ein _betontes_ und *wichtiges* Wort::')).toEqual([
      ['highlight', 'Ein betontes und wichtiges Wort'],
    ])
    expect(scan('::über\nzwei Zeilen::')).toEqual([['highlight', 'über zwei Zeilen']])
  })

  it('finds them in a footnote, a list and a block quote', () => {
    expect(scan('Text#footnote[Eine ::Notiz:: /* prüfen */]')).toEqual([
      ['highlight', 'Notiz', 'prüfen'],
    ])
    expect(scan('- Punkt /* in der Liste */')).toEqual([['comment', 'in der Liste']])
    expect(scan('#quote(block: true)[Wort ::im Zitat::]')).toEqual([['highlight', 'im Zitat']])
  })

  it('leaves out what the citations write, and code, math and raw text', () => {
    for (const doc of [
      'Zahl/*#cite-needed*/.',
      '@knuth1984/*#check: Seite prüfen*/',
      '`::roh:: /* roh */`',
      '$ a :: b $',
    ])
      expect(scan(doc), doc).toEqual([])
    // A highlight followed by a mark of the citations has no comment.
    expect(scan('::Zahl::/*#cite-needed*/')).toEqual([['highlight', 'Zahl']])
  })

  it('cuts a very long text', () => {
    const long = 'Wort '.repeat(80).trim()
    const [first] = scanAnnotations(parseTypst(`/* ${long} */`), `/* ${long} */`)
    expect(first!.text.length).toBeLessThanOrEqual(ANNOTATION_TEXT_MAX)
    expect(first!.text.endsWith('…')).toBe(true)
  })
})
