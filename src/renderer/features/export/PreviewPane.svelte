<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { bandLength } from '@core/export/measures'
  import type { Band } from '@core/export/measures'
  import { spotAt } from '@core/export/spots'
  import type { Spot } from '@core/export/spots'
  import { ON_HAIKU } from '@shared/system'
  import { i18n } from '../../i18n/i18n.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { setPreviewSidebar, setPreviewSpreads, setPreviewZoom, ui } from '../../lib/ui.svelte'
  import type { PreviewZoom } from '../../lib/ui.svelte'
  import { project } from '../sidebar/project.svelte'
  import Diagnostics from './Diagnostics.svelte'
  import PageOverlay from './PageOverlay.svelte'
  import { exporting } from './export.svelte'
  import { inspector } from './inspector.svelte'
  import { pageSrc, preview } from './preview.svelte'
  import {
    MAX_ZOOM,
    MIN_ZOOM,
    PX_PER_PT,
    ZOOM_STEPS,
    clampZoom,
    headingAt,
    openWith,
    pageAt,
    scaleOf,
    spreadsOf,
    stepZoom,
  } from './previewZoom'

  /**
   * The pages of the export dialog's preview on their desk, with a bar above them: a sidebar beside
   * them that shows the pages small or the headings of the contents (a click goes there), and the
   * zoom (the buttons, the menu, Cmd with + − 0, and a pinch or Cmd with the wheel at the pointer).
   * A document whose pages face each other can be shown as the open book. The pages are SVG, so they are sharp at every size; each has its size before it is loaded, so
   * the column keeps its length and a zoom keeps the place in view.
   *
   * Beside the design of a template the pages are where an element is chosen: what the pointer is
   * on is named beside the paper and a click opens its values, and the distances of what is chosen
   * are measured at their place and can be dragged (`PageOverlay.svelte`).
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
  const ready = $derived(preview.status === 'ready' && preview.sizes.length > 0)
  /** What stopped the pages from being made; a warning alone stops nothing. */
  const failures = $derived(preview.diagnostics.filter((d) => d.severity === 'error').slice(0, 12))
  /** The pages of this document face each other, so they can be shown two by two. */
  const facing = $derived(
    !exporting.isTypst && exporting.resolved['page']?.['facing'] === 'facing' && preview.pages > 1,
  )
  const spreads = $derived(facing && ui.previewSpreads[exporting.half])
  const rows = $derived(spreadsOf(spreads ? preview.sizes.length : 0))
  /** The pages are there to choose from: the design of a template whose elements are known. */
  const designing = $derived(exporting.half === 'design' && preview.spots !== null)
  /**
   * The room kept at both sides of the paper for the lengths and the names beside it, where there
   * is enough: a page that is fitted to the desk leaves it free.
   */
  const BESIDE = 148
  const beside = $derived(designing && room.width >= 760 ? BESIDE : 0)
  const fitted = $derived({ width: room.width - 2 * beside, height: room.height })
  const scale = $derived(
    scaleOf(
      ui.previewZoom,
      spreads
        ? preview.sizes.map((p) => ({ width: 2 * p.width, height: p.height }))
        : preview.sizes,
      fitted,
    ),
  )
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
      { value: 'width', label: i18n.t(spreads ? 'preview.fitSpread' : 'preview.fitWidth') },
      ...factors.map((f) => ({ value: String(f), label: percent(f) })),
    ]
  })
  const zoomValue = $derived(String(ui.previewZoom))
  /** A page is wider than the desk: the pages scroll across, and can be dragged about by hand. */
  const wide = $derived(
    ready && drawn.some((d) => (spreads ? 2 * d.width : d.width) > room.width + 1),
  )
  /** Where the pages are, in words: the two that lie open, or the one in view. */
  const position = $derived.by(() => {
    const open = spreads ? openWith(current, preview.pages) : [current]
    return open.length === 2
      ? i18n.t('preview.positions', {
          left: open[0]! + 1,
          right: open[1]! + 1,
          count: preview.pages,
        })
      : i18n.t('preview.position', { page: current + 1, count: preview.pages })
  })

  /** The hand moved the pages, or a distance on them: the click at its end chooses nothing. */
  let moved = false
  /** A press on the pages of a zoomed preview drags them about, as the hand of a viewer does. */
  let pan = $state<{ id: number; x: number; y: number; left: number; top: number } | null>(null)
  function onPanStart(event: PointerEvent): void {
    moved = false
    if (grabbed || !desk || !wide || event.button !== 0 || event.pointerType === 'touch') return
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
    moved = true
    desk.scrollLeft = pan.left - (event.clientX - pan.x)
    desk.scrollTop = pan.top - (event.clientY - pan.y)
  }
  function onPanEnd(event: PointerEvent): void {
    if (!desk || !pan || event.pointerId !== pan.id) return
    if (desk.hasPointerCapture(event.pointerId)) desk.releasePointerCapture(event.pointerId)
    pan = null
  }

  // ---- Choosing and measuring on the pages

  /** What stands under the pointer, as a point on its page. */
  function under(event: MouseEvent): Spot | null {
    const paper = event.target instanceof Element ? event.target.closest('[data-paper]') : null
    if (!(paper instanceof HTMLElement) || !preview.spots) return null
    const at = paper.getBoundingClientRect()
    const px = PX_PER_PT * scale
    const x = (event.clientX - at.left) / px
    const y = (event.clientY - at.top) / px
    return spotAt(preview.spots, Number(paper.dataset['paper']), x, y)
  }
  const onMeasure = (event: Event): boolean =>
    event.target instanceof Element && event.target.closest('[data-measure]') !== null
  function onPoint(event: PointerEvent): void {
    if (!designing || pan || grabbed) return
    if (onMeasure(event)) return
    const spot = under(event)
    if (inspector.hot) inspector.point(null)
    const same =
      spot !== null &&
      inspector.spot?.order === spot.order &&
      inspector.spot.page === spot.page &&
      inspector.spot.key === spot.key
    const next = same ? null : spot
    if (inspector.hover !== next) inspector.hover = next
  }
  function onPointerAway(): void {
    if (grabbed) return
    inspector.hover = null
    inspector.point(null)
  }
  function onChoose(event: MouseEvent): void {
    if (!designing || onMeasure(event)) return
    if (moved) {
      moved = false
      return
    }
    const spot = under(event)
    if (spot) inspector.choose(spot.key, spot)
  }

  /** A distance in hand: where it was taken, how long it was, and which way makes it longer. */
  let grabbed = $state.raw<{
    element: string
    prop: string
    axis: 'x' | 'y'
    sign: number
    from: number
    x: number
    y: number
  } | null>(null)
  function onGrab(event: PointerEvent, element: string, prop: string, band: Band): void {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    inspector.point({ element, prop, key: element })
    inspector.dragging = true
    moved = true
    grabbed = {
      ...{ element, prop, axis: band.axis, sign: band.sign },
      ...{ from: bandLength(band), x: event.clientX, y: event.clientY },
    }
  }
  function onDrag(event: PointerEvent): void {
    if (!grabbed) return
    const by = grabbed.axis === 'y' ? event.clientY - grabbed.y : event.clientX - grabbed.x
    const points = (by / (PX_PER_PT * scale)) * grabbed.sign
    const value = inspector.draggedTo(grabbed.element, grabbed.prop, grabbed.from, points)
    if (value) exporting.drag(grabbed.element, grabbed.prop, value)
  }
  function onDrop(): void {
    if (!grabbed) return
    grabbed = null
    inspector.dragging = false
    exporting.drop()
  }

  /** Where the chosen thing stands on the desk, to keep it there while the pages change around it. */
  function standsAt(): number | null {
    const spot = inspector.spot
    const p = spot ? pageElements()[spot.page - 1] : undefined
    return spot && p && desk ? p.offsetTop + spot.y0 * PX_PER_PT * scale - desk.scrollTop : null
  }
  let stood: number | null = null
  let ofPages: unknown = null
  $effect.pre(() => {
    if (preview.spots === ofPages) return
    ofPages = preview.spots
    untrack(() => {
      if (!designing) return
      // A distance in hand moves what it is about: the page stays, and the thing follows the hand.
      const before = grabbed ? null : stood
      void tick().then(() => {
        const now = standsAt()
        // Moved by a change above it, but not to another part of the document.
        if (before !== null && now !== null && desk && Math.abs(now - before) < 900)
          if (Math.abs(now - before) > 1) desk.scrollTop += now - before
        inspector.arrived()
      })
    })
  })
  $effect(() => {
    void [inspector.spot, scale]
    untrack(() => (stood = standsAt()))
  })

  /** The room on the desk: its inner size less the space around the pages. */
  function measure(): void {
    if (!desk) return
    const sheets = desk.firstElementChild
    const css = sheets ? getComputedStyle(sheets) : null
    const of = (side: string | undefined): number => parseFloat(side ?? '') || 0
    room = {
      width: Math.max(0, desk.clientWidth - of(css?.paddingLeft) - of(css?.paddingRight)),
      height: Math.max(0, desk.clientHeight - of(css?.paddingTop) - of(css?.paddingBottom)),
    }
  }
  $effect(() => {
    if (!desk) return
    const observer = new ResizeObserver(() => {
      // Pages that fit the desk change their size with it: what was looked at stays in view.
      const at = { ...preview.view }
      const was = scale
      measure()
      void tick().then(() => {
        if (ready && was !== scale && at.page + at.y > 1 && Number.isFinite(at.y))
          goTo(at.page - 1, at.y)
      })
    })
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
    desk ? Array.from(desk.querySelectorAll<HTMLElement>('.paper')) : []

  /** Which page the view's top is on, for the bar, the sidebar and the outline. */
  function track(): void {
    stood = standsAt()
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
    // Of two pages that lie open the left one is in view, whichever the view's top is on.
    const lies = i > 0 && pages[i - 1]!.offsetTop === pages[i]!.offsetTop
    current = lies && !end ? i - 1 : i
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
    // Two pages that lie open start at the same height: the left one, if the place is on it.
    const left = pages[i - 1]
    const page =
      left && left.offsetTop === pages[i]!.offsetTop && at.x < pages[i]!.offsetLeft ? i - 1 : i
    const p = pages[page]!
    return {
      page,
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

  /**
   * Brings a thing into view: the pages move only when it is not well in view already, to bring it
   * into the upper part.
   */
  function show(spot: Spot): void {
    const p = pageElements()[spot.page - 1]
    if (!desk || !p) return
    const px = PX_PER_PT * scale
    const top = p.offsetTop + spot.y0 * px
    const down = top - desk.scrollTop
    const end = down + Math.min((spot.y1 - spot.y0) * px, desk.clientHeight * 0.4)
    if (spot.element === 'page') {
      if (Math.abs(down) > p.offsetHeight * 0.5)
        desk.scrollTop = Math.max(0, p.offsetTop - padding())
    } else if (down < 60 || end > desk.clientHeight - 40)
      desk.scrollTop = Math.max(0, top - desk.clientHeight * 0.3)
    // On a page wider than the desk, the thing's start is brought into view.
    const along = p.offsetLeft + spot.x0 * px - desk.scrollLeft
    if (wide && (along < 24 || along > desk.clientWidth - 24))
      desk.scrollLeft = Math.max(0, p.offsetLeft + spot.x0 * px - desk.clientWidth / 2)
    // Its page is the one in view, though the view's top may still be on the page before.
    jumped = { top: desk.scrollTop, page: spot.page - 1, y: spot.y0 * px + 1 }
    track()
  }
  // A wish of the template editor's: `serial` tells one from the next, and nothing else is watched.
  let shown = 0
  $effect(() => {
    const target = preview.target
    if (!target || target.serial === shown || !ready) return
    shown = target.serial
    untrack(() => show(target.spot))
  })
  // Back from choosing a template, laid out otherwise, or beside the other half of the dialog: the
  // pages are where they were, or at the element that was chosen with it.
  let laid = ''
  $effect(() => {
    if (!ready) return
    const now = `${exporting.half} ${spreads}`
    if (laid === now) return
    const at = { ...preview.view }
    const before = shown
    const first = laid === ''
    laid = now
    if (first && at.page === 1 && at.y === 0) return
    void tick().then(() => {
      measure()
      void tick().then(() => {
        if (shown !== before && preview.target) show(preview.target.spot)
        else goTo(at.page - 1, Math.max(0, at.y))
      })
    })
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

<svelte:window
  onkeydown={onKeydown}
  onpointermove={onDrag}
  onpointerup={onDrop}
  onpointercancel={onDrop}
/>

<!-- A page as a picture; null is the empty side of an open book, as wide as the page beside it. -->
{#snippet sheet(page: number | null, other: number)}
  {@const size = drawn[page ?? other]!}
  {#if page === null}
    <span class="nothing" style:width="{size.width}px"></span>
  {:else}
    <div
      class="paper"
      data-paper={page + 1}
      style:width="{size.width}px"
      style:height="{size.height}px"
    >
      <img
        class="page"
        src={pageSrc(page + 1)}
        alt={i18n.t('preview.pageLabel', { page: page + 1 })}
        loading="lazy"
        decoding="async"
        draggable="false"
      />
      {#if designing}
        <!-- Two pages that lie open have the room beside them at their outer edges. -->
        {@const free = (room.width - (spreads ? 2 : 1) * size.width) / 2}
        <PageOverlay
          page={page + 1}
          scale={PX_PER_PT * scale}
          before={spreads && page % 2 === 0 ? 0 : free}
          after={spreads && page % 2 === 1 ? 0 : free}
          ongrab={onGrab}
        />
      {/if}
    </div>
  {/if}
{/snippet}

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
        {position}
      </span>
    {/if}
    {#if exporting.half === 'design' && !exporting.isTypst}
      <!-- The writer's own pages, or the sample that has one of everything. -->
      <span class="which"
        ><Segmented
          size="sm"
          label={i18n.t('templates.pages.label')}
          value={preview.sample === null ? 'text' : 'sample'}
          options={[
            { value: 'text', label: i18n.t('templates.pages.text') },
            { value: 'sample', label: i18n.t('templates.pages.sample') },
          ]}
          onchange={(value) => inspector.showSample(value === 'sample')}
        /></span
      >
      {#if exporting.detail && !exporting.detail.builtin}
        <IconButton
          icon="undo"
          size="sm"
          label={i18n.t('templates.undo')}
          disabled={!exporting.canUndo}
          onclick={() => void exporting.undoValues()}
        />
        <IconButton
          icon="redo"
          size="sm"
          label={i18n.t('templates.redo')}
          disabled={!exporting.canRedo}
          onclick={() => void exporting.redoValues()}
        />
      {/if}
    {/if}
    {#if facing}
      <span class="two"
        ><IconButton
          icon="spreads"
          size="sm"
          label={i18n.t('preview.spreads')}
          pressed={spreads}
          onclick={() => setPreviewSpreads(exporting.half, !spreads)}
        /></span
      >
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
            views
            label={i18n.t('preview.sidebar')}
            value={ui.previewSidebarTab}
            options={[
              {
                value: 'pages',
                label: i18n.t('preview.thumbnails'),
                icon: ON_HAIKU ? undefined : 'pages',
              },
              {
                value: 'outline',
                label: i18n.t('preview.outline'),
                icon: ON_HAIKU ? undefined : 'list-tree',
              },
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
    <!-- Everything a click on the pages chooses is in the list of elements too, for the keys. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
    <div
      class="desk"
      class:wide
      class:panning={pan !== null}
      class:designing
      class:grabbed-y={grabbed?.axis === 'y'}
      class:grabbed-x={grabbed?.axis === 'x'}
      use:scrollbar={{ horizontal: true }}
      bind:this={desk}
      onscroll={onScroll}
      onpointerdown={onPanStart}
      onpointermove={(event) => {
        onPanMove(event)
        onPoint(event)
      }}
      onpointerup={onPanEnd}
      onpointercancel={onPanEnd}
      onpointerleave={onPointerAway}
      onclick={onChoose}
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
          {#if spreads}
            {#each rows as [left, right], i (i)}
              <div class="spread">
                {@render sheet(left, (right ?? left)!)}
                {#if left !== null && right !== null}
                  <span class="fold" aria-hidden="true"><span class="shade"></span></span>
                {/if}
                {@render sheet(right, (left ?? right)!)}
              </div>
            {/each}
          {:else}
            {#each drawn as _, i (i)}{@render sheet(i, i)}{/each}
          {/if}
        </div>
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
    min-width: 0;
    min-height: 0;
    background: var(--color-panel);
    container-type: inline-size;
  }
  /* Beside a template's values in the smallest window there is room for the zoom alone. */
  @container (max-width: 560px) {
    .where:has(~ .which) {
      display: none;
    }
  }
  @container (max-width: 300px) {
    .two,
    .where {
      display: none;
    }
  }
  /* The bar over the pages ends before the dialog's close button. */
  .bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-8);
    box-sizing: border-box;
    height: 52px;
    min-width: 0;
    padding: 0 calc(var(--sp-32) + var(--sp-16)) 0 var(--sp-12);
  }
  .which {
    flex: none;
  }
  .where {
    flex: 0 1 auto;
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
    padding-left: var(--sp-8);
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
  /* The pages lie on the panel's ground, as on a desk. A clear border at the bottom as deep as the
     dialog's rounded corner keeps the ends of the scrollbars out of it. */
  .desk {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: auto;
    border-bottom: var(--r-lg) solid transparent;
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
    padding: var(--sp-4) var(--sp-24) var(--sp-16);
  }
  /* Pages that take a while to be made again say so; ones made in a moment just change. */
  .sheets.dim {
    opacity: 0.6;
    transition: opacity 200ms 900ms;
  }
  .paper {
    position: relative;
    flex: none;
    background: var(--color-paper);
    box-shadow: var(--shadow-paper);
  }
  .page {
    display: block;
    width: 100%;
    height: 100%;
  }
  .desk.designing .paper {
    cursor: default;
  }
  .desk.grabbed-y,
  .desk.grabbed-y :global(*) {
    cursor: ns-resize;
  }
  .desk.grabbed-x,
  .desk.grabbed-x :global(*) {
    cursor: ew-resize;
  }
  /* An open book: its two pages touch, and the fold lies in a light shade between them. */
  .spread {
    display: flex;
    flex: none;
  }
  .fold {
    z-index: 1;
    width: 0;
    pointer-events: none;
  }
  .shade {
    display: block;
    width: var(--sp-32);
    height: 100%;
    margin-left: calc(-1 * var(--sp-16));
    background: linear-gradient(
      to right,
      transparent,
      color-mix(in srgb, var(--color-ink) 9%, transparent) 50%,
      transparent
    );
  }
  .nothing {
    flex: none;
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
