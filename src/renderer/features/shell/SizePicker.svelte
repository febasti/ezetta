<script lang="ts">
  import { ui } from '../../lib/ui.svelte'

  /**
   * A small grid to choose a size from, under a tool: the rows and columns of a new table, or of
   * new pictures side by side. Who opens it says how large it is, where it starts and its words.
   */
  let rows = $state(1)
  let columns = $state(1)
  const most = $derived(ui.sizePicker?.most ?? { rows: 1, columns: 1 })
  // The picker stays in the window: its size follows from its cells (18 px and 4 px between them,
  // 12 px around, a line of words under them).
  const CELL = 22
  const place = $derived.by(() => {
    const request = ui.sizePicker
    if (!request) return { left: 0, top: 0 }
    const width = most.columns * CELL + 20
    const height = most.rows * CELL + 48
    return {
      left: Math.max(4, Math.min(request.x, window.innerWidth - width - 4)),
      top: Math.max(4, Math.min(request.y, window.innerHeight - height - 4)),
    }
  })

  $effect(() => {
    if (ui.sizePicker) {
      rows = ui.sizePicker.start.rows
      columns = ui.sizePicker.start.columns
    }
  })

  function close(): void {
    ui.sizePicker = null
  }
  function pick(r: number, c: number): void {
    const request = ui.sizePicker
    close()
    request?.pick(r, c)
  }
  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') close()
    else if (event.key === 'ArrowRight') columns = Math.min(most.columns, columns + 1)
    else if (event.key === 'ArrowLeft') columns = Math.max(1, columns - 1)
    else if (event.key === 'ArrowDown') rows = Math.min(most.rows, rows + 1)
    else if (event.key === 'ArrowUp') rows = Math.max(1, rows - 1)
    else if (event.key === 'Enter') pick(rows, columns)
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  function focusOnMount(node: HTMLElement): void {
    node.focus()
  }
</script>

{#if ui.sizePicker}
  {@const labels = ui.sizePicker.labels}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="backdrop" onclick={close}>
    <div
      class="picker"
      role="dialog"
      tabindex="-1"
      aria-label={labels.title}
      style:left="{place.left}px"
      style:top="{place.top}px"
      onclick={(e) => e.stopPropagation()}
      onkeydown={onKeydown}
      use:focusOnMount
    >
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
                onclick={() => pick(r + 1, c + 1)}
              ></button>
            {/each}
          </div>
        {/each}
      </div>
      <p class="size" aria-live="polite">{labels.size(rows, columns)}</p>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: var(--z-popover);
  }
  /* A small popover of cells: the ones of the size under the pointer are tinted in the accent. */
  .picker {
    position: fixed;
    padding: var(--sp-12);
    border-radius: var(--r-lg);
    background: var(--color-window);
    box-shadow: var(--shadow-float);
  }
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
  }
</style>
