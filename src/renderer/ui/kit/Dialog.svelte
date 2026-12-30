<script lang="ts">
  import type { Snippet } from 'svelte'
  import { ON_HAIKU } from '@shared/system'
  import Button from './Button.svelte'
  import IconButton from './IconButton.svelte'
  import { scrollbar } from '../scrollbar'
  import { isTopModal, modal } from '../../lib/modal'

  /**
   * A dialog: the window's ground with the large radius and the float shadow, over a light scrim.
   * One header everywhere (the title, an optional action, the × at the far right), the body, and an
   * optional footer with its buttons at the right (the main one last). Escape and the × close it
   * (`onescape` when Escape means something else, such as discarding a change). It opens near the
   * top of the window, or in the middle (`position="center"`). With `side` it has two parts, as the
   * system's settings have them: a list of pages under the title, on the sidebar's ground, and the
   * chosen page beside it, which reaches the dialog's edges and scrolls on its own. While it is open the keyboard focus
   * stays in it, and it goes back to where it was when the dialog closes (`lib/modal.ts`). `inline`
   * draws it in place, without the scrim (the gallery). On Haiku one bar over both parts has the title
   * and the way out, a button that says "Close": a small × is not what closes a window there.
   */
  interface Props {
    title: string
    closeLabel: string
    onclose: () => void
    /** `workspace`: nearly the whole window, for a dialog that is a place to work (the templates). */
    width?: 'narrow' | 'medium' | 'wide' | 'large' | 'workspace'
    /** `tall` for a dialog whose columns scroll on their own; `workspace` as high as the window
     * allows. */
    height?: 'auto' | 'tall' | 'workspace'
    position?: 'top' | 'center'
    onescape?: () => void
    inline?: boolean
    headerAction?: Snippet
    footer?: Snippet
    /** The list at the left; the dialog then has one size for all its pages. */
    side?: Snippet
    /** `medium` for a list with a switch over it, `roomy` for one whose rows say more, `wide` for a
     * side that holds the settings themselves. */
    sideWidth?: 'narrow' | 'medium' | 'roomy' | 'wide'
    /** The ground of the side: that of the first of the window's columns where a second one follows. */
    sideGround?: 'sidebar' | 'groups'
    children: Snippet
  }
  let {
    title,
    closeLabel,
    onclose,
    width = 'medium',
    height = 'auto',
    position = 'top',
    onescape,
    inline = false,
    headerAction,
    footer,
    side,
    sideWidth = 'narrow',
    sideGround = 'sidebar',
    children,
  }: Props = $props()

  const titleId = `dialog-${Math.random().toString(36).slice(2, 8)}`
  let panelElement = $state<HTMLElement | null>(null)
  /** How wide the button in the bar is: the tools of a preview stand beside it (`haiku.css`). */
  let wayOut = $state(0)

  /**
   * On opening, the window behind is out of reach and the focus moves into the dialog (to itself,
   * unless something in it took it).
   */
  function open(node: HTMLElement): { destroy: () => void } | undefined {
    if (inline) return undefined
    const held = modal(node)
    queueMicrotask(() => {
      if (!node.contains(document.activeElement)) node.focus()
    })
    return held
  }
</script>

<svelte:window
  onkeydown={(event) => {
    // Of two dialogs that are open, Escape closes the one on top.
    if (!inline && event.key === 'Escape' && panelElement && isTopModal(panelElement))
      (onescape ?? onclose)()
  }}
/>

