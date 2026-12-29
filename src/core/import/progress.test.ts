import { describe, expect, it } from 'vitest'
import { shareOf } from '../export/pandoc/progress'
import { expectedImport } from './progress'

describe('how far an import is', () => {
  it('reads first, then the formulas, and gives none no room', () => {
    const ms = expectedImport({ format: 'latex', size: 700_000, formulas: 40 })
    expect(shareOf(ms, 'read', 1)).toBe(shareOf(ms, 'formulas', 0))
    expect(shareOf(ms, 'read', 0)).toBeLessThan(shareOf(ms, 'read', 1))
    const none = expectedImport({ format: 'latex', size: 700_000, formulas: 0 })
    expect(shareOf(none, 'read', 1)).toBe(shareOf(none, 'formulas', 1))
  })

  it('does not take the pictures of a Word file for text', () => {
    const read = (size: number) => expectedImport({ format: 'docx', size, formulas: 0 }).read
    expect(read(200_000)).toBeGreaterThan(read(100_000))
    expect(read(100_000_000)).toBe(read(1_000_000))
  })
})
