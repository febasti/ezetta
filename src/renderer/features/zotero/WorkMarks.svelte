<script lang="ts">
  import { tick } from 'svelte'
  import type { MarkedWork } from '@core/zotero/library'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import { roving } from '../../lib/roving'
  import Icon from '../../ui/Icon.svelte'
  import { finds } from './finds.svelte'
  import MarkRow from './MarkRow.svelte'
  import WorkEdge from './WorkEdge.svelte'

  /**
   * What is marked in a cited work, in its opened entry: the edge of the book, and one line that
   * says how much is still open and unfolds to the marks.
   */
  interface Props {
    work: MarkedWork
  }
  let { work }: Props = $props()

  /** The place of these rows, apart from those of the finds. */
  const CITED = 'cited'
  let unfolded = $state(false)
  let list = $state<HTMLElement>()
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
  async function lead(key: string): Promise<void> {
    unfolded = true
    if (finds.chosen !== key || finds.chosenAt !== CITED) finds.choose(key, CITED)
    await tick()
    list?.querySelector(`[data-mark="${key}"]`)?.scrollIntoView({ block: 'nearest' })
  }
</script>

<div class="marks" role="presentation" onmousedown={finds.keepWriting}>
  <WorkEdge {work} at={CITED} onmark={(key) => void lead(key)} />
  <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the line of a part of the entry, which unfolds it -->
  <button
    type="button"
    class="fold"
    aria-expanded={unfolded}
    onclick={() => (unfolded = !unfolded)}
  >
    <span>{line}</span>
    <Icon name={unfolded ? 'chevron-down' : 'chevron-right'} size={12} />
  </button>
  {#if unfolded}
    <ul
      bind:this={list}
      aria-label={i18n.t('finds.marks')}
      use:roving={{ items: '[data-row]', direction: 'vertical', chosen: ['[aria-expanded=true]'] }}
    >
      {#each work.marks as mark (mark.key)}<MarkRow {mark} at={CITED} />{/each}
    </ul>
  {/if}
</div>

<style>
  .marks {
    margin-top: var(--sp-12);
  }
  .fold {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    margin-top: var(--sp-8);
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
</style>
