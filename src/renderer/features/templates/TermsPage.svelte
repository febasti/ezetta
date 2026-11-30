<script lang="ts">
  import PageSheet from './PageSheet.svelte'
  import type { Snippet } from 'svelte'
  import { PROPS, propLabel } from '@core/export/elements'
  import type { ElementDef } from '@core/export/elements'
  import { i18n } from '../../i18n/i18n.svelte'
  import { thicknessPx } from './schematics'

  /**
   * The picture of a term list: one page with a list of two items between two pieces of text, and
   * each of its distances named where it is, as in the picture of a list (`ListPage.svelte`). An
   * item is a term, drawn darker, with its description behind it and a second row under it. A
   * distance down (the space above and below the list, the space between its items) is a row between
   * two things, its span as high as the row. A distance across is a bracket as wide as the stretch
   * it measures, with its name over it: the indent of the list beside the first row of the first
   * item, and the indent of the rows after the first in the second row. The list's ground and its
   * lines are drawn, and the indent of the list moves them with it, as on the page; which sides have
   * a line, their look and the padding are set under the picture.
   */
  interface Props {
    element: ElementDef
    values: Readonly<Record<string, unknown>>
    /** The control of one value, as the panel draws it. */
    control: Snippet<[ElementDef, string]>
    /** The value whose row of the panel is pointed at or has the focus, to mark it in the picture. */
    hot?: string | null
    /** The size of the list's type in centimetres, for a line's thickness in em. */
    emCm: number
  }
  let { element, values, control, hot: outer = null, emCm }: Props = $props()

  const lang = $derived(i18n.locale)
  const name = (id: string): string => propLabel(element.id, PROPS[id]!, lang)
  /** The value whose field is pointed at or has the focus, so its span is drawn stronger. */
  let over = $state<string | null>(null)
  const hot = $derived(over ?? outer)

  const filled = $derived(typeof values['fill'] === 'string' && values['fill'] !== '')
  const line = (side: string): string =>
    values[`border_${side}`] === true
      ? `${thicknessPx(values['border_thickness'], emCm)}px solid var(--color-label-secondary)`
      : 'none'
  const lined = $derived(
    ['top', 'bottom', 'left', 'right'].some((side) => values[`border_${side}`] === true),
  )
</script>

