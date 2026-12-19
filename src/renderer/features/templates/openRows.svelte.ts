import { SvelteSet } from 'svelte/reactivity'

/** The rows of the list of elements that show their parts: as they were left, while the app runs. */
const open = new SvelteSet<string>()

export const openRows = {
  has: (id: string): boolean => open.has(id),
  set(id: string, on: boolean): void {
    if (on) open.add(id)
    else open.delete(id)
  },
}
