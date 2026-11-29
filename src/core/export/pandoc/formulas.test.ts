import { describe, expect, it } from 'vitest'
import { failedFormula, formulaPage, formulasSource, imagePage, readFormulas } from './formulas'

const FORMULAS = [
  { source: 'x^2', display: false },
  { source: 'a =\n  b', display: true },
  { source: 'foo.bar(x)', display: true },
]

describe('formulasSource', () => {
  it('writes every formula as a paragraph of one line, under its tag', () => {
    expect(formulasSource(FORMULAS)).toBe('F0 $x^2$\n\nF1 $ a = b $\n\nF2 $ foo.bar(x) $')
  })

  it('leaves a formula out and keeps the lines of the others', () => {
    expect(formulasSource(FORMULAS, new Set([1])).split('\n')).toEqual([
      'F0 $x^2$',
      '',
      'F1',
      '',
      'F2 $ foo.bar(x) $',
    ])
  })
})

describe('failedFormula', () => {
  it('tells the formula from the line Pandoc stopped at', () => {
    const message = '"formulas.typ" (line 5, column 6):\nIdentifier "foo" not found'
    expect(failedFormula(message, 3)).toBe(2)
    expect(failedFormula('"formulas.typ" (line 1, column 4):', 3)).toBe(0)
  })

  it('is null for a message without a line, or a line that is no formula', () => {
    expect(failedFormula('pandoc: out of memory', 3)).toBeNull()
    expect(failedFormula('(line 99, column 1)', 3)).toBeNull()
  })
})

describe('readFormulas', () => {
  const math = (kind: string, tex: string) => ({ t: 'Math', c: [{ t: kind }, tex] })
  const json = JSON.stringify({
    'pandoc-api-version': [1, 23, 1],
    meta: {},
    blocks: [
      { t: 'Para', c: [{ t: 'Str', c: 'F0' }, { t: 'Space' }, math('InlineMath', 'x^{2}')] },
      { t: 'Para', c: [{ t: 'Str', c: 'F1' }] },
      { t: 'Para', c: [{ t: 'Str', c: 'F2' }, { t: 'Space' }, math('DisplayMath', 'a = b')] },
      { t: 'Para', c: [{ t: 'Str', c: 'F9' }, { t: 'Space' }, math('DisplayMath', 'z')] },
    ],
  })

  it('reads the TeX of each formula by its tag', () => {
    expect(readFormulas(json, 3)).toEqual(['x^{2}', null, 'a = b'])
  })

  it('has nothing for what is not Pandoc’s JSON', () => {
    expect(readFormulas('not json', 2)).toEqual([null, null])
    expect(readFormulas('{"blocks": 3}', 1)).toEqual([null])
  })
})

describe('the pages for pictures', () => {
  it('sets one formula on a page as large as it', () => {
    expect(formulaPage('x^2', false)).toContain('\n$x^2$\n')
    expect(formulaPage('x^2', true)).toContain('\n$ x^2 $\n')
    expect(formulaPage('x', true)).toContain('width: auto')
  })

  it('names the image as a string, whatever its name holds', () => {
    expect(imagePage('image-3.svg')).toContain('#image("image-3.svg")')
    expect(imagePage('a"b.svg')).toContain('#image("a\\"b.svg")')
  })
})
