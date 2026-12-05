<script lang="ts">
  import type { Snippet } from 'svelte'
  import { elementById } from '@core/export/elements'
  import type { ElementDef } from '@core/export/elements'
  import { lengthIn, titleBoxGeometry } from '@core/export/page'
  import type { ResolvedStyle } from '@core/export/style'
  import PageSetup from './PageSetup.svelte'
  import { pageBox, thicknessPx } from './schematics'

  /**
   * The picture of the title page: the page in the paper's proportions with the box everything on
   * it stands in. The distances of the box to the page's edges are the bands around it, each named
   * on its side as the margins of the page are (`PageSetup.svelte`); the box's ground and the sides
   * that have a line are drawn. In the box, a bar stands for each part (the title's is the heavy
   * one) where the part stands: at the top, in the middle or at the bottom, and at the left, in the
   * middle or at the right of the text's width, which is the box's or a narrower one that stands
   * at a side of the box. The space between two parts is in its proportion to the page. The space
   * over the text at the top and under the text at the bottom are brackets, shown while their rows
   * are pointed at.
   */
  interface Props {
    element: ElementDef
    values: Readonly<Record<string, unknown>>
    /** The whole style, for the page, the parts and the size of the text. */
    resolved: ResolvedStyle
    /** The binding offset of the document, which the box keeps clear of. */
    binding: string | null
    /** Whether pages face each other: the title page is a right-hand one. */
    facing: boolean
    /** The control of one value, as the panel draws it. */
    control: Snippet<[ElementDef, string]>
    /** The value whose row of the panel is pointed at or has the focus, to mark it in the picture. */
    hot?: string | null
    /** The size of the body text in centimetres, for a length in em. */
    emCm: number
  }
  let { element, values, resolved, binding, facing, control, hot = null, emCm }: Props = $props()

  const geometry = $derived(titleBoxGeometry(resolved, binding))
  const box = $derived(pageBox(geometry, false, 176, 224, true))
  /** The box as drawn, in pixels. */
  const size = $derived({
    width: box.pw - box.inside - box.outside - box.bind,
    height: box.ph - box.top - box.bottom,
  })
  const line = (side: string): string =>
    values[`border_${side}`] === true
      ? `${thicknessPx(values['border_thickness'], emCm)}px solid var(--color-label-secondary)`
      : 'none'
  const lined = $derived(
    ['top', 'bottom', 'left', 'right'].some((side) => values[`border_${side}`] === true),
  )
  const filled = $derived(typeof values['fill'] === 'string' && values['fill'] !== '')
  /** A length of the page as drawn: in its proportion to the paper, within what the box can show. */
  const drawn = (value: unknown, whole: number, pixels: number, most: number): number =>
    Math.min(most, Math.max(0, Math.round(((lengthIn(value, whole, emCm) ?? 0) / whole) * pixels)))
  /** The padding: at least a little where the box has a ground or a line, so the bars stand clear. */
  const padding = $derived(
    Math.max(
      filled || lined ? 4 : 0,
      drawn(values['padding'], geometry.width, box.pw, Math.round(size.width * 0.25)),
    ),
  )
  /** The room the box leaves the text, in centimetres down: what a space in percent is a share of. */
  const roomCm = $derived(
    Math.max(
      1,
      geometry.height -
        geometry.top -
        geometry.bottom -
        2 * (lengthIn(values['padding'], geometry.width, emCm) ?? 0),
    ),
  )
  const lead = $derived(
    drawn(values['space_above'], roomCm, size.height, Math.round(size.height * 0.5)),
  )
  const trail = $derived(
    drawn(values['space_below'], roomCm, size.height, Math.round(size.height * 0.5)),
  )
  /** The parts the picture draws: the four every title page has. What a document may add (a picture, lines above the title and at the foot, a mark) is not drawn. */
  const DRAWN = ['title_page_title', 'title_page_subtitle', 'title_page_author', 'title_page_date']
  /**
   * The parts in the order they are printed, with where each stands and the space above it: the
   * distance to the part before it in the same place, which the first there does not have.
   */
  const parts = $derived.by(() => {
    const placed = DRAWN.filter((id) => elementById(id) !== undefined).map((id) => ({
      id,
      own: resolved[id] ?? {},
      zone: String(resolved[id]?.['zone'] ?? 'top'),
    }))
    return placed.map(({ id, own, zone }, index) => {
      const first = placed.findIndex((part) => part.zone === zone) === index
      const gap = first
        ? 0
        : Math.max(3, drawn(own['above'], roomCm, size.height, Math.round(size.height * 0.3)))
      return { id, zone, align: String(own['align'] ?? 'center'), gap }
    })
  })
  const block = $derived(String(values['text_block'] ?? 'full'))
</script>

{#snippet bars(name: string)}
  {#each parts.filter((part) => part.zone === name) as part (part.id)}
    <span class="bar {part.id} {part.align}" style:margin-top="{part.gap}px"></span>
  {/each}
{/snippet}

<PageSetup {element} page={geometry} {facing} {control} {hot} alone exact>
  {#snippet area()}
    <div
      class="box"
      class:filled
      style:border-top={line('top')}
      style:border-bottom={line('bottom')}
      style:border-left={line('left')}
      style:border-right={line('right')}
      style:padding="{padding}px"
    >
      <div class="block {block}">
        <div class="zone top">
          {#if lead > 0}
            <span class="vspan" class:hot={hot === 'space_above'} style:height="{lead}px"></span>
          {/if}
          {@render bars('top')}
        </div>
        <div class="zone middle">{@render bars('middle')}</div>
        <div class="zone bottom">
          {@render bars('bottom')}
          {#if trail > 0}
            <span class="vspan" class:hot={hot === 'space_below'} style:height="{trail}px"></span>
          {/if}
        </div>
      </div>
    </div>
  {/snippet}
</PageSetup>

<style>
  /* The box: its ground where it has one, its lines where it has them. */
  .box {
    display: flex;
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
  }
  .box.filled {
    background: var(--color-control);
  }
  /* The text's width: the box's, or a narrower one at a side of the box or in its middle. The top,
     the middle and the bottom share its height, the middle in the middle of it as far as the top
     and the bottom leave it room there. */
  .block {
    display: grid;
    grid-template-rows: minmax(min-content, 1fr) auto minmax(min-content, 1fr);
    width: 100%;
    min-width: 0;
  }
  .block.left,
  .block.center,
  .block.right {
    width: 62%;
  }
  .block.center {
    margin: 0 auto;
  }
  .block.right {
    margin-left: auto;
  }
  .zone {
    display: flex;
    flex-direction: column;
  }
  .zone.bottom {
    justify-content: flex-end;
  }
  /* A part: a bar where its lines stand. The title is the heavy one. */
  .bar {
    display: block;
    flex: none;
    width: 44%;
    height: 3px;
    border-radius: var(--r-sm);
    background: var(--color-control-pressed);
  }
  .bar.title_page_title {
    width: 78%;
    height: 6px;
    background: var(--color-label-secondary);
  }
  .bar.title_page_subtitle {
    width: 58%;
  }
  .bar.title_page_date {
    width: 26%;
  }
  .bar.center {
    align-self: center;
  }
  .bar.right {
    align-self: flex-end;
  }
  /* The space over the text at the top and under the text at the bottom: quiet until its row is
     pointed at. */
  .vspan {
    position: relative;
    flex: none;
    align-self: center;
    box-sizing: border-box;
    width: var(--sp-8);
    border-top: 1px solid var(--color-accent);
    border-bottom: 1px solid var(--color-accent);
    opacity: 0;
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
  .vspan.hot {
    opacity: 1;
  }
</style>
