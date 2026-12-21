import { expect, it } from 'vitest'
import { linesOf } from './lines'
import type { TextPiece } from './lines'

const piece = (text: string, x: number, y: number, width = text.length * 5): TextPiece => ({
  text,
  x,
  y,
  width,
  height: 10,
})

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
