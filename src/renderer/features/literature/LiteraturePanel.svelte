<script lang="ts">
  import { byName, orderWorks, WORK_ORDERS } from '@core/bib/literature'
  import type { WorkOrder } from '@core/bib/literature'
  import { matchesQuery } from '@core/bib/cite'
  import type { BibEntry } from '@core/bib/bibtex'
  import { PRINTED_LISTS } from '@core/bib/lists'
  import { tick } from 'svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import { openDropdown } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import {
    FINDS_FILTERS,
    setFindsFilter,
    setLiteratureOrder,
    setLiteratureScope,
    setLiteratureView,
    ui,
  } from '../../lib/ui.svelte'
  import Icon from '../../ui/Icon.svelte'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import TextField from '../../ui/kit/TextField.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { bibliography } from '../bibliography/bibliography.svelte'
  import { settings } from '../settings/settings.svelte'
  import { project } from '../sidebar/project.svelte'
  import { literature } from './literature.svelte'
  import { finds } from '../zotero/finds.svelte'
  import FindsView from '../zotero/FindsView.svelte'
  import { zotero } from '../zotero/zotero.svelte'
  import OpenMarks from './OpenMarks.svelte'
  import WorkEntry from './WorkEntry.svelte'

  /**
   * The works cited in the open sheet, the group or the project. On top what is still open, then
   * the works, each an entry that opens to the places it is cited at; they can be searched and put
   * in another order. In the project the works of the bibliography that are not cited yet stand at
   * the end, folded.
   */
  const SCOPES = ['sheet', 'group', 'project'] as const
  $effect(() => void zotero.refresh())
  finds.follow()
  /** The marks from Zotero in place of what is cited; without Zotero the tab has only the one view. */
  const showsFinds = $derived(finds.on && ui.literatureView === 'finds')
  /** How many marks the view of the finds lists. */
  const listed = $derived(
    (finds.library?.works ?? []).reduce(
      (sum, work) =>
        sum + (ui.findsFilter === 'all' ? work.marks.length : finds.openOf(work).length),
      0,
    ),
  )
  function swapView(): void {
    query = null
    setLiteratureView(showsFinds ? 'cited' : 'finds')
  }
  /** A library can hold thousands of works; more than this is found by the search. */
  const UNCITED_SHOWN = 100

  const summary = $derived(literature.summary)
  /** The works the bibliography has; a key it does not have is something open. */
  const known = $derived(
    summary.works.flatMap((work) => (work.entry ? [{ ...work, entry: work.entry }] : [])),
  )
  const unknown = $derived(summary.works.filter((work) => !work.entry))
  const total = $derived(known.reduce((sum, work) => sum + work.count, 0))
  const isOpen = $derived(summary.missing.length + summary.checks.length + unknown.length > 0)

  /** What is searched for; null while the search is closed. */
  let query = $state<string | null>(null)
  let field = $state<HTMLElement>()
  const searching = $derived((query ?? '').trim() !== '')
  const matches = (entry: BibEntry): boolean => !searching || matchesQuery(entry, query ?? '')

  const works = $derived(
    orderWorks(known, ui.literatureOrder).flatMap((work) =>
      work.entry && matches(work.entry) ? [{ ...work, entry: work.entry }] : [],
    ),
  )
  type Work = (typeof works)[number]
  /**
   * The works under the lists the PDF prints them in, when one of them is in a list of sources
   * (its literature file says so): the sources first, the literature last. In another order than by
   * name they are one list, since that order runs through all of them.
   */
  const parts = $derived.by((): { title: string | null; works: Work[] }[] => {
    if (ui.literatureOrder !== 'name' || !known.some((work) => work.entry.list))
      return [{ title: null, works }]
    return PRINTED_LISTS.map((list) => ({
      title: i18n.t(`workList.${list}`),
      works: works.filter((work) => (work.entry.list ?? 'literature') === list),
    })).filter((part) => part.works.length > 0)
  })

  /** The works of the bibliography that the project does not cite, by name. */
  const uncited = $derived.by(() => {
    if (ui.literatureScope !== 'project') return []
    const cited = new Set(summary.works.map((work) => work.key))
    return byName(bibliography.entries.filter((e) => !cited.has(e.key) && matches(e)))
  })
  let uncitedOpen = $state(false)

  /** The entry that is open, by its key: one at a time. */
  let openKey = $state<string | null>(null)
  const toggle = (key: string): void => void (openKey = openKey === key ? null : key)

  const orderItems = (): MenuItem[] =>
    WORK_ORDERS.map((order: WorkOrder) => ({
      label: i18n.t(`literature.order.${order}`),
      checked: ui.literatureOrder === order,
      onselect: () => setLiteratureOrder(order),
    }))

  async function search(): Promise<void> {
    query = ''
    await tick()
    field?.querySelector('input')?.focus()
  }

  /** The project's literature files, and how many of them are gone. */
  const files = $derived(project.snapshot?.bibliographyFiles ?? [])
  const lost = $derived(files.filter((file) => file.missing).length)
  const nameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path
  /** The one file by its name, several by their number. */
  const filesLabel = $derived(
    files.length === 0
      ? i18n.t('literature.files.none')
      : files.length === 1
        ? lost > 0
          ? i18n.t('literature.files.missing', { name: nameOf(files[0]!.path) })
          : nameOf(files[0]!.path)
        : lost > 0
          ? i18n.t('literature.files.someMissing', { count: files.length, lost })
          : i18n.t('literature.files.count', { count: files.length }),
  )
  /** Something is wrong with the files: that is said at the top, and not at the end. */
  const filesProblem = $derived(lost > 0 || files.length === 0)
