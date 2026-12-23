/**
 * The files of the writer's Zotero library, read or not, marked or not (the copy in `zotero/sync.ts`
 * holds only those with marks), and which of them belong into the index of passages.
 */
import type { ZoteroAnswer, ZoteroApi } from '../ports'
import { collectionTree, NO_COLLECTION, worksBelow } from '../zotero/collections'
import type { Collection } from '../zotero/collections'
import type { ZoteroCollection, ZoteroFile, ZoteroWork } from '../zotero/model'
import { readFile, readItems, readVersions } from '../zotero/read'

export interface FileList {
  server: string | null
  /** The library's version all of it was read at. */
  version: number | null
  files: ReadonlyMap<string, ZoteroFile>
}

export const emptyFileList = (): FileList => ({ server: null, version: null, files: new Map() })

/** Zotero looks at the disk for each file it is asked about. */
const BATCH = 50

/**
 * The list as the library has it now: only what is new or changed is read. What could be read is
 * always given back, so that the next time goes on from there; `failure` says why it is not all.
 */
export async function readFileList(
  api: ZoteroApi,
  before: FileList,
  stopped: () => boolean = () => false,
): Promise<{ list: FileList; failure: Exclude<ZoteroAnswer['kind'], 'ok'> | null }> {
  const first = await api.get('/items?itemType=attachment&format=versions')
  if (first.kind !== 'ok') return { list: before, failure: first.kind }
  const versions = readVersions(first.body)
  if (!versions || first.server === null) return { list: before, failure: 'failed' }
  const held = first.server === before.server ? before.files : new Map<string, ZoteroFile>()
  const files = new Map([...held].filter(([key]) => versions.has(key)))
  const open = [...versions].filter(([key, at]) => files.get(key)?.version !== at)
  const sofar = (): FileList => ({ server: first.server, version: null, files })
  for (let start = 0; start < open.length; start += BATCH) {
    if (stopped()) return { list: sofar(), failure: null }
    const asked = new Map(open.slice(start, start + BATCH))
    const answer = await api.get(
      `/items?itemType=attachment&itemKey=${[...asked.keys()].join(',')}`,
    )
    if (answer.kind !== 'ok') return { list: sofar(), failure: answer.kind }
    if (answer.server !== first.server) return { list: before, failure: 'failed' }
    for (const item of readItems(answer.body)) {
      const file = asked.has(item.key) ? readFile(item) : null
      if (file) files.set(file.key, file)
    }
  }
  return { list: { server: first.server, version: first.version, files }, failure: null }
}

/** A collection for the writer to choose: `depth` is how many it is in. */
export interface CollectionChoice {
  key: string
  name: string
  depth: number
  parent: string | null
  /** The works in it and in all below it. */
  works: number
}

/** The chosen collections with all that are in them. */
export function withAllBelow(
  chosen: readonly string[],
  collections: ReadonlyMap<string, Pick<ZoteroCollection, 'key' | 'parent'>>,
): Set<string> {
  const all = new Set(chosen)
  for (let before = -1; before !== all.size;) {
    before = all.size
    for (const { key, parent } of collections.values())
      if (parent !== null && all.has(parent)) all.add(key)
  }
  return all
}

/** The PDFs of the works in the chosen collections, in an order that stays the same. */
export function wantedFiles(
  list: FileList,
  library: {
    works: ReadonlyMap<string, Pick<ZoteroWork, 'collections'>>
    collections: ReadonlyMap<string, Pick<ZoteroCollection, 'key' | 'parent'>>
  },
  chosen: readonly string[],
): ZoteroFile[] {
  const all = withAllBelow(chosen, library.collections)
  return [...list.files.values()]
    .filter((file) => {
      const work = file.work === null ? undefined : library.works.get(file.work)
      if (file.kind !== 'pdf' || !work) return false
      const within = work.collections.filter((key) => library.collections.has(key))
      return within.length === 0 ? all.has(NO_COLLECTION) : within.some((key) => all.has(key))
    })
    .sort((a, b) => (a.key < b.key ? -1 : 1))
}

/** All collections in Zotero's order, each behind the one it is in; last the works in none. */
export function collectionChoices(library: {
  works: ReadonlyMap<string, Pick<ZoteroWork, 'key' | 'collections'>>
  collections: ReadonlyMap<string, ZoteroCollection>
}): CollectionChoice[] {
  const tree = collectionTree(
    { collections: [...library.collections.values()], works: [...library.works.values()] },
    '',
  )
  const list = (
    nodes: readonly Collection[],
    depth: number,
    parent: string | null,
  ): CollectionChoice[] =>
    nodes.flatMap((node) => [
      { key: node.key, name: node.name, depth, parent, works: worksBelow(node).size },
      ...list(node.children, depth + 1, node.key),
    ])
  return list(tree, 0, null)
}
