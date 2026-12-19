import { describe, expect, it } from 'vitest'
import { panelLines } from './panelLines'

describe('panelLines', () => {
  it('puts the weight and the switches of the type in one row, where the first of them stands', () => {
    expect(panelLines(['font', 'size', 'weight', 'italic', 'color'])).toEqual([
      ['font'],
      ['size'],
      ['weight', 'italic'],
      ['color'],
    ])
    expect(panelLines(['italic', 'underline'])).toEqual([['italic', 'underline']])
  })

  it('keeps every value in a row of its own otherwise', () => {
    expect(panelLines(['above', 'below'])).toEqual([['above'], ['below']])
    expect(panelLines(['italic'])).toEqual([['italic']])
  })
})
