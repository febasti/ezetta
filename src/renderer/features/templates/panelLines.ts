/**
 * Values that share a row of the template editor's column: the weight with italic and underline, as
 * in a text editor's toolbar. The row has the name of the first; each value keeps its own name for
 * screen readers and its tooltip.
 */
const TOGETHER: readonly (readonly string[])[] = [['weight', 'italic', 'underline']]

/** A switch drawn as an icon, by the property it sets. */
export const TOGGLE_ICONS: Readonly<Record<string, 'italic' | 'underline'>> = {
  italic: 'italic',
  underline: 'underline',
}

/**
 * The rows of a section, in the order of its values: a value that shares a row with another the
 * section shows too stands in that row, where the first of them would stand.
 */
export function panelLines(ids: readonly string[]): string[][] {
  const lines: string[][] = []
  const done = new Set<string>()
  for (const id of ids) {
    if (done.has(id)) continue
    const shared = TOGETHER.find((line) => line.includes(id))
    const props = shared ? shared.filter((prop) => ids.includes(prop)) : [id]
    props.forEach((prop) => done.add(prop))
    lines.push(props)
  }
  return lines
}
