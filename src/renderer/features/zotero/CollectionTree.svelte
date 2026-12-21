<script lang="ts">
  import type { Collection } from '@core/zotero/collections'
  import type { BibEntry } from '@core/bib/bibtex'
  import type { MarkedWork } from '@core/zotero/library'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import { toggleFindsOpen, ui } from '../../lib/ui.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { finds } from './finds.svelte'
  import ShelfEntry from './ShelfEntry.svelte'

  /** What the tree asks of the view it stands in. */
  export interface TreeContext {
    /** How many of the listed marks are in the collection and below it. */
    count: (collection: Collection) => number
    /** The works of a collection that have listed marks, with their references, in order. */
    works: (collection: Collection, place: string) => { entry: BibEntry; work: MarkedWork }[]
    onmark: (place: string, key: string) => void
    /** The group the open collection can be shown first in, by its path and name; null without one. */
    group: { path: string; name: string } | null
  }

  /**
   * Collections of the library, as rows like those of Zotero's left column, each opened to its own
   * collections and then its works, each with the edge of its book.
   */
  interface Props {
    collections: readonly Collection[]
    /** What their places begin with: `pin:` in the group's part. */
    prefix?: string
    context: TreeContext
  }
  let { collections, prefix = '', context }: Props = $props()

  /** A collection stays while a book in it is open, also when nothing of it is listed any more. */
  const shown = (collection: Collection, place: string): boolean =>
    context.count(collection) > 0 || (finds.shelf?.startsWith(`${place}/`) ?? false)
  /** Under the collection opened last, the group it can be shown first in. */
  const offers = (collection: Collection, place: string): boolean =>
    finds.last === place &&
    prefix === '' &&
    collection.key !== '' &&
    context.group !== null &&
    finds.firsts[context.group.path] !== collection.key
  function toggle(place: string, open: boolean): void {
    toggleFindsOpen(place, !open)
    finds.last = open ? null : place
  }
</script>

{#snippet row(collection: Collection, place: string, depth: number)}
  {@const open = ui.findsOpen.includes(place)}
  <li class="collection">
    <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a row of the tree, which opens its collection -->
    <button
      type="button"
      class="col"
      data-tree
      aria-expanded={open}
      style:padding-left="calc(var(--sp-4) + {depth} * var(--sp-16))"
      onclick={() => toggle(place, open)}
    >
      <span class="chevron"><Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} /></span>
      <span class="folder"><Icon name={open ? 'folder-open' : 'folder'} size={16} /></span>
      <span class="name" title={collection.name}>{collection.name}</span>
      <span class="count">{formatNumber(context.count(collection), i18n.locale)}</span>
    </button>
    {#if open}
      <ul>
        {#each collection.children as child (child.key)}
          {#if shown(child, `${place}/${child.key}`)}
            {@render row(child, `${place}/${child.key}`, depth + 1)}
          {/if}
        {/each}
        {#each context.works(collection, place) as { entry, work } (work.key)}
          <ShelfEntry
            {entry}
            {work}
            id="{place}/{work.key}"
            depth={depth + 1}
            onmark={(key) => context.onmark(`${place}/${work.key}`, key)}
          />
        {/each}
      </ul>
      {#if offers(collection, place) && context.group}
        {@const group = context.group}
        <p class="first" style:padding-left="calc(var(--sp-8) + {depth + 1} * var(--sp-16))">
          <Link onclick={() => void finds.setFirst(group.path, collection.key)}>
            {i18n.t('finds.showFirst', { group: group.name })}
          </Link>
        </p>
      {/if}
    {/if}
  </li>
{/snippet}

{#each collections as collection (collection.key)}
  {#if shown(collection, prefix + collection.key)}
    {@render row(collection, prefix + collection.key, 0)}
  {/if}
{/each}

<style>
  .collection {
    list-style: none;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .col {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    width: 100%;
    height: var(--row-single);
    padding-right: var(--sp-8);
    border: 0;
    border-radius: var(--r-md);
    background: none;
    color: var(--color-label);
    font: var(--type-body);
    text-align: left;
    cursor: default;
  }
  .col:hover {
    background: var(--color-control-hover);
  }
  .col:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .chevron {
    display: flex;
    color: var(--color-label-tertiary);
  }
  .folder {
    display: flex;
    color: var(--color-label-secondary);
  }
  .col[aria-expanded='true'] .folder {
    color: var(--color-accent);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
  }
  .first {
    margin: 0;
    padding-top: var(--sp-4);
    padding-bottom: var(--sp-8);
    font: var(--type-caption);
  }
</style>
