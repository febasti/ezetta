import { describe, expect, it } from 'vitest'
import { stepTo } from './roving'

describe('stepTo', () => {
  it('moves up and down a list and stays at its ends', () => {
    expect(stepTo('ArrowDown', 0, 3, 'vertical')).toBe(1)
    expect(stepTo('ArrowDown', 2, 3, 'vertical')).toBe(2)
    expect(stepTo('ArrowUp', 0, 3, 'vertical')).toBe(0)
    // Left and right are a tree's own: they open and close a row.
    expect(stepTo('ArrowRight', 0, 3, 'vertical')).toBeNull()
  })

  it('moves left and right in a toolbar', () => {
    expect(stepTo('ArrowRight', 0, 3, 'horizontal')).toBe(1)
    expect(stepTo('ArrowLeft', 0, 3, 'horizontal')).toBe(0)
    expect(stepTo('ArrowDown', 0, 3, 'horizontal')).toBeNull()
  })

  it('moves by lines in a grid, also when the last line is short', () => {
    expect(stepTo('ArrowDown', 1, 8, 'grid', 3)).toBe(4)
    expect(stepTo('ArrowDown', 5, 8, 'grid', 3)).toBe(5)
    expect(stepTo('ArrowUp', 4, 8, 'grid', 3)).toBe(1)
    expect(stepTo('ArrowRight', 2, 8, 'grid', 3)).toBe(3)
  })

  it('goes to the first and the last item with Home and End, and leaves other keys alone', () => {
    expect(stepTo('Home', 4, 8, 'grid', 3)).toBe(0)
    expect(stepTo('End', 0, 3, 'vertical')).toBe(2)
    expect(stepTo('Enter', 0, 3, 'vertical')).toBeNull()
  })
})
