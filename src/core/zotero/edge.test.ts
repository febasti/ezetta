import { expect, it } from 'vitest'
import { libraryMark } from '../testing/fakeMarks'
import { colorOf, endsOf, flagsOf, nextOf, ticksOf } from './edge'

const at = (key: string, page: number, more = {}) => libraryMark(key, 'Worte', page, more)
const edge = (marks: ReturnType<typeof at>[], used: string[] = []) =>
  flagsOf(marks, { pages: 100, places: 10, used: new Set(used) })

it('puts a flag where a mark is, and one for all that come to stand there', () => {
  const flags = edge([at('A', 1), at('B', 52), at('C', 55), at('D', 100)])
  expect(flags.map((flag) => [flag.place, flag.marks.map((mark) => mark.key)])).toEqual([
    [0, ['A']],
    [5, ['B', 'C']],
    [9, ['D']],
  ])
  expect(edge([at('A', 1, { at: null })])).toEqual([])
  // A mark behind the last page there should be is on the last place.
  expect(edge([at('A', 400)]).map((flag) => flag.place)).toEqual([9])
})

it('has the colour most of what is still open has', () => {
  const marks = [
    at('A', 51, { color: '#111111' }),
    at('B', 52, { color: '#222222' }),
    at('C', 53, { color: '#222222' }),
  ]
  expect(colorOf(edge(marks)[0]!)).toBe('#222222')
  expect(colorOf(edge(marks, ['B', 'C'])[0]!)).toBe('#111111')
  expect(colorOf(edge(marks, ['A', 'B', 'C'])[0]!)).toBe('#222222')
})

it('leads from one mark of a flag to the next, the open ones first', () => {
  const [flag] = edge([at('A', 51), at('B', 52), at('C', 53)], ['A'])
  expect(nextOf(flag!, null)).toBe('B')
  expect(nextOf(flag!, 'B')).toBe('C')
  expect(nextOf(flag!, 'C')).toBe('A')
  expect(nextOf(flag!, 'A')).toBe('B')
})

it('knows what is printed at the ends from the marks whose page is sure', () => {
  const marks = [at('A', 187, { at: 2 }), at('B', 195, { at: 10 })]
  expect(endsOf(marks, 22)).toEqual({ first: 185, last: 206 })
  // Sixteen pages before the first that is counted.
  expect(endsOf([at('A', 4, { at: 19 })], 200)).toEqual({ first: 1, last: 184 })
  expect(endsOf([libraryMark('A', 'Worte', null)], 22)).toBeNull()
})

it('puts a tick under each page that is cited, by the pages that are sure', () => {
  // Printed 185 is the PDF's first page (at 0): the book begins on 185 and ends on 284.
  const marks = [at('A', 186, { at: 1 }), at('B', 200, { at: 15 })]
  const ticks = (cited: [number, number][]) => ticksOf(marks, { pages: 100, places: 10, cited })
  expect(ticks([[190, 190]])).toEqual([{ place: 0, page: 190 }])
  expect(ticks([[230, 231]])).toEqual([
    { place: 4, page: 230 },
    { place: 4, page: 231 },
  ])
  // Outside the file, or a range that is most of the book: none.
  expect(
    ticks([
      [12, 12],
      [400, 400],
      [185, 284],
    ]),
  ).toEqual([])
  expect(
    ticksOf([at('C', 3, { page: { state: 'unknown', count: 3 } })], {
      pages: 10,
      places: 10,
      cited: [[3, 3]],
    }),
  ).toEqual([])
})
