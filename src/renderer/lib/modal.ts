/**
 * The dialogs that stand over the window (the kit's `Dialog` and `Alert`). While one is open the
 * window behind it is not to be worked in: its commands wait, by key and from the menu bar. A new
 * sheet made behind a dialog, or another project opened under the export dialog, is what the
 * writer did not see happen.
 */

const MODAL = '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]'

/** True while a dialog is open over the window. */
export const modalOpen = (): boolean => document.querySelector(MODAL) !== null

/** True if `dialog` is the one on top: of two that are open, the one opened last. */
export const isTopModal = (dialog: Element): boolean =>
  [...document.querySelectorAll(MODAL)].at(-1) === dialog
