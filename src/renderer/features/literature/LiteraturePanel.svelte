<script lang="ts">
  import Icon from '../../ui/Icon.svelte'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import { PRINTED_LISTS } from '@core/bib/lists'
  import type { PrintedList } from '@core/bib/lists'
  import { referencePieces } from '@core/bib/reference'
  import { i18n } from '../../i18n/i18n.svelte'
  import { setLiteratureScope, ui } from '../../lib/ui.svelte'
  import { settings } from '../settings/settings.svelte'
  import { project } from '../sidebar/project.svelte'
  import { literature } from './literature.svelte'
  import LiteratureRow from './LiteratureRow.svelte'
  import { scrollbar } from '../../ui/scrollbar'

  const SCOPES = ['sheet', 'group', 'project'] as const

  const language = $derived(project.snapshot?.language ?? 'de')
  const summary = $derived(literature.summary)
  const open = $derived(summary.missing.length + summary.checks.length > 0)
  /** The project's literature files, and how many of them are gone. */
  const files = $derived(project.snapshot?.bibliographyFiles ?? [])
  const lost = $derived(files.filter((file) => file.missing).length)
  const nameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path
  /** What the line under the count says: the one file by its name, several by their number. */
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
  type Work = (typeof summary.works)[number]
  /**
   * The works under the lists the PDF prints them in, when one of them is in a list of sources
   * (its literature file says so): the sources first, the literature last. Otherwise one list.
   */
  const parts = $derived.by((): { list: PrintedList; works: Work[] }[] | null => {
    if (!summary.works.some((work) => work.entry?.list)) return null
    return PRINTED_LISTS.map((list) => ({
      list,
      works: summary.works.filter((work) => (work.entry?.list ?? 'literature') === list),
    })).filter((part) => part.works.length > 0)
  })
</script>

<!-- The works as a list of references: each in full, with how often it is cited. -->
{#snippet worksList(works: readonly Work[], label: string)}
  <ul class="works" aria-label={label}>
    {#each works as work (work.key)}
      {@const here = ui.literatureScope !== 'sheet' && literature.citedHere.has(work.key)}
      <li class="work">
        <span
          class="dot"
          class:here
          title={here ? i18n.t('literature.here') : undefined}
          aria-hidden="true"
        ></span>
        {#if work.entry}
          <p class="reference selectable">
            {#each referencePieces(work.entry, language) as piece, i (i)}{#if piece.italic}<em
                  >{piece.text}</em
                >{:else if piece.link}<span class="link">{piece.text}</span
                >{:else}{piece.text}{/if}{/each}
          </p>
        {:else}
          <p class="reference missing selectable">
            <span class="key">{work.key}</span>
            <span class="unknown">{i18n.t('literature.unknown')}</span>
          </p>
        {/if}
        <span class="count" title={i18n.t('literature.cited', { count: work.count })}
          >{work.count}×</span
        >
      </li>
    {/each}
  </ul>
{/snippet}

<div class="literature" role="tabpanel" aria-label={i18n.t('literature.title')}>
  <header>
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
    <p class="summary">
      {i18n.t('literature.summary', { works: summary.works.length, count: summary.total })}
    </p>
    <!-- Where the works come from: the project's literature files, and whether one is gone. The
         line leads to the list of them in the settings. -->
    <p class="files" class:problem={lost > 0 || files.length === 0}>
      {#if lost > 0}<Icon name="warning" size={12} />{/if}
      <Link onclick={() => settings.show('bibliography')}>{filesLabel}</Link>
    </p>
  </header>

  <div class="body" use:scrollbar>
    {#if open}
      <Section title={i18n.t('literature.open.title')}>
        {#if summary.missing.length > 0}
          <LiteratureRow
            label={i18n.t('literature.missing')}
            count={summary.missing.length}
            uses={summary.missing}
            problem
          />
        {/if}
        {#if summary.checks.length > 0}
          <LiteratureRow
            label={i18n.t('literature.check')}
            count={summary.checks.length}
            uses={summary.checks}
          />
        {/if}
      </Section>
    {/if}

    {#if parts}
      {#each parts as part (part.list)}
        <Section title={i18n.t(`workList.${part.list}`)}>
          {@render worksList(part.works, i18n.t(`workList.${part.list}`))}
        </Section>
      {/each}
    {:else}
      <Section>
        {#if summary.works.length === 0}
          <EmptyState icon="book" title={i18n.t('literature.empty')} />
        {:else}
          {@render worksList(summary.works, i18n.t('literature.works'))}
        {/if}
      </Section>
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
  .summary {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .files {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    min-width: 0;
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
    padding: var(--sp-8) var(--sp-8) var(--sp-16);
    overflow-y: auto;
  }
  /* The heading of a section stands on the pane's inset, where the tabs and the scope stand; the
     rows under it keep the small inset of a list, whose chosen row reaches further out. */
  .body :global(.section > header) {
    padding: 0 var(--sp-8);
  }
  .works {
    display: flex;
    flex-direction: column;
    gap: var(--sp-12);
    margin: 0;
    padding: 0 var(--sp-8);
    list-style: none;
  }
  /* A reference with a hanging indent, as in a list of works; a dot in the margin for a work the
     open sheet cites; how often it is cited at the right. */
  .work {
    display: grid;
    grid-template-columns: var(--sp-8) minmax(0, 1fr) auto;
    align-items: start;
    /* The reference starts where the name of a row above it starts. */
    gap: calc(var(--sp-4) + 2px);
  }
  .dot {
    width: 6px;
    height: 6px;
    margin-top: calc((18px - 6px) / 2);
    border-radius: 50%;
  }
  .dot.here {
    background: var(--color-accent);
  }
  .reference {
    margin: 0;
    padding-left: var(--sp-16);
    color: var(--color-label);
    font: var(--type-body);
    text-indent: calc(-1 * var(--sp-16));
    overflow-wrap: anywhere;
  }
  .reference em {
    font-style: italic;
  }
  .link {
    color: var(--color-label-secondary);
  }
  .missing .key {
    margin-right: var(--sp-4);
    color: var(--color-danger);
    font: var(--type-emphasis);
  }
  .missing .unknown {
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .count {
    padding: 0 var(--sp-4);
    border-radius: var(--r-sm);
    background: var(--color-control);
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
    line-height: 18px;
  }
</style>
