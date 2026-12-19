<script lang="ts">
  import { PROPS, propLabel } from '@core/export/elements'
  import { bandLength } from '@core/export/measures'
  import type { Band } from '@core/export/measures'
  import { spotsOf } from '@core/export/spots'
  import type { Spot } from '@core/export/spots'
  import { i18n } from '../../i18n/i18n.svelte'
  import { nameOf } from '../templates/elementTree'
  import { exporting, PALETTE } from './export.svelte'
  import { inspector } from './inspector.svelte'
  import { preview } from './preview.svelte'

  /**
   * What the template editor draws over a page: beside the paper a bar at what is chosen and its
   * name, the same fainter at what the pointer is on, and the distances of what is chosen at their
   * real place, each a line with its length that can be dragged. The value that is pointed at in
   * the column is a band on the page; one that is no distance lights up everything it changes.
   * Nothing is drawn over the text itself otherwise, so the page is read as it prints.
   */
  interface Props {
    /** The page, from 1, and how many pixels a point of it is. */
    page: number
    scale: number
    /** The room beside the paper, in pixels: where the lengths and the names stand. */
    before: number
    after: number
    /** A distance was taken hold of. */
    ongrab: (event: PointerEvent, element: string, prop: string, band: Band) => void
  }
  let { page, scale, before, after, ongrab }: Props = $props()

  /** The least room a length and a name need beside the paper. */
  const ROOM = 120
  /** The lengths stand at the left of the paper, or at its right where the fold is at the left. */
  const measures = $derived(before >= ROOM ? 'left' : after >= ROOM ? 'right' : 'inside')
  const names = $derived(after >= ROOM && measures !== 'right' ? 'right' : 'inside')

  const lang = $derived(i18n.locale)
  const style = $derived(exporting.printed)
  const readOnly = $derived(exporting.detail?.builtin ?? true)
  const chosen = $derived(inspector.spot?.page === page ? inspector.spot : null)
  const hover = $derived(inspector.hover?.page === page ? inspector.hover : null)
  /** What is chosen is the paper or the text itself: a bar beside every paragraph would say nothing. */
  const everywhere = $derived(inspector.key === 'page' || inspector.key === 'body')
  const others = $derived(
    everywhere ? [] : inspector.places.filter((s) => s.page === page && s !== inspector.spot),
  )

  /** The distances of an element that are shown while it is chosen, without pointing at one. */
  const SHOWN = new Set([
    'above',
    'below',
    'margin_top',
    'margin_bottom',
    'margin_inside',
    'margin_outside',
    'distance',
    'caption_gap',
  ])
  interface Measure {
    /** What it is told from the others by, so the one under the pointer stays the same element. */
    id: string
    element: string
    prop: string
    band: Band
    hot: boolean
  }
  const shown = $derived.by((): Measure[] => {
    const { spot, hot } = inspector
    if (!preview.spots || !spot) return []
    const { element } = spot
    const isHot = (el: string, prop: string): boolean => hot?.element === el && hot.prop === prop
    // The parts of a table have no distances of their own. While one margin is pointed at, the
    // three others say nothing.
    const own =
      spot.key === element
        ? Object.keys(style[element] ?? {}).filter(
            (prop) => isHot(element, prop) || (SHOWN.has(prop) && !(element === 'page' && hot)),
          )
        : []
    const wanted = own.map((prop) => ({ element, prop }))
    if (hot && !own.some((prop) => isHot(element, prop)))
      wanted.push({ element: hot.element, prop: hot.prop })
    return wanted.flatMap((one) =>
      inspector
        .bands(one.element, one.prop)
        .map((band, n) => ({
          ...one,
          id: `${one.element}.${one.prop} ${n}`,
          band,
          hot: isHot(one.element, one.prop),
        }))
        .filter(
          (m) => m.band.page === page && (m.hot || (!m.band.quiet && bandLength(m.band) >= 0.5)),
        ),
    )
  })

  /** Everything a value changes that is no distance: a colour, a weight, the type. */
  const tinted = $derived.by((): Spot[] => {
    const { hot } = inspector
    const { spots } = preview
    if (!hot || !spots || inspector.hotBands.length > 0) return []
    if (hot.element === PALETTE)
      return spots.list.filter(
        (s) =>
          s.page === page &&
          !s.row &&
          !s.inner &&
          Object.entries(style[s.element] ?? {}).some(
            ([prop, value]) => PROPS[prop]?.type === 'color' && value === hot.prop,
          ),
      )
    const slot = /^slot_(left|center|right)$/.exec(hot.prop)?.[1]
    if (slot)
      return spots.list.filter(
        (s) => s.page === page && s.element === hot.element && s.slot === slot,
      )
    const own = new Set(spotsOf(spots, hot.key).map((s) => s.order))
    return spots.list.filter((s) => s.page === page && own.has(s.order) && !s.inner && !s.slot)
  })

  const box = (b: { x0: number; y0: number; x1: number; y1: number }): string =>
    `left:${b.x0 * scale}px;top:${b.y0 * scale}px;` +
    `width:${Math.max(1, (b.x1 - b.x0) * scale)}px;height:${Math.max(1, (b.y1 - b.y0) * scale)}px`
  const bar = (s: Spot): string =>
    `top:${s.y0 * scale}px;height:${Math.max(4, (s.y1 - s.y0) * scale)}px`
  const label = (key: string): string => nameOf(key, lang)
  const said = (m: Measure): string =>
    i18n.t('templates.measure', {
      name: propLabel(m.element, PROPS[m.prop]!, lang),
      length: inspector.inWords(bandLength(m.band), m.prop),
    })
  /** A band across the page's height (a side margin) has its length written in the page. */
  const tall = (band: Band): boolean => band.y1 - band.y0 > 200
  const middle = (band: Band): number => {
    const from = Math.max(0, band.y0)
    return (tall(band) ? from + (band.y1 - from) * 0.46 : (band.y0 + band.y1) / 2) * scale
  }
