import { describe, expect, it } from 'vitest'
import { changedPlaces, compareParagraphs, foldUnchanged } from './paragraphs'

const lines = (parts: ReturnType<typeof compareParagraphs>) =>
  parts.map((p) => p.pieces.map((x) => `${x.kind[0]}:${x.text}`).join('|'))

describe('compareParagraphs', () => {
  it('shows a changed word in its paragraph', () => {
    expect(
      lines(
        compareParagraphs(
          'Eins.\n\nDer alte Satz steht hier noch.\n\nDrei.',
          'Eins.\n\nDer neue Satz steht hier noch.\n\nDrei.',
        ),
      ),
    ).toEqual(['s:Eins.', 's:Der |l:alte |b:neue |s:Satz steht hier noch.', 's:Drei.'])
  })

  it('shows a paragraph written anew whole, the one of now first', () => {
    expect(
      lines(
        compareParagraphs(
          'Eins.\n\nIm Kaffeehaus las man Zeitungen.',
          'Eins.\n\nDer Ort, an dem man Menschen traf, war ein anderer.',
        ),
      ),
    ).toEqual([
      's:Eins.',
      'l:Im Kaffeehaus las man Zeitungen.',
      'b:Der Ort, an dem man Menschen traf, war ein anderer.',
    ])
  })

  it('finds a paragraph again behind ones that were put in or taken out', () => {
    const text = (...parts: string[]) => parts.join('\n\n')
    expect(
      lines(
        compareParagraphs(
          text('a b c', 'neu', 'd e f', 'g h i'),
          text('a b c', 'd e f', 'weg', 'g h i'),
        ),
      ),
    ).toEqual(['s:a b c', 'l:neu', 's:d e f', 'b:weg', 's:g h i'])
  })

  it('compares a sheet that is gone, an empty one, and two equal texts', () => {
    expect(lines(compareParagraphs('', 'Eins.\n\nZwei.'))).toEqual(['b:Eins.', 'b:Zwei.'])
    expect(lines(compareParagraphs('Eins.', ''))).toEqual(['l:Eins.'])
    expect(compareParagraphs('Eins.\n\nZwei.', 'Eins.\n\nZwei.').every((p) => !p.changed)).toBe(
      true,
    )
    expect(compareParagraphs('', '')).toEqual([])
  })

  it('takes the lines of a file that is no text, also an empty one', () => {
    expect(lines(compareParagraphs('a = 1\n\nb = 2\n', 'a = 1\n\nb = 3\n', 'line'))).toEqual([
      's:a = 1',
      's:',
      'l:b = 2',
      'b:b = 3',
    ])
    expect(compareParagraphs('a\n', 'a\n\n', 'line')[1]).toEqual({ pieces: [], changed: true })
  })

  it('matches only equal paragraphs in very long texts', () => {
    const many = (mark: string) => Array.from({ length: 600 }, (_, n) => `${mark} Satz ${n}`)
    const now = [...many('x'), 'Ende.']
    const then = [...many('y'), 'Ende.']
    const out = compareParagraphs(now.join('\n\n'), then.join('\n\n'))
    expect(out).toHaveLength(1201)
    expect(out.at(-1)!.changed).toBe(false)
  })
})

describe('foldUnchanged', () => {
  const of = (marks: string) =>
    [...marks].map((m) => ({ pieces: [{ kind: 'same' as const, text: m }], changed: m === 'x' }))

  it('keeps the first paragraph and one at each side of a change', () => {
    expect(foldUnchanged(of('.....x....'))).toEqual([
      { from: 0, to: 1, folded: false },
      { from: 1, to: 4, folded: true },
      { from: 4, to: 7, folded: false },
      { from: 7, to: 10, folded: true },
    ])
  })

  it('does not fold a single paragraph, and folds nothing that is all changed', () => {
    expect(foldUnchanged(of('.x...x.'))).toEqual([{ from: 0, to: 7, folded: false }])
    expect(foldUnchanged(of('xx'))).toEqual([{ from: 0, to: 2, folded: false }])
    expect(foldUnchanged([])).toEqual([])
  })

  it('counts changes one after the other as one place', () => {
    expect(changedPlaces(of('.xx..x.'))).toEqual([1, 5])
  })
})
