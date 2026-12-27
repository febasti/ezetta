<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { editor } from '../editor/editorSession.svelte'
  import EntryFrame from '../literature/EntryFrame.svelte'
  import { literature } from '../literature/literature.svelte'
  import { goTo } from '../literature/uses'
  import { settings } from '../settings/settings.svelte'
  import { project } from '../sidebar/project.svelte'
  import { finds } from '../zotero/finds.svelte'
  import FitPlace from './FitPlace.svelte'
  import { fits } from './fits.svelte'
  import type { FoundWork } from './fits.svelte'
  import { passages } from './passages.svelte'

  /**
   * The works of the library that fit what the writer chose, or their paragraph, in place of the literature for as long as the
   * writer looks at them. What is known of each is said, and never that it was read.
   */
  let pane = $state<HTMLElement>()
  onMount(() => {
    // Asked for with the keys: the button that had the focus is gone.
    if (document.activeElement === document.body) pane?.focus()
    return fits.show()
  })
  // Another sheet is in the editor: what the list is for may be in it.
  $effect(() => {
    void editor.view
    void editor.path
    void project.opened
    untrack(() => fits.locate())
  })

  const works = $derived(fits.works)
  const uses = (work: FoundWork) =>
    work.key === null ? [] : (literature.places.get(work.key) ?? [])
  const uncited = $derived(works.filter((work) => uses(work).length === 0).length)
  const writing = $derived(editor.path !== null && project.mode === 'editor')
  const status = $derived(passages.status)
  const reading = $derived(status !== null && status.files.done < status.files.of)
  /** The work whose further places are shown. */
  let further = $state<string | null>(null)

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    if (fits.open !== null) fits.open = null
    else {
      fits.close()
      editor.view?.focus()
    }
  }
</script>

<div
  class="fits"
  bind:this={pane}
  role="tabpanel"
  tabindex="-1"
  aria-label={i18n.t('fits.title')}
  {onkeydown}
  onmousedown={finds.keepWriting}
