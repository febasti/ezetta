import { describe, expect, it } from 'vitest'
import { runsOf } from './format'

describe('runsOf', () => {
  it('reads the marks of the output as runs, the looks inside one another', () => {
    expect(runsOf('a ib bc d')).toEqual([
      { t: 'a ' },
      { t: 'b ', i: true },
      { t: 'c', i: true, b: true },
      { t: ' d' },
    ])
    expect(runsOf('ia Ib')).toEqual([{ t: 'a ', i: true }, { t: 'b' }])
    expect(runsOf('o10.1/x')).toEqual([{ t: '10.1/x', url: 'https://doi.org/10.1/x' }])
  })
})
