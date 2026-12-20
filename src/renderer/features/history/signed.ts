import { i18n } from '../../i18n/i18n.svelte'
import { formatNumber } from '../../lib/format'

/** A number of words with its sign ("+10", "−3"), and nothing for none. */
export const signed = (count: number): string =>
  count === 0 ? '' : `${count > 0 ? '+' : '−'}${formatNumber(Math.abs(count), i18n.locale)}`

/** The size of a file, or of several. */
export const size = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${formatNumber(Math.max(1, Math.round(bytes / 1024)), i18n.locale)} KB`
    : `${formatNumber(Math.round(bytes / (1024 * 1024)), i18n.locale)} MB`

export const clock = (time: number): string =>
  new Intl.DateTimeFormat(i18n.locale, { timeStyle: 'short' }).format(time)

const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString()

/** A day as one says it: "Heute", "Gestern", "Donnerstag, 17. Dezember", with its year once that is another one. */
export function dayName(time: number, weekday = true): string {
  const then = new Date(time)
  const now = new Date()
  if (sameDay(then, now)) return i18n.t('history.today')
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (sameDay(then, yesterday)) return i18n.t('history.yesterday')
  return new Intl.DateTimeFormat(i18n.locale, {
    ...(weekday ? { weekday: 'long' as const } : {}),
    day: 'numeric',
    month: 'long',
    ...(then.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const }),
  }).format(then)
}
