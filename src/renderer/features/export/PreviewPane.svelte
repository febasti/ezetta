<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { setPreviewSidebar, setPreviewZoom, ui } from '../../lib/ui.svelte'
  import type { PreviewZoom } from '../../lib/ui.svelte'
  import { project } from '../sidebar/project.svelte'
  import Diagnostics from './Diagnostics.svelte'
  import { pageSrc, preview } from './preview.svelte'
  import {
    MAX_ZOOM,
    MIN_ZOOM,
    PX_PER_PT,
    ZOOM_STEPS,
    clampZoom,
    headingAt,
    pageAt,
    scaleOf,
    stepZoom,
  } from './previewZoom'

  /**
   * The pages of the export dialog's preview on their desk, with a bar above them: a sidebar beside
   * them that shows the pages small or the headings of the contents (a click goes there), and the
   * zoom (the buttons, the menu, Cmd with + − 0, and a pinch or Cmd with the wheel at the pointer).
   * The pages are SVG, so they are sharp at every size; each has its size before it is loaded, so
   * the column keeps its length and a zoom keeps the place in view.
   */

  /** The width of a page in the sidebar, in pixels. */
  const THUMB = 104

  let desk = $state<HTMLElement>()
  let sideList = $state<HTMLElement>()
  /** The room the pages have on the desk, without the space around them. */
  let room = $state({ width: 0, height: 0 })
  /** The page in view (from 0), and how far down it the view's top is, in pixels of the page drawn. */
  let current = $state(0)
  let currentY = $state(0)
  /** Where a click in the sidebar went: it stays the page in view until the desk is scrolled away (at the end of the column a page cannot come up to the top). */
  let jumped: { top: number; page: number; y: number } | null = null
  /**
   * The mark on the place the template editor led to, in pixels of the desk: a line across its page
   * at the place's height (`left`, `top`, `width`) with a dot where the place begins (`dot`, from
   * the line's left end). There for a moment.
   */
  let here = $state<{
    left: number
    top: number
    width: number
    dot: number
    serial: number
  } | null>(null)

  const ready = $derived(preview.status === 'ready' && preview.sizes.length > 0)
  /** What stopped the pages from being made; a warning alone stops nothing. */
  const failures = $derived(preview.diagnostics.filter((d) => d.severity === 'error').slice(0, 12))
  const scale = $derived(scaleOf(ui.previewZoom, preview.sizes, room))
  const drawn = $derived(
    preview.sizes.map((p) => ({
      width: Math.round(p.width * PX_PER_PT * scale),
      height: Math.round(p.height * PX_PER_PT * scale),
    })),
  )
  const heading = $derived(headingAt(preview.outline, current + 1, currentY / (PX_PER_PT * scale)))

  const percent = (factor: number): string =>
    new Intl.NumberFormat(i18n.locale, { style: 'percent', maximumFractionDigits: 0 }).format(
      factor,
    )
  /** The menu's entries: the two fits, the steps, and the factor a pinch left between two of them. */
  const zoomOptions = $derived.by(() => {
    const factors: number[] = [...ZOOM_STEPS]
    const own = ui.previewZoom
    if (typeof own === 'number' && !factors.some((f) => Math.abs(f - own) < 0.001))
      factors.push(own)
    factors.sort((a, b) => a - b)
    return [
      { value: 'page', label: i18n.t('preview.fitPage') },
      { value: 'width', label: i18n.t('preview.fitWidth') },
      ...factors.map((f) => ({ value: String(f), label: percent(f) })),
    ]
  })
  const zoomValue = $derived(String(ui.previewZoom))
  /** A page is wider than the desk: the pages scroll across, and can be dragged about by hand. */
  const wide = $derived(ready && drawn.some((d) => d.width > room.width + 1))

  /** A press on the pages of a zoomed preview drags them about, as the hand of a viewer does. */
  let pan = $state<{ id: number; x: number; y: number; left: number; top: number } | null>(null)
  function onPanStart(event: PointerEvent): void {
    if (!desk || !wide || event.button !== 0 || event.pointerType === 'touch') return
    if (!(event.target instanceof Element) || !event.target.closest('.sheets')) return
    pan = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: desk.scrollLeft,
      top: desk.scrollTop,
    }
    desk.setPointerCapture(event.pointerId)
  }
  function onPanMove(event: PointerEvent): void {
    if (!desk || !pan || event.pointerId !== pan.id) return
    desk.scrollLeft = pan.left - (event.clientX - pan.x)
    desk.scrollTop = pan.top - (event.clientY - pan.y)
  }
  function onPanEnd(event: PointerEvent): void {
    if (!desk || !pan || event.pointerId !== pan.id) return
    if (desk.hasPointerCapture(event.pointerId)) desk.releasePointerCapture(event.pointerId)
    pan = null
  }

  /** The room on the desk: its inner size less the space around the pages. */
  function measure(): void {
    if (!desk) return
    const pad = padding()
    room = {
      width: Math.max(0, desk.clientWidth - 2 * pad),
      height: Math.max(0, desk.clientHeight - 2 * pad),
    }
  }
  $effect(() => {
    if (!desk) return
    const observer = new ResizeObserver(measure)
    observer.observe(desk)
    measure()
    return () => observer.disconnect()
  })
  // The pictures came: the room is measured again (the space around them is set only now).
  $effect(() => {
    if (ready) void tick().then(measure)
  })

  /** The space above the first page. */
  const padding = (): number => {
    const sheets = desk?.firstElementChild
    return sheets instanceof HTMLElement ? parseFloat(getComputedStyle(sheets).paddingTop) : 0
  }

  const pageElements = (): HTMLElement[] =>
    desk ? Array.from(desk.querySelectorAll<HTMLElement>('img.page')) : []

  /** Which page the view's top is on, for the bar, the sidebar and the outline. */
  function track(): void {
    const pages = pageElements()
    if (!desk || pages.length === 0) return
    if (jumped && Math.abs(desk.scrollTop - jumped.top) <= 2) {
      current = jumped.page
      currentY = jumped.y
      said()
      return
    }
    jumped = null
    // Just below the top of the view, where a page or heading that was gone to stands; at the end of
    // the column, whose last page cannot come up to the top, the last page.
    const probe = desk.scrollTop + padding() + 1
    const end = desk.scrollTop >= desk.scrollHeight - desk.clientHeight - 1
    const i = end
      ? pages.length - 1
      : pageAt(
          pages.map((p) => p.offsetTop),
          probe,
        )
    current = i
    currentY = end ? Number.POSITIVE_INFINITY : Math.max(0, probe - pages[i]!.offsetTop)
    said()
  }
  /** Tells the store where the pages are, for a first step to an element's place. */
  function said(): void {
    preview.view = { page: current + 1, y: currentY / (PX_PER_PT * scale) }
  }
  let tracking = 0
  const onScroll = (): void => {
    cancelAnimationFrame(tracking)
    tracking = requestAnimationFrame(track)
  }

  // The page in view is kept in view in the sidebar too.
  $effect(() => {
    void current
    if (!ui.previewSidebarVisible || ui.previewSidebarTab !== 'pages' || !sideList) return
    sideList
      .querySelector<HTMLElement>(`[data-page="${current + 1}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  })

  /** A place on the desk (pixels from its top left corner), as a page and the fraction of it. */
  function anchorAt(x: number, y: number): { page: number; fx: number; fy: number } | null {
    const pages = pageElements()
    if (!desk || pages.length === 0) return null
    const at = { x: desk.scrollLeft + x, y: desk.scrollTop + y }
    const i = pageAt(
      pages.map((p) => p.offsetTop),
      at.y,
    )
    const p = pages[i]!
    return {
      page: i,
      fx: (at.x - p.offsetLeft) / p.offsetWidth,
      fy: (at.y - p.offsetTop) / p.offsetHeight,
    }
  }

  /** Changes the zoom and keeps the place at `x`, `y` of the desk where it was (the middle by default). */
  async function zoomTo(next: PreviewZoom, x?: number, y?: number): Promise<void> {
    if (!desk) return
    const px = x ?? desk.clientWidth / 2
    const py = y ?? desk.clientHeight / 2
    const anchor = anchorAt(px, py)
    setPreviewZoom(next)
    await tick()
    const p = anchor ? pageElements()[anchor.page] : undefined
    if (!desk || !anchor || !p) return
    desk.scrollLeft = p.offsetLeft + anchor.fx * p.offsetWidth - px
    desk.scrollTop = p.offsetTop + anchor.fy * p.offsetHeight - py
    track()
  }

  const zoomStep = (direction: 1 | -1): void => void zoomTo(stepZoom(scale, direction))

  function onZoomChoice(value: string): void {
    void zoomTo(value === 'page' || value === 'width' ? value : clampZoom(Number(value)))
  }

  // A pinch on the trackpad arrives as the wheel with Ctrl; Cmd (Ctrl) with the wheel does the same.
  function onWheel(event: WheelEvent): void {
    if (!event.ctrlKey && !event.metaKey) {
      // Shift with a wheel that turns only up and down scrolls across, as on Linux and Windows;
      // macOS turns it into a sideways scroll itself, which leaves nothing to do here.
      if (event.shiftKey && event.deltaX === 0 && event.deltaY !== 0 && desk && wide) {
        event.preventDefault()
        const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1
        desk.scrollBy({ left: event.deltaY * unit })
      }
      return
    }
    event.preventDefault()
    if (!desk || !ready) return
    const box = desk.getBoundingClientRect()
    const factor = clampZoom(scale * Math.exp(-event.deltaY * 0.01))
    if (Math.abs(factor - scale) < 0.001) return
    void zoomTo(
      Math.round(factor * 100) / 100,
      event.clientX - box.left - desk.clientLeft,
      event.clientY - box.top - desk.clientTop,
    )
  }
  $effect(() => {
    if (!desk) return
    const element = desk
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  })

  // Cmd (Ctrl) with + or = zooms in, with − out, with 0 back to the page's width, as viewers do.
  function onKeydown(event: KeyboardEvent): void {
    if (!ready || !(event.metaKey || event.ctrlKey) || event.altKey) return
    if (event.key === '+' || event.key === '=') zoomStep(1)
    else if (event.key === '-') zoomStep(-1)
    else if (event.key === '0') void zoomTo('width')
    else return
    event.preventDefault()
  }

  /** Brings a page (from 0) into view, `y` points down it. */
  function goTo(page: number, y = 0): void {
    const p = pageElements()[page]
    if (!desk || !p) return
    const top = Math.max(0, p.offsetTop + y * PX_PER_PT * scale - padding())
    desk.scrollTo({ top })
    // Where it came to: less than asked for at the end of the column.
    jumped = { top: desk.scrollTop, page, y: y * PX_PER_PT * scale + 1 }
    track()
  }

  /** How long the mark on a place stays before it fades, and how long it fades, in milliseconds (as in the style). */
  const MARK_MS = 1000
  const MARK_FADE_MS = 300
  /** The marks made so far: each has its number, so one's end does not take the next away. */
  let marks = 0
  /**
   * How far the line is from a place's point, in points down the page: under the baseline of what
   * stands in a line, and just over the top of a block (how high a block is, the pages do not say).
   */
  const LINE_AT = { inline: 2.5, block: -1.5 }

  /**
   * Shows a place of an element (the template editor's arrows): the pages move only when the place
   * is not well in view, to bring it into the upper part, and a line across the page with a dot at
   * the place's start marks it for a moment.
   */
  function show(place: { page: number; x: number; y: number; inline: boolean }): void {
    const p = pageElements()[place.page - 1]
    if (!desk || !p) return
    const px = PX_PER_PT * scale
    const dot = Math.min(p.offsetWidth, Math.max(0, place.x * px))
    const top = p.offsetTop + (place.y + (place.inline ? LINE_AT.inline : LINE_AT.block)) * px
    const down = top - desk.scrollTop
    if (down < desk.clientHeight * 0.1 || down > desk.clientHeight * 0.7)
      desk.scrollTop = Math.max(0, top - desk.clientHeight * 0.3)
    // On a page wider than the desk, the place's start is brought into view.
    const along = p.offsetLeft + dot - desk.scrollLeft
    if (along < 24 || along > desk.clientWidth - 24)
      desk.scrollLeft = Math.max(0, p.offsetLeft + dot - desk.clientWidth / 2)
    // The place's page is the one in view, though the view's top may still be on the page before.
    jumped = { top: desk.scrollTop, page: place.page - 1, y: place.y * px + 1 }
    track()
    marks += 1
    const mine = marks
    here = { left: p.offsetLeft, top, width: p.offsetWidth, dot, serial: mine }
    window.setTimeout(() => {
      if (here?.serial === mine) here = null
    }, MARK_MS + MARK_FADE_MS)
  }
  // A wish of the template editor's: `serial` tells one from the next, and nothing else is watched.
  let shown = 0
  $effect(() => {
    const target = preview.target
    if (!target || target.serial === shown || !ready) return
    shown = target.serial
    untrack(() => show(target))
  })
  // The mark is in pixels of the pages as they were: at another size it is gone.
  $effect(() => {
    void scale
    untrack(() => (here = null))
  })

  /** In the sidebar's pages the arrow keys go to the page before or after. */
  function onThumbKey(event: KeyboardEvent, page: number): void {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const next = Math.min(preview.pages - 1, Math.max(0, page + step))
    goTo(next)
    sideList?.querySelector<HTMLElement>(`[data-page="${next + 1}"]`)?.focus()
  }

  const press =
    (action: () => void) =>
    (event: KeyboardEvent): void => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      action()
    }
</script>

<svelte:window onkeydown={onKeydown} />

<section class="preview" aria-label={i18n.t('preview.title')}>
  <div class="bar">
    <IconButton
      icon="panel-left"
      size="sm"
      label={i18n.t('preview.sidebar')}
      pressed={ui.previewSidebarVisible}
      onclick={() => setPreviewSidebar(!ui.previewSidebarVisible)}
    />
    {#if ready}
      <span class="where">
        {i18n.t('preview.position', { page: current + 1, count: preview.pages })}
      </span>
    {/if}
    <span class="zoom">
      <IconButton
        icon="zoom-out"
        size="sm"
        label={i18n.t('preview.zoomOut')}
        disabled={!ready || scale <= MIN_ZOOM + 0.001}
        onclick={() => zoomStep(-1)}
      />
      <Select
        size="sm"
        label={i18n.t('preview.zoom')}
        value={zoomValue}
        options={zoomOptions}
        disabled={!ready}
        onchange={onZoomChoice}
      />
      <IconButton
        icon="zoom-in"
        size="sm"
        label={i18n.t('preview.zoomIn')}
        disabled={!ready || scale >= MAX_ZOOM - 0.001}
        onclick={() => zoomStep(1)}
      />
    </span>
  </div>

  <div class="body">
    {#if ui.previewSidebarVisible}
      <aside class="side" aria-label={i18n.t('preview.sidebar')}>
        <div class="switch">
          <Segmented
            size="sm"
            stretch
            label={i18n.t('preview.sidebar')}
            value={ui.previewSidebarTab}
            options={[
              { value: 'pages', label: i18n.t('preview.thumbnails'), icon: 'pages' },
              { value: 'outline', label: i18n.t('preview.outline'), icon: 'list-tree' },
            ]}
            onchange={(tab) => setPreviewSidebar(true, tab)}
          />
        </div>
        <div class="list" use:scrollbar bind:this={sideList}>
          {#if !ready}
            <!-- Nothing to list before the pages are made. -->
          {:else if ui.previewSidebarTab === 'pages'}
            <div class="thumbs" role="group" aria-label={i18n.t('preview.thumbnails')}>
              {#each preview.sizes as size, i (i)}
                {@const selected = i === current}
                <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a page is a small picture of itself, a control of its own -->
                <button
                  type="button"
                  class="thumb"
                  class:selected
                  data-page={i + 1}
                  aria-current={selected ? 'page' : undefined}
                  aria-label={i18n.t('preview.pageLabel', { page: i + 1 })}
                  onclick={() => goTo(i)}
                  onkeydown={(e) => onThumbKey(e, i)}
                >
                  <img
                    class="small"
                    src={pageSrc(i + 1)}
                    alt=""
                    width={THUMB}
                    height={Math.round((THUMB * size.height) / size.width)}
                    loading="lazy"
                    decoding="async"
                    draggable="false"
                  />
                  <span class="number">{i + 1}</span>
                </button>
              {/each}
            </div>
          {:else if preview.outline.length === 0}
            <p class="none">{i18n.t('preview.noHeadings')}</p>
          {:else}
            <div class="headings" role="group" aria-label={i18n.t('preview.outline')}>
              {#each preview.outline as entry, i (i)}
                {@const go = () => goTo(entry.page - 1, entry.y)}
                <ListRow
                  title={entry.number ? `${entry.number}\u2002${entry.text}` : entry.text}
                  depth={entry.level - 1}
                  strong={entry.level === 1}
                  selected={i === heading}
                  role="button"
                  tabindex={0}
                  aria-selected={undefined}
                  aria-current={i === heading ? 'location' : undefined}
                  onclick={go}
                  onkeydown={press(go)}
                >
                  {#snippet accessory()}
                    <span class="page-number">{entry.page}</span>
                  {/snippet}
                </ListRow>
              {/each}
            </div>
          {/if}
        </div>
      </aside>
    {/if}

    <!-- A region that scrolls is reached with Tab and scrolled with the keys; the pointer drags its pages. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="desk"
      class:wide
      class:panning={pan !== null}
      use:scrollbar={{ horizontal: true }}
      bind:this={desk}
      onscroll={onScroll}
      onpointerdown={onPanStart}
      onpointermove={onPanMove}
      onpointerup={onPanEnd}
      onpointercancel={onPanEnd}
      role="region"
      aria-label={i18n.t('preview.thumbnails')}
      tabindex="0"
    >
      {#if preview.status === 'error'}
        <div class="failed">
          <p class="empty problem" role="alert">
            {preview.noCompiler ? i18n.t('preview.noCompiler') : i18n.t('preview.failed')}
          </p>
          <!-- Why: what the compiler said, each with the way to its line. -->
          {#if failures.length > 0}
            <Diagnostics diagnostics={failures} />
          {/if}
        </div>
      {:else if ready}
        <div class="sheets" class:dim={preview.busy}>
          {#each drawn as size, i (i)}
            <img
              class="page"
              src={pageSrc(i + 1)}
              alt={i18n.t('preview.pageLabel', { page: i + 1 })}
              style:width="{size.width}px"
              style:height="{size.height}px"
              loading="lazy"
              decoding="async"
              draggable="false"
            />
          {/each}
        </div>
        {#if here}
          {#key here.serial}
            <span
              class="here"
              style:left="{here.left}px"
              style:top="{here.top}px"
              style:width="{here.width}px"
            >
              <span class="dot" style:left="{here.dot}px"></span>
            </span>
          {/key}
        {/if}
      {:else}
        <p class="empty">{project.snapshot ? i18n.t('preview.loading') : ''}</p>
      {/if}
    </div>
  </div>
</section>

<style>
  .preview {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--sp-8);
    min-width: 0;
    min-height: 0;
  }
  .bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-8);
    min-width: 0;
  }
  .where {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .zoom {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-4);
    margin-left: auto;
  }
  .body {
    display: flex;
    flex: 1;
    gap: var(--sp-8);
    min-height: 0;
  }
  /* The sidebar: the pages small, or the headings, on the window's ground beside the desk. */
  .side {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--sp-8);
    width: 168px;
    min-height: 0;
  }
  .switch {
    flex: none;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .thumbs {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-8);
    padding: var(--sp-4);
  }
  /* A page is a small picture of itself and its number under it; the one in view lies on the
   * selection's ground, as the chosen template does. */
  .thumb {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-4);
    padding: var(--sp-4);
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
    cursor: default;
  }
  .thumb.selected {
    background: var(--color-selection);
    color: var(--color-label);
  }
  .thumb:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .small {
    display: block;
    background: var(--color-paper);
    box-shadow: var(--shadow-paper);
    pointer-events: none;
  }
  .headings {
    padding: 0 var(--sp-4);
  }
  .page-number {
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
  }
  .none {
    margin: var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  /* The pages lie on the panel's ground, as on a desk. A clear border as deep as the rounded corner
     keeps the ends of the scrollbars out of the corners; the panel's ground runs under it, and the
     pages' padding is less by as much. */
  .desk {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: auto;
    border: var(--r-lg) solid transparent;
    border-radius: var(--r-lg);
    background: var(--color-panel);
  }
  /* The desk takes the focus on a click or with Tab, so the arrow and page keys scroll it. */
  .desk:focus {
    outline: none;
  }
  .desk:focus-visible {
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  /* A zoomed page can be taken by hand and dragged about. */
  .desk.wide .sheets {
    cursor: grab;
  }
  .desk.panning .sheets {
    cursor: grabbing;
  }
  /* As wide as the widest page needs, and never less than the desk: a page wider than the desk
     scrolls across, a narrower one stands in the middle. */
  .sheets {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-24);
    box-sizing: border-box;
    width: max-content;
    min-width: 100%;
    padding: calc(var(--sp-24) - var(--r-lg));
  }
  .sheets.dim {
    opacity: 0.6;
  }
  .page {
    display: block;
    flex: none;
    background: var(--color-paper);
    box-shadow: var(--shadow-paper);
  }
  /* The mark on a place the template editor led to: a hairline across its page at the place's
     height and a dot where the place begins. It stands for a second, then fades. */
  .here {
    position: absolute;
    height: 1px;
    background: var(--color-accent);
    pointer-events: none;
    animation: here 1.3s linear forwards;
  }
  .dot {
    position: absolute;
    top: 50%;
    width: var(--sp-8);
    height: var(--sp-8);
    margin: calc(var(--sp-8) / -2) 0 0 calc(var(--sp-8) / -2);
    border-radius: 50%;
    background: var(--color-accent);
  }
  @keyframes here {
    0%,
    77% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
  .empty {
    margin: var(--sp-24);
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  /* A preview that could not be made, and why: on the window's ground, to be read. */
  .failed {
    display: flex;
    flex-direction: column;
    gap: var(--sp-12);
    max-width: 480px;
    margin: var(--sp-24);
    padding: var(--sp-16);
    border-radius: var(--r-lg);
    background: var(--color-window);
  }
  .failed .empty {
    margin: 0;
  }
  .problem {
    color: var(--color-danger);
  }
</style>
