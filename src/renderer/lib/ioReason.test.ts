import { describe, expect, it } from 'vitest'
import { messages } from '../i18n/translate'
import { IO_REASONS, ioCode, ioReason } from './ioReason'

describe('ioReason', () => {
  it('reads the reason out of what the main process says, and the message of the system', () => {
    expect(ioReason('ENOSPC (write)')).toBe('ENOSPC')
    expect(ioReason('EEXIST (mkdir)')).toBe('EEXIST')
    expect(ioReason('EMFILE')).toBe('EMFILE')
    expect(ioReason('Error: ENOSPC: no space left on device, write')).toBe('ENOSPC')
    expect(ioReason("Error: EACCES: permission denied, open '/a/b.typ'")).toBe('EACCES')
    expect(ioReason("Error: EBUSY: resource busy or locked, rename 'a' -> 'b'")).toBe('EBUSY')
  })

  it('has none for a reason without a sentence, and for a message that names none', () => {
    expect(ioReason('ECONNRESET (read)')).toBeNull()
    expect(ioCode('ECONNRESET (read)')).toBe('ECONNRESET')
    expect(ioReason('Error: Path leaves the project: a/b')).toBeNull()
    expect(ioReason('unknown')).toBeNull()
    expect(ioCode('unknown')).toBeNull()
    expect(ioReason('')).toBeNull()
  })

  it('has a sentence for each reason in both languages', () => {
    for (const reason of IO_REASONS)
      for (const locale of ['de', 'en'] as const)
        expect(messages[locale][`error.io.${reason}`], `${locale} ${reason}`).toBeTruthy()
  })
})
