<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import type { IconName } from '../../ui/Icon.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { project } from '../sidebar/project.svelte'

  /**
   * The places in the text of one kind that are still open, as rows of a list of what an export
   * finds: a few each with the way to it, many behind their count.
   */
  interface Place {
    sheet: string
    line: number
  }
  interface Props {
    kind: 'comment' | 'missing' | 'check'
    /** How many there are; the places may be fewer, for a sheet that does not say them. */
    count: number
    places: readonly Place[]
    go: (sheet: string, line: number) => void
  }
  let { kind, count, places, go }: Props = $props()

  const ICONS = { missing: 'book', check: 'flag', comment: 'comment' } as const satisfies Record<
    Props['kind'],
    IconName
  >
  /** So many places of a kind are listed at once; more stand behind their count. */
  const LISTED = 3
  let shown = $state(false)
  const label = $derived(i18n.t(`export.warn.${kind}s`, { count }))
</script>

{#if places.length === 0 || places.length > LISTED}
  <li>
    <span class="mark"><Icon name={ICONS[kind]} size={16} /></span>
    {#if places.length === 0}
      <span class="what">{label}</span>
    {:else}
      <Link expanded={shown} onclick={() => (shown = !shown)}>
        <span class="sr-only">{i18n.t('export.warn.places', { label })}</span>
        <span class="toggle" aria-hidden="true">
          {label}
          <Icon name={shown ? 'chevron-down' : 'chevron-right'} size={14} />
        </span>
      </Link>
    {/if}
  </li>
{/if}
{#if places.length <= LISTED || shown}
  {#each places as place, index (index)}
    <li>
      <span class="mark"><Icon name={ICONS[kind]} size={16} /></span>
      <span class="what">{i18n.t(`export.warn.${kind}`)}</span>
      <span class="place">
        <Link onclick={() => go(place.sheet, place.line)}>
          {project.sheetLabel(place.sheet)}, {i18n.t('export.line', { line: place.line })}
        </Link>
      </span>
    </li>
  {/each}
{/if}

<style>
  li {
    display: flex;
    align-items: baseline;
    gap: var(--sp-8);
    padding: 2px 0;
    font: var(--type-body);
  }
  .mark {
    display: inline-flex;
    flex: none;
    align-self: flex-start;
    color: var(--color-warning);
  }
  .what {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
  }
  .place {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
  }
</style>
