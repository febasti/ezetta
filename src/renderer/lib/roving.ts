/**
 * One Tab stop for a whole list, tree, grid or toolbar (the ARIA pattern of a roving tabindex): Tab
 * goes into it once and out again, and the arrow keys, Home and End move between its items.
 */
export type RovingDirection = 'vertical' | 'horizontal' | 'grid'

interface Roving {
  /** The items, as a selector inside the element. One that is disabled is passed over. */
  items: string
  direction: RovingDirection
  /**
   * The item Tab comes to while the focus is elsewhere, as selectors, the first that finds one
   * wins: what is open or chosen. Without one it is the item that had the focus last.
   */
  chosen?: readonly string[]
}

/** The item a key leads to from item `at` of `count`, or null when the key is not one of these. */
export function stepTo(
  key: string,
  at: number,
  count: number,
  direction: RovingDirection,
  columns = 1,
): number | null {
  const steps: Record<string, number> = {
    ...(direction === 'horizontal' ? {} : { ArrowUp: -columns, ArrowDown: columns }),
    ...(direction === 'vertical' ? {} : { ArrowLeft: -1, ArrowRight: 1 }),
  }
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  const step = steps[key]
  if (step === undefined) return null
  const to = at + step
  // At an edge the focus stays where it is.
  return to < 0 || to >= count ? at : to
}

export function roving(
  node: HTMLElement,
  { items, direction, chosen = [] }: Roving,
): { destroy: () => void } {
  let last: HTMLElement | null = null

  const all = (): HTMLElement[] =>
    [...node.querySelectorAll<HTMLElement>(items)].filter((item) => !item.matches(':disabled'))

  /** The item that can be reached with Tab: the one with the focus, what is chosen, or the last. */
  function stopAmong(list: readonly HTMLElement[]): HTMLElement | undefined {
    const focused = list.find((item) => item.contains(document.activeElement))
    if (focused) return focused
    for (const selector of chosen) {
      const found = list.find((item) => item.matches(selector))
      if (found) return found
    }
    return list.find((item) => item === last) ?? list[0]
  }

  function refresh(): void {
    const list = all()
    const stop = stopAmong(list)
    for (const item of list) {
      const index = item === stop ? 0 : -1
      if (item.tabIndex !== index) item.tabIndex = index
    }
  }

  function onFocusin(event: FocusEvent): void {
    const item = (event.target as Element).closest<HTMLElement>(items)
    if (item && node.contains(item)) last = item
    refresh()
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    const list = all()
    // Only with the focus on the item itself, not in a field inside it (a name being typed).
    const at = list.findIndex((item) => item === event.target)
    if (at === -1) return
    // The items of the first line of a grid stand at the same height.
    const columns =
      direction === 'grid' ? list.filter((i) => i.offsetTop === list[0]!.offsetTop).length : 1
    const to = stepTo(event.key, at, list.length, direction, columns)
    if (to === null) return
    event.preventDefault()
    list[to]!.focus()
  }

  // After the focus has left, the stop goes back to what is chosen.
  const onFocusout = (): void => queueMicrotask(refresh)

  const observer = new MutationObserver(refresh)
  observer.observe(node, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-selected', 'aria-current', 'disabled', 'data-current'],
  })
  node.addEventListener('focusin', onFocusin)
  node.addEventListener('focusout', onFocusout)
  node.addEventListener('keydown', onKeydown)
  refresh()
  return {
    destroy() {
      observer.disconnect()
      node.removeEventListener('focusin', onFocusin)
      node.removeEventListener('focusout', onFocusout)
      node.removeEventListener('keydown', onKeydown)
    },
  }
}
