import { describe, expect, it } from 'vitest'
import { decodeLine, encodeLine } from './lines'

describe('the lines between the host and the window', () => {
  it('brings every text back as it was', () => {
    const fields = ['open', '12', 'Über\tgröße', 'a\nb\r\n', 'C:\\temp\\new', '', '\\t']
    const line = encodeLine(fields)
    expect(line.slice(0, -1)).not.toMatch(/[\n\r]/)
    expect(decodeLine(line.slice(0, -1))).toEqual(fields)
  })
})
