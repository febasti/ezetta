<script lang="ts">
  import { matchesQuery } from '@core/bib/cite'
  import { collectionRows } from '@core/zotero/collections'
  import type { LibraryMark } from '@core/zotero/library'
  import { wordSearch } from '@core/zotero/search'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import type { MenuItem } from '../../lib/menu.svelte'
  import { roving } from '../../lib/roving'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { bibliography } from '../bibliography/bibliography.svelte'
  import { settings } from '../settings/settings.svelte'
  import { finds } from '../zotero/finds.svelte'
  import { zotero } from '../zotero/zotero.svelte'
  import { library } from './library.svelte'
  import type { ShelfPart, ShelfWork } from './library.svelte'
  import { literature } from './literature.svelte'
  import Switcher from './Switcher.svelte'
  import WorkEntry from './WorkEntry.svelte'

  /**
   * The Bibliothek: every work of the project's literature, cited or not. With Zotero the works of
   * the collection chosen for the group of the sidebar, then of each below it under the way to it;
   * without, all in one list. While something is searched for, the works whose name, title or year
   * has it, or whose marks or notes have its words, in every collection.
   */
  interface Props {
    query: string
  }
  let { query }: Props = $props()

  /** More works than this are found by a longer word. */
  const FOUND = 100
  /**
   * A long list is drawn in steps: these many rows at first, and as many more each time its end
   * comes near. A row out of sight is not laid out either (`EntryFrame`).
   */
  const STEP = 60
  let limit = $state(STEP)
  $effect(() => {
    void [library.chosenKey, library.filter, library.parts.length]
    limit = STEP
  })
  /** The parts, cut after as many works as are drawn. */
  const shown = $derived.by((): ShelfPart[] => {
    let left = limit
    const out: ShelfPart[] = []
    for (const part of library.parts) {
      if (left <= 0) break
      out.push(part.works.length <= left ? part : { ...part, works: part.works.slice(0, left) })
      left -= part.works.length
    }
    return out
  })
  const hidden = $derived(
    library.parts.reduce((sum, part) => sum + part.works.length, 0) -
      shown.reduce((sum, part) => sum + part.works.length, 0),
  )
  /** Draws more when the end of the list comes within a screen of the visible part. */
  function nearEnd(node: HTMLElement): { destroy: () => void } {
    let root: HTMLElement | null = node.parentElement
    while (root && !/(auto|scroll)/.test(getComputedStyle(root).overflowY))
      root = root.parentElement
    const observer = new IntersectionObserver(
      ([seen]) => {
        if (seen?.isIntersecting) limit += STEP
      },
      { root, rootMargin: '600px 0px' },
    )
    observer.observe(node)
    return { destroy: () => observer.disconnect() }
  }

  /** The menu of the collections: all, then each with works the filter lets through, at its depth. */
  const menu = (): MenuItem[] => [
    {
      label: i18n.t('finds.allCollections'),
      icon: 'books',
      detail: formatNumber(library.total, i18n.locale),
      checked: library.chosen === null,
      onselect: () => void finds.setCollection(library.group, null),
    },
    { separator: true },
    ...collectionRows(library.tree).flatMap(({ collection, depth }): MenuItem[] =>
      library.countOf(collection) > 0 || collection.key === library.chosenKey
        ? [
            {
              label: collection.name,
              icon: 'folder',
              depth,
              detail: formatNumber(library.countOf(collection), i18n.locale),
              checked: collection.key === library.chosenKey,
              onselect: () => void finds.setCollection(library.group, collection.key),
            },
          ]
        : [],
    ),
  ]

  const search = $derived(wordSearch(query))
  /** The works found, each with the marks of it that have the words. */
  const found = $derived.by(() => {
    if (!search) return []
    return bibliography.entries.flatMap((entry) => {
      if (!library.keeps(entry.key)) return []
      const work = finds.workOf(entry.key)
      const marks = (work?.marks ?? []).filter(
        (mark) => finds.isListed(mark) && search.has(`${mark.text} ${mark.comment}`),
      )
      return matchesQuery(entry, query) || marks.length > 0
        ? [
            {
              entry,
              work,
              marks: marks.map((mark: LibraryMark) => ({
                mark,
                bold: search.places(mark.text || mark.comment),
              })),
            },
          ]
        : []
    })
  })

  /** Opens a work at its place, or closes it; what was chosen in it closes with it. */
  function toggle(id: string): void {
    const open = finds.shelf === id
    finds.shelf = open ? null : id
    if (open && finds.chosenAt === id) finds.choose(null)
  }
  /** Under the filter of pictures only their flags stand on the edge. */
  const flagged = $derived(
    library.filter === 'pictures' ? (mark: LibraryMark) => mark.picture !== null : undefined,
  )

  const status = $derived(zotero.status)
  const when = (time: number): string =>
    new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(time)
  const rows = {
    items: 'li.work > .head',
    direction: 'vertical' as const,
    chosen: ['.head[aria-expanded=true]'],
  }
