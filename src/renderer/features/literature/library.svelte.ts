import { byName } from '@core/bib/literature'
import type { BibEntry } from '@core/bib/bibtex'
import {
  collectionTree,
  findCollection,
  NO_COLLECTION,
  partsOf,
  pathTo,
  worksBelow,
} from '@core/zotero/collections'
import type { Collection } from '@core/zotero/collections'
import type { MarkedWork } from '@core/zotero/library'
import { i18n } from '../../i18n/i18n.svelte'
import { ui } from '../../lib/ui.svelte'
import type { LibraryFilter } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { project } from '../sidebar/project.svelte'
import { finds } from '../zotero/finds.svelte'
import { literature } from './literature.svelte'

/** A work as the Bibliothek lists it: its entry, and what Zotero has of it. */
export interface ShelfWork {
  entry: BibEntry
  work: MarkedWork | null
}

/** A part of the list: the works of a collection, under the way to it from the chosen one. */
export interface ShelfPart {
  /** What the part is known by: the collection's key, or '' for the one list without Zotero. */
  key: string
  heading: string
  works: ShelfWork[]
}

/** How much of what is marked in a work is still open, and how many pictures it has. */
interface MarkCounts {
  open: number
  pictures: number
}

/**
 * The Bibliothek: every work of the project's literature, cited or not, marked or not. With Zotero
 * they stand in the collections the writer keeps them in, one collection at a time, chosen for
 * each group; the works the library does not have stand with those in no collection. Without
 * Zotero they are one list. A filter narrows them down.
 *
 * Everything here is counted once for all the works, and not again for each row: a library can
 * have several hundred works in one collection.
 */
class LibraryStore {
  /** Whether the works come with their collections and marks from Zotero. */
  readonly zotero = $derived(finds.library !== null)
  /** The filter in force: what has to do with marks only while there are marks. */
  readonly filter = $derived<LibraryFilter>(
    !this.zotero && (ui.libraryFilter === 'open' || ui.libraryFilter === 'pictures')
      ? 'all'
      : ui.libraryFilter,
  )
  private readonly entries = $derived.by(() => {
    void bibliography.version
    return bibliography.entries
  })
  private readonly marks = $derived(
    new Map(
      (finds.library?.works ?? []).map((work): [string, MarkCounts] => {
        let open = 0
        let pictures = 0
        for (const mark of work.marks) {
          if (!finds.used.has(mark.key)) open += 1
          if (mark.picture) pictures += 1
        }
        return [work.key, { open, pictures }]
      }),
    ),
  )
  countsOf = (key: string): MarkCounts => this.marks.get(key) ?? { open: 0, pictures: 0 }

  /** Whether the filter lets a work through, by its citation key. */
  keeps = (key: string): boolean => {
    switch (this.filter) {
      case 'uncited':
        return !literature.uses.has(key)
      case 'open':
        return this.countsOf(key).open > 0
      case 'pictures':
        return this.countsOf(key).pictures > 0
      default:
        return true
    }
  }

  /**
   * Whether a work stands in a part of the list: as the filter says, and the open one also when
   * what was just done in it took it out of the filter, until the writer goes on to another.
   */
  private shows = (part: string, key: string): boolean =>
    this.keeps(key) || finds.shelf === `${part}/${key}`

  /** The collections, with every work of the literature: those Zotero does not have in none. */
  readonly tree = $derived.by((): Collection[] => {
    const library = finds.library
    if (!library) return []
    const known = new Set(library.works.map((work) => work.key))
    const works = [
      ...library.works,
      ...this.entries.flatMap((entry) =>
        known.has(entry.key) ? [] : [{ key: entry.key, collections: [] }],
      ),
    ]
    return collectionTree({ collections: library.collections, works }, i18n.t('finds.loose'))
  })

