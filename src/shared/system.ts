/**
 * What the page has to know of the system it runs on and cannot ask it. A build without Electron
 * puts a file of its own in the place of this one: `src/haiku/system.ts`, by `vite.haiku.config.ts`.
 */

/** Where the images of the open project are served: Electron has a protocol of the app's own. */
export const ASSET_ORIGIN = 'project-asset://project'

/** Whether the app has a window of Haiku's around it, with a menu bar of its own above the page. */
export const ON_HAIKU: boolean = false

export interface KeyNames {
  ctrl: string
  alt: string
  shift: string
}

/**
 * The modifier keys by the names a keyboard has for them outside a Mac (which has signs): a German
 * keyboard says Strg where an English one says Ctrl, and its Shift key is the Umschalttaste.
 */
export const keyNames = (german: boolean): KeyNames =>
  german
    ? { ctrl: 'Strg', alt: 'Alt', shift: 'Umschalt' }
    : { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' }
