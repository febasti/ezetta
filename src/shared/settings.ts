import { z } from 'zod'

/**
 * What the window keeps from one start to the next: the writer's choices of language, writing
 * face and shortcuts, the switches of the editor, and how the window was left (which columns
 * show, how wide). The main process stores these in the app's settings file and does not read
 * them: each value means what the page says it means, and the page checks what it reads. So the
 * contract here says only what a value may be made of.
 */

/** A value's name: `locale`, `font-size`, `ui.groupsWidth`. */
const key = z.string().regex(/^[a-z][A-Za-z0-9.-]{0,63}$/)

const leaf = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])
const inner = z.union([leaf, z.array(leaf).max(500), z.record(z.string().max(100), leaf)])
/**
 * Text, a number, yes or no, or a list or table of these, two levels deep at most: the shortcuts
 * are a table of commands, each a table of keys. Not any JSON, so that nothing here is deep.
 */
const value = z.union([leaf, z.array(inner).max(500), z.record(z.string().max(100), inner)])

/** How many values there may be, and how long they may be in all once written down. */
const MAX_VALUES = 300
const MAX_LENGTH = 256 * 1024

/** Whether a list of values is no more than the settings file keeps of them. */
export const viewValuesFit = (values: Readonly<Record<string, unknown>>): boolean =>
  Object.keys(values).length <= MAX_VALUES && JSON.stringify(values).length <= MAX_LENGTH

/** The values by name. In a change, null takes a value out. */
export const viewValuesSchema = z.record(key, value).refine(viewValuesFit)

export type ViewValues = z.infer<typeof viewValuesSchema>

/**
 * Of values read from the settings file, those this contract allows. The file may hold others (it
 * was edited by hand, or written by a later version): they are not sent to the page, and stay in
 * the file.
 */
export function readableViewValues(values: Readonly<Record<string, unknown>>): ViewValues {
  const out: ViewValues = {}
  for (const [name, stored] of Object.entries(values)) {
    const read = value.safeParse(stored)
    if (!key.safeParse(name).success || !read.success || read.data === null) continue
    // Its own key, whatever it is called (`constructor`).
    Object.defineProperty(out, name, {
      value: read.data,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  }
  return viewValuesFit(out) ? out : {}
}
