import { describe, expect, it } from 'vitest'
import { messages } from '../i18n/translate'
import { IO_REASONS, ioReason } from './ioReason'

describe('ioReason', () => {
  it('reads the reason out of the message of the system', () => {
    expect(ioReason('Error: ENOSPC: no space left on device, write')).toBe('ENOSPC')
    expect(ioReason("Error: EACCES: permission denied, open '/a/b.typ'")).toBe('EACCES')
    expect(ioReason("Error: EBUSY: resource busy or locked, rename 'a' -> 'b'")).toBe('EBUSY')
  })

  it('has none for a reason without a sentence, and for a message that names none', () => {
    expect(ioReason('Error: EMFILE: too many open files')).toBeNull()
    expect(ioReason('Error: Path leaves the project: a/b')).toBeNull()
    expect(ioReason('')).toBeNull()
  })

  it('has a sentence for each reason in both languages', () => {
    for (const reason of IO_REASONS)
      for (const locale of ['de', 'en'] as const)
        expect(messages[locale][`error.io.${reason}`], `${locale} ${reason}`).toBeTruthy()
  })
})
