<script lang="ts">
  import { absentOf } from '@core/excerpts/absent'
  import type { Absent } from '@core/excerpts/absent'
  import { marksOf } from '@core/excerpts/read'
  import type { ExcerptContext } from '@core/excerpts/read'
  import { colorOf, endsOf, flagsOf, nextOf } from '@core/zotero/edge'
  import type { Flag } from '@core/zotero/edge'
  import { byHand, chooseMark, leaveOut, putBack } from '../../editor/excerptTools'
  import { assetUrl } from '../../editor/figureState'
  import { i18n } from '../../i18n/i18n.svelte'
  import { setExcerptContext, ui } from '../../lib/ui.svelte'
  import Icon from '../../ui/Icon.svelte'
  import BookEdge, { placesFor } from '../../ui/kit/BookEdge.svelte'
  import type { EdgeFlag } from '../../ui/kit/BookEdge.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import MarkPicture from '../zotero/MarkPicture.svelte'
  import { excerptDesk } from './excerptDesk.svelte'
  import { sorting } from './sorting.svelte'

  /**
   * What stands under the title of an excerpt: the edge of the book, with a flag on it for each mark
   * that is in the excerpt and an empty one under it for each that is not; how much is shown of a
   * passage; what was taken out or left out, to be brought back; and what was marked in Zotero since.
   */

  const { excerpt, work, chosen, taken } = $derived(excerptDesk)
  const absent = $derived(excerpt ? absentOf(excerpt, work) : { gone: [], news: [] })

  /* ---- the edge ---- */

  /** A work with its supplement has two files; one with a whole folder of them shows the first. */
  const FILES = 3
  const NONE: ReadonlySet<string> = new Set()
  let width = $state(0)
  const files = $derived(
    (work?.files ?? []).slice(0, FILES).flatMap((file) => {
      // A note on a page marks nothing.
      const marks = work!.marks.filter(
        (mark) => mark.file === file.key && (mark.text !== '' || mark.picture),
      )
      if (marks.length === 0) return []
      const flags = (isIn: boolean): Flag[] =>
        flagsOf(
          marks.filter((mark) => taken.has(mark.key) === isIn),
          { pages: file.pages, places: placesFor(width), used: NONE },
        )
      return [
        { ...file, ends: endsOf(marks, file.pages), inIt: flags(true), missing: flags(false) },
      ]
    }),
  )
  const chosenKeys = $derived(chosen ? marksOf(chosen) : [])
  function shown(flag: Flag, isIn: boolean): EdgeFlag {
    const keys = flag.marks.map((mark) => mark.key)
    const page = work?.marks.find((mark) => mark.key === keys[0])?.page
    const where =
      page && page.state !== 'unknown' ? i18n.t('finds.page', { page: page.page }) : null
    return {
      place: flag.place,
      color: colorOf(flag),
      sunk: false,
      chosen: isIn
        ? keys.some((key) => chosenKeys.includes(key))
        : Array.isArray(open) && keys.some((key) => open!.includes(key)),
      picture: flag.marks.every((mark) => mark.picture),
      title: [where, isIn ? null : i18n.t('excerpt.absentList')].filter(Boolean).join(': '),
    }
  }

  /* ---- what is not in it ---- */

  /** What the list shows: all that was taken out or left out, or the marks of an empty flag. */
  let open = $state.raw<'all' | readonly string[] | null>(null)
  const rows = $derived.by((): readonly Absent[] => {
    if (open === null) return []
    if (open === 'all') return absent.gone
    const keys = open
    return [...absent.gone, ...absent.news].filter((one) => one.keys.some((k) => keys.includes(k)))
  })
  $effect(() => {
    if (open !== null && rows.length === 0) open = null
  })
  /** The number lights up once when something was added to it. */
  let told = $state(false)
  let before: number | null = null
  $effect(() => {
    if (!excerpt) return
    const count = excerpt.out.length + excerpt.without.length
    if (before !== null && count > before) told = true
    before = count
  })

  let busy = $state(false)
  async function bring(keys: readonly string[]): Promise<void> {
    const { view } = excerptDesk
    if (!view || busy) return
    busy = true
    await excerptDesk.take(view, keys).finally(() => (busy = false))
    if (view.dom.isConnected) view.focus()
  }
  function bringOne({ passage, keys }: Absent): void {
    const { view } = excerptDesk
    if (!view) return
    if (!passage) return void bring(keys)
    putBack(view, [passage])
    view.focus()
  }

  const newKeys = $derived(absent.news.flatMap((one) => one.keys))
  const newPages = $derived.by(() => {
    const all = [...new Set(absent.news.flatMap((one) => one.page ?? []))]
    if (all.length === 0) return ''
    return `, ${i18n.t('finds.page', { page: all.slice(0, 4).join(', ') + (all.length > 4 ? ', …' : '') })}`
  })

  const contexts: ExcerptContext[] = ['marks', 'sentence', 'paragraph']

  /* ---- in the editor ---- */

  let root = $state<HTMLElement>()
  $effect(() => {
    if (!root) return
    const watch = new ResizeObserver(() => excerptDesk.view?.requestMeasure())
    watch.observe(root)
    return () => watch.disconnect()
  })
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="overview"
  bind:this={root}
  onmousedown={(event) => {
    // A press leaves the focus in the text.
    if ((event.target as Element).closest('button')) event.preventDefault()
  }}
  onkeydown={(event) => {
    if (event.key !== 'Escape' || open === null) return
    event.preventDefault()
    open = null
    excerptDesk.view?.focus()
  }}
