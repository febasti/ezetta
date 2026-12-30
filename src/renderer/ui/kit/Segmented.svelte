<script lang="ts" generics="T extends string">
  import { tick } from 'svelte'
  import type { Snippet } from 'svelte'
  import Icon from '../Icon.svelte'
  import type { IconName } from '../Icon.svelte'

  /**
   * A choice among two to five short, equal options shown side by side (as the system's segmented
   * control): a quiet track, the chosen segment raised on it. The arrow keys move the choice. A
   * segment shows its name, or an icon, a short sample ("Aa") or a small picture (`glyph`) that stands
   * for it; the name is then its tooltip and its name for screen readers. `value` is null when nothing
   * is chosen yet.
   */
  interface Option {
    value: T
    label: string
    icon?: IconName
    sample?: string
    /** How the sample is set. */
    sampleStyle?: 'smallcaps'
    /** The typeface the option stands for: its name is set in it. */
    face?: string
    /** Shown but not to be chosen (small caps in a font without them). */
    disabled?: boolean
  }
  interface Props {
    value: T | null
    options: readonly Option[]
    label: string
    size?: 'sm' | 'md'
    /** As wide as its place, the segments sharing it. */
    stretch?: boolean
    /** A small picture for each option, drawn in the colour of the text, in place of its name. */
    glyph?: Snippet<[T]>
    /**
     * The name of the chosen option, for options shown as pictures or samples only: under the track,
     * or `beside` it, on the track's line (in a row that is to stay one line high).
     */
    named?: boolean | 'beside'
    /** The options are the views of the pane under them: Haiku has tabs for that (`src/haiku`). */
    views?: boolean
    disabled?: boolean
    onchange: (value: T) => void
  }
  let {
    value,
    options,
    label,
    size = 'md',
    stretch = false,
    glyph,
    named = false,
    views = false,
    disabled = false,
    onchange,
  }: Props = $props()

  const chosen = $derived(options.find((o) => o.value === value)?.label ?? '')

  function onKeydown(event: KeyboardEvent): void {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    if (disabled) return
    // The arrow keys pass over a segment that cannot be chosen.
    const at = options.findIndex((o) => o.value === value)
    for (let n = 1; n < options.length; n += 1) {
      const to = options[(at + step * n + options.length * n) % options.length]
      if (to && !to.disabled) {
        // The focus goes with the choice, as in a group of radio buttons: the ring is on the
        // segment that is chosen now, not on the one that was.
        const track = event.currentTarget as HTMLElement
        onchange(to.value)
        void tick().then(() =>
          track.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus(),
        )
        return
      }
    }
  }
</script>

{#snippet track()}
  <div
    class="segmented {size}"
    class:stretch
    class:pictures={glyph !== undefined}
    role="radiogroup"
    data-views={views ? '' : undefined}
    data-names={named === false && !glyph && options.every((o) => !o.icon && o.sample === undefined)
      ? ''
      : undefined}
    aria-label={label}
    tabindex="-1"
    onkeydown={onKeydown}
  >
    {#each options as option, index (option.value)}
      {@const shown =
        glyph !== undefined || option.icon !== undefined || option.sample !== undefined}
      <button
        type="button"
        role="radio"
        aria-checked={option.value === value}
        aria-label={shown ? option.label : undefined}
        title={shown ? option.label : undefined}
        tabindex={option.value === value || (value === null && index === 0) ? 0 : -1}
        disabled={disabled || option.disabled}
        onclick={() => onchange(option.value)}
      >
        {#if glyph}
          {@render glyph(option.value)}
        {:else if option.icon}
          <Icon name={option.icon} size={16} />
        {:else if option.sample !== undefined}
          <span class:smallcaps={option.sampleStyle === 'smallcaps'}>{option.sample}</span>
        {:else}
          <span style:font-family={option.face}>{option.label}</span>
        {/if}
      </button>
    {/each}
  </div>
{/snippet}

{#if named}
  <span class="with-name" class:beside={named === 'beside'}>
    {@render track()}
    <span class="chosen" aria-hidden="true">{chosen}</span>
  </span>
{:else}
  {@render track()}
{/if}

<style>
  /* The name of the chosen picture under it, quietly, from the track's left edge: a longer name
     does not move the track, so it stays in line with the controls above and below it. */
  .with-name {
    display: inline-flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    min-width: 0;
  }
  .chosen {
    max-width: 100%;
    padding-left: 2px;
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Beside the track the name takes what room is left, on two short lines at most: the height of
     the track. */
  .with-name.beside {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: var(--sp-8);
  }
  .beside .chosen {
    display: -webkit-box;
    flex: 1;
    padding-left: 0;
    white-space: normal;
    text-wrap: balance;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .segmented {
    display: inline-flex;
    flex: none;
    gap: 2px;
    height: var(--control-md);
    padding: 2px;
    border-radius: var(--r-md);
    background: var(--color-control);
  }
  .sm {
    height: var(--control-sm);
  }
  .stretch {
    display: flex;
    width: 100%;
  }
  button {
    display: inline-flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    padding: 0 var(--sp-12);
    border: 0;
    border-radius: var(--r-sm);
    background: transparent;
    color: var(--color-label);
    font: var(--type-body);
    white-space: nowrap;
    cursor: default;
    transition: background var(--duration);
  }
  .sm button,
  .pictures button {
    padding: 0 var(--sp-8);
  }
  button:hover:not([aria-checked='true'], :disabled) {
    background: var(--color-control-hover);
  }
  button[aria-checked='true'] {
    background: var(--color-control-raised);
    box-shadow: var(--shadow-raised);
    font-weight: 500;
  }
  button:disabled {
    color: var(--color-label-tertiary);
  }
  button:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .smallcaps {
    font-variant-caps: small-caps;
  }
</style>
