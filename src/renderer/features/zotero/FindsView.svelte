<script lang="ts">
  import { tick } from 'svelte'
  import { byName } from '@core/bib/literature'
  import { referenceParts } from '@core/bib/reference'
  import { collectionTree, findCollection, placesOf, worksBelow } from '@core/zotero/collections'
  import type { Collection } from '@core/zotero/collections'
  import { wordSearch } from '@core/zotero/search'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import { roving } from '../../lib/roving'
  import { ui } from '../../lib/ui.svelte'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { bibliography } from '../bibliography/bibliography.svelte'
  import { settings } from '../settings/settings.svelte'
  import { project } from '../sidebar/project.svelte'
  import { finds } from './finds.svelte'
  import MarkRow from './MarkRow.svelte'
  import CollectionTree from './CollectionTree.svelte'
  import type { TreeContext } from './CollectionTree.svelte'
  import { zotero } from './zotero.svelte'

  /**
   * What could be cited: the works with marks, in the collections the writer keeps them in in
   * Zotero, each with the edge of its book; the group's own collection first, where it has one.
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
  /** The group that is chosen in the sidebar: a collection can be shown first in it. */
  const group = $derived.by(() => {
    const node = project.node(project.selectedGroup)
    return node?.kind === 'group' ? { path: node.path, name: node.name } : null
  })
  const pinned = $derived.by(() => {
    const key = group ? finds.firsts[group.path] : undefined
    return key ? findCollection(tree, key) : null
  })
  const context: TreeContext = {
    count: (node) => counts.get(node) ?? 0,
    works: (node, place) =>
      byName(node.works.flatMap((key) => bibliography.lookup(key) ?? [])).flatMap((entry) => {
        const work = finds.workOf(entry.key)
        const shows =
          work && ((listedOf.get(work.key) ?? 0) > 0 || finds.shelf === `${place}/${work.key}`)
        return shows ? [{ entry, work }] : []
      }),
    onmark: (place, key) => void lead(place, key),
    get group() {
      return group
    },
  }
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

  /** In the tree the arrows to the right and left open and close, as in Zotero's own. */
  function treeKeys(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    const item = event.target as HTMLElement
    if (!item.matches(TREE_ITEMS)) return
    event.preventDefault()
    const open = item.getAttribute('aria-expanded') === 'true'
    if (event.key === 'ArrowRight') {
      if (!open) item.click()
      return
    }
    if (open) {
      item.click()
      return
    }
    // To the collection it is in.
    item.parentElement?.parentElement
      ?.closest('li.collection')
      ?.querySelector<HTMLElement>(':scope > .col')
      ?.focus()
  }

  const status = $derived(zotero.status)
  const when = (time: number): string =>
    new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(time)
  const rows = {
    items: '[data-row]',
    direction: 'vertical' as const,
    chosen: ['[aria-expanded=true]'],
  }
  /** The rows of the tree: the collections, and the first lines of the works in them. */
  const TREE_ITEMS = '.col, li.work > .head'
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
    {#if tree.some((node) => context.count(node) > 0 || finds.shelf !== null)}
      <!-- The tree is one stop of the Tab key; the arrows go through it and open and close. -->
      <div
        class="tree"
        role="presentation"
        use:roving={{
          items: TREE_ITEMS,
          direction: 'vertical',
          chosen: ['.col[aria-expanded=true]'],
        }}
        onkeydown={treeKeys}
      >
        {#if pinned && group && (context.count(pinned) > 0 || finds.shelf?.startsWith(`pin:${pinned.key}/`))}
          <div class="pinned">
            <h3>{i18n.t('finds.forGroup', { group: group.name })}</h3>
            <Link onclick={() => void finds.setFirst(group.path, null)}
              >{i18n.t('finds.unpin')}</Link
            >
          </div>
          <ul aria-label={i18n.t('finds.forGroup', { group: group.name })}>
            <CollectionTree collections={[pinned]} prefix="pin:" {context} />
          </ul>
          <h3>{i18n.t('finds.allCollections')}</h3>
        {/if}
        <ul aria-label={i18n.t('finds.allCollections')}>
          <CollectionTree collections={tree} {context} />
        </ul>
      </div>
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
  .pinned {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    padding-right: var(--sp-8);
    font: var(--type-caption);
  }
  .pinned + ul + h3 {
    padding-top: var(--sp-16);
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