>
  {#each files as file (file.key)}
    <BookEdge
      hang
      ends={file.ends}
      flags={file.inIt.map((flag) => shown(flag, true))}
      absent={file.missing.map((flag) => shown(flag, false))}
      onwidth={(value) => (width = value)}
      onpress={(place) => {
        const flag = file.inIt.find((one) => one.place === place)
        const { view } = excerptDesk
        if (!flag || !view) return
        const now = flag.marks.find((mark) => chosenKeys.includes(mark.key))
        chooseMark(view, nextOf(flag, now?.key ?? null))
      }}
      onabsent={(place) => {
        const keys = file.missing.find((one) => one.place === place)?.marks.map((mark) => mark.key)
        if (!keys) return
        const isShown = Array.isArray(open) && keys.some((key) => open!.includes(key))
        open = isShown ? null : keys
      }}
    />
  {/each}

  <div class="row">
    {#if excerpt && excerpt.passages.length > 0}
      <Segmented
        size="sm"
        label={i18n.t('excerpt.context')}
        value={ui.excerptContext}
        options={contexts.map((value) => ({ value, label: i18n.t(`excerpt.context.${value}`) }))}
        onchange={setExcerptContext}
      />
    {/if}
    {#if absent.gone.length > 0}
      <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a number that opens what it counts -->
      <button
        type="button"
        class="count"
        class:told
        aria-expanded={open === 'all'}
        onanimationend={() => (told = false)}
        onclick={() => (open = open === 'all' ? null : 'all')}
      >
        {i18n.t('excerpt.absent', { count: absent.gone.length })}
        <Icon name="chevron-down" size={14} />
      </button>
    {/if}
    {#if sorting.unsorted.length > 0}
      <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a number that leads to what it counts -->
      <button
        type="button"
        class="count"
        title={i18n.t('passages.unsortedHint')}
        onclick={() => sorting.chooseNext()}
      >
        {i18n.t('passages.unsorted', { count: sorting.unsorted.length })}
      </button>
    {/if}
    <span class="by-hand" title={i18n.t('excerpt.byHandTitle')}>
      <Button size="sm" icon="plus" onclick={() => excerptDesk.view && byHand(excerptDesk.view)}>
        {i18n.t('excerpt.byHand')}
      </Button>
    </span>
  </div>

  {#if rows.length > 0}
    <ul class="absent" aria-label={i18n.t('excerpt.absentList')}>
      {#each rows as one (one.passage?.from ?? one.keys[0])}
        <li>
          <span class="page">{one.page ?? i18n.t('excerpt.noNumber')}</span>
          <div class="what" style:--flag={one.color}>
            {#if one.picture && 'path' in one.picture}
              <img src={assetUrl(one.picture.path)} alt={i18n.t('finds.picture')} />
            {:else if one.picture?.mark.picture}
              {@const { mark } = one.picture}
              <MarkPicture
                mark={{ ...mark, picture: mark.picture! }}
                whole={false}
                label={i18n.t('finds.picture')}
              />
            {/if}
            {#if one.text}<p><span class="words">{one.text}</span></p>{/if}
            {#if one.passage?.corrected}<small>{i18n.t('excerpt.withCorrection')}</small>{/if}
          </div>
          <Button size="sm" disabled={busy} onclick={() => bringOne(one)}>
            {i18n.t(one.passage ? 'excerpt.bringBack' : 'excerpt.take')}
          </Button>
        </li>
      {/each}
    </ul>
  {/if}

  {#if newKeys.length > 0}
    <div class="news" role="status">
      <span>{i18n.t('excerpt.news', { count: newKeys.length })}{newPages}</span>
      <Button size="sm" disabled={busy} onclick={() => void bring(newKeys)}>
        {i18n.t('excerpt.take')}
      </Button>
      <Button
        size="sm"
        variant="plain"
        onclick={() => excerptDesk.view && leaveOut(excerptDesk.view, newKeys)}
      >
        {i18n.t('excerpt.leaveOut')}
      </Button>
    </div>
  {/if}
</div>

<style>
  .overview {
    /* The margin of an excerpt in which the pages stand (`GUTTER` in editor/excerptWidget.ts). */
    --gutter: calc(var(--sp-32) * 2 + var(--sp-12));
    font: var(--type-body);
    /* Not as the text of the editor, which keeps every space. */
    white-space: normal;
    overflow-wrap: normal;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-8);
    padding-top: var(--sp-4);
  }
  .by-hand {
    margin-left: auto;
  }
  .count {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    height: var(--control-sm);
    padding: 0 var(--sp-4) 0 var(--sp-8);
    border: 0;
    border-radius: var(--r-md);
    background: none;
    color: var(--color-label-secondary);
    font: inherit;
    font-variant-numeric: tabular-nums;
    cursor: default;
  }
  .count:hover,
  .count[aria-expanded='true'] {
    background: var(--color-control);
    color: var(--color-label);
  }
  .count:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .count :global(svg) {
    transition: rotate var(--duration);
  }
  .count[aria-expanded='true'] :global(svg) {
    rotate: 180deg;
  }
  /* Something was taken out: it is here now. */
  .count.told {
    animation: told 1.8s ease-out;
  }
  @keyframes told {
    0%,
    45% {
      background: var(--color-selection);
      color: var(--color-label);
    }
  }

  /* What is not in the excerpt stands as it would there: its page in the margin, its words with
     their colour, which is only a line under them. */
  .absent {
    margin: var(--sp-12) 0 0 calc(-1 * var(--gutter));
    padding: 0;
    border-block: 1px solid var(--color-separator);
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: calc(var(--gutter) - var(--sp-24)) 1fr auto;
    gap: 0 var(--sp-24);
    align-items: start;
    padding: var(--sp-8) 0;
  }
  li + li {
    border-top: 1px solid var(--color-separator);
  }
  .page {
    color: var(--color-label-secondary);
    font-variant-numeric: tabular-nums;
    line-height: var(--control-sm);
    text-align: right;
  }
  .what {
    --ink: color-mix(in srgb, var(--flag) 58%, var(--color-label));
    min-width: 0;
  }
  p {
    display: -webkit-box;
    margin: 0;
    overflow: hidden;
    font: calc(var(--text-writing) * 0.86) / 1.5 var(--font-writing);
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  .words {
    text-decoration: underline solid var(--ink);
    text-decoration-thickness: 1.5px;
    text-decoration-skip-ink: none;
    text-underline-offset: 0.2em;
  }
  img {
    display: block;
    max-width: 100%;
    max-height: 112px;
    border-radius: var(--r-sm);
    box-shadow: 0 0 0 1px var(--color-separator);
    filter: var(--image-filter);
  }
  small {
    display: block;
    padding-top: var(--sp-4);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }

  .news {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-8);
    padding-top: var(--sp-12);
    color: var(--color-label-secondary);
  }
  .news > span {
    margin-right: auto;
  }
  @media (prefers-reduced-motion: reduce) {
    .count.told {
      animation-timing-function: step-end;
    }
  }
</style>
