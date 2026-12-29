/** `src/shared/system.ts` for Haiku. */
import type { KeyNames } from '../shared/system'

/** The images of the open project come from the app's own local server, like the page. */
export const ASSET_ORIGIN = '/project-asset'

export const ON_HAIKU: boolean = true

/**
 * Haiku's command key is Alt, and its Ctrl key does what Alt does elsewhere. The page is told of
 * the command key as Ctrl (`native/MainWindow.cpp`), so only the names are the other way round.
 */
export const keyNames = (german: boolean): KeyNames =>
  german
    ? { ctrl: 'Alt', alt: 'Strg', shift: 'Umschalt' }
    : { ctrl: 'Alt', alt: 'Ctrl', shift: 'Shift' }
