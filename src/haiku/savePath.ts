/**
 * Asks where to save, and completes a name without its ending, as the other systems' dialogs do.
 *
 * Haiku's panel asks whether a file may be replaced, but only about the name as it was typed. When
 * the complete name is that of another file, the panel is shown again with that name in it: the
 * question is then the panel's own, in the system's language, and nothing is replaced without it.
 */
export async function askSavePath(
  /** Shows the panel, beginning with this name or path; undefined when it was cancelled. */
  ask: (start: string) => Promise<string | undefined>,
  exists: (path: string) => boolean,
  start: string,
  ending: string | undefined,
): Promise<string | undefined> {
  for (let name = start; ;) {
    const path = await ask(name)
    if (!path || !ending || path.toLowerCase().endsWith(`.${ending.toLowerCase()}`)) return path
    const complete = `${path}.${ending}`
    if (!exists(complete)) return complete
    name = complete
  }
}
