<script lang="ts">
  import { orderWorks, WORK_ORDERS } from '@core/bib/literature'
  import type { WorkOrder } from '@core/bib/literature'
  import { matchesQuery } from '@core/bib/cite'
  import type { BibEntry } from '@core/bib/bibtex'
  import { PRINTED_LISTS } from '@core/bib/lists'
  import { TITELEI } from '@core/project/paths'
  import { onMount, tick } from 'svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import { openDropdown } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import {
    LIBRARY_FILTERS,
    LITERATURE_VIEWS,
    setLibraryFilter,
    setLiteratureOrder,
    setLiteratureScope,
    setLiteratureView,
    ui,
  } from '../../lib/ui.svelte'
  import type { Scope } from '../../lib/ui.svelte'
  import Icon from '../../ui/Icon.svelte'
  import type { IconName } from '../../ui/Icon.svelte'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import TextField from '../../ui/kit/TextField.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { settings } from '../settings/settings.svelte'
  import { editor } from '../editor/editorSession.svelte'
  import FitsPanel from '../passages/FitsPanel.svelte'
  import { fits } from '../passages/fits.svelte'
  import { passages } from '../passages/passages.svelte'
  import { project } from '../sidebar/project.svelte'
  import { finds } from '../zotero/finds.svelte'
  import { zotero } from '../zotero/zotero.svelte'
  import LibraryView from './LibraryView.svelte'
  import { library } from './library.svelte'
  import { literature } from './literature.svelte'
  import OpenMarks from './OpenMarks.svelte'
  import Switcher from './Switcher.svelte'
  import WorkEntry from './WorkEntry.svelte'

  /**
   * The Literatur tab in two halves. Zitiert: the works cited in the open sheet, the group or the
   * project, chosen in a menu over the list; on top what is still open, then the works, each an
   * entry that opens to the places it is cited at. Bibliothek: every work of the literature, cited
   * or not (`LibraryView`). Both can be searched and put in another order.
   */
  const SCOPES: readonly { scope: Scope; icon: IconName }[] = [
    { scope: 'sheet', icon: 'file' },
    { scope: 'group', icon: 'folder' },
    { scope: 'project', icon: 'books' },
  ]
  $effect(() => void zotero.refresh())
  finds.follow()
  onMount(() => void passages.refresh())
  const inLibrary = $derived(ui.literatureView === 'library')
  function swapView(view: (typeof LITERATURE_VIEWS)[number]): void {
    query = null
    setLiteratureView(view)
  }

  /** What each scope is called: the sheet as the app names it, the group, the project's title. */
  const scopeName = (scope: Scope): string => {
    const title = project.snapshot?.title ?? ''
    if (scope === 'sheet') return editor.path ? project.sheetLabel(editor.path) : ''
    if (scope === 'project') return title
    if (project.selectedGroup === TITELEI) return title
    return project.currentGroup?.name ?? title
  }
  const scopeItems = (): MenuItem[] =>
    SCOPES.map(({ scope, icon }) => ({
      label: i18n.t(`literature.scope.${scope}`),
      name: scopeName(scope),
      icon,
      detail: formatNumber(literature.counts[scope], i18n.locale),
      checked: ui.literatureScope === scope,
      onselect: () => setLiteratureScope(scope),
    }))
  const scope = $derived(SCOPES.find((one) => one.scope === ui.literatureScope)!)

  /** The filter of the Bibliothek: with Zotero four, without it two. */
  const filterItems = (): MenuItem[] =>
    LIBRARY_FILTERS.filter(
      (filter) => library.zotero || filter === 'all' || filter === 'uncited',
    ).map((filter) => ({
      label: i18n.t(`library.filter.${filter}`),
      checked: library.filter === filter,
      onselect: () => setLibraryFilter(filter),
    }))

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

  /** The entry that is open, by its key: one at a time. */
  let openKey = $state<string | null>(null)
  const toggle = (key: string): void => void (openKey = openKey === key ? null : key)

  /** In the Bibliothek there is no order of the text: most of it is not in the text. */
  const orderItems = (): MenuItem[] =>
    WORK_ORDERS.filter((order) => !inLibrary || order !== 'text').map((order: WorkOrder) => ({
      label: i18n.t(`literature.order.${order}`),
      checked:
        ui.literatureOrder === order ||
        (inLibrary && order === 'name' && ui.literatureOrder === 'text'),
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

{#if fits.asked}
  <FitsPanel />
{:else}
  <div class="literature" role="tabpanel" aria-label={i18n.t('literature.title')}>
    <header>
      <Segmented
        label={i18n.t('literature.views')}
        size="sm"
        stretch
        options={LITERATURE_VIEWS.map((view) => ({
          value: view,
          label: i18n.t(`literature.view.${view}`),
        }))}
        value={ui.literatureView}
        onchange={swapView}
      />
      <!-- How much is listed, and what chooses, finds and orders it; the search takes the place of the count. -->
      <div class="line" role="presentation" onmousedown={finds.keepWriting}>
        {#if query === null}
          <p class="summary">
            {#if inLibrary}
              {library.line}
            {:else}
              {i18n.t('stats.works', { count: known.length })},
              {i18n.t('literature.citations', { count: total })}
            {/if}
          </p>
          {#if inLibrary}
            <IconButton
              icon="filter"
              size="sm"
              label={i18n.t('library.filter')}
              pressed={library.filter !== 'all'}
              onclick={(event) => openDropdown(event.currentTarget as HTMLElement, filterItems())}
            />
          {/if}
          {#if passages.ready && editor.path && project.mode === 'editor'}
            <IconButton
              icon="bulb"
              size="sm"
              label={i18n.t('fits.title')}
              onclick={() => void fits.ask()}
            />
          {/if}
          <IconButton
            icon="search"
            size="sm"
            label={i18n.t(inLibrary ? 'library.search' : 'literature.search')}
            onclick={() => void search()}
          />
        {:else}
          <div class="field" bind:this={field}>
            <TextField
              size="sm"
              value={query}
              label={i18n.t(inLibrary ? 'library.search' : 'literature.search')}
              placeholder={i18n.t(
                inLibrary && library.zotero ? 'library.searchHint' : 'literature.searchHint',
              )}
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
        <IconButton
          icon="sort"
          size="sm"
          label={i18n.t('literature.order')}
          pressed={ui.literatureOrder !== 'name' && !(inLibrary && ui.literatureOrder === 'text')}
          onclick={(event) => openDropdown(event.currentTarget as HTMLElement, orderItems())}
        />
      </div>
      {#if filesProblem}{@render filesLine()}{/if}
    </header>

    <div class="body" use:scrollbar>
      {#if inLibrary}
        <LibraryView query={query ?? ''} />
      {:else}
        {#if !searching}
          <Switcher
            icon={scope.icon}
            kind={i18n.t(`literature.scope.${scope.scope}`)}
            name={scopeName(scope.scope)}
            label={i18n.t('literature.scopeLabel', {
              kind: i18n.t(`literature.scope.${scope.scope}`),
              name: scopeName(scope.scope),
            })}
            items={scopeItems}
          />
        {/if}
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
                work={finds.workOf(work.key)}
                uses={work.uses}
                scope={ui.literatureScope}
                open={openKey === work.key}
                here={ui.literatureScope !== 'sheet' && literature.citedHere.has(work.key)}
                sheets={ui.literatureScope !== 'sheet'}
                half="cited"
                at="cited/{work.key}"
                ontoggle={() => toggle(work.key)}
              />
            {/each}
          </ul>
        {/each}
        {#if works.length === 0}
          <EmptyState
            icon="book"
            title={i18n.t(
              searching
                ? 'literature.noMatch'
                : ui.literatureScope === 'sheet'
                  ? 'literature.emptySheet'
                  : 'literature.empty',
            )}
          />
        {/if}
      {/if}
      {#if !filesProblem && !searching}{@render filesLine()}{/if}
    </div>
  </div>
{/if}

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
  h3 {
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
</style>
