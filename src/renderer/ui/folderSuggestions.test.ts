import { describe, expect, it } from 'vitest'
import { suggestSymbols } from './folderSuggestions'

const ICONS = [
  ...['book', 'bulb', 'flask', 'users', 'chart-bar', 'flag', 'star', 'folder', 'microphone'],
  ...['microscope', 'files'],
  ...[1, 2, 3].flatMap((n) => [`square-number-${n}`, `circle-number-${n}`]),
  ...['a', 'i', 'm'].map((letter) => `square-letter-${letter}`),
]
const suggest = (name: string, more: Partial<Parameters<typeof suggestSymbols>[0]> = {}) =>
  suggestSymbols({
    name,
    position: 2,
    current: 'folder',
    icons: ICONS,
    labelOf: (icon) => (icon === 'flask' ? 'Experiment' : icon),
    count: 6,
    ...more,
  })

describe('suggestSymbols', () => {
  it('offers the folder, the number, what fits the name, and the first letter', () => {
    expect(suggest('Interviews')).toEqual([
      'folder',
      'square-number-2',
      'users',
      'microphone',
      'square-letter-i',
      'circle-number-2',
    ])
    expect(suggest('Methoden')).toContain('flask')
    // By what the symbol is called, too.
    expect(suggest('Experimente')).toContain('flask')
  })

  it('has no number where the place says nothing, or is beyond nine', () => {
    for (const position of [null, 0, 10])
      expect(suggest('Alle Blätter', { position }).join()).not.toContain('number')
    expect(suggest('Alle Blätter', { position: null })).toContain('files')
  })

  it('always fills the row, and always has the symbol that is chosen', () => {
    expect(suggest('')).toHaveLength(6)
    expect(suggest('Ökologie')).toHaveLength(6)
    expect(suggest('Interviews', { current: 'star' }).at(-1)).toBe('star')
    expect(suggest('Interviews', { current: 'users' })).toEqual(suggest('Interviews'))
    // One this version does not know is shown as the plain folder.
    expect(suggest('Interviews', { current: 'later' })).toEqual(suggest('Interviews'))
  })
})
