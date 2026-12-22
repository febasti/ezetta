import type { ItemSettings, Manifest } from './manifest'
import { own, put } from '../own'
import { basename, dirname, isSameOrBelow, rebase } from './paths'
import { rewriteKeys } from './tree'

/** Pure edits of the manifest. Each takes the manifest whose `order` is already the effective
 * order (see `Reconciled.order`) and returns a new one. The file system is not touched here. */

/** The manifest with the order and the settings as the tree has them (`Reconciled.order`, `.items`). */
export const withOrder = (
  manifest: Manifest,
  order: Record<string, string[]>,
  items: Manifest['items'] = manifest.items,
): Manifest => ({
  ...manifest,
  order: Object.fromEntries(Object.entries(order).map(([k, v]) => [k, [...v]])),
  items,
})

function insertAt(list: string[], name: string, index: number | undefined): string[] {
  const without = list.filter((entry) => entry !== name)
  const at = index === undefined ? without.length : Math.max(0, Math.min(index, without.length))
  return [...without.slice(0, at), name, ...without.slice(at)]
}

/** Appends or inserts a new entry into a folder's order list. */
export function addEntry(
  manifest: Manifest,
  folder: string,
  name: string,
  index?: number,
): Manifest {
  return {
    ...manifest,
    order: {
      ...manifest.order,
      [folder]: insertAt(own(manifest.order, folder) ?? [], name, index),
    },
  }
}

/** Moves, renames, or reorders `from` to the full path `to`, at `index` in the target folder (the
 * end when omitted). Item settings and the order lists of everything below follow. */
export function moveEntry(manifest: Manifest, from: string, to: string, index?: number): Manifest {
  const fromParent = dirname(from)
  const toParent = dirname(to)
  const order = { ...manifest.order }
  put(
    order,
    fromParent,
    (own(order, fromParent) ?? []).filter((entry) => entry !== basename(from)),
  )
  const rewritten = rewriteKeys(order, manifest.items, from, to)
  put(
    rewritten.order,
    toParent,
    insertAt(own(rewritten.order, toParent) ?? [], basename(to), index),
  )
  return { ...manifest, order: rewritten.order, items: rewritten.items }
}

/**
 * Points the missing entry `from` at the existing item `to` ("Neu verknüpfen"): `to` takes the
 * place and the settings of `from`. Where both are groups (a folder renamed outside the app), it
 * takes the order too, in every folder below: what `from` listed, as it stood, then what `to` holds
 * beside that.
 */
export function relinkEntry(
  manifest: Manifest,
  from: string,
  to: string,
  index?: number,
): Manifest {
  const order: Record<string, string[]> = {}
  for (const [folder, entries] of Object.entries(manifest.order)) put(order, folder, entries)
  for (const [folder, entries] of Object.entries(manifest.order)) {
    if (folder === '' || !isSameOrBelow(folder, from)) continue
    const twin = rebase(folder, from, to)
    const there = own(manifest.order, twin) ?? []
    put(order, folder, [...entries, ...there.filter((entry) => !entries.includes(entry))])
  }
  return moveEntry({ ...manifest, order }, from, to, index)
}

/** Removes an entry, everything below it, and the settings of all of it. */
export function removeEntry(manifest: Manifest, path: string): Manifest {
  const parent = dirname(path)
  const order: Record<string, string[]> = {}
  for (const [folder, entries] of Object.entries(manifest.order)) {
    if (folder !== '' && isSameOrBelow(folder, path)) continue
    put(order, folder, folder === parent ? entries.filter((e) => e !== basename(path)) : entries)
  }
  const items: Manifest['items'] = {}
  for (const [key, settings] of Object.entries(manifest.items)) {
    if (!isSameOrBelow(key, path)) put(items, key, settings)
  }
  return { ...manifest, order, items }
}

/** Merges a settings patch into an item. `undefined` values reset to the default. */
export function patchItem(
  manifest: Manifest,
  path: string,
  patch: Partial<Pick<ItemSettings, 'status' | 'goal' | 'export' | 'icon' | 'color' | 'label'>>,
): Manifest {
  const next: ItemSettings = { ...own(manifest.items, path) }
  for (const key of ['status', 'goal', 'export', 'icon', 'color', 'label'] as const) {
    if (!(key in patch)) continue
    const value = patch[key]
    if (value === undefined) delete next[key]
    else Object.assign(next, { [key]: value })
    // A value of this key that the file had and this version could not read (a status of a later
    // version) gives way to what the writer chose now.
    if (next.extra && Object.hasOwn(next.extra, key)) {
      const rest = Object.fromEntries(Object.entries(next.extra).filter(([name]) => name !== key))
      if (Object.keys(rest).length > 0) next.extra = rest
      else delete next.extra
    }
  }
  const items = { ...manifest.items }
  if (Object.keys(next).length === 0) delete items[path]
  else put(items, path, next)
  return { ...manifest, items }
}
