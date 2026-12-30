<script lang="ts">
  import { tick } from 'svelte'
  import { markOpen } from '../../lib/menu.svelte'
  import { ui } from '../../lib/ui.svelte'
  import SizeGrid from '../../ui/SizeGrid.svelte'

  /**
   * The size picker under a tool: a popover with the grid of sizes (`ui/SizeGrid.svelte`), for the
   * rows and columns of a new table. Who opens it says how large it is, where it starts and its
   * words.
   */
  let grid = $state<SizeGrid>()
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
    if (ui.sizePicker) void tick().then(() => grid?.focus())
  })

  $effect(() => markOpen(ui.sizePicker?.opener))

  function close(): void {
    ui.sizePicker = null
  }
  function pick(r: number, c: number): void {
    const request = ui.sizePicker
    close()
    request?.pick(r, c)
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
    >
      <SizeGrid
        bind:this={grid}
        {most}
        start={ui.sizePicker.start}
        {labels}
        onpick={pick}
        onescape={close}
      />
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: var(--z-popover);
  }
  .picker {
    position: fixed;
    padding: var(--sp-12);
    border-radius: var(--r-lg);
    background: var(--color-window);
    box-shadow: var(--shadow-float);
  }
</style>
