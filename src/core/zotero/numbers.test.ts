import { describe, expect, it } from 'vitest'
import { numbersOn, widePage } from './numbers'

const PAGE = { width: 400, height: 600 }
/** Lines of a page, one under the other, each with where it begins. */
const page = (...lines: (string | [text: string, x: number])[]) =>
  lines.map((line, i) => {
    const [text, x] = typeof line === 'string' ? [line, 60] : line
    return { text, x, y: 40 + i * 12, width: text.length * 5, height: 10 }
  })
const numbers = (...lines: Parameters<typeof page>) =>
  [...new Set(numbersOn(page(...lines), PAGE).map(([number]) => number))].sort((a, b) => a - b)

describe('the numbers that may be a page’s', () => {
  it('begin or end a line at the head or the foot', () => {
    expect(numbers('186 Georg Simmel', 'Zwei', 'Drei 12')).toEqual([12, 186])
    expect(numbers('– 187 –')).toEqual([187])
    expect(numbers('Kapitel2', '3a', 'Im Jahr 1903 kam')).toEqual([])
    // Spaced digits are one number, at both ends of a line; words of numbers are not.
    expect(numbers('2 8 G E O R G')).toEqual([28])
    expect(numbers('Ein Titel 1 8 7')).toEqual([187])
    expect(numbers('12 Bände 34')).toEqual([12, 34])
    expect(numbers()).toEqual([])
  })

  it('are found above the lines a library sets under a page', () => {
    const text = Array.from({ length: 20 }, () => 'Worte')
    expect(numbers(...text, '48', 'Geladen am 3. Mai,', 'nur für', 'den eigenen Gebrauch')).toEqual(
      [48],
    )
  })

  it('stand at the side at any height, but not in the text', () => {
    const text = Array.from({ length: 9 }, () => 'Worte')
    expect(numbers(...text, ['77', 380], ...text)).toEqual([77])
    expect(numbers(...text, ['77', 200], ...text)).toEqual([])
  })

  it('are the page of a print from the web, not how many there are alone', () => {
    expect(numbers('Ein Titel 16/34')).toContain(16)
    expect(numbers('Page 16 of 34')).toContain(16)
  })

  it('are placed by their outer side', () => {
    expect(numbersOn(page(['9', 20]), PAGE)[0]).toEqual([9, 0.05, 0.067])
    expect(numbersOn(page(['10', 370]), PAGE)[0]).toEqual([10, 0.95, 0.067])
  })
})

it('reads each half of a wide page by itself', () => {
  const frame = { width: 800, height: 600, matrix: [1, 0, 0, -1, 0, 600] as const }
  const foot = [
    { text: '124', x: 370, y: 580, width: 15, height: 10 },
    { text: '125', x: 420, y: 580, width: 15, height: 10 },
  ]
  expect(widePage(foot, frame)?.halves).toEqual([[[124, 0.963, 0.967]], [[125, 0.05, 0.967]]])
  expect(widePage(foot, { ...frame, width: 600 })).toBeNull()
})
