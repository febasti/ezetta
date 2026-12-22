import type { MarkedLibrary, MarkedWork } from './library'

/**
 * The collections of the library as a tree, as Zotero shows them in its left column: each with
 * its subcollections, then the works in it. A work can be in several, and stands in each.
 */
/** What stands for the works that are in no collection, where a collection's key would. */
export const NO_COLLECTION = 'none'

export interface Collection {
  /** Zotero's key; `NO_COLLECTION` for the works that are in none. */
  key: string
  name: string
  children: Collection[]
  /** The works of the project's literature in it, by their citation keys. */
  works: string[]
}

const byName = (a: { name: string }, b: { name: string }): number =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })

/**
 * The collections at the top, with what is in them, in Zotero's order. The works that are in none
 * come last, under `loose` as their name. A collection that is said to be in one that is gone, or in
 * itself by a round of others, stands at the top.
 */
export function collectionTree(
  library: {
    collections: MarkedLibrary['collections']
    works: readonly Pick<MarkedWork, 'key' | 'collections'>[]
  },
  loose: string,
): Collection[] {
  const nodes = new Map<string, Collection>(
    library.collections.map(({ key, name }) => [key, { key, name, children: [], works: [] }]),
  )
  const parents = new Map(library.collections.map(({ key, parent }) => [key, parent]))
  /** Whether going up from a collection comes back to it. */
  const inCircle = (key: string): boolean => {
    const seen = new Set<string>()
    for (let at = parents.get(key); at; at = parents.get(at)) {
      if (at === key || seen.has(at)) return true
      seen.add(at)
    }
    return false
  }
  const roots: Collection[] = []
  for (const { key, parent } of library.collections) {
    const above = parent !== null && !inCircle(key) ? nodes.get(parent) : undefined
    ;(above ? above.children : roots).push(nodes.get(key)!)
  }
  const none: string[] = []
  for (const work of library.works) {
    const within = work.collections.flatMap((key) => nodes.get(key) ?? [])
    if (within.length === 0) none.push(work.key)
    for (const node of within) node.works.push(work.key)
  }
  const order = (list: Collection[]): Collection[] => {
    for (const node of list) order(node.children)
    return list.sort(byName)
  }
  order(roots)
  return none.length > 0
    ? [...roots, { key: NO_COLLECTION, name: loose, children: [], works: none }]
    : roots
}

/** The works in a collection and in all below it, each once. */
export function worksBelow(collection: Collection): Set<string> {
  const all = new Set(collection.works)
  for (const child of collection.children) for (const work of worksBelow(child)) all.add(work)
  return all
}

/** The way to each of the collections a work is in, from the top: names, by its citation key. None for a work in none. */
export function placesOf(tree: readonly Collection[]): Map<string, string[][]> {
  const places = new Map<string, string[][]>()
  const walk = (list: readonly Collection[], above: string[]): void => {
    for (const node of list) {
      const path = [...above, node.name]
      // Being in no collection is no place.
      if (node.key !== NO_COLLECTION)
        for (const work of node.works) places.set(work, [...(places.get(work) ?? []), path])
      walk(node.children, path)
    }
  }
  walk(tree, [])
  return places
}

/** A collection found by its key, anywhere in the tree. */
export function findCollection(tree: readonly Collection[], key: string): Collection | null {
  for (const node of tree) {
    if (node.key === key) return node
    const found = findCollection(node.children, key)
    if (found) return found
  }
  return null
}

/** Every collection of the tree with how deep it stands, in Zotero's order: the rows of a menu. */
export function collectionRows(
  tree: readonly Collection[],
): { collection: Collection; depth: number }[] {
  const rows: { collection: Collection; depth: number }[] = []
  const walk = (list: readonly Collection[], depth: number): void => {
    for (const collection of list) {
      rows.push({ collection, depth })
      walk(collection.children, depth + 1)
    }
  }
  walk(tree, 0)
  return rows
}

/**
 * What a list shows of one collection: the collection itself, then each below it, each with the
 * way to it from the chosen one (none for the chosen one). Of all of them (null): every collection,
 * with the way from the top.
 */
export function partsOf(
  tree: readonly Collection[],
  chosen: Collection | null,
): { collection: Collection; path: string[] }[] {
  const parts: { collection: Collection; path: string[] }[] = []
  const walk = (list: readonly Collection[], above: string[]): void => {
    for (const collection of list) {
      const path = [...above, collection.name]
      parts.push({ collection, path })
      walk(collection.children, path)
    }
  }
  if (chosen) {
    parts.push({ collection: chosen, path: [] })
    walk(chosen.children, [])
  } else walk(tree, [])
  return parts
}

/** The names from the top down to a collection; empty when it is not in the tree. */
export function pathTo(tree: readonly Collection[], key: string): string[] {
  for (const node of tree) {
    if (node.key === key) return [node.name]
    const below = pathTo(node.children, key)
    if (below.length > 0) return [node.name, ...below]
  }
  return []
}
