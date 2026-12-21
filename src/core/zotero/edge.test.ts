import { expect, it } from 'vitest'
import { libraryMark } from '../testing/fakeMarks'
import { endsOf, flagsOf, nextOf, stripesOf } from './edge'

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

it('is striped in the colours of what is still open', () => {
  const marks = [
    at('A', 51, { color: '#111111' }),
    at('B', 52, { color: '#222222' }),
    at('C', 53, { color: '#222222' }),
  ]
  expect(stripesOf(edge(marks)[0]!)).toEqual(['#111111', '#222222'])
  expect(stripesOf(edge(marks, ['A'])[0]!)).toEqual(['#222222'])
  expect(stripesOf(edge(marks, ['A', 'B', 'C'])[0]!)).toEqual(['#111111', '#222222'])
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