  /** How many works the filter lets through in each collection with those below it. */
  private readonly kept = $derived.by(() => {
    const counts: Record<string, number> = {}
    const walk = (list: readonly Collection[]): void => {
      for (const node of list) {
        counts[node.key] = [...worksBelow(node)].filter(this.keeps).length
        walk(node.children)
      }
    }
    walk(this.tree)
    return counts
  })
  countOf = (collection: Collection): number => this.kept[collection.key] ?? 0
  /** How many works the filter lets through in all. */
  readonly total = $derived(this.entries.filter((entry) => this.keeps(entry.key)).length)

  /** The group of the sidebar, whose collection is shown ("" for all sheets). */
  readonly group = $derived(project.selectedGroup)
  readonly chosenKey = $derived(finds.collections[this.group] ?? null)
  /** The collection shown; null for all, also where the chosen one is gone. */
  readonly chosen = $derived(
    this.chosenKey === null ? null : findCollection(this.tree, this.chosenKey),
  )
  readonly chosenName = $derived(
    this.chosen ? pathTo(this.tree, this.chosen.key).join(' › ') : i18n.t('finds.allCollections'),
  )

  /** Works by name, or the most cited first. */
  private ordered(entries: BibEntry[]): BibEntry[] {
    const named = byName(entries)
    if (ui.literatureOrder !== 'often') return named
    const times = (entry: BibEntry): number => literature.uses.get(entry.key) ?? 0
    return named.sort((a, b) => times(b) - times(a))
  }
  private shelved = (entries: BibEntry[]): ShelfWork[] =>
    this.ordered(entries).map((entry) => ({ entry, work: finds.workOf(entry.key) }))

  /** The works of the chosen collection, then of each below it under the way to it. */
  readonly parts = $derived.by((): ShelfPart[] => {
    if (!this.zotero)
      return [
        {
          key: '',
          heading: '',
          works: this.shelved(this.entries.filter((entry) => this.shows('', entry.key))),
        },
      ].filter((part) => part.works.length > 0)
    return partsOf(this.tree, this.chosen).flatMap(({ collection, path }) => {
      const entries = collection.works.flatMap((key) =>
        this.shows(collection.key, key) ? (bibliography.lookup(key) ?? []) : [],
      )
      return entries.length > 0
        ? [{ key: collection.key, heading: path.join(' › '), works: this.shelved(entries) }]
        : []
    })
  })

  /** Each work that is listed, once, however many collections it stands in. */
  private readonly listed = $derived([
    ...new Set(this.parts.flatMap((part) => part.works.map(({ entry }) => entry.key))),
  ])

  /** The counting line: as many works, and what the filter looks at in them. */
  readonly line = $derived.by((): string => {
    const works = this.listed.length
    const sum = (count: (key: string) => number): number =>
      this.listed.reduce((all, key) => all + count(key), 0)
    switch (this.filter) {
      case 'uncited':
        return i18n.t('library.line.uncited', { count: works })
      case 'open':
        return i18n.t('library.line.open', {
          works,
          count: sum((key) => this.countsOf(key).open),
        })
      case 'pictures':
        return i18n.t('library.line.pictures', {
          works,
          count: sum((key) => this.countsOf(key).pictures),
        })
      default:
        return i18n.t('library.line.all', {
          works,
          count: this.listed.filter((key) => literature.uses.has(key)).length,
        })
    }
  })

  /** How many works of the collection shown (with those below it) the literature does not have. */
  readonly outside = $derived.by((): number => {
    const outside = finds.library?.unmatched.outside ?? []
    const { chosen } = this
    if (!chosen) return outside.length
    if (chosen.key === NO_COLLECTION) return outside.filter((keys) => keys.length === 0).length
    const keysOf = (node: Collection): string[] => [node.key, ...node.children.flatMap(keysOf)]
    const below = new Set(keysOf(chosen))
    return outside.filter((keys) => keys.some((key) => below.has(key))).length
  })
}

export const library = new LibraryStore()
