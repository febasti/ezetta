<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { editor } from '../editor/editorSession.svelte'
  import { project } from '../sidebar/project.svelte'
  import { fits } from './fits.svelte'
  import type { FoundPlace, FoundWork } from './fits.svelte'

  /**
   * A place in a work that fits the paragraph: its page and the sentences that are nearest. In an
   * open work what stands around them is there too, words can be chosen, and it can be put to use.
   */
  interface Props {
    work: FoundWork
    place: FoundPlace
    open: boolean
  }
  let { work, place, open }: Props = $props()

  /** How much of the passage stands around its nearest sentences, in words. */
  const AROUND = 24
  const words = $derived(place.text.slice(place.from, place.to))
  const before = $derived.by((): string => {
    const all = place.text.slice(0, place.from).trimEnd()
    const cut = all.split(' ').slice(-AROUND).join(' ')
    return cut === '' ? '' : `${cut.length < all.length ? '… ' : ''}${cut} `
  })
  const behind = $derived.by((): string => {
    const all = place.text.slice(place.to).trimStart()
    const cut = all.split(' ').slice(0, AROUND).join(' ')
    return cut === '' ? '' : ` ${cut}${cut.length < all.length ? ' …' : ''}`
  })
  const page = $derived(
    place.page === null
      ? i18n.t('finds.pdfPage', { count: place.count })
      : i18n.t('finds.page', { page: place.page }),
  )
  const canWrite = $derived(work.key !== null && editor.path !== null && project.mode === 'editor')

  let body = $state<HTMLElement>()
  /** The words the writer chose in the passage. */
  let chosen = $state('')
  /** Choosing words takes the focus from the text: where the writer was is held. */
  let back: (() => Promise<boolean>) | null = null
  function choose(): void {
    const selection = document.getSelection()
    const inside =
      body && selection && !selection.isCollapsed && body.contains(selection.anchorNode)
    chosen =
      inside && body!.contains(selection.focusNode)
        ? selection
            .toString()
            .replace(/\s+/g, ' ')
            .replace(/^… | …$/g, '')
            .trim()
        : ''
  }
  async function insert(): Promise<void> {
    const taken = chosen || words
    if (back) await back()
    back = null
    fits.insert(work, place, taken)
    document.getSelection()?.removeAllRanges()
  }
</script>

<svelte:document onselectionchange={open ? choose : undefined} />

<li class="place">
  {#if open}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <p
      class="whole selectable"
      onmousedown={(event) => {
        event.stopPropagation()
        if (!chosen) back = editor.holdSpot()
      }}
    >
      <span class="page" class:unsure={place.page === null} class:mine={place.marked === 'here'}
        >{page}</span
      >
      <span bind:this={body}>{before}<span class="near">{words}</span>{behind}</span>
    </p>
  {:else}
    <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a passage of a book, which opens its work -->
    <button type="button" class="passage" onclick={() => (fits.open = work.item)}>
      <span class="page" class:unsure={place.page === null} class:mine={place.marked === 'here'}
        >{page}</span
      >
      {words}
    </button>
  {/if}
  {#if open && (place.same || place.marked || fits.isNoted(work, place))}
    <p class="knows">
      {#if place.same}<span><Icon name="quote" size={12} />{i18n.t('fits.same')}</span>{/if}
      {#if place.marked}
        <span
          ><Icon name="highlighter" size={12} />{i18n.t(
            place.marked === 'here' ? 'fits.marked' : 'fits.beside',
          )}</span
        >
      {/if}
      {#if fits.isNoted(work, place)}
        <span><Icon name="comment" size={12} />{i18n.t('fits.noted')}</span>
      {/if}
    </p>
  {/if}
  {#if open}
    <div class="actions">
      {#if canWrite}
        <Link onclick={() => void insert()}
          >{i18n.t(
            chosen
              ? 'fits.selection'
              : fits.isLong(words)
                ? 'finds.insert.block'
                : 'finds.insert.quote',
          )}</Link
        >
      {/if}
      {#if !fits.isNoted(work, place)}
        <Link onclick={() => void fits.note(work, place)}>{i18n.t('fits.note')}</Link>
      {/if}
      <Link onclick={() => void fits.read(place)}>{i18n.t('fits.read')}</Link>
    </div>
  {/if}
</li>

<style>
  .place + :global(.place) {
    margin-top: var(--sp-12);
    padding-top: var(--sp-8);
    border-top: 1px solid var(--color-separator);
  }
  .passage {
    display: -webkit-box;
    width: 100%;
    padding: 0;
    overflow: hidden;
    border: 0;
    border-radius: var(--r-sm);
    background: none;
    color: var(--color-label);
    font: var(--type-body);
    text-align: left;
    overflow-wrap: anywhere;
    cursor: default;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
  }
  .passage:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .whole {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-body);
    overflow-wrap: anywhere;
    cursor: text;
  }
  .near {
    color: var(--color-label);
  }
  .page {
    display: inline-block;
    margin-right: var(--sp-4);
    padding: 1px var(--sp-4);
    border-radius: var(--r-sm);
    background: var(--color-control);
    color: var(--color-label);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
    user-select: none;
  }
  .page.mine {
    background: var(--color-mark);
  }
  /* Not the number that is printed there: it stands on no ground of its own. */
  .page.unsure:not(.mine) {
    background: none;
    box-shadow: inset 0 0 0 1px var(--color-field-border);
    color: var(--color-label-secondary);
  }
  .knows {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--sp-12);
    margin: var(--sp-4) 0 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .knows span {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 2px var(--sp-16);
    margin-top: var(--sp-8);
  }
</style>
