<script lang="ts">
  import type { LibraryMark } from '@core/zotero/library'
  import { i18n } from '../../i18n/i18n.svelte'
  import { pictures } from './pictures.svelte'
  import { zotero } from './zotero.svelte'

  /** A picture among the marks: cut out of its PDF when the row comes into sight. */
  interface Props {
    mark: LibraryMark & { picture: NonNullable<LibraryMark['picture']> }
    /** All of it, and not only its upper part. */
    whole: boolean
    label: string
  }
  let { mark, whole, label }: Props = $props()

  const { id, width, height } = $derived(mark.picture)
  const url = $derived(id === null ? undefined : pictures.urlOf(id))
  let frame = $state<HTMLElement>()
  let near = $state(false)
  $effect(() => {
    if (!frame) return
    // Measured against the list that scrolls: against the window, its margin would end where the
    // list does, and a picture just below it would be made only once it is in sight.
    let root: HTMLElement | null = frame.parentElement
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) root = root.parentElement
    const watch = new IntersectionObserver(
      (entries) => (near = entries.some((entry) => entry.isIntersecting)),
      { root, rootMargin: '200px' },
    )
    watch.observe(frame)
    return () => watch.disconnect()
  })
  $effect(() => {
    if (near && id !== null && url === undefined) void pictures.ask(mark.key, id)
  })
  /** Its file was looked for, and cannot be read. */
  const missing = $derived(url === null || (id === null && zotero.status?.pages === null))
</script>

<!-- A small piece of a page is not blown up to the width of the row. -->
<span
  class="frame"
  class:whole
  bind:this={frame}
  style:width="min(100%, {Math.round(width * 1.5)}px)"
  style:aspect-ratio={missing ? 'auto' : `${width} / ${height}`}
>
  {#if url}
    <img src={url} alt={label} draggable="false" />
  {:else if missing}
    <span class="missing"
      >{i18n.t(
        zotero.status?.state === 'connected' ? 'finds.pictureMissing' : 'finds.pictureClosed',
      )}</span
    >
  {/if}
</span>

<style>
  .frame {
    display: block;
    max-height: 112px;
    margin-top: var(--sp-4);
    overflow: hidden;
    border-radius: var(--r-sm);
    background: var(--color-control);
    box-shadow: 0 0 0 1px var(--color-separator);
  }
  .frame.whole {
    max-height: none;
  }
  img {
    display: block;
    width: 100%;
    filter: var(--image-filter);
  }
  .missing {
    display: block;
    padding: var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
</style>
