import type { WindowState } from './services/settings'

export interface Area {
  x: number
  y: number
  width: number
  height: number
}

export const DEFAULT_SIZE = { width: 1280, height: 800 }
/** The small window of the welcome page, while no project is open. */
export const LAUNCHER_SIZE = { width: 720, height: 440 }
/** The same window while the settings are open over it: their dialog (940 by 640 px), clear of the
 * traffic lights. */
export const ROOMY_LAUNCHER_SIZE = { width: 988, height: 712 }
/**
 * Smaller than this the columns, the toolbar and the text no longer fit together. 900 wide leaves
 * room for a PDF beside the window on a laptop: the two left columns at their least and the
 * editor's 420 px fit, the right sidebar steps aside, and the toolbar's named tools become icons.
 */
export const MIN_SIZE = { width: 900, height: 700 }
/** How much of the window's title area must be on a screen for the saved place to count. */
const VISIBLE = 120

/**
 * Where the window opens: where it was last time, if that place is still on one of the screens
 * (a screen may have been unplugged since), at least the size the window allows and no larger
 * than that screen; otherwise the default size, placed by the system. Pure, for tests.
 */
export function placeWindow(
  saved: WindowState | null,
  screens: readonly Area[],
): { bounds: Partial<Area> & { width: number; height: number }; maximized: boolean } {
  if (!saved) return { bounds: { ...DEFAULT_SIZE }, maximized: false }
  const screen = screens.find(
    (s) =>
      saved.x + VISIBLE <= s.x + s.width &&
      saved.x + saved.width - VISIBLE >= s.x &&
      saved.y >= s.y &&
      saved.y + VISIBLE / 2 <= s.y + s.height,
  )
  if (!screen) return { bounds: { ...DEFAULT_SIZE }, maximized: saved.maximized }
  const width = Math.min(Math.max(saved.width, MIN_SIZE.width), screen.width)
  const height = Math.min(Math.max(saved.height, MIN_SIZE.height), screen.height)
  return {
    bounds: {
      x: Math.min(Math.max(saved.x, screen.x), screen.x + screen.width - width),
      y: Math.min(Math.max(saved.y, screen.y), screen.y + screen.height - height),
      width,
      height,
    },
    maximized: saved.maximized,
  }
}

/** A window of another size in the same middle, moved only as far as its screen asks. */
export function resizedInPlace(
  bounds: Area,
  size: { width: number; height: number },
  screen: Area,
): Area {
  const width = Math.min(size.width, screen.width)
  const height = Math.min(size.height, screen.height)
  const x = Math.round(bounds.x + (bounds.width - width) / 2)
  const y = Math.round(bounds.y + (bounds.height - height) / 2)
  return {
    x: Math.min(Math.max(x, screen.x), screen.x + screen.width - width),
    y: Math.min(Math.max(y, screen.y), screen.y + screen.height - height),
    width,
    height,
  }
}

/**
 * Whether a page that ended unexpectedly may be loaded again: at most `max` times within `withinMs`,
 * so a page that fails every time it starts is not loaded for ever.
 */
export function reloadLimit(max = 3, withinMs = 60_000): { allowed(now: number): boolean } {
  let recent: number[] = []
  return {
    allowed(now) {
      recent = recent.filter((at) => now - at < withinMs)
      if (recent.length >= max) return false
      recent.push(now)
      return true
    },
  }
}
