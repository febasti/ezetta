<script lang="ts">
  import type { DiffPiece } from '@core/history/diff'
  import { scrollbar } from '../../ui/scrollbar'

  /**
   * Two texts as one, word by word: what only the first has struck through, what only the second
   * has marked, with a legend that names the two.
   */
  interface Props {
    pieces: readonly DiffPiece[]
    /** What the text is, for a screen reader. */
    label: string
    /** The legend's names for what only the first text has, and what only the second. */
    lost: string
    back: string
  }
  let { pieces, label, lost, back }: Props = $props()
</script>

<div class="legend">
  <span class="lost">{lost}</span>
  <span class="back">{back}</span>
</div>
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<pre
  class="text selectable"
  use:scrollbar
  tabindex="0"
  aria-label={label}>{#each pieces as piece, i (i)}<span class={piece.kind}>{piece.text}</span
    >{/each}</pre>

<style>
  .legend {
    display: flex;
    gap: var(--sp-16);
    font: var(--type-caption);
  }
  /* The comparison, in the writing face. */
  .text {
    flex: 1;
    min-height: 8em;
    margin: 0;
    /* A clear border as deep as the rounded corner keeps the scrollbar's ends out of the corners. */
    padding: calc(var(--sp-12) - var(--r-md)) calc(var(--sp-16) - var(--r-md));
    overflow: auto;
    border: var(--r-md) solid transparent;
    border-radius: var(--r-md);
    background: var(--color-panel);
    color: var(--color-label);
    font-family: var(--font-writing);
    font-size: 14px;
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .text:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .lost {
    background: color-mix(in srgb, var(--color-danger) 16%, transparent);
    color: var(--color-danger);
    text-decoration: line-through;
  }
  .back {
    background: color-mix(in srgb, var(--color-success) 22%, transparent);
  }
</style>
