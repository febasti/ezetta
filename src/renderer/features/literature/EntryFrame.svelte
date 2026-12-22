<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Piece } from '@core/bib/reference'

  /**
   * An entry of the lists of works, with the anatomy of a sheet's in the left sidebar: who and
   * when with how often it is cited at the end, and the rest of the reference under it. Opened it is the white
   * one, and holds what belongs to it.
   */
  interface Props {
    name: string
    year: string
    rest: readonly Piece[]
    open: boolean
    count?: string
    countTitle?: string | undefined
    /** What a screen reader says of the first line, when its words are not enough. */
    label?: string | undefined
    /** The reference on one line while the entry is closed. */
    short?: boolean
    /** A dot before it, with what it says. */
    dot?: string | undefined
    /** Drawn only when it comes near the visible part of a long list. */
    lazy?: boolean
    ontoggle: () => void
    /** What stands under the reference, whether it is open or not. */
    children?: Snippet
  }
  let {
    name,
    year,
    rest,
    open,
    count = '',
    countTitle,
    label,
    short = false,
    dot,
    lazy = false,
    ontoggle,
    children,
  }: Props = $props()
</script>

<li class="work" class:open class:lazy={lazy && !open}>
  {#if dot}<span class="dot here" title={dot}></span>{/if}
  <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the first line of an entry, which opens it -->
  <button
    type="button"
    class="head"
    data-row
    aria-expanded={open}
    aria-label={label}
    title={name}
    onclick={ontoggle}
  >
    <span class="who">
      <strong>{name}</strong>
      {#if year}<span class="year">{year}</span>{/if}
    </span>
    {#if count}<span class="count" title={countTitle}>{count}</span>{/if}
  </button>
  <p class="reference selectable" class:short>
    {#each rest as piece, i (i)}{#if piece.italic}<em>{piece.text}</em
        >{:else}{piece.text}{/if}{/each}
  </p>
  {@render children?.()}
</li>

<style>
  .work {
    position: relative;
    margin-bottom: var(--sp-4);
    padding: var(--sp-8);
    border-radius: var(--r-md);
  }
  /* The hairline to the next entry, in the middle of the gap, as between two sheets. */
  .work::after {
    content: '';
    position: absolute;
    right: var(--sp-8);
    bottom: -2px;
    left: var(--sp-8);
    height: 1px;
    background: var(--color-separator);
    pointer-events: none;
  }
  .work:last-child::after,
  .work.open::after,
  .work:has(+ :global(.open))::after {
    background: none;
  }
  .work.open {
    background: var(--color-open-sheet);
    box-shadow:
      0 0 0 1px var(--color-separator),
      var(--shadow-raised);
  }
  /* A work the open sheet cites: a dot in the pane's margin, so it moves nothing. */
  .dot {
    position: absolute;
    top: 14px;
    left: -2px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--color-accent);
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: var(--sp-8);
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: var(--r-sm);
    background: none;
    color: var(--color-label);
    font: var(--type-body);
    text-align: left;
    cursor: default;
  }
  .head:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .who {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .open .who {
    white-space: normal;
  }
  strong {
    font: var(--type-emphasis);
  }
  .year {
    margin-left: 2px;
    color: var(--color-label-secondary);
    font-variant-numeric: tabular-nums;
  }
  /* How often it is cited, on the ground a citation has in the text: only a work that is cited
     has it. */
  .count {
    flex: none;
    align-self: center;
    min-width: 18px;
    padding: 0 var(--sp-4);
    border-radius: var(--r-sm);
    background: color-mix(
      in oklch,
      var(--color-accent) calc(var(--selection-strength) * 1.25),
      transparent
    );
    color: var(--color-accent);
    font: var(--type-caption);
    font-weight: 600;
    line-height: 16px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  /* In a long list a row out of sight is not laid out: it keeps the room it had. That also clips
     what it paints at its edge, where its dot and its hairline stand outside it: the clip is moved
     out by as much. */
  .lazy {
    content-visibility: auto;
    contain-intrinsic-size: auto 72px;
    overflow-clip-margin: var(--sp-4);
  }
  /* The rest of the reference: three lines hold nearly every one, and all of it is there
     once the entry is open. */
  .reference {
    display: -webkit-box;
    margin: 0;
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-body);
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  .open .reference {
    display: block;
  }
  /* On a shelf: one line says which book it is. */
  .reference.short {
    display: block;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .open .reference.short {
    white-space: normal;
  }
</style>
