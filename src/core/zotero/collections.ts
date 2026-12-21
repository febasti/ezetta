import type { MarkedLibrary } from './library'

/**
 * The collections of the library as a tree, as Zotero shows them in its left column: each with
 * its subcollections, then the works in it. A work can be in several, and stands in each.
 */
export interface Collection {
  /** Zotero's key; '' for the works that are in none. */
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
  library: Pick<MarkedLibrary, 'collections' | 'works'>,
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
  return none.length > 0 ? [...roots, { key: '', name: loose, children: [], works: none }] : roots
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
      if (node.key !== '')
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
