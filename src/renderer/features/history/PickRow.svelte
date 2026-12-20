<script lang="ts">
  import type { Snippet } from 'svelte'

  /**
   * A row of this dialog's lists (a version, a sheet, a backup): pressed, it is what the next column
   * shows. The chosen one is white, as the open sheet is in the window's list.
   */
  interface Props {
    current: boolean
    onpick: () => void
    /** Its name for screen readers, where its words alone do not say enough. */
    label?: string
    title?: string
    children: Snippet
  }
  let { current, onpick, label, title, children }: Props = $props()
</script>

<div
  class="pick"
  class:current
  role="button"
  tabindex={-1}
  aria-current={current ? 'true' : undefined}
  aria-label={label}
  {title}
  data-row
  onclick={onpick}
  onkeydown={(event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onpick()
  }}
>
  {@render children()}
</div>

<style>
  .pick {
    padding: var(--sp-4) var(--sp-8);
    border-radius: var(--r-md);
    color: var(--color-label);
    font: var(--type-body);
    cursor: default;
    user-select: none;
  }
  .current {
    background: var(--color-open-sheet);
    box-shadow:
      0 0 0 1px var(--color-separator),
      var(--shadow-raised);
  }
  .pick:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
</style>
