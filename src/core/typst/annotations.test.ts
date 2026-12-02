import { describe, expect, it } from 'vitest'
import { ANNOTATION_TEXT_MAX, scanAnnotations } from './annotations'
import { parseTypst } from './parser'

const scan = (doc: string) =>
  scanAnnotations(parseTypst(doc), doc).map(({ kind, text }) => [kind, text])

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

  it('lists a comment right behind a highlight by itself', () => {
    const both = [
      ['highlight', 'These'],
      ['comment', 'belegen'],
    ]
    expect(scan('Die ::These:: /* belegen */ steht.')).toEqual(both)
    expect(scan('Die ::These::/* belegen */ steht.')).toEqual(both)
    expect(scan('Die ::These::\n/* belegen */')).toEqual(both)
  })

  it('shows the words of a highlight without their markup', () => {
    expect(scan('::Ein _betontes_ und *wichtiges* Wort::')).toEqual([
      ['highlight', 'Ein betontes und wichtiges Wort'],
    ])
    expect(scan('::über\nzwei Zeilen::')).toEqual([['highlight', 'über zwei Zeilen']])
  })

  it('finds them in a footnote, a list and a block quote', () => {
    expect(scan('Text#footnote[Eine ::Notiz:: /* prüfen */]')).toEqual([
      ['highlight', 'Notiz'],
      ['comment', 'prüfen'],
    ])
    expect(scan('- Punkt /* in der Liste */')).toEqual([['comment', 'in der Liste']])
    expect(scan('#quote(block: true)[Wort ::im Zitat::]')).toEqual([['highlight', 'im Zitat']])
  })

  it('leaves out what the app writes itself, and code, math and raw text', () => {
    for (const doc of [
      'Zahl/*#cite-needed*/.',
      '#image("a.png") /* #layout: own-page */',
      '@knuth1984/*#check: Seite prüfen*/',
      '`::roh:: /* roh */`',
      '$ a :: b $',
    ])
      expect(scan(doc), doc).toEqual([])
    // A mark of the citations behind a highlight is no comment either.
    expect(scan('::Zahl::/*#cite-needed*/')).toEqual([['highlight', 'Zahl']])
  })

  it('cuts a very long text', () => {
    const long = 'Wort '.repeat(80).trim()
    const [first] = scanAnnotations(parseTypst(`/* ${long} */`), `/* ${long} */`)
    expect(first!.text.length).toBeLessThanOrEqual(ANNOTATION_TEXT_MAX)
    expect(first!.text.endsWith('…')).toBe(true)
  })
})
