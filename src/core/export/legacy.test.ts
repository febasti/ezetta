import { describe, expect, it } from 'vitest'
import { currentTemplateId } from './legacy'

describe('a template that got another id', () => {
  it('is found under the id it has now', () => {
    expect(currentTemplateId('randnotizen')).toBe('tufte')
    expect(currentTemplateId('abschlussarbeit')).toBe('monographie')
  })

  it('leaves every other id as it is, also one that is the name of something every table has', () => {
    expect(currentTemplateId('tufte')).toBe('tufte')
    expect(currentTemplateId('custom-k4x9tm')).toBe('custom-k4x9tm')
    expect(currentTemplateId('constructor')).toBe('constructor')
  })
})