{#snippet closing()}
  <IconButton icon="x" label={closeLabel} onclick={onclose} />
{/snippet}

{#snippet panel()}
  <div
    class="dialog {width} {height === 'workspace' ? 'height-workspace' : height}"
    class:inline
    class:pages={side !== undefined}
    style:--way-out={ON_HAIKU ? `${wayOut}px` : undefined}
    role="dialog"
    aria-modal={!inline}
    aria-labelledby={titleId}
    tabindex="-1"
    bind:this={panelElement}
    use:open
  >
    {#if ON_HAIKU}
      <div class="headbar">
        <h2 id={titleId}>{title}</h2>
        {#if headerAction}<span class="action">{@render headerAction()}</span>{/if}
        <span class="way-out" bind:clientWidth={wayOut}>
          <Button size="sm" onclick={onclose}>{closeLabel}</Button>
        </span>
      </div>
    {/if}
    {#if side}
      <div
        class="side {sideWidth}-side"
        data-ground={sideGround === 'groups' ? 'groups' : undefined}
      >
        {#if !ON_HAIKU}<h2 id={titleId}>{title}</h2>{/if}
        {@render side()}
      </div>
      <div class="page">
        {#if !ON_HAIKU}<span class="close">{@render closing()}</span>{/if}
        {@render children()}
      </div>
    {:else}
      {#if !ON_HAIKU}
        <header>
          <h2 id={titleId}>{title}</h2>
          {#if headerAction}<span class="action">{@render headerAction()}</span>{/if}
          {@render closing()}
        </header>
      {/if}
      <div class="body" use:scrollbar>{@render children()}</div>
      {#if footer}<footer>{@render footer()}</footer>{/if}
    {/if}
  </div>
{/snippet}

{#if inline}
  {@render panel()}
{:else}
  <div
    class="scrim {position}"
    role="presentation"
    onmousedown={(event) => {
      if (event.target === event.currentTarget) onclose()
    }}
  >
    {@render panel()}
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: var(--z-modal);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 12vh var(--sp-24) var(--sp-24);
    background: color-mix(in srgb, var(--color-label) 12%, transparent);
  }
  .scrim.center {
    align-items: center;
    padding-top: var(--sp-24);
  }
  /* Positioned: the scrollbar of its body lies in it (ui/scrollbar.ts). */
  .dialog {
    position: relative;
    display: flex;
    flex-direction: column;
    max-width: 100%;
    max-height: 100%;
    border-radius: var(--r-lg);
    background: var(--color-window);
    box-shadow: var(--shadow-float);
    outline: none;
  }
  .narrow {
    width: 380px;
  }
  .medium {
    width: 560px;
  }
  .wide {
    width: 880px;
  }
  .tall {
    height: 80vh;
  }
  .dialog.workspace {
    width: 1480px;
  }
  .height-workspace {
    height: 900px;
  }
  /* Two parts: the list of pages, and the page. */
  .dialog.pages {
    flex-direction: row;
  }
  .pages.medium {
    width: 940px;
    height: 640px;
  }
  .pages.large {
    width: 1180px;
    height: 800px;
  }
  .side {
    display: flex;
    flex: none;
    flex-direction: column;
    width: 212px;
    min-height: 0;
    padding: var(--sp-16) var(--sp-8);
    border-right: 1px solid var(--color-separator);
    border-radius: var(--r-lg) 0 0 var(--r-lg);
    background: var(--color-sidebar);
  }
  .medium-side {
    width: 228px;
  }
  .roomy-side {
    width: 252px;
  }
  .side[data-ground='groups'] {
    border-right: 0;
    background: var(--color-groups);
  }
  .wide-side {
    width: 368px;
  }
  .side h2 {
    flex: none;
    margin: 0 var(--sp-8) var(--sp-16);
  }
  .page {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
    border-radius: 0 var(--r-lg) var(--r-lg) 0;
  }
  .close {
    position: absolute;
    top: var(--sp-12);
    right: var(--sp-12);
    z-index: 1;
  }
  header {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-8);
    padding: var(--sp-12) var(--sp-12) var(--sp-8) var(--inset-dialog);
  }
  h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    color: var(--color-label);
    font: var(--type-title);
  }
  .action {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-8);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--sp-8) var(--inset-dialog) var(--inset-dialog);
  }
  /* Without a footer the body reaches the dialog's rounded corner: a clear band as deep as the corner
     keeps the end of its scrollbar inside the dialog (macOS draws it to the very edge). */
  .body:last-child {
    padding-bottom: calc(var(--inset-dialog) - var(--r-lg));
    border-bottom: var(--r-lg) solid transparent;
  }
  footer {
    display: flex;
    flex: none;
    justify-content: flex-end;
    gap: var(--sp-8);
    padding: var(--sp-12) var(--inset-dialog);
    border-top: 1px solid var(--color-separator);
  }
</style>