</script>

<div class="overlay" class:hot={inspector.hot !== null} aria-hidden="true">
  {#each tinted as spot, i (i)}<i class="tint" style={box(spot)}></i>{/each}
  {#if hover}
    {#if hover.element !== 'page'}<i class="tint" style={box(hover)}></i>{/if}
    <b class="bar faint" style={bar(hover)}></b>
    <span class="name {names}" style:top="{Math.max(0, hover.y0) * scale}px"
      >{label(hover.key)}</span
    >
  {/if}
  {#each others as spot, i (i)}<b class="bar faint" style={bar(spot)}></b>{/each}
  {#if chosen && !everywhere}
    <b class="bar" style={bar(chosen)}></b>
    <span class="name strong {names}" style:top="{chosen.y0 * scale}px">
      {label(chosen.key)}
    </span>
  {/if}
  {#each shown as m (m.id)}
    {@const { band } = m}
    {#if m.hot}<i class="band" style={box(band)}></i>{/if}
    {#if !band.quiet}
      {@const length = inspector.inWords(bandLength(band), m.prop)}
      <div
        class="measure {band.axis} {measures}"
        class:hot={m.hot}
        class:fixed={readOnly}
        style={band.axis === 'y'
          ? `top:${band.y0 * scale}px;height:${Math.max(1, bandLength(band) * scale)}px`
          : `left:${band.x0 * scale}px;width:${Math.max(1, bandLength(band) * scale)}px;top:${middle(band)}px`}
        data-measure="{m.element}.{m.prop}"
        title={readOnly ? undefined : said(m)}
        onpointerdown={(event) => {
          if (!readOnly) ongrab(event, m.element, m.prop, band)
        }}
        onpointerenter={() => {
          if (inspector.dragging) return
          inspector.hover = null
          inspector.point({ element: m.element, prop: m.prop, key: m.element })
        }}
        role="presentation"
      >
        <u></u>
        {#if band.axis === 'y'}
          <span class="length">{length}</span>
          {#if m.hot}
            <s style:width="{band.x0 * scale + 10}px"></s>
            <s class="end" style:width="{band.x0 * scale + 10}px"></s>
          {/if}
        {:else if tall(band) || measures === 'inside'}
          <span class="length within">{length}</span>
        {/if}
      </div>
      {#if band.axis === 'x' && !tall(band) && measures !== 'inside'}
        <span class="length aside {measures}" style:top="{middle(band)}px">{length}</span>
      {/if}
    {/if}
  {/each}
</div>

<style>
  .overlay {
    position: absolute;
    inset: 0;
    z-index: 2;
    color: var(--color-accent);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .overlay > :global(*) {
    position: absolute;
  }
  .tint,
  .band {
    border-radius: 2px;
    background: color-mix(in srgb, var(--color-accent) 12%, transparent);
  }
  .band {
    border-radius: 0;
    background: color-mix(in srgb, var(--color-accent) 20%, transparent);
  }
  /* At what is chosen: a bar beside the paper, as a mark of revision stands in a margin. */
  .bar {
    left: calc(100% + var(--sp-8));
    width: 2px;
    border-radius: 1px;
    background: var(--color-accent);
  }
  .bar.faint {
    opacity: 0.4;
  }
  .name {
    white-space: nowrap;
  }
  .name.right {
    left: calc(100% + var(--sp-16));
    width: max-content;
    max-width: 128px;
    margin-top: -1px;
    white-space: normal;
  }
  .name.strong {
    font-weight: 600;
  }
  /* On the paper the accent is darkened: it is white in every theme. */
  .name.inside,
  .measure.x,
  .measure.inside {
    color: color-mix(in srgb, var(--color-accent) 60%, var(--color-ink));
  }
  /* Without room beside the paper the words stand on it, on a ground of their own. */
  .name.inside,
  .length.within,
  .measure.inside .length {
    padding: 0 var(--sp-4);
    border-radius: var(--r-sm);
    background: color-mix(in srgb, var(--color-paper) 92%, transparent);
  }
  .name.inside {
    right: var(--sp-4);
  }
  .length {
    position: absolute;
    font-weight: 600;
    white-space: nowrap;
  }
  .measure {
    pointer-events: auto;
  }
  .measure u {
    position: absolute;
    background: currentColor;
  }
  .measure u::before,
  .measure u::after {
    content: '';
    position: absolute;
    background: currentColor;
  }
  /* A distance up and down: a line with its two ends, beside the paper at its place. */
  .measure.y {
    left: -22px;
    width: 14px;
    cursor: ns-resize;
  }
  .measure.y.right {
    left: calc(100% + var(--sp-8));
  }
  .measure.y.inside {
    left: var(--sp-4);
  }
  .measure.y::before {
    content: '';
    position: absolute;
    inset: -4px -2px;
  }
  .measure.y u {
    top: 0;
    bottom: 0;
    left: 7px;
    width: 1px;
  }
  .measure.y u::before,
  .measure.y u::after {
    left: -3px;
    width: 7px;
    height: 1px;
  }
  .measure.y u::before {
    top: 0;
  }
  .measure.y u::after {
    bottom: 0;
  }
  .measure.y .length {
    top: 50%;
    right: 18px;
    transform: translateY(-50%);
  }
  .measure.y:is(.right, .inside) .length {
    right: auto;
    left: 18px;
  }
  /* From the line to what it measures on the page. */
  .measure s {
    position: absolute;
    top: 0;
    left: 8px;
    height: 1px;
    background: repeating-linear-gradient(90deg, currentColor 0 1px, transparent 1px 4px);
    pointer-events: none;
  }
  .measure s.end {
    top: auto;
    bottom: 0;
  }
  .measure:is(.right, .inside) s {
    display: none;
  }
  /* A distance across: the line is in the page, where it is, and its length beside the paper. */
  .measure.x {
    height: 14px;
    transform: translateY(-50%);
    cursor: ew-resize;
  }
  .measure.x::before {
    content: '';
    position: absolute;
    inset: -4px -3px;
  }
  .measure.x u {
    top: 6px;
    right: 0;
    left: 0;
    height: 1px;
  }
  .measure.x u::before,
  .measure.x u::after {
    top: -3px;
    width: 1px;
    height: 7px;
  }
  .measure.x u::before {
    left: 0;
  }
  .measure.x u::after {
    right: 0;
  }
  .length.within {
    top: 14px;
    left: 50%;
    transform: translateX(-50%);
  }
  .length.aside {
    right: calc(100% + var(--sp-12));
    transform: translateY(-50%);
  }
  .length.aside.right {
    right: auto;
    left: calc(100% + var(--sp-24));
  }
  /* While one value is pointed at, the others stand back. */
  .overlay.hot .measure:not(.hot) {
    opacity: 0.4;
  }
  .overlay.hot .measure:not(.hot) .length {
    display: none;
  }
  .measure.fixed {
    cursor: default;
  }
</style>
