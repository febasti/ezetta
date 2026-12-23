import { describe, expect, it } from 'vitest'
import { placedLines, wordsUnder } from './lines'
import type { TextPiece } from './lines'

const piece = (text: string, x: number, y: number, width = text.length * 5): TextPiece => ({
  text,
  x,
  y,
  width,
  height: 10,
})

const linesOf = (pieces: TextPiece[]): string[] => placedLines(pieces).map((line) => line.text)

it('puts the pieces of a page together to lines, from top to bottom', () => {
  expect(
    linesOf([
      piece('Fuß', 50, 700),
      piece('Kopf', 50, 40),
      piece('zeile', 70, 41),
      piece(' ', 90, 90),
    ]),
  ).toEqual(['Kopfzeile', 'Fuß'])
})

it('reads digits that were set one by one as one number', () => {
  expect(linesOf([piece('8', 105, 700), piece('3', 100, 700), piece('Titel', 200, 700)])).toEqual([
    '38 Titel',
  ])
})

describe('the words under a part of a page', () => {
  /** A piece whose letters are ten wide and ten high. */
  const piece = (text: string, x: number, y: number) => ({
    text,
    x,
    y,
    width: text.length * 10,
    height: 10,
  })
  const page = { x: 0, y: 0, width: 1000, height: 1000 }

  it('are the lines in the order the PDF has them, column by column', () => {
    const pieces = [
      piece('Links steht der erste', 0, 20),
      piece('Satz und endet.', 0, 40),
      piece('Rechts steht', 500, 20),
      piece('der zweite.', 500, 40),
    ]
    expect(wordsUnder(pieces, page)).toBe(
      'Links steht der erste\nSatz und endet.\nRechts steht\nder zweite.',
    )
    expect(wordsUnder(pieces, { x: 490, y: 0, width: 300, height: 100 })).toBe(
      'Rechts steht\nder zweite.',
    )
  })

  it('are whole words, those whose middle lies within', () => {
    const pieces = [
      piece('oben darüber steht noch etwas', 0, 10),
      piece('eins zwei drei vier fünf', 0, 30),
    ]
    // The part begins in "eins", behind its middle, and ends in "vier", behind its middle.
    expect(wordsUnder(pieces, { x: 25, y: 18, width: 155, height: 20 })).toBe('zwei drei vier')
  })

  it('go on in one line where a number is raised or a word is set apart', () => {
    const pieces = [
      piece('Man kommt pünktlich', 0, 30),
      { text: '12', x: 190, y: 26, width: 8, height: 6 },
      piece('an.', 210, 30),
    ]
    expect(wordsUnder(pieces, page)).toBe('Man kommt pünktlich12 an.')
  })

  it('are none in a drawing, and where the PDF has no letters but signs', () => {
    expect(wordsUnder([piece('10', 0, 20), piece('20 km', 50, 20)], page)).toBe('')
    expect(wordsUnder([piece('\ue001\ue002 wort wort wort \ue003', 0, 20)], page)).toBe('')
    expect(wordsUnder([], page)).toBe('')
  })
})
