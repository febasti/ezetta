import { persist as keep, stored } from './settings'
import { parseShortcut, sameShortcut } from './shortcut'
import type { Shortcut } from './shortcut'

/**
 * The shortcuts the writer has chosen for the app's commands, over the defaults the
 * commands carry. A command is in here when its shortcut differs from its default: with a new
 * shortcut, or with `null` when the writer took it off. Kept with the app's settings
 * (`lib/settings.ts`).
 */

const KEY = 'keybindings'

type Overrides = Record<string, Shortcut | null>

function load(): Overrides {
  const raw = stored(KEY)
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: Overrides = {}
  for (const [id, value] of Object.entries(raw)) {
    if (value === null) out[id] = null
    else {
      const shortcut = parseShortcut(value)
      if (shortcut) out[id] = shortcut
    }
  }
  return out
}

/** With no shortcut changed, nothing is kept. */
function persist(value: Overrides): void {
  keep(KEY, Object.keys(value).length === 0 ? undefined : value)
}

let overrides = $state<Overrides>(load())

export const keybindings = {
  /**
   * The shortcut a command has now: the writer's choice (which may be none), else its default. A
   * default gives way to the same keys chosen for another command, so no two commands share
   * them: after a reset of this command, or when a later version brings a default the writer had
   * already given away.
   */
  of(id: string, fallback: Shortcut | undefined): Shortcut | undefined {
    if (id in overrides) return overrides[id] ?? undefined
    if (!fallback) return undefined
    for (const other in overrides) if (sameShortcut(overrides[other], fallback)) return undefined
    return fallback
  },

  /** Whether the writer changed the command's shortcut. */
  isCustom(id: string): boolean {
    return id in overrides
  },

  get anyCustom(): boolean {
    return Object.keys(overrides).length > 0
  },

  /** Changes at one stroke: what the shortcuts are now, for what has to be made again when they change. */
  get signature(): string {
    return JSON.stringify(overrides)
  },

  /** Sets a command's shortcut (`null` takes it off); a choice that is the default is forgotten. */
  set(id: string, shortcut: Shortcut | null, fallback: Shortcut | undefined): void {
    const next = { ...overrides }
    if (shortcut === null ? fallback === undefined : sameShortcut(shortcut, fallback))
      delete next[id]
    else next[id] = shortcut
    overrides = next
    persist(next)
  },

  reset(id: string): void {
    if (!(id in overrides)) return
    const next = { ...overrides }
    delete next[id]
    overrides = next
    persist(next)
  },

  resetAll(): void {
    overrides = {}
    persist({})
  },
}
