import { describe, expect, it } from 'vitest'
import { headingAt, openWith, pageAt, scaleOf, spreadsOf, stepPlace, stepZoom } from './previewZoom'

const A4 = { width: 595.28, height: 841.89 }

describe('scaleOf', () => {
  it('takes a factor as it is, within the limits', () => {
    expect(scaleOf(1.5, [A4], { width: 100, height: 100 })).toBe(1.5)
    expect(scaleOf(9, [A4], { width: 100, height: 100 })).toBe(4)
  })

  it('fits the widest page across the room', () => {
    // A4 at its real size is 793.7 pixels wide.
    expect(scaleOf('width', [A4], { width: 793.7, height: 300 })).toBeCloseTo(1, 3)
    const landscape = { width: A4.height, height: A4.width }
    expect(scaleOf('width', [A4, landscape], { width: 561.3, height: 300 })).toBeCloseTo(0.5, 2)
  })

  it('fits the whole page when the room is lower than it is wide', () => {
    expect(scaleOf('page', [A4], { width: 2000, height: 561.3 })).toBeCloseTo(0.5, 2)
    expect(scaleOf('page', [A4], { width: 396.9, height: 5000 })).toBeCloseTo(0.5, 2)
  })

  it('is the real size before there are pages or room', () => {
    expect(scaleOf('width', [], { width: 500, height: 500 })).toBe(1)
    expect(scaleOf('page', [A4], { width: 0, height: 0 })).toBe(1)
  })
})

describe('stepZoom', () => {
  it('goes to the next step, from a step or from between two', () => {
    expect(stepZoom(1, 1)).toBe(1.25)
    expect(stepZoom(1, -1)).toBe(0.75)
    expect(stepZoom(1.1, 1)).toBe(1.25)
    expect(stepZoom(1.1, -1)).toBe(1)
  })

  it('stops at the ends', () => {
    expect(stepZoom(4, 1)).toBe(4)
    expect(stepZoom(0.25, -1)).toBe(0.25)
  })
})

describe('pageAt', () => {
  const tops = [10, 1000, 2000]
  it('is the page that starts at or above the point', () => {
    expect(pageAt(tops, 0)).toBe(0)
    expect(pageAt(tops, 999)).toBe(0)
    expect(pageAt(tops, 1000)).toBe(1)
    expect(pageAt(tops, 5000)).toBe(2)
    expect(pageAt([], 5)).toBe(0)
  })
})

describe('headingAt', () => {
  const entries = [
    { page: 2, y: 100 },
    { page: 2, y: 400 },
    { page: 5, y: 50 },
  ]
  it('is the last heading at or above the point', () => {
    expect(headingAt(entries, 1, 500)).toBe(-1)
    expect(headingAt(entries, 2, 99)).toBe(-1)
    expect(headingAt(entries, 2, 100)).toBe(0)
    expect(headingAt(entries, 3, 0)).toBe(1)
    expect(headingAt(entries, 9, 0)).toBe(2)
  })
})

describe('stepPlace', () => {
  const places = [
    { page: 2, y: 100 },
    { page: 2, y: 400 },
    { page: 5, y: 50 },
  ]
  const top = { page: 1, y: 0 }

  it('goes on from the place shown last, and round again past the ends', () => {
    expect(stepPlace(places, 0, 1, top)).toBe(1)
    expect(stepPlace(places, 2, 1, top)).toBe(0)
    expect(stepPlace(places, 1, -1, top)).toBe(0)
    expect(stepPlace(places, 0, -1, top)).toBe(2)
  })

  it('starts from where the pages are', () => {
    expect(stepPlace(places, null, 1, top)).toBe(0)
    expect(stepPlace(places, null, 1, { page: 2, y: 100 })).toBe(0)
    expect(stepPlace(places, null, 1, { page: 2, y: 101 })).toBe(1)
    expect(stepPlace(places, null, 1, { page: 3, y: 0 })).toBe(2)
    expect(stepPlace(places, null, -1, { page: 3, y: 0 })).toBe(1)
    expect(stepPlace(places, null, -1, { page: 2, y: 100 })).toBe(2)
    // Past the last place the next is the first again; the end of the last page is below all.
    expect(stepPlace(places, null, 1, { page: 5, y: Number.POSITIVE_INFINITY })).toBe(0)
    expect(stepPlace(places, null, -1, { page: 5, y: Number.POSITIVE_INFINITY })).toBe(2)
  })

  it('starts anew from a place the list no longer has, and has none in an empty list', () => {
    expect(stepPlace(places, 7, 1, { page: 3, y: 0 })).toBe(2)
    expect(stepPlace([], null, 1, top)).toBe(-1)
    expect(stepPlace([], 0, -1, top)).toBe(-1)
  })
})

describe('spreadsOf', () => {
  it('lays the first page alone on the right, and then always two', () => {
    expect(spreadsOf(5)).toEqual([
      [null, 0],
      [1, 2],
      [3, 4],
    ])
  })

  it('leaves the right side of the last empty when the pages run out', () => {
    expect(spreadsOf(4)).toEqual([
      [null, 0],
      [1, 2],
      [3, null],
    ])
    expect(spreadsOf(0)).toEqual([])
  })

  it('knows which pages lie open together', () => {
    expect(openWith(0, 4)).toEqual([0])
    expect(openWith(1, 4)).toEqual([1, 2])
    expect(openWith(2, 4)).toEqual([1, 2])
    expect(openWith(3, 4)).toEqual([3])
  })
})
