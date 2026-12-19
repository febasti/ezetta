<script lang="ts">
  import type { Use } from '@core/bib/literature'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import { goTo, placesOf } from './uses'
  import type { Place } from './uses'

  /**
   * What is still open in the citations: places that need one, works the bibliography does not
   * have, and citations to check. Each kind is a mark in the colour it has in the text, with how
   * many there are. One place is gone to at once; several are listed under the marks.
   */
  interface Props {
    missing: Use[]
    unknown: Use[]
    checks: Use[]
    /** The keys the bibliography does not have, for the tooltip. */
    keys: string
  }
  let { missing, unknown, checks, keys }: Props = $props()

  type Kind = 'missing' | 'unknown' | 'check'
  const marks = $derived(
    (
      [
        { kind: 'missing', label: i18n.t('literature.missing'), uses: missing },
        { kind: 'check', label: i18n.t('literature.check'), uses: checks },
        { kind: 'unknown', label: i18n.t('literature.unknown'), uses: unknown },
      ] satisfies { kind: Kind; label: string; uses: Use[] }[]
    ).filter((mark) => mark.uses.length > 0),
  )

  let open = $state<Kind | null>(null)
  const listed = $derived(marks.find((mark) => mark.kind === open && mark.uses.length > 1) ?? null)
  let places = $state.raw<Place[]>([])

  // The list follows the text while it is open.
  $effect(() => {
    const uses = listed?.uses
    if (!uses) return
    let stale = false
    void placesOf(uses).then((found) => {
      if (!stale) places = found
    })
    return () => {
      stale = true
    }
  })

  function press(kind: Kind, uses: Use[]): void {
    if (uses.length === 1) {
      open = null
      return goTo(uses[0]!)
    }
    places = []
    open = open === kind ? null : kind
  }
</script>

<section class="open-marks" aria-label={i18n.t('literature.open.title')}>
  <div class="marks">
    {#each marks as mark (mark.kind)}
      <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a mark in the colour it has in the text, which leads to its places -->
      <button
        type="button"
        class="mark {mark.kind}"
        aria-expanded={mark.uses.length > 1 ? open === mark.kind : undefined}
        title={mark.kind === 'unknown' ? keys : undefined}
        onclick={() => press(mark.kind, mark.uses)}
      >
        {mark.label} <strong>{formatNumber(mark.uses.length, i18n.locale)}</strong>
      </button>
    {/each}
  </div>
  {#if listed}
    <ul class="uses" aria-label={listed.label}>
      {#each places as place (`${place.use.path}:${place.use.at}`)}
        <li>
          <ListRow
            role="button"
            tabindex={0}
            aria-selected={undefined}
            aria-label={i18n.t('literature.open', { sheet: place.sheet, line: place.line })}
            title="{place.sheet} · {i18n.t('literature.line', { line: place.line })}"
            subtitle={place.text}
            onclick={() => goTo(place.use)}
            onkeydown={(e) => {
              if (e.key === 'Enter') goTo(place.use)
            }}
          />
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .open-marks {
    padding: 0 0 var(--sp-12);
  }
  .marks {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4) var(--sp-8);
    padding: 0 var(--sp-8);
  }
  /* On the ground the place has in the text, in the ink of the interface: the ground says which. */
  .mark {
    height: 20px;
    padding: 0 var(--sp-8);
    border: 0;
    border-radius: var(--r-sm);
    background: var(--color-danger-ground);
    color: var(--color-label);
    font: var(--type-caption);
    line-height: 20px;
    cursor: default;
  }
  .mark.check {
    background: var(--color-mark);
  }
  .mark strong {
    margin-left: 2px;
    font-weight: 600;
  }
  .mark[aria-expanded='true'] {
    box-shadow: 0 0 0 1.5px var(--color-label-secondary);
  }
  .mark:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .uses {
    margin: var(--sp-8) 0 0;
    padding: 0;
    list-style: none;
  }
</style>
