import { describe, expect, it } from 'vitest'
import { dayAgo } from './format'

const at = (day: string) => new Date(`${day}`).getTime()

describe('dayAgo', () => {
  const now = at('2026-12-18T09:00')
  it('counts the days of the calendar, not 24 hours', () => {
    expect(dayAgo(at('2026-12-18T00:10'), now, 'de')).toBe('heute')
    expect(dayAgo(at('2026-12-17T23:50'), now, 'de')).toBe('gestern')
    expect(dayAgo(at('2026-12-15T20:00'), now, 'de')).toBe('vor 3 Tagen')
    expect(dayAgo(at('2026-12-17T23:50'), now, 'en')).toBe('yesterday')
  })
  it('names the date after a week, with the year of another one', () => {
    expect(dayAgo(at('2026-11-12T12:00'), now, 'de')).toBe('12. November')
    expect(dayAgo(at('2025-10-02T12:00'), now, 'de')).toMatch(/^2\. Okt\.? 2025$/)
  })
  it('takes a time that is still to come (another clock) for today', () => {
    expect(dayAgo(at('2026-12-20T12:00'), now, 'de')).toBe('heute')
  })
})
