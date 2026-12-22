<script lang="ts">
  import type { LibraryMark, MarkedWork } from '@core/zotero/library'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import { roving } from '../../lib/roving'
  import type { LiteratureView } from '../../lib/ui.svelte'
  import Icon from '../../ui/Icon.svelte'
  import { finds } from './finds.svelte'
  import MarkRow from './MarkRow.svelte'

  /**
   * What is marked in an opened work: one line that says how much is still open and unfolds to
   * the marks. Folded or not, it stays as the writer left it in that half of the tab.
   */
  interface Props {
    work: MarkedWork
    /** The place of these rows. */
    at: string
    half: LiteratureView
    /** The marks that are listed; the one that is open stays. */
    listed: (mark: LibraryMark) => boolean
  }
  let { work, at, half, listed }: Props = $props()

  const unfolded = $derived(finds.unfolded[half])
  const open = $derived(finds.openOf(work).length)
  const line = $derived(
    open === 0
      ? i18n.t('finds.allUsed')
      : open === work.marks.length
        ? i18n.t('finds.open', { count: formatNumber(open, i18n.locale) })
        : i18n.t('finds.openOf', {
            open: formatNumber(open, i18n.locale),
            count: formatNumber(work.marks.length, i18n.locale),
          }),
  )
  const rows = $derived(
    work.marks.filter(
      (mark) => listed(mark) || (finds.chosen === mark.key && finds.chosenAt === at),
    ),
  )
</script>

<div class="marks">
  <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the line of a part of the entry, which unfolds it -->
  <button
    type="button"
    class="fold"
    aria-expanded={unfolded}
    onclick={() => (finds.unfolded[half] = !unfolded)}
  >
    <span>{line}</span>
    <Icon name={unfolded ? 'chevron-down' : 'chevron-right'} size={12} />
  </button>
  {#if unfolded}
    {#if rows.length > 0}
      <ul
        data-marks
        data-place={at}
        aria-label={i18n.t('finds.marks')}
        use:roving={{
          items: '[data-row]',
          direction: 'vertical',
          chosen: ['[aria-expanded=true]'],
        }}
      >
        {#each rows as mark (mark.key)}<MarkRow {mark} {at} />{/each}
      </ul>
    {:else}
      <p class="nothing">{i18n.t('library.nothingLeft')}</p>
    {/if}
  {/if}
</div>

<style>
  .marks {
    margin-top: var(--sp-8);
  }
  .fold {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: var(--r-sm);
    background: none;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    text-align: left;
    cursor: default;
  }
  .fold:hover {
    color: var(--color-label);
  }
  .fold:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  ul {
    /* The rows reach to the edge of the white entry. */
    margin: var(--sp-4) calc(-1 * var(--sp-8)) 0;
    padding: 0;
    list-style: none;
  }
  .nothing {
    margin: var(--sp-4) 0 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
</style>
