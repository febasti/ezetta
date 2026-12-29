import { describe, expect, it } from 'vitest'
import { expected, partAfter, shareOf, STEPS } from './progress'

const work = { format: 'epub', characters: 600_000, formulas: 0, drawn: 0, pictures: 0 } as const

describe('how far an export is', () => {
  it('goes through the steps without a step back, and is done only at the end', () => {
    const ms = expected({ ...work, formulas: 40, drawn: 3, pictures: 5e6 })
    const shares = STEPS.flatMap((step) => [0, 0.5, 1].map((part) => shareOf(ms, step, part)))
    expect(shares).toEqual([...shares].sort((a, b) => a - b))
    expect(shares[0]).toBeGreaterThan(0)
    expect(shares.at(-1)).toBeLessThan(1)
  })

  it('gives a step that has nothing to do no room', () => {
    const ms = expected(work)
    expect(shareOf(ms, 'formulas', 1)).toBe(shareOf(ms, 'file', 0))
    // More text and larger pictures take longer.
    expect(expected({ ...work, characters: 1_200_000 }).file).toBeGreaterThan(ms.file)
    expect(expected({ ...work, pictures: 1e8 }).file).toBeGreaterThan(ms.file)
  })

  it('moves on for as long as it takes, and never says it is done', () => {
    const parts = [0, 500, 900, 1000, 2000, 5000, 20_000].map((at) => partAfter(at, 1000))
    expect(parts[1]).toBe(0.5)
    expect(parts[3]).toBe(0.75)
    expect(parts).toEqual([...new Set(parts)].sort((a, b) => a - b))
    expect(parts.at(-1)).toBeLessThan(1)
    expect(partAfter(10, 0)).toBeLessThanOrEqual(1)
  })
})
