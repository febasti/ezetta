<script lang="ts">
  /**
   * A small grid of cells to choose a size from: so many rows and columns, as the pointer or the
   * arrow keys mark them, with the size in words under it. For a new table and for a new image
   * grid; in a popover under a tool, or beside an entry of a menu.
   */
  let {
    most,
    start,
    labels,
    onpick,
    onescape,
    onback,
  }: {
    /** The largest size offered, and the one marked at first. */
    most: { rows: number; columns: number }
    start: { rows: number; columns: number }
    labels: { grid: string; size: (rows: number, columns: number) => string }
    onpick: (rows: number, columns: number) => void
    onescape: () => void
    /** The left arrow in the first column: back to where the grid was opened from, if anywhere. */
    onback?: () => void
  } = $props()

  // svelte-ignore state_referenced_locally
  let rows = $state(start.rows)
  // svelte-ignore state_referenced_locally
  let columns = $state(start.columns)
  let element = $state<HTMLElement>()

  export function focus(): void {
    element?.focus()
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') onescape()
    else if (event.key === 'ArrowRight') columns = Math.min(most.columns, columns + 1)
    else if (event.key === 'ArrowLeft') {
      if (columns === 1 && onback) onback()
      else columns = Math.max(1, columns - 1)
    } else if (event.key === 'ArrowDown') rows = Math.min(most.rows, rows + 1)
    else if (event.key === 'ArrowUp') rows = Math.max(1, rows - 1)
    else if (event.key === 'Enter') onpick(rows, columns)
    else return
    event.preventDefault()
    event.stopPropagation()
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="sizes" bind:this={element} tabindex="-1" onkeydown={onKeydown}>
  <div class="grid" role="grid" aria-label={labels.grid}>
    {#each { length: most.rows } as _, r (r)}
      <div class="line" role="row">
        {#each { length: most.columns } as _, c (c)}
          <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a cell of the size grid -->
          <button
            type="button"
            role="gridcell"
            tabindex="-1"
            class:on={r < rows && c < columns}
            aria-label={labels.size(r + 1, c + 1)}
            onpointerenter={() => {
              rows = r + 1
              columns = c + 1
            }}
            onclick={() => onpick(r + 1, c + 1)}
          ></button>
        {/each}
      </div>
    {/each}
  </div>
  <p class="size" aria-live="polite">{labels.size(rows, columns)}</p>
</div>

<style>
  .sizes {
    outline: none;
  }
  /* The cells of the size under the pointer are tinted in the accent. */
  .grid {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
  }
  .line {
    display: flex;
    gap: var(--sp-4);
  }
  button {
    width: 18px;
    height: 18px;
    padding: 0;
    border: 1px solid var(--color-field-border);
    border-radius: var(--r-sm);
    background: var(--color-field);
    cursor: default;
  }
  button.on {
    border-color: var(--color-accent);
    background: var(--color-selection);
  }
  button:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .size {
    margin: var(--sp-8) 0 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    text-align: center;
    white-space: nowrap;
  }
</style>
