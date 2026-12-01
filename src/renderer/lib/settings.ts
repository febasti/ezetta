import type { EzettaApi } from '@shared/ipc'
import { readableViewValues } from '@shared/settings'
import type { ViewValues } from '@shared/settings'

/**
 * What the window keeps from one start to the next: the writer's choices of language, writing face
 * and shortcuts, the switches of the editor, and how the window was left. The values are in the
 * app's settings file, which the main process keeps (`SettingsStore`); the page has no storage of
 * its own. They are read once, before anything of the app is loaded (`loadSettings`), so that every
 * part finds its value there when it starts and nothing is drawn in a look it then leaves; a change
 * is sent back a moment later.
 *
 * A value means what the part that keeps it says it means, and that part checks what it reads: the
 * file can be edited by hand.
 */

type Save = (values: ViewValues) => Promise<void>

/** The main process would not take a change as it is: sending it again would not help. */
export class SettingsRefused extends Error {}

/** Changes that follow each other at once (a column being dragged) are saved together. */
const SAVE_AFTER_MS = 250

const values = new Map<string, unknown>()
let theme: string | null = null
/** What changed and is not sent yet; null for a value that was taken out. */
let pending = new Map<string, unknown>()
let save: Save | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let sending: Promise<void> = Promise.resolve()
/** Values that could not be written wait among the pending ones for the next sending. */
let waiting = false
/** Run once everything that was to be saved is saved (the carrying over clears the storage then). */
let whenSaved: (() => void) | null = null

/**
 * Sets what was kept, and where changes go. Without a `to` (the gallery, which is no app) the
 * values hold for this run only.
 */
export function startSettings(
  initial: { theme: string | null; values: Readonly<Record<string, unknown>> },
  to: Save | null,
): void {
  values.clear()
  for (const [key, value] of Object.entries(initial.values)) values.set(key, value)
  theme = initial.theme
  pending = new Map()
  if (timer) clearTimeout(timer)
  timer = null
  waiting = false
  whenSaved = null
  save = to
}

/** The value kept under a name, or undefined. */
export function stored(key: string): unknown {
  return values.get(key)
}

/**
 * The theme chosen last. The main process keeps it itself, since the window's own parts take it
 * before the page is there (`app.setAppearance` tells it a new one).
 */
export function storedTheme(): string | null {
  return theme
}

/** Keeps a value for the next start; undefined takes it out. */
export function persist(key: string, given: unknown): void {
  // As plain data: what a part keeps may be a piece of the page's reactive state. What is no data
  // at all (it has no JSON) is kept as little as nothing is.
  const text = given === null ? undefined : (JSON.stringify(given) as string | undefined)
  const gone = text === undefined
  const value: unknown = gone ? null : JSON.parse(text)
  if (gone) values.delete(key)
  else values.set(key, value)
  if (!save) return
  pending.set(key, value)
  timer ??= setTimeout(() => void flushSettings(), SAVE_AFTER_MS)
}

/** Sends what changed now, and ends when all that was sent is saved. The page closing calls this. */
export function flushSettings(): Promise<void> {
  if (timer) clearTimeout(timer)
  timer = null
  const to = save
  if (!to || pending.size === 0) return sending
  // This sending takes all that waits, also what an earlier one could not write.
  const batch = pending
  pending = new Map()
  waiting = false
  sending = sending
    .then(() => to(Object.fromEntries(batch) as ViewValues))
    .then(
      () => {
        if (waiting || !whenSaved) return
        const done = whenSaved
        whenSaved = null
        done()
      },
      (cause: unknown) => {
        console.error('[settings] not saved', cause)
        // Not written (a full disk): it goes along with the next change, unless that one says
        // otherwise. A change that was refused is not sent again, or no later one would be saved.
        if (cause instanceof SettingsRefused) return
        for (const [key, value] of batch) if (!pending.has(key)) pending.set(key, value)
        waiting = true
      },
    )
  return sending
}

