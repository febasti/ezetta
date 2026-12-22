<script lang="ts" module>
  /** One flag on the edge: where it stands, its colour, and whether it is pushed in or the chosen one. */
  export interface EdgeFlag {
    /** From 0, one for each place the edge has room for (`placesFor`). */
    place: number
    color: string
    /** Pushed into the book: nothing it stands for is open any more. */
    sunk: boolean
    chosen: boolean
    /** It stands for a picture: it has a window. */
    picture?: boolean
    title: string
  }

  /** A page the text cites, under the edge. */
  export interface EdgeTick {
    /** From 0, as a flag's. */
    place: number
    /** The printed page: what the tick is known by. */
    page: number
    title: string
  }

  /** The width of a place: a flag and the gap to the next, wide enough to be pressed. */
  const PLACE = 7
  /** How many flags an edge of this width has room for. */
  export const placesFor = (width: number): number => Math.max(1, Math.floor(width / PLACE))
</script>

<script lang="ts">
  /**
   * A book seen from its fore-edge. Above it a flag at each page that is marked: tall while it is
   * open, pushed in once it is used. Below it a tick at each page the text cites; one that is new
   * grows out once. It is for the eye and the pointer; what it shows stands as rows beside it,
   * which are what the keyboard and a screen reader have.
   */
  interface Props {
    flags: readonly EdgeFlag[]
    ticks?: readonly EdgeTick[]
    /** What is printed on the first and the last page, where that is known. */
    ends?: { first: number; last: number } | null
    /** How wide the edge is, once it is drawn and whenever that changes. */
    onwidth?: (width: number) => void
    onpress?: (place: number) => void
  }
  let { flags, ticks = [], ends = null, onwidth, onpress }: Props = $props()

  const WIDTH = 6
  /** The flags stand on the pages, and the ticks hang under them. */
  const HEIGHT = 22
  const BELOW = 8
  const TICK = 7

  /** The pages that had a tick when last drawn: a tick that is not among them is new. */
  let seen: Set<number> | null = null
  const fresh = (tick: EdgeTick): boolean => seen !== null && !seen.has(tick.page)
  $effect(() => {
    seen = new Set([...(seen ?? []), ...ticks.map((tick) => tick.page)])
  })
  const RISE = { open: 16, sunk: 9, chosen: 22, chosenSunk: 14 }
  const riseOf = (flag: EdgeFlag): number =>
    flag.chosen ? (flag.sunk ? RISE.chosenSunk : RISE.chosen) : flag.sunk ? RISE.sunk : RISE.open

  let width = $state(0)
  $effect(() => {
    if (width > 0) onwidth?.(width)
  })
  /** The flag at a place of the pointer: the nearest, if it is near. */
  function flagAt(event: MouseEvent): EdgeFlag | null {
    const x = event.clientX - (event.currentTarget as Element).getBoundingClientRect().left
    let near: EdgeFlag | null = null
    let distance = PLACE * 1.5
    for (const flag of flags) {
      const away = Math.abs((flag.place + 0.5) * PLACE - x)
      if (away < distance) {
        near = flag
        distance = away
      }
    }
    return near
  }
  /** What the pointer is near: a flag, or else a tick. */
  function hintAt(event: MouseEvent): string {
    const flag = flagAt(event)
    if (flag) return flag.title
    const x = event.clientX - (event.currentTarget as Element).getBoundingClientRect().left
    return ticks.find((tick) => Math.abs((tick.place + 0.5) * PLACE - x) < PLACE)?.title ?? ''
  }
  let hint = $state('')
</script>

<div class="edge" aria-hidden="true">
  {#if ends}<span>{ends.first}</span>{/if}
  <div
    class="book"
    class:pressable={hint !== ''}
    role="presentation"
    title={hint}
    bind:clientWidth={width}
    onpointermove={(event) => (hint = hintAt(event))}
    onpointerleave={() => (hint = '')}
    onclick={(event) => {
      const flag = flagAt(event)
      if (flag) onpress?.(flag.place)
    }}
  >
    <svg {width} height={HEIGHT + BELOW}>
      {#each flags as flag (flag.place)}
        <rect
          class="flag"
          class:sunk={flag.sunk && !flag.chosen}
          x={flag.place * PLACE}
          width={WIDTH}
          style:height="{riseOf(flag)}px"
          style:y="{HEIGHT - riseOf(flag)}px"
          fill={flag.color}
        />
        {#if flag.picture}
          <rect
            class="window"
            x={flag.place * PLACE + 2}
            y={HEIGHT - riseOf(flag) + 3}
            width="2"
            height={flag.sunk ? 3 : 4}
          />
        {/if}
      {/each}
      {#each ticks as tick (tick.page)}
        <rect
          class="tick"
          class:fresh={fresh(tick)}
          x={tick.place * PLACE + WIDTH / 2 - 1}
          y={HEIGHT + 1}
          width="2"
          height={TICK}
          rx="1"
        />
      {/each}
    </svg>
  </div>
  {#if ends}<span>{ends.last}</span>{/if}
</div>

<style>
  .edge {
    display: flex;
    align-items: flex-end;
    gap: var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
  }
  /* The numbers stand on the line of the pages, over the ticks. */
  span {
    margin-bottom: 8px;
    transform: translateY(3px);
  }
  .book {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 30px;
  }
  .book.pressable {
    cursor: pointer;
  }
  /* The pages, one on the other. */
  .book::before {
    content: '';
    position: absolute;
    right: 0;
    bottom: 8px;
    left: 0;
    height: 7px;
    border-radius: 1px;
    background: repeating-linear-gradient(
      to bottom,
      var(--color-control-pressed) 0 1px,
      var(--color-control) 1px 2px
    );
  }
  svg {
    position: absolute;
    display: block;
  }
  rect {
    transition:
      height calc(var(--duration) * 2) ease-out,
      y calc(var(--duration) * 2) ease-out;
  }
  .sunk {
    opacity: 0.55;
  }
  /* A cited page: a short line in the accent under the edge. A new one grows out of it, once. */
  .tick {
    fill: var(--color-accent);
    transform-box: fill-box;
    transform-origin: top;
  }
  .tick.fresh {
    animation: grow calc(var(--duration) * 3) cubic-bezier(0.3, 0.7, 0.3, 1);
  }
  @keyframes grow {
    from {
      transform: scaleY(0);
    }
  }
  /* Through the window of a picture's flag one sees what it stands on. */
  .window {
    fill: var(--color-window);
  }
</style>
