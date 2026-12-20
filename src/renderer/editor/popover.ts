import type { EditorView, TooltipView } from '@codemirror/view'

/**
 * Puts a tooltip in the horizontal middle of an area instead of under its position: it keeps the
 * line of the position (so it opens just below it, or above when it asks to be above, or when there
 * is no room), but its own middle is the middle of the area. `editor` is the visible area of the
 * editor, for the pickers that open at the caret and are read as a panel of their own; `text` is
 * the text column, for what is centered in it, such as a table.
 */
export function centered<T extends TooltipView>(
  view: EditorView,
  tooltip: T,
  on: 'editor' | 'text' = 'editor',
): T {
  tooltip.getCoords = (pos) => {
    const area = (on === 'editor' ? view.scrollDOM : view.contentDOM).getBoundingClientRect()
    const middle = (area.left + area.right) / 2
    const at = view.coordsAtPos(pos)
    // Without coordinates the position is out of view: a rectangle above the window hides the tooltip.
    return at
      ? { left: middle, right: middle, top: at.top, bottom: at.bottom }
      : { left: middle, right: middle, top: -1e5, bottom: -1e5 }
  }
  // CodeMirror puts the tooltip's left edge at the position plus this offset: half its width back.
  Object.defineProperty(tooltip, 'offset', {
    get: () => ({ x: -tooltip.dom.getBoundingClientRect().width / 2, y: 0 }),
  })
  return tooltip
}

/**
 * Keeps Tab inside a window that opens in the text and closes when the focus leaves it (the
 * citation window, the cross-reference picker): from its last control Tab goes to its first, and
 * with Shift from the first to the last. Without this, Tab at the window's end went on to the
 * controls of the app's window, and the window in the text was gone. Escape closes it.
 */
export function keepTab(dom: HTMLElement): void {
  dom.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
    // The line of words and works has used it to go from one to the next.
    if (event.defaultPrevented) return
    const stops = [
      ...dom.querySelectorAll<HTMLElement>(
        'input, select, textarea, button, [tabindex], [contenteditable="true"]',
      ),
    ].filter(
      (element) =>
        // (An editor's text has no `tabIndex` to tell, and takes the focus all the same.)
        (element.tabIndex >= 0 || element.isContentEditable) &&
        !(element as HTMLButtonElement).disabled &&
        element.getClientRects().length > 0,
    )
    if (stops.length === 0) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const atEdge = at < 0 || at === (event.shiftKey ? 0 : stops.length - 1)
    if (!atEdge) return
    event.preventDefault()
    stops[event.shiftKey ? stops.length - 1 : 0]!.focus()
  })
}