/** The names an earlier version kept as plain text in the browser's storage. */
const OLD_TEXT = [
  'locale',
  'font-kind',
  'font-size',
  'line-spacing',
  'paragraph-spacing',
  'text-width',
]
/** Kept there too, and now told by the main process. */
const OLD_THEME = 'theme'
const OLD_KEYBINDINGS = 'keybindings'
const OLD_UI = /^ui\.[A-Za-z]{1,40}$/

/** The names in a storage that are the app's own. */
function oldNames(old: Storage): string[] {
  const names: string[] = []
  for (let i = 0; i < old.length; i += 1) {
    const name = old.key(i)
    if (name === null) continue
    if (OLD_TEXT.includes(name) || name === OLD_KEYBINDINGS || name === OLD_THEME) names.push(name)
    else if (OLD_UI.test(name)) names.push(name)
  }
  return names
}

/**
 * What an earlier version of the app kept in the browser's storage, as the values of now. The
 * plain texts are taken as they are (each part still reads the text it once wrote); the window's
 * state and the shortcuts were written as JSON. What cannot be read is left out.
 */
export function carriedOver(old: Storage): Record<string, unknown> {
  const out = new Map<string, unknown>()
  for (const name of oldNames(old)) {
    const raw = old.getItem(name)
    if (raw === null || name === OLD_THEME || raw.length > 20_000) continue
    if (OLD_TEXT.includes(name)) out.set(name, raw)
    else
      try {
        const value: unknown = JSON.parse(raw)
        if (value !== null && value !== undefined) out.set(name, value)
      } catch {
        // not a value the app wrote
      }
  }
  return Object.fromEntries(out)
}

type AppApi = Pick<EzettaApi['app'], 'viewSettings' | 'setViewSettings'>

/**
 * Reads the settings from the main process, before the app is loaded. A page without the app
 * around it (the gallery) starts with nothing kept.
 *
 * What an earlier version left in the browser's storage is carried over: it counts from this
 * start on, is saved with the rest, and is taken out of the storage once it is saved. This is
 * asked of the storage, not of the settings file, at every start: the file is one for the app,
 * but the installed app and a development build each have a storage of their own, and each has
 * its values carried over when it first runs this version (where both have a value, the one
 * carried over later counts).
 */
export async function loadSettings(api: AppApi | undefined, old: Storage | null): Promise<void> {
  if (!api) return startSettings({ theme: null, values: {} }, null)
  const to: Save = async (changed) => {
    const result = await api.setViewSettings({ values: changed })
    if (result.ok) return
    const { code, message } = result.error
    throw code === 'invalid_request' ? new SettingsRefused(message) : new Error(message)
  }
  const read = await api.viewSettings({}).catch(() => null)
  if (!read?.ok) {
    // The app still starts, in its defaults; what the writer changes is saved as always.
    console.error('[settings] not read', read?.error.message ?? '')
    return startSettings({ theme: null, values: {} }, to)
  }
  const { theme: chosen, values: kept } = read.value
  startSettings({ theme: chosen, values: kept }, to)
  if (!old) return
  let names: string[] = []
  let carried: ViewValues = {}
  try {
    names = oldNames(old)
    // Only what the settings file takes: one value it refused would keep all from being saved.
    carried = readableViewValues(carriedOver(old))
  } catch {
    // a storage that cannot be read holds nothing to carry over
  }
  if (names.length === 0) return
  // Like changes the writer made just now, so that a value changed in the next moment is the
  // newer one, and what could not be written goes along with the next change. The storage keeps
  // its values until they are in the file.
  for (const [key, value] of Object.entries(carried)) {
    values.set(key, value)
    pending.set(key, value)
  }
  const forget = (): void => {
    try {
      for (const name of names) old.removeItem(name)
    } catch {
      // left where it is, and carried over again at the next start
    }
  }
  if (pending.size === 0) return forget() // only the theme, which the main process has
  whenSaved = forget
  void flushSettings()
}
