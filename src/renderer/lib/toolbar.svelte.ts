import { persist as keep, stored } from './settings'
import { choose, isNamed, isShown, readChoices } from './toolbarLayout'
import type { ToolbarChoices, ToolChoice, ToolId } from './toolbarLayout'

/**
 * What the writer chose for the toolbar, over its defaults (`toolbarLayout.ts`). Kept with the
 * app's settings (`lib/settings.ts`): the toolbar is the same in every project.
 */

const KEY = 'toolbar'

let choices = $state.raw<ToolbarChoices>(readChoices(stored(KEY)))

/** With nothing changed, nothing is kept. */
function set(next: ToolbarChoices): void {
  choices = next
  keep(KEY, Object.keys(next).length === 0 ? undefined : next)
}

export const toolbar = {
  get choices(): ToolbarChoices {
    return choices
  },
  shown: (id: ToolId): boolean => isShown(choices, id),
  named: (id: ToolId): boolean => isNamed(choices, id),
  change(id: ToolId, change: ToolChoice): void {
    set(choose(choices, id, change))
  },
  get changed(): boolean {
    return Object.keys(choices).length > 0
  },
  reset(): void {
    set({})
  },
}