{#snippet text(widths: number[])}
  <div class="text" aria-hidden="true">
    {#each widths as width, i (i)}<span style:width="{width}%"></span>{/each}
  </div>
{/snippet}

{#snippet between(id: string)}
  <!-- The space between two things: the row is the space, and its span measures it. -->
  <div
    class="between"
    role="group"
    onpointerenter={() => (over = id)}
    onpointerleave={() => (over = null)}
  >
    <span class="vspan" class:hot={hot === id} aria-hidden="true"></span>
    {@render control(element, id)}
    <label class="short" for="prop-{element.id}-{id}">{name(id)}</label>
  </div>
{/snippet}

{#snippet named(id: string)}
  <!-- The name of a distance across, over the bracket that measures it in the row under it. -->
  <div
    class="named"
    role="group"
    onpointerenter={() => (over = id)}
    onpointerleave={() => (over = null)}
  >
    {@render control(element, id)}
    <label class="short" for="prop-{element.id}-{id}">{name(id)}</label>
  </div>
{/snippet}

{#snippet first(short = false)}
  <!-- The first row of an item: the term, and the description behind it. -->
  <div class="line" aria-hidden="true">
    <span class="term" class:short></span>
    <span class="bar"></span>
  </div>
{/snippet}

{#snippet more(measured = false)}
  <!-- A row after the first: set in from where the term starts, by the stretch the bracket measures. -->
  <div class="line" aria-hidden="true">
    <span class="column hang">
      {#if measured}<span class="hspan" class:hot={hot === 'hanging_indent'}></span>{/if}
    </span>
    <span class="bar short"></span>
  </div>
{/snippet}

<div class="desk">
  <PageSheet top="torn" bottom="torn">
    {@render text([100, 64])}
    {@render between('above')}
    {@render named('list_indent')}
    <div class="list" class:boxed={filled || lined}>
      <!-- The indent of the list: the strip it leaves empty beside the list, measured in the first row. -->
      <span class="column indent" aria-hidden="true">
        <span class="hspan" class:hot={hot === 'list_indent'}></span>
      </span>
      <div
        class="items"
        class:filled
        style:border-top={line('top')}
        style:border-bottom={line('bottom')}
        style:border-left={line('left')}
        style:border-right={line('right')}
      >
        {@render first()}
        {@render named('hanging_indent')}
        {@render more(true)}
        {@render between('item_spacing')}
        {@render first(true)}
        {@render more()}
      </div>
    </div>
    {@render between('below')}
    {@render text([100, 100, 58])}
  </PageSheet>
</div>

<style>
  /* The page lies on the panel's ground, as on a desk. */
  .desk {
    --indent: calc(var(--sp-32) + var(--sp-16));
    --hang: calc(var(--sp-32) + var(--sp-8));
    --line: var(--sp-16);
    --pad: 0px;
    padding: var(--sp-12);
    border-radius: var(--r-lg);
    background: var(--color-panel);
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
  }
  .text span,
  .bar,
  .term {
    display: block;
    height: var(--sp-4);
    border-radius: var(--r-sm);
    background: var(--color-control-pressed);
  }
  /* A distance down: its span, what it is, its name. */
  .between {
    display: flex;
    align-items: stretch;
    gap: var(--sp-8);
    min-height: var(--control-md);
    padding: var(--sp-4) 0;
  }
  .between > :global(*):not(.vspan) {
    align-self: center;
  }
  .short {
    color: var(--color-label-secondary);
    font: var(--type-caption);
    white-space: nowrap;
  }
  /* The spans and brackets: quiet until what they measure is pointed at. */
  .vspan {
    position: relative;
    width: var(--sp-8);
    border-top: 1px solid var(--color-accent);
    border-bottom: 1px solid var(--color-accent);
    opacity: 0.55;
    transition: opacity var(--duration);
  }
  .vspan::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 1px;
    background: var(--color-accent);
  }
  .hspan {
    position: relative;
    display: block;
    flex: 1;
    height: var(--sp-8);
    border-right: 1px solid var(--color-accent);
    border-left: 1px solid var(--color-accent);
    opacity: 0.55;
    transition: opacity var(--duration);
  }
  .hspan::after {
    content: '';
    position: absolute;
    top: 50%;
    right: 0;
    left: 0;
    height: 1px;
    background: var(--color-accent);
  }
  .vspan.hot,
  .hspan.hot {
    opacity: 1;
  }
  /* The list: the strip of its indent, then its items, which are its box where it has one. */
  .list {
    display: flex;
    align-items: flex-start;
  }
  .list.boxed {
    --pad: var(--sp-8);
  }
  .items {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    padding: var(--pad);
  }
  .items.filled {
    background: var(--color-control);
  }
  /* A row of an item, as high as a line of its text. */
  .line {
    display: flex;
    align-items: center;
    height: var(--line);
  }
  /* The stretches the brackets measure. A bracket fills its column but for a hair at the side of
     what it leads to, so it does not touch it. */
  .column {
    display: flex;
    flex: none;
    align-items: center;
    height: var(--line);
    padding-right: 2px;
  }
  .column.indent {
    width: var(--indent);
    margin-top: var(--pad);
  }
  .column.hang {
    width: var(--hang);
  }
  /* The term: darker than its description, as the bold it is set in. */
  .term {
    flex: none;
    width: 22%;
    margin-right: var(--sp-8);
    background: var(--color-label-secondary);
  }
  .term.short {
    width: 14%;
  }
  .line > .bar {
    flex: 1;
    min-width: 0;
  }
  .line > .bar.short {
    margin-right: var(--sp-32);
  }
  /* The name of a distance across stands over its bracket, from where the bracket starts. */
  .named {
    display: flex;
    align-items: baseline;
    gap: var(--sp-4);
    padding-top: var(--sp-8);
  }
</style>
