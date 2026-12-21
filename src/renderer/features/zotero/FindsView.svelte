<script lang="ts">
  import { tick } from 'svelte'
  import { byName } from '@core/bib/literature'
  import { referenceParts } from '@core/bib/reference'
  import {
    collectionRows,
    collectionTree,
    findCollection,
    partsOf,
    pathTo,
    placesOf,
    worksBelow,
  } from '@core/zotero/collections'
  import type { BibEntry } from '@core/bib/bibtex'
  import type { MarkedWork } from '@core/zotero/library'
  import type { Collection } from '@core/zotero/collections'
  import { wordSearch } from '@core/zotero/search'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import { menuState, openDropdown } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import { roving } from '../../lib/roving'
  import Icon from '../../ui/Icon.svelte'
  import { ui } from '../../lib/ui.svelte'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { bibliography } from '../bibliography/bibliography.svelte'
  import { settings } from '../settings/settings.svelte'
  import { project } from '../sidebar/project.svelte'
  import { finds } from './finds.svelte'
  import MarkRow from './MarkRow.svelte'
  import ShelfEntry from './ShelfEntry.svelte'
  import { zotero } from './zotero.svelte'

  /**
   * What could be cited: the works with marks of one collection of the writer's Zotero, chosen for
   * the group of the sidebar, then of each below it under the way to it; each with the edge of its
   * book. Or of all collections.
   * While something is searched for, the marks that have it in their words or their comment.
   */
  interface Props {
    query: string
  }
  let { query }: Props = $props()

  /** More than this is found by a longer word. */
  const FOUND = 100

  const language = $derived(project.snapshot?.language ?? 'de')
  const nameOf = (key: string): string => {
    const entry = bibliography.lookup(key)
    const parts = entry && referenceParts(entry, language)
    return parts ? `${parts.name} ${parts.year}`.trim() : key
  }
  const listed = finds.isListed

  /** How many listed marks each work has. */
  const listedOf = $derived(
    new Map(
      (finds.library?.works ?? []).map((work) => [work.key, work.marks.filter(listed).length]),
    ),
  )
  const tree = $derived(
    finds.library ? collectionTree(finds.library, i18n.t('finds.loose')) : ([] as Collection[]),
  )
  const counts = $derived.by(() => {
    const out: [Collection, number][] = []
    const walk = (list: readonly Collection[]): void => {
      for (const node of list) {
        let sum = 0
        for (const work of worksBelow(node)) sum += listedOf.get(work) ?? 0
        out.push([node, sum])
        walk(node.children)
      }
    }
    walk(tree)
    return new Map(out)
  })
  const countOf = (node: Collection): number => counts.get(node) ?? 0
  /** All listed marks, each once, however many collections their works are in. */
  const total = $derived([...listedOf.values()].reduce((sum, count) => sum + count, 0))

  /**
   * The collection shown: the one chosen for the group of the sidebar (also for "Alle Blätter"
   * and the Titelei, each its own), or all where none is chosen, or the chosen one is gone.
   */
  const group = $derived(project.selectedGroup)
  const chosenKey = $derived(finds.collections[group] ?? null)
  const chosen = $derived(chosenKey === null ? null : findCollection(tree, chosenKey))
  const chosenName = $derived(
    chosen ? pathTo(tree, chosen.key).join(' › ') : i18n.t('finds.allCollections'),
  )
  /** The works of the chosen collection, then of each below it under the way to it. */
  const parts = $derived(
    partsOf(tree, chosen).flatMap(({ collection, path }) => {
      const works = worksOf(collection)
      return works.length > 0 ? [{ collection, heading: path.join(' › '), works }] : []
    }),
  )
  function worksOf(collection: Collection): { entry: BibEntry; work: MarkedWork }[] {
    const place = collection.key
    return byName(collection.works.flatMap((key) => bibliography.lookup(key) ?? [])).flatMap(
      (entry) => {
        const work = finds.workOf(entry.key)
        const shows =
          work && ((listedOf.get(work.key) ?? 0) > 0 || finds.shelf === `${place}/${work.key}`)
        return shows ? [{ entry, work }] : []
      },
    )
  }
  let switcher = $state<HTMLElement>()
  /** The menu of the collections: all, then each with listed marks, at its depth. */
  const menu = (): MenuItem[] => [
    {
      label: i18n.t('finds.allCollections'),
      icon: 'books',
      detail: formatNumber(total, i18n.locale),
      checked: chosen === null,
      onselect: () => void finds.setCollection(group, null),
    },
    { separator: true },
    ...collectionRows(tree).flatMap(({ collection, depth }): MenuItem[] =>
      countOf(collection) > 0 || collection.key === chosenKey
        ? [
            {
              label: collection.name,
              icon: 'folder',
              depth,
              detail: formatNumber(countOf(collection), i18n.locale),
              checked: collection.key === chosenKey,
              onselect: () => void finds.setCollection(group, collection.key),
            },
          ]
        : [],
    ),
  ]

  /** Where a work is kept, for the search: "in Großstadt › Theorie". */
  const places = $derived(placesOf(tree))
  const whereOf = (work: string): string => {
    const paths = (places.get(work) ?? []).map((path) => path.join(' › '))
    return paths.length === 0
      ? nameOf(work)
      : i18n.t('finds.where', {
          work: nameOf(work),
          places: new Intl.ListFormat(i18n.locale, { type: 'conjunction' }).format(paths),
        })
  }

  const search = $derived(wordSearch(query))
  const found = $derived.by(() => {
    if (!search) return []
    return (finds.library?.works ?? []).flatMap((work) => {
      const whole = search.has(nameOf(work.key))
      return work.marks
        .filter((mark) => listed(mark) && (whole || search.has(`${mark.text} ${mark.comment}`)))
        .map((mark) => ({ mark, work: work.key }))
    })
  })

  let body = $state<HTMLElement>()
  async function lead(place: string, key: string): Promise<void> {
    finds.shelf = place
    if (finds.chosen !== key || finds.chosenAt !== place) finds.choose(key, place)
    await tick()
    body
      ?.querySelector(`[data-place="${CSS.escape(place)}"] [data-mark="${key}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }

  const status = $derived(zotero.status)
  const when = (time: number): string =>
    new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(time)
  const rows = {
    items: '[data-row]',
    direction: 'vertical' as const,
    chosen: ['[aria-expanded=true]'],
  }
</script>

<div class="finds" role="presentation" bind:this={body} onmousedown={finds.keepWriting}>
  {#if search}
    {#if found.length > 0}
      <ul class="rows" aria-label={i18n.t('finds.marks')} use:roving={rows}>
        {#each found.slice(0, FOUND) as { mark, work } (mark.key)}
          <MarkRow
            {mark}
            at="search"
            source={whereOf(work)}
            bold={search.places(mark.text || mark.comment)}
          />
        {/each}
      </ul>
      {#if found.length > FOUND}
        <p class="more">
          {i18n.t('finds.more', { count: formatNumber(found.length - FOUND, i18n.locale) })}
        </p>
      {/if}
    {:else}
      <EmptyState icon="flag" title={i18n.t('finds.noMatch')} />
    {/if}
  {:else}
    {#if finds.library && tree.length > 0}
      <!-- The collection shown, chosen in a menu: as the sheet list switches its group. -->
      <div class="switch">
        <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the name of the collection shown, which opens the menu of collections -->
        <button
          type="button"
          class="switcher"
          aria-haspopup="menu"
          aria-expanded={menuState.current !== null && menuState.current.opener === switcher}
          aria-label={i18n.t('finds.collection', { name: chosenName })}
          bind:this={switcher}
          title={chosenName}
          onclick={(event) => openDropdown(event.currentTarget, menu, { wide: true })}
        >
          <Icon name={chosen ? 'folder' : 'books'} size={16} />
          <span class="name">{chosenName}</span>
          <Icon name="chevron-down" size={14} />
        </button>
      </div>
    {/if}
    {#if parts.length > 0}
      <!-- The works are one stop of the Tab key; the arrows go through them. -->
      <div
        class="parts"
        role="presentation"
        use:roving={{
          items: 'li.work > .head',
          direction: 'vertical',
          chosen: ['.head[aria-expanded=true]'],
        }}
      >
        {#each parts as part (part.collection.key)}
          {#if part.heading}<h3 class="part" title={part.heading}>{part.heading}</h3>{/if}
          <ul aria-label={part.heading || chosenName}>
            {#each part.works as { entry, work } (work.key)}
              <ShelfEntry
                {entry}
                {work}
                id="{part.collection.key}/{work.key}"
                onmark={(key) => void lead(`${part.collection.key}/${work.key}`, key)}
              />
            {/each}
          </ul>
        {/each}
      </div>
    {:else if chosen && finds.library && finds.library.works.length > 0}
      <EmptyState icon="folder" title={i18n.t('finds.emptyCollection')} />
    {:else if finds.library && status?.state !== 'reading'}
      <EmptyState
        icon="flag"
        title={i18n.t(
          finds.library.works.length === 0
            ? 'finds.none'
            : ui.findsFilter === 'pictures'
              ? 'finds.noPictures'
              : 'finds.allUsed',
        )}
      />
    {/if}
    <div class="foot">
      {#if status?.state === 'reading'}
        <span
          >{status.reading
            ? i18n.t('settings.zotero.reading', {
                done: formatNumber(status.reading.done, i18n.locale),
                of: formatNumber(status.reading.of, i18n.locale),
              })
            : i18n.t('settings.zotero.asking')}</span
        >
      {:else if status?.state === 'closed'}
        <span
          >{status.readAt === null
            ? i18n.t('settings.zotero.closed')
            : i18n.t('finds.closed', { when: when(status.readAt) })}</span
        >
        <Link onclick={() => void finds.show(null)}>{i18n.t('finds.openZotero')}</Link>
      {:else if status?.state !== 'connected'}
        <Link onclick={() => settings.show('bibliography')}>{i18n.t('finds.stuck')}</Link>
      {/if}
      {#if finds.library && finds.library.unmatched.works > 0}
        <span
          >{i18n.t('finds.unmatched', {
            count: formatNumber(finds.library.unmatched.works, i18n.locale),
          })}</span
        >
      {/if}
    </div>
  {/if}
</div>

<style>
  h3,
  .more {
    margin: 0;
    padding: var(--sp-8) var(--sp-8) var(--sp-4);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* The switcher stays over the list while it scrolls, as the name of a group does. */
  .switch {
    position: sticky;
    top: calc(-1 * var(--sp-4));
    z-index: 2;
    margin: calc(-1 * var(--sp-4)) 0 var(--sp-4);
    padding-top: var(--sp-4);
    background: var(--color-sidebar);
  }
  .switcher {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    width: 100%;
    height: var(--control-md);
    padding: 0 var(--sp-8);
    border: 0;
    border-radius: var(--r-md);
    background: var(--color-control);
    color: var(--color-label-secondary);
    text-align: left;
    cursor: default;
    transition: background var(--duration);
  }
  .switcher:hover,
  .switcher[aria-expanded='true'] {
    background: var(--color-control-hover);
  }
  .switcher:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .switcher .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--color-label);
    font: var(--type-emphasis);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The way to a collection below the chosen one, over its works: it stays at the top while they
     scroll by, under the switcher, until the next one takes its place. */
  .part {
    position: sticky;
    top: calc(var(--control-md) + var(--sp-4));
    z-index: 1;
    overflow: hidden;
    background: var(--color-sidebar);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .foot {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: var(--sp-12) var(--sp-8) 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
</style>
