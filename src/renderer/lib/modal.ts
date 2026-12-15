/**
 * The dialogs that stand over the window (the kit's `Dialog` and `Alert`). While one is open the
 * window behind it is not to be worked in: its commands wait, by key and from the menu bar, and the
 * keyboard focus stays in the dialog. A new sheet made behind a dialog, or another project opened
 * under the export dialog, is what the writer did not see happen.
 */

const MODAL = '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]'

/** The window behind every dialog: the toolbar, the columns and the status bar (`App.svelte`). */
const WINDOW = '[data-window]'

/** True while a dialog is open over the window. */
export const modalOpen = (): boolean => document.querySelector(MODAL) !== null

/** True if `dialog` is the one on top: of two that are open, the one opened last. */
export const isTopModal = (dialog: Element): boolean =>
  [...document.querySelectorAll(MODAL)].at(-1) === dialog

/** The dialogs that are open, in the order they were opened: the last one is on top. */
const stack: HTMLElement[] = []

/** How many open dialogs keep an element out of reach. It is `inert` while one does. */
const held = new Map<HTMLElement, number>()

/** Where the focus was in the window when the first dialog opened: it goes back there. */
let home: HTMLElement | null = null

/** What had the focus last in the window. A menu that led to a dialog has gone by then. */
let last: HTMLElement | null = null

if (typeof document !== 'undefined')
  document.addEventListener('focusin', (event) => {
    if (event.target instanceof HTMLElement && event.target.closest(WINDOW)) last = event.target
  })

function hold(element: HTMLElement): void {
  held.set(element, (held.get(element) ?? 0) + 1)
  element.inert = true
}

function release(element: HTMLElement): void {
  const count = (held.get(element) ?? 1) - 1
  if (count > 0) held.set(element, count)
  else {
    held.delete(element)
    element.inert = false
  }
}

/** True for an element the focus can go to: in the page, shown, and not behind a dialog. */
const reachable = (element: HTMLElement | null): element is HTMLElement =>
  element !== null &&
  element.isConnected &&
  element.closest('[inert]') === null &&
  element.getClientRects().length > 0

/**
 * Makes an element the dialog on top, for as long as it is there (a Svelte action).
 *
 * - The window behind it, and any dialog under it, is `inert`: Tab goes round in the dialog, a
 *   press does nothing behind it, and a screen reader does not read what is behind it.
 * - When it closes, the focus goes back to where it was before it opened, or, if that is gone, to
 *   where it was in the window before the first dialog opened. A focus that the closing itself put
 *   somewhere is left there.
 */
export function modal(node: HTMLElement): { destroy: () => void } {
  const active = document.activeElement
  // What opened it: not something in the dialog itself, which took the focus as it was built.
  const opener =
    active instanceof HTMLElement && active !== document.body && !node.contains(active)
      ? active
      : null
  if (stack.length === 0 && (home === null || !home.isConnected))
    home = opener?.closest(WINDOW) ? opener : last
  const behind = [...stack, ...document.querySelectorAll<HTMLElement>(WINDOW)]
  for (const element of behind) hold(element)
  stack.push(node)

  return {
    destroy() {
      for (const element of behind) release(element)
      const at = stack.indexOf(node)
      if (at >= 0) stack.splice(at, 1)
      // Not within the event that closed it: its other listeners still see the focus where it was.
      setTimeout(() => {
        const now = document.activeElement
        const lost =
          !(now instanceof HTMLElement) ||
          now === document.body ||
          node.contains(now) ||
          !reachable(now)
        const top = stack.at(-1)
        if (top) {
          // A dialog is still open: the focus stays in it.
          if (lost) (reachable(opener) && top.contains(opener) ? opener : top).focus()
          return
        }
        const back = [opener, home].find(reachable)
        home = null
        if (lost) back?.focus({ preventScroll: true })
      })
    },
  }
}
