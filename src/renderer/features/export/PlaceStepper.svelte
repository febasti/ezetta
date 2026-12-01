<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import { preview } from './preview.svelte'

  /**
   * How often an element of the template stands in the document, between two arrows that lead to
   * the place before and to the next: the pages beside the panel show it. After a step the number
   * says which place of how many it is. There is nothing for an element whose places are not
   * counted (a header is on every page), and nothing before the pages are made.
   */
  let { element, name }: { element: string; name: string } = $props()

  const places = $derived(preview.status === 'ready' ? preview.places[element] : undefined)
  const total = $derived(places?.length ?? 0)
  const at = $derived(preview.stop?.element === element ? preview.stop.index : null)
  const number = (n: number): string => new Intl.NumberFormat(i18n.locale).format(n)
  const position = (n: number): string =>
    i18n.t('templates.places.position', { n: number(n), total: number(total) })
</script>

{#if places}
  <div class="places" role="group" aria-label={i18n.t('templates.places.label', { name })}>
    <IconButton
      icon="chevron-left"
      size="sm"
      label={i18n.t('templates.places.previous')}
      disabled={total === 0}
      onclick={() => preview.step(element, -1)}
    />
    <!-- As wide as its longest words, so the arrows stay where they are from step to step. -->
    <span class="count" class:none={total === 0}>
      <span class="widest" aria-hidden="true">{position(total)}</span>
      <span
        class="shown"
        aria-live="polite"
        title={i18n.t('templates.places.count', { count: total })}
      >
        {at === null ? number(total) : position(at + 1)}
      </span>
    </span>
    <IconButton
      icon="chevron-right"
      size="sm"
      label={i18n.t('templates.places.next')}
      disabled={total === 0}
      onclick={() => preview.step(element, 1)}
    />
  </div>
{/if}

<style>
  .places {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-4);
    margin-left: auto;
  }
  .count {
    display: inline-grid;
    justify-items: center;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .count.none {
    color: var(--color-label-tertiary);
  }
  .count > span {
    grid-area: 1 / 1;
  }
  .widest {
    visibility: hidden;
  }
</style>
