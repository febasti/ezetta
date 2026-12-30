import type { MenuSpecItem } from '@shared/menu'
import type { IconName } from '../ui/Icon.svelte'
import type { Shortcut } from './shortcut'
import { toAccelerator } from './shortcut'

export interface MenuItem {
  label?: string
  onselect?: () => void
  disabled?: boolean
  danger?: boolean
  checked?: boolean
  separator?: boolean
  /** The shortcut shown beside the label in a system menu. */
  shortcut?: Shortcut
  /** The system's own cut, copy, paste, … on the page. `onselect` is what the app's own menu does. */
  role?: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'
  /** A menu inside the item: one level only. */
  submenu?: MenuItem[]
  /**
   * A grid of sizes inside the item, in the app's own menu: it opens beside the item while the
   * pointer or the keys are on it, the menu stays, and choosing a size closes both.
   */
  sizes?: {
    most: { rows: number; columns: number }
    start: { rows: number; columns: number }
    labels: { title: string; grid: string; size: (rows: number, columns: number) => string }
    pick: (rows: number, columns: number) => void
  }
  /** It leads to further items (`onselect` opens them), which an arrow at its end says. */
  more?: boolean
  /** A symbol before the label, in the app's own menu. */
  icon?: IconName
  /** How deep the item stands in a tree that the menu shows, such as the collections of a library. */
  depth?: number
  /** What the label names, after it in a quieter colour: "Gruppe  Großstadt". */
  name?: string
  /** A quiet word after the label: what the item stands at ("3.000", "Keine Sicherung"). */
  detail?: string
  /**
   * A switch: `checked` is drawn as one, and choosing the item leaves the app's own menu open, so
   * the writer sees it change. In a system menu it is a checked item.
   */
  toggle?: boolean
  /** A caption over the items that follow; not an item. */
  heading?: boolean
  /**
   * What the menu is about, at its top; not an item: a title, a line under it, and a share
   * (0 to 1) drawn as a bar.
   */
  info?: { title: string; text?: string; share?: number }
}

/** The items of a menu, or what gives them: a function is read again when what it reads changes. */
export type MenuItems = MenuItem[] | (() => MenuItem[])

/** One menu at a time, shared by context menus and dropdowns. */
export const menuState = $state<{
  current: {
    x: number
    y: number
    items: MenuItems
    opener: HTMLElement | null
    /** As wide as the control it hangs under, where that is wider than a menu is. */
    width?: number
    /** At least this wide: a list under its field. */
    atLeast?: number
  } | null
}>({
  current: null,
})

export function openMenuAt(
  x: number,
  y: number,
  items: MenuItems,
  opener: HTMLElement | null = null,
): void {
  menuState.current = { x, y, items, opener }
}

/** The description of a menu for the main process, and the item each id stands for. */
function describe(items: MenuItem[]): { spec: MenuSpecItem[]; byId: Record<string, MenuItem> } {
  const byId: Record<string, MenuItem> = {}
  const one = (item: MenuItem, id: string): MenuSpecItem => {
    if (item.separator) return { type: 'separator' }
    // A system menu has no place for a caption or a head: they are items that cannot be chosen.
    if (item.heading || item.info)
      return { id, type: 'normal', label: item.info?.title ?? item.label ?? '', enabled: false }
    byId[id] = item
    return {
      id,
      type: item.checked !== undefined ? 'checkbox' : 'normal',
      ...(item.label !== undefined ? { label: item.label } : {}),
      ...(item.disabled ? { enabled: false } : {}),
      ...(item.checked !== undefined ? { checked: item.checked } : {}),
      ...(item.role ? { role: item.role } : {}),
      ...(item.shortcut ? { accelerator: toAccelerator(item.shortcut) } : {}),
    }
  }
  const spec = items.map((item, i): MenuSpecItem => {
    const described = one(item, String(i))
    return item.submenu
      ? { ...described, submenu: item.submenu.map((sub, j) => one(sub, `${i}.${j}`)) }
      : described
  })
  return { spec, byId }
}

/** The app's own menu cannot nest: a submenu's items follow, named after it. */
function flatten(items: MenuItem[]): MenuItem[] {
  return items.flatMap((item) =>
    item.submenu
      ? item.submenu.map((sub) => ({ ...sub, label: `${item.label ?? ''} › ${sub.label ?? ''}` }))
      : [item],
  )
}

/**
 * Shows a context menu as the system's own, and does what the item chosen says. Where the system
 * cannot show one (tests, or a failure), the app draws its own.
 */
export async function popupContextMenu(
  x: number,
  y: number,
  items: MenuItem[],
  opener: HTMLElement | null = null,
): Promise<void> {
  const { spec, byId } = describe(items)
  let answer: { native: boolean; id: string | null } | null = null
  try {
    const result = await window.api.app.popupMenu({ items: spec, x, y })
    if (result.ok) answer = result.value
  } catch {
    answer = null
  }
  if (!answer?.native) return openMenuAt(x, y, flatten(items), opener)
  if (answer.id !== null) byId[answer.id]?.onselect?.()
}

export function openContextMenu(event: MouseEvent, items: MenuItem[]): void {
  event.preventDefault()
  void popupContextMenu(
    event.clientX,
    event.clientY,
    items,
    event.currentTarget instanceof HTMLElement ? event.currentTarget : null,
  )
}

/**
 * Opens a dropdown just below a button. Items given as a function follow what they read while the
 * menu is open (a switch that is turned shows its new state).
 */
export function openDropdown(
  button: HTMLElement,
  items: MenuItems,
  options: { wide?: boolean; atLeast?: boolean } = {},
): void {
  const rect = button.getBoundingClientRect()
  openMenuAt(rect.left, rect.bottom + 2, items, button)
  if (options.wide && menuState.current) menuState.current.width = rect.width
  if (options.atLeast && menuState.current) menuState.current.atLeast = rect.width
}

/**
 * Marks the control whose menu (or picker) is open, for a system whose controls show it: Haiku's
 * stay pressed meanwhile. Returns what takes the mark away.
 */
export function markOpen(opener: HTMLElement | null | undefined): (() => void) | undefined {
  if (!opener) return undefined
  opener.dataset['open'] = ''
  return () => {
    delete opener.dataset['open']
  }
}

export function closeMenu(): void {
  const opener = menuState.current?.opener
  menuState.current = null
  opener?.focus?.()
}
