import { i18n } from '../i18n/i18n.svelte'
import { keyNames } from '@shared/system'
import { isMac, keysLabel, shortcutLabel } from './shortcut'
import type { Shortcut } from './shortcut'

/**
 * Shortcuts as the app shows them to the writer: in the Mac's signs, and elsewhere with the names
 * the keys have in the app's language ("Strg+Umschalt+E" in German, "Ctrl+Shift+E" in English).
 */

const german = (): boolean => i18n.locale === 'de'

/** A shortcut with Cmd or Ctrl. */
export const shortcutText = (shortcut: Shortcut): string =>
  shortcutLabel(shortcut, isMac(), german())

/** Keys without Cmd or Ctrl (Shift+Enter). */
export const keysText = (keys: Shortcut): string => keysLabel(keys, isMac(), german())

/** The key every shortcut has: Cmd, as its sign, or Ctrl by its name. */
export const modText = (): string => (isMac() ? '⌘' : keyNames(german()).ctrl)