</script>

{#snippet filesLine()}
  <!-- Where the works come from: it leads to the list of the files in the settings. -->
  <p class="files" class:problem={filesProblem}>
    {#if lost > 0}<Icon name="warning" size={12} />{/if}
    <Link onclick={() => settings.show('bibliography')}>{filesLabel}</Link>
  </p>
{/snippet}

<div class="literature" role="tabpanel" aria-label={i18n.t('literature.title')}>
  <header>
    {#if showsFinds}
      <Segmented
        label={i18n.t('finds.marks')}
        size="sm"
        stretch
        options={FINDS_FILTERS.map((filter) => ({
          value: filter,
          label: i18n.t(`finds.filter.${filter}`),
        }))}
        value={ui.findsFilter}
        onchange={setFindsFilter}
      />
    {:else}
      <Segmented
        label={i18n.t('literature.scope')}
        size="sm"
        stretch
        options={SCOPES.map((scope) => ({
          value: scope,
          label: i18n.t(`literature.scope.${scope}`),
        }))}
        value={ui.literatureScope}
        onchange={setLiteratureScope}
      />
    {/if}
    <!-- How much is listed, and what finds and orders it; the search takes the place of the count. -->
    <div class="line">
      {#if query === null}
        <p class="summary">
          {#if showsFinds}
            {i18n.t(ui.findsFilter === 'all' ? 'finds.count' : 'finds.open', {
              count: formatNumber(listed, i18n.locale),
            })}
          {:else}
            {i18n.t('stats.works', { count: known.length })},
            {i18n.t('literature.citations', { count: total })}
          {/if}
        </p>
        {#if finds.on}
          <!-- The press leaves the caret in the text: what fits there is what the view begins with. -->
          <span role="presentation" onmousedown={finds.keepWriting}>
            <IconButton
              icon="flag"
              size="sm"
              label={i18n.t('finds.title')}
              pressed={showsFinds}
              onclick={swapView}
            />
          </span>
        {/if}
        <IconButton
          icon="search"
          size="sm"
          label={i18n.t(showsFinds ? 'finds.search' : 'literature.search')}
          onclick={() => void search()}
        />
      {:else}
        <div class="field" bind:this={field}>
          <TextField
            size="sm"
            value={query}
            label={i18n.t(showsFinds ? 'finds.search' : 'literature.search')}
            placeholder={i18n.t(showsFinds ? 'finds.searchHint' : 'literature.searchHint')}
            onvalue={(value) => (query = value)}
            onkeydown={(event) => {
              if (event.key !== 'Escape') return
              event.stopPropagation()
              query = null
            }}
          />
        </div>
        <IconButton
          icon="x"
          size="sm"
          label={i18n.t('literature.searchClose')}
          onclick={() => (query = null)}
        />
      {/if}
      {#if !showsFinds}
        <IconButton
          icon="sort"
          size="sm"
          label={i18n.t('literature.order')}
          pressed={ui.literatureOrder !== 'name'}
          onclick={(event) => openDropdown(event.currentTarget as HTMLElement, orderItems())}
        />
      {/if}
    </div>
    {#if filesProblem && !showsFinds}{@render filesLine()}{/if}
  </header>

  <div class="body" use:scrollbar>
    {#if showsFinds}
      <FindsView query={query ?? ''} />
    {:else}
      {#if isOpen && !searching}
        <OpenMarks
          missing={summary.missing}
          checks={summary.checks}
          unknown={unknown.flatMap((work) => work.uses)}
          keys={unknown.map((work) => work.key).join(', ')}
        />
      {/if}

      {#each parts as part (part.title)}
        {#if part.title}<h3>{part.title}</h3>{/if}
        <ul class="works" aria-label={part.title ?? i18n.t('literature.works')}>
          {#each part.works as work (work.key)}
            <WorkEntry
              entry={work.entry}
              uses={work.uses}
              open={openKey === work.key}
              here={ui.literatureScope !== 'sheet' && literature.citedHere.has(work.key)}
              sheets={ui.literatureScope !== 'sheet'}
              ontoggle={() => toggle(work.key)}
            />
          {/each}
        </ul>
      {/each}
      {#if works.length === 0 && (!searching || uncited.length === 0)}
        <EmptyState
          icon="book"
          title={i18n.t(searching ? 'literature.noMatch' : 'literature.empty')}
        />
      {/if}

      {#if uncited.length > 0}
        <!-- What was read and is not cited yet. While something is searched for it is open, so the
           search finds every work of the bibliography. -->
        <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the name of a part of the list, which opens it -->
        <button
          type="button"
          class="fold"
          aria-expanded={uncitedOpen || searching}
          disabled={searching}
          onclick={() => (uncitedOpen = !uncitedOpen)}
        >
          {i18n.t('literature.uncited')}
          <span class="number">{i18n.t('stats.works', { count: uncited.length })}</span>
          {#if !searching}<Icon
              name={uncitedOpen ? 'chevron-down' : 'chevron-right'}
              size={12}
            />{/if}
        </button>
        {#if uncitedOpen || searching}
          <ul class="works" aria-label={i18n.t('literature.uncited')}>
            {#each uncited.slice(0, UNCITED_SHOWN) as entry (entry.key)}
              <WorkEntry {entry} open={openKey === entry.key} ontoggle={() => toggle(entry.key)} />
            {/each}
          </ul>
          {#if uncited.length > UNCITED_SHOWN}
            <p class="more">
              {i18n.t('literature.more', { count: uncited.length - UNCITED_SHOWN })}
            </p>
          {/if}
        {/if}
      {/if}

      {#if !filesProblem && !searching}{@render filesLine()}{/if}
    {/if}
  </div>
</div>

<style>
  .literature {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  header {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--sp-8);
    padding: var(--sp-12) var(--inset-pane) var(--sp-8);
  }
  .line {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    min-height: var(--control-sm);
  }
  .summary {
    flex: 1;
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .field {
    flex: 1;
    min-width: 0;
  }
  .files {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .files.problem {
    color: var(--color-warning);
  }
  .body {
    flex: 1;
    min-height: 0;
    padding: var(--sp-4) var(--sp-8) var(--sp-16);
    overflow-y: auto;
  }
  .body .files {
    padding: var(--sp-12) var(--sp-8) 0;
  }
  /* The names of the parts are quiet: the names that count are those of the works. */
  h3,
  .fold,
  .more {
    margin: 0;
    padding: var(--sp-8) var(--sp-8) var(--sp-4);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .works + h3 {
    padding-top: var(--sp-12);
  }
  .works {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .fold {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    width: 100%;
    margin-top: var(--sp-8);
    border: 0;
    border-radius: var(--r-md);
    background: none;
    text-align: left;
    cursor: default;
  }
  .fold:hover:not(:disabled) {
    color: var(--color-label);
  }
  .fold:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .number {
    flex: 1;
    text-align: right;
  }
</style>