>
  <header>
    <div class="top">
      <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the pane's title, which leads back -->
      <button type="button" class="back" title={i18n.t('fits.back')} onclick={() => fits.close()}>
        <Icon name="chevron-left" size={14} />{i18n.t('fits.title')}
      </button>
      {#if writing}
        <IconButton
          icon="bulb"
          size="sm"
          label={i18n.t(fits.choosing ? 'fits.again.selection' : 'fits.again')}
          onclick={() => void fits.ask()}
        />
      {/if}
    </div>
    {#if fits.asked}
      <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- what the list is for, which leads to its place -->
      <button
        type="button"
        class="about"
        aria-label="{i18n.t(fits.asked.chosen ? 'fits.about.selection' : 'fits.about')}: {fits.asked
          .text}"
        onclick={() => void fits.goBack()}>{fits.asked.text}</button
      >
    {/if}
    {#if works.length > 0 || fits.changed}
      <p class="count">
        {#if works.length > 0}
          <span
            >{i18n.t('fits.count', { count: works.length })}{#if uncited > 0},
              {i18n.t('fits.uncited', { count: uncited })}{/if}</span
          >
        {/if}
        {#if fits.changed}
          <Link onclick={() => void fits.askAnew()}>{i18n.t('fits.anew')}</Link>
        {/if}
      </p>
    {/if}
  </header>

  <div class="body" use:scrollbar>
    {#if fits.state === 'searching'}
      <EmptyState icon="bulb" busy title={i18n.t('fits.searching')} />
    {:else if fits.state === 'failed'}
      <EmptyState icon="warning" title={i18n.t('fits.failed')}>
        {#snippet action()}
          <Button size="sm" onclick={() => void fits.search()}>{i18n.t('fits.retry')}</Button>
        {/snippet}
      </EmptyState>
    {:else if fits.found?.searched === 0}
      <EmptyState icon="books" title={i18n.t('fits.empty')} text={i18n.t('fits.emptyHint')}>
        {#snippet action()}
          <Button size="sm" onclick={() => settings.show('bibliography')}
            >{i18n.t('fits.settings')}</Button
          >
        {/snippet}
      </EmptyState>
    {:else}
      <ul class="works" aria-label={i18n.t('fits.works')}>
        {#each works as work (work.item)}
          {@const { name, year } = fits.nameOf(work)}
          {@const open = fits.open === work.item}
          {@const use = uses(work)[0]}
          <EntryFrame
            {name}
            {year}
            rest={[{ text: work.title }]}
            short
            {open}
            ontoggle={() => (fits.open = open ? null : work.item)}
          >
            <ul class="places">
              {#each open && further === work.item ? work.places : work.places.slice(0, 1) as place, i (i)}
                <FitPlace {work} {place} {open} />
              {/each}
            </ul>
            <p class="knows" class:apart={open}>
              {#if !open && work.places[0]?.same}
                <span class="marked"><Icon name="quote" size={12} />{i18n.t('fits.same')}</span>
              {/if}
              {#if !open && work.places[0]?.marked}
                <span class="marked"
                  ><Icon name="highlighter" size={12} />{i18n.t(
                    work.places[0].marked === 'here' ? 'fits.marked' : 'fits.beside',
                  )}</span
                >
              {/if}
              {#if use}
                <span class="cited"
                  ><Icon name="check" size={12} />{i18n.t('fits.citedIn')}
                  <Link onclick={() => goTo(use)}
                    >{use.path === editor.path
                      ? i18n.t('finds.thisSheet')
                      : project.sheetLabel(use.path)}</Link
                  ></span
                >
              {:else}
                <span>{i18n.t(work.key === null ? 'fits.unknown' : 'fits.notCited')}</span>
              {/if}
              {#if open && work.marks > 0}
                <span>{i18n.t('fits.marks', { count: work.marks })}</span>
              {/if}
            </p>
            {#if open}
              <p class="more">
                {#if work.places.length > 1}
                  <Link
                    expanded={further === work.item}
                    onclick={() => (further = further === work.item ? null : work.item)}
                    >{further === work.item
                      ? i18n.t('fits.less')
                      : i18n.t('fits.more', { count: work.places.length - 1 })}</Link
                  >
                {/if}
                <Link onclick={() => fits.dismiss(work)}>{i18n.t('fits.dismiss')}</Link>
              </p>
            {/if}
          </EntryFrame>
        {/each}
      </ul>
      {#if works.length === 0 && fits.hidden.length === 0}
        <EmptyState icon="books" title={i18n.t('fits.none')} />
      {/if}
      <div class="foot">
        {#if fits.hidden.length > 0}
          <p>
            {i18n.t('fits.hidden', { count: fits.hidden.length })}
            <Link onclick={() => fits.bringBack()}>{i18n.t('fits.bringBack')}</Link>
          </p>
        {/if}
        <p>
          {i18n.t('fits.searched', { count: fits.found?.searched ?? 0 })}
          {#if reading}{i18n.t('fits.reading')}
          {:else if status && status.scans.length > 0}
            {i18n.t('fits.scans', { count: status.scans.length })}
          {/if}
        </p>
      </div>
    {/if}
  </div>
</div>

<style>
  .fits {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    outline: none;
  }
  header {
    display: flex;
    flex: none;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-8);
    padding: var(--sp-12) var(--inset-pane) var(--sp-8);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
  }
  .back {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    height: var(--control-sm);
    margin-left: -4px;
    padding: 0 var(--sp-8) 0 2px;
    border: 0;
    border-radius: var(--r-md);
    background: none;
    color: var(--color-label);
    font: var(--type-emphasis);
    cursor: default;
  }
  .back:hover {
    background: var(--color-control);
  }
  .about {
    display: -webkit-box;
    width: 100%;
    padding: 0;
    overflow: hidden;
    border: 0;
    border-radius: var(--r-sm);
    background: none;
    color: var(--color-label-secondary);
    font: var(--type-body);
    text-align: left;
    cursor: default;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .about:hover {
    color: var(--color-label);
  }
  :is(.back, .about):focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .count,
  .foot p {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .count {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--sp-12);
  }
  .body {
    flex: 1;
    min-height: 0;
    padding: var(--sp-4) var(--sp-8) var(--sp-16);
    overflow-y: auto;
  }
  .works,
  .places {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .places {
    margin-top: var(--sp-4);
  }
  .knows,
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--sp-12);
    margin: var(--sp-4) 0 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .more,
  .knows.apart {
    margin-top: var(--sp-8);
  }
  .cited,
  .marked {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
  }
  .cited :global(svg) {
    flex: none;
    color: var(--color-accent);
  }
  .foot {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding: var(--sp-12) var(--sp-8) 0;
  }
</style>
