<script lang="ts">
  import { tick } from 'svelte'
  import { byName } from '@core/bib/literature'
  import { referenceParts } from '@core/bib/reference'
  import { fold } from '@core/zotero/words'
  import type { LibraryMark } from '@core/zotero/library'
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
  import ShelfEntry from './ShelfEntry.svelte'
  import { zotero } from './zotero.svelte'

  /**
   * What could be cited: the marks that fit the paragraph the writer is in, and all works with
   * marks side by side, each with the edge of its book. While something is searched for, the marks
   * that have it in their words or their comment.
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
  const listed = (mark: LibraryMark): boolean =>
    ui.findsFilter === 'all' || !finds.used.has(mark.key)

  const shelf = $derived(
    byName(
      (finds.library?.works ?? []).flatMap((work) => bibliography.lookup(work.key) ?? []),
    ).flatMap((entry) => {
      const work = finds.workOf(entry.key)
      const shows = work && (work.marks.some(listed) || finds.shelf === work.key)
      return shows ? [{ entry, work }] : []
    }),
  )

  const near = $derived(
    finds.suggestions.flatMap((suggestion) => {
      const found = finds.markOf(suggestion.key)
      return found ? [{ ...found, shared: suggestion.shared }] : []
    }),
  )

  const asked = $derived(fold(query.trim()))
  const found = $derived.by(() => {
    if (asked === '') return []
    return (finds.library?.works ?? []).flatMap((work) => {
      const whole = fold(nameOf(work.key)).includes(asked)
      return work.marks
        .filter(
          (mark) => listed(mark) && (whole || fold(`${mark.text} ${mark.comment}`).includes(asked)),
        )
        .map((mark) => ({ mark, work: work.key }))
    })
  })
  /** Where the words that are searched for stand, when the text is as long folded as it is written. */
  function placesIn(mark: LibraryMark): { from: number; to: number }[] {
    const text = mark.text || mark.comment
    const folded = fold(text)
    if (folded.length !== text.length) return []
    const places: { from: number; to: number }[] = []
    for (let at = folded.indexOf(asked); at >= 0; at = folded.indexOf(asked, at + asked.length))
      places.push({ from: at, to: at + asked.length })
    return places
  }

  let body = $state<HTMLElement>()
  async function lead(work: string, key: string): Promise<void> {
    finds.shelf = work
    if (finds.chosen !== key || finds.chosenNear) finds.choose(key)
    await tick()
    body?.querySelector(`.work [data-mark="${key}"]`)?.scrollIntoView({ block: 'nearest' })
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
  {#if asked !== ''}
    {#if found.length > 0}
      <ul class="rows" aria-label={i18n.t('finds.marks')} use:roving={rows}>
        {#each found.slice(0, FOUND) as { mark, work } (mark.key)}
          <MarkRow {mark} near source={nameOf(work)} bold={placesIn(mark)} />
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
    {#if near.length > 0}
      <h3>{i18n.t('finds.near')}</h3>
      <ul class="rows" aria-label={i18n.t('finds.near')} use:roving={rows}>
        {#each near as { mark, work, shared } (mark.key)}
          <MarkRow {mark} near source={nameOf(work)} bold={shared} />
        {/each}
      </ul>
    {/if}
    {#if shelf.length > 0}
      <h3>{i18n.t('finds.works')}</h3>
      <ul class="works" aria-label={i18n.t('finds.works')}>
        {#each shelf as { entry, work } (work.key)}
          <ShelfEntry {entry} {work} onmark={(key) => void lead(work.key, key)} />
        {/each}
      </ul>
    {:else if finds.library && status?.state !== 'reading'}
      <EmptyState
        icon="flag"
        title={i18n.t(finds.library.works.length > 0 ? 'finds.allUsed' : 'finds.none')}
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
  .rows + h3 {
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
