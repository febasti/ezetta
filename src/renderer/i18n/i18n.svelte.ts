import { persist, stored } from '../lib/settings'
import { detectLocale, translate } from './translate'
import type { Locale, MessageKey } from './translate'

/** The language the writer chose is one of the app's settings (`lib/settings.ts`). */
const KEY = 'locale'

function initialLocale(): Locale {
  const kept = stored(KEY)
  if (kept === 'de' || kept === 'en') return kept
  return detectLocale(navigator.languages)
}

const initial = initialLocale()
let locale = $state<Locale>(initial)

export const i18n = {
  get locale(): Locale {
    return locale
  },
  set locale(next: Locale) {
    locale = next
    document.documentElement.lang = next
    persist(KEY, next)
  },
  t(key: MessageKey, params?: Record<string, string | number>): string {
    return translate(locale, key, params)
  },
}

document.documentElement.lang = initial
