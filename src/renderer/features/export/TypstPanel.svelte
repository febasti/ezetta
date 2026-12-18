<script lang="ts">
  import type { Snippet } from 'svelte'
  import Icon from '../../ui/Icon.svelte'
  import type { IconName } from '../../ui/Icon.svelte'

  /** The shell of a panel of a Typst template: its name in the head, as every panel of the dialog has it. */
  interface Props {
    icon: IconName
    title: string
    /** Something quiet at the end of the head: the package the template is made from. */
    sub?: string
    /** The panel is as high as its place, for a field that takes all the room there is. */
    fill?: boolean
    children: Snippet
  }
  let { icon, title, sub = '', fill = false, children }: Props = $props()
</script>

<section class="panel" class:fill aria-label={title}>
  <header class="head">
    <Icon name={icon} size={16} />
    <h3 class="title">{title}</h3>
    {#if sub}<p class="sub selectable">{sub}</p>{/if}
  </header>
  {@render children()}
</section>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--sp-12);
    min-width: 0;
    padding-right: var(--sp-24);
  }
  /* A margin below, so a field that fills the panel does not touch the dialog's foot. */
  .panel.fill {
    box-sizing: border-box;
    height: 100%;
    padding-bottom: var(--sp-4);
  }
  /* The head of every panel of the dialog: its name stays in sight, a hairline below it. */
  .head {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    padding-bottom: var(--sp-12);
    border-bottom: 1px solid var(--color-separator);
    background: var(--color-window);
    color: var(--color-label-secondary);
  }
  .title {
    margin: 0;
    color: var(--color-label);
    font: var(--type-title);
  }
  .sub {
    min-width: 0;
    margin: 0 0 0 auto;
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