</script>

{#snippet work({ entry, work }: ShelfWork, id: string, marks: (typeof found)[number]['marks'] = [])}
  <WorkEntry
    {entry}
    {work}
    uses={literature.places.get(entry.key) ?? []}
    scope="project"
    open={finds.shelf === id}
    here={literature.citedHere.has(entry.key)}
    half="library"
    at={id}
    listed={finds.isListed}
    {flagged}
    found={marks}
    lazy
    ontoggle={() => toggle(id)}
  />
{/snippet}

<!-- A press in the list does not take the focus from the text (`finds.keepWriting`). -->
<div class="library" role="presentation" onmousedown={finds.keepWriting}>
  {#if search}
    {#if found.length > 0}
      <ul class="list" aria-label={i18n.t('literature.view.library')} use:roving={rows}>
        {#each found.slice(0, FOUND) as one (one.entry.key)}
          {@render work(one, `search/${one.entry.key}`, one.marks)}
        {/each}
      </ul>
      {#if found.length > FOUND}
        <p class="more">{i18n.t('literature.more', { count: found.length - FOUND })}</p>
      {/if}
    {:else}
      <EmptyState icon="book" title={i18n.t('library.noMatch')} />
    {/if}
  {:else}
    {#if library.zotero && library.tree.length > 0}
      <Switcher
        icon={library.chosen ? 'folder' : 'books'}
        name={library.chosenName}
        label={i18n.t('finds.collection', { name: library.chosenName })}
        items={menu}
      />
    {/if}
    {#if shown.length > 0}
      <!-- The works are one stop of the Tab key; the arrows go through them. -->
      <div class="parts" role="presentation" use:roving={rows}>
        {#each shown as part (part.key)}
          {#if part.heading}<h3 class="part" title={part.heading}>{part.heading}</h3>{/if}
          <ul
            class="list"
            aria-label={part.heading ||
              (library.zotero ? library.chosenName : i18n.t('literature.view.library'))}
          >
            {#each part.works as one (one.entry.key)}
              {@render work(one, `${part.key}/${one.entry.key}`)}
            {/each}
          </ul>
        {/each}
      </div>
      {#if hidden > 0}<div class="end" use:nearEnd></div>{/if}
    {:else if bibliography.entries.length === 0}
      <EmptyState icon="book" title={i18n.t('library.none')} />
    {:else if !library.zotero}
      <EmptyState icon="book" title={i18n.t('library.allCited')} />
    {:else}
      <EmptyState
        icon={library.chosen ? 'folder' : 'books'}
        title={i18n.t(`library.empty.${library.filter}`)}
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
      {:else if finds.on && status?.state !== 'connected'}
        <Link onclick={() => settings.show('bibliography')}>{i18n.t('finds.stuck')}</Link>
      {/if}
      {#if library.zotero && library.filter === 'all' && library.outside > 0}
        <span
          >{i18n.t(library.chosen ? 'library.outside' : 'library.outsideAll', {
            count: library.outside,
          })}</span
        >
      {/if}
      {#if !finds.on}
        <Link onclick={() => settings.show('bibliography')}>{i18n.t('library.setup')}</Link>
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
  .list {
    margin: 0;
    padding: 0;
    list-style: none;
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
  .end {
    height: 1px;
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
  .foot:empty {
    display: none;
  }
</style>
