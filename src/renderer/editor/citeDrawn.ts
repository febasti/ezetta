import { StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import { activeCiteField, activeGroup, citeConfig, citePlace } from './citeState'
import { groupChipFor } from './citeWidget'
import type { GroupChip } from './citeWidget'

/**
 * What stands in the text while its citation is composed in the card under the line: the citation
 * as it was when the card opened, faint, or a mark at the place a new one goes to. What is composed
 * goes into the sheet with every key, but it is drawn there only when the card is closed, so the
 * lines of the text do not move while the writer types.
 */
export type Drawn = { kind: 'chip'; chip: GroupChip } | { kind: 'slot' } | { kind: 'needed' }

function drawnNow(state: EditorState): Drawn | null {
  const active = state.field(activeCiteField, false)
  if (!active || state.facet(citePlace) !== 'line') return null
  if (active.kind === 'new') return { kind: 'slot' }
  const group = activeGroup(state)
  return group
    ? { kind: 'chip', chip: groupChipFor(group, state.facet(citeConfig)) }
    : { kind: 'needed' }
}

export const drawnField = StateField.define<Drawn | null>({
  create: drawnNow,
  update(value, tr) {
    const active = tr.state.field(activeCiteField, false)
    const before = tr.startState.field(activeCiteField, false)
    if (!active) return null
    return active.opening === before?.opening ? value : drawnNow(tr.state)
  },
})
