<script lang="ts">
  /**
   * A choice of the template editor as a small picture, 22 × 16, in the colour of the text: ragged
   * or justified lines, where a figure stands, the side of a box that has a line. The columns of the
   * page are the app's icons instead, as wide. The control around it says the choice's name.
   */
  import Icon from '../../ui/Icon.svelte'
  import type { IconName } from '../../ui/Icon.svelte'

  let { prop, value }: { prop: string; value: string } = $props()

  const COLUMNS: Readonly<Record<string, IconName>> = {
    '1': 'columns-1',
    '2': 'columns-2',
    '3': 'columns-3',
  }
  const icon = $derived(prop === 'columns' ? COLUMNS[value] : undefined)
</script>

{#if icon}
  <span class="glyph icon"><Icon name={icon} size={18} /></span>
{:else}
  <svg class="glyph" viewBox="0 0 22 16" width="22" height="16" aria-hidden="true">
    {#if prop === 'justify'}
      {#if value === 'justified'}
        <path class="stroke" d="M4 4.5h14M4 8h14M4 11.5h14" />
      {:else}
        <path class="stroke" d="M4 4.5h12M4 8h14M4 11.5h9" />
      {/if}
    {:else if prop === 'figure_align'}
      <!-- A picture standing at the left, in the middle or at the right of the lines of text around it. -->
      {@const x = value === 'left' ? 3 : value === 'right' ? 11 : 7}
      <path class="stroke thin" d="M3 2.5h16M3 13.5h16" />
      <rect class="stroke" x={x + 0.5} y="5.5" width="7" height="5" rx="0.5" />
      <path class="stroke" d="M{x + 1.5} 9.5l1.5 -2 1.5 1.5 1 -1 1 1.5" />
    {:else if prop === 'border_side'}
      <!-- The lines of a block quote (faint) and the line at one of its sides. -->
      <path class="stroke thin" d="M6.5 5h9M6.5 8h9M6.5 11h6" />
      {#if value === 'left'}
        <path class="stroke heavy" d="M3.5 2.5v11" />
      {:else if value === 'right'}
        <path class="stroke heavy" d="M18.5 2.5v11" />
      {:else if value === 'top'}
        <path class="stroke heavy" d="M4 2h14" />
      {:else}
        <path class="stroke heavy" d="M4 14h14" />
      {/if}
    {/if}
  </svg>
{/if}

<style>
  .glyph {
    display: block;
  }
  /* An icon in the place of a picture: as wide, and centred in it. */
  .glyph.icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 18px;
  }
  .stroke {
    fill: none;
    stroke: currentColor;
    stroke-width: 1;
  }
  .stroke.thin {
    stroke-width: 1;
    opacity: 0.45;
  }
  .stroke.heavy {
    stroke-width: 1.6;
  }
</style>
