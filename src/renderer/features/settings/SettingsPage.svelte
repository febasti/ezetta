<script lang="ts">
  import type { Snippet } from 'svelte'
  import { scrollbar } from '../../ui/scrollbar'

  /**
   * One page of the settings under its name. `fill` for a page whose own part scrolls (a list under
   * a search field); any other scrolls as a whole under its name.
   */
  interface Props {
    title: string
    fill?: boolean
    children: Snippet
  }
  let { title, fill = false, children }: Props = $props()
</script>

<h3>{title}</h3>
{#if fill}
  <div class="content fill">{@render children()}</div>
{:else}
  <div class="content" use:scrollbar>{@render children()}</div>
{/if}

<style>
  h3 {
    flex: none;
    margin: 0;
    /* On the line of the dialog's own title in the list beside it. */
    padding: var(--sp-16) var(--sp-32) var(--sp-16);
    font: var(--type-title);
  }
  .content {
    flex: 1;
    min-height: 0;
    padding: var(--sp-4) var(--sp-24) var(--sp-24) var(--sp-32);
    overflow-y: auto;
  }
  /* A form keeps its controls near their names; a list has the whole width. */
  .content > :global(.form) {
    max-width: 540px;
  }
  .content.fill {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    padding-top: 0;
    padding-bottom: 0;
    overflow: hidden;
  }
</style>
