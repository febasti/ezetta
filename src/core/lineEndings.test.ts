import { describe, expect, it } from 'vitest'
import { shownOffset, shownText } from './lineEndings'

describe('shownOffset', () => {
  const file = 'Eins.\r\n\r\nZwei.\r\nDrei.'
  const shown = file.replace(/\r\n/g, '\n')

  it('is the same place in the text with one character for each line ending', () => {
    for (const word of ['Eins', 'Zwei', 'Drei'])
      expect(shownOffset(file, file.indexOf(word))).toBe(shown.indexOf(word))
    expect(shownOffset(file, file.length)).toBe(shown.length)
  })

  it('takes a place inside a line ending for the line ending', () => {
    const at = file.indexOf('\r\n')
    expect(shownOffset(file, at)).toBe(shown.indexOf('\n'))
    expect(shownOffset(file, at + 1)).toBe(shown.indexOf('\n'))
    expect(shownOffset(file, at + 2)).toBe(shown.indexOf('\n') + 1)
  })

  it('leaves a text with other line endings as it is', () => {
    expect(shownOffset('Eins.\n\nZwei.', 7)).toBe(7)
    // A carriage return alone is one character in the file and in the editor.
    expect(shownOffset('Eins.\rZwei.', 6)).toBe(6)
    expect(shownOffset('', 0)).toBe(0)
  })
})

describe('shownText', () => {
  it('has one character for every line ending, and agrees with the positions', () => {
    const file = 'Eins.\r\n\r\nZwei.\r\nDrei.\n'
    expect(shownText(file)).toBe('Eins.\n\nZwei.\nDrei.\n')
    expect(shownText(file).indexOf('Drei')).toBe(shownOffset(file, file.indexOf('Drei')))
  })
})
