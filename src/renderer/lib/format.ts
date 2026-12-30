/** Number formatting follows the UI language: 2.140 in German, 2,140 in English. */
export const formatNumber = (value: number, locale: string): string =>
  new Intl.NumberFormat(locale).format(value)

/** The size of a file: "415 MB", "2,7 GB". */
export function formatBytes(bytes: number, locale: string): string {
  const big = bytes >= 999_500_000
  const value = bytes / (big ? 1e9 : 1e6)
  const digits = big && value < 100 ? 1 : 0
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${big ? 'GB' : 'MB'}`
}

/** "vor 5 Minuten", "vor 2 Stunden", "gestern": how long ago a time was, or null for the last minute. */
export function relativeTime(time: number, now: number, locale: string): string | null {
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes < 1) return null
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (minutes < 60) return rtf.format(-minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return rtf.format(-hours, 'hour')
  return rtf.format(-Math.floor(hours / 24), 'day')
}

/**
 * The day a time was, as one says it: "heute", "gestern", "vor 3 Tagen" within a week, then the
 * date, with its year once that is another one. Days are the calendar's, not 24 hours.
 */
export function dayAgo(time: number, now: number, locale: string): string {
  const [then, today] = [new Date(time), new Date(now)]
  const midnight = (date: Date): number =>
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  const days = Math.round((midnight(today) - midnight(then)) / 86_400_000)
  if (days < 7)
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
      -Math.max(0, days),
      'day',
    )
  return new Intl.DateTimeFormat(
    locale,
    then.getFullYear() === today.getFullYear()
      ? { day: 'numeric', month: 'long' }
      : { day: 'numeric', month: 'short', year: 'numeric' },
  ).format(then)
}
