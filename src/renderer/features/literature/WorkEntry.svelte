<script lang="ts">
  import type { BibEntry } from '@core/bib/bibtex'
  import type { Use } from '@core/bib/literature'
  import { asIndex, citedPlaces } from '@core/bib/places'
  import { referenceParts, referenceText } from '@core/bib/reference'
  import { i18n } from '../../i18n/i18n.svelte'
  import { call } from '../../lib/api'
  import { formatNumber } from '../../lib/format'
  import { notify } from '../../lib/ui.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { editor } from '../editor/editorSession.svelte'
  import { project } from '../sidebar/project.svelte'
  import { goTo, textsOf } from './uses'

  /**
   * A work as an entry of the list, with the anatomy of a sheet's in the left sidebar: who and when
   * with the number of its citations at the end, and the rest of the reference under it. Opened it
   * is the white one, and lists where it is cited: a line for each sheet with the pages named there,
   * as in the index of a book, each the way to its place.
   */
  interface Props {
    entry: BibEntry
    uses?: Use[]
    open: boolean
    /** The open sheet cites it, where that says something. */
    here?: boolean
    /** Several sheets are looked at: their names stand before the pages. */
    sheets?: boolean
    ontoggle: () => void
  }
  let { entry, uses = [], open, here = false, sheets = true, ontoggle }: Props = $props()

  const language = $derived(project.snapshot?.language ?? 'de')
  const parts = $derived(referenceParts(entry, language))

  interface Line {
    path: string
    /** The places that name a page, in the order of the text. */
    places: { use: Use; text: string }[]
    /** Those that name none: one word for all of them, which leads from one to the next. */
    bare: Use[]
  }
  let lines = $state.raw<Line[]>([])
  /** The place gone to last, marked until the entry is closed. */
  let last = $state<string | null>(null)
  /**
   * What a place is known by: its number among those of its sheet. Its position is no name for it, since a
   * sheet's positions are the editor's once it is open and the file's before (they differ in a
   * file with Windows line endings).
   */
  const idOf = (use: Use): string =>
    `${use.path}#${uses.filter((other) => other.path === use.path && other.at < use.at).length}`

  // Read when the entry is opened, and again when the places change (the open sheet's as it is typed in).
  $effect(() => {
    if (!open) {
      last = null
      return
    }
    const asked = uses
    const whole = entry.shortForm !== undefined
    let stale = false
    void textsOf(asked).then((texts) => {
      if (stale) return
      lines = [...new Set(asked.map((use) => use.path))].map((path) => {
        const own = asked.filter((use) => use.path === path)
        const text = texts.get(path) ?? ''
        const read = citedPlaces(
          text,
          own.map((use) => use.at),
          whole,
        )
        const paged = own.flatMap((use, i) => (read[i] ? [{ use, text: read[i] }] : []))
        const index = asIndex(paged.map((place) => place.text))
        return {
          path,
          places: paged.map((place, i) => ({ use: place.use, text: index[i]! })),
          bare: own.filter((_, i) => !read[i]),
        }
      })
    })
    return () => {
      stale = true
    }
  })

  function follow(use: Use): void {
    last = idOf(use)
    goTo(use)
  }

  /** Goes to the next of the places without a page: the one after the last gone to, or the first. */
  function followNext(bare: readonly Use[]): void {
    const at = bare.findIndex((use) => idOf(use) === last)
    follow(bare[(at + 1) % bare.length]!)
  }

  async function copy(): Promise<void> {
    const done = await call(window.api.app.copyText({ text: referenceText(entry, language) }))
    if (done) notify('info', i18n.t('literature.copied'))
  }
</script>

{#snippet page(text: string, uses: Use[], onclick: () => void, none = false)}
  <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a page in the index of a work, in a line of text -->
  <button
    type="button"
    class="page"
    class:none
    class:last={uses.some((use) => idOf(use) === last)}
    title={i18n.t('literature.goTo')}
    {onclick}>{text}</button
  >
{/snippet}

<li class="work" class:open>
  {#if here}<span class="dot here" title={i18n.t('literature.here')}></span>{/if}
  <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the first line of an entry, which opens it -->
  <button
    type="button"
    class="head"
    data-row
    aria-expanded={open}
    aria-label={uses.length > 0
      ? i18n.t('literature.showPlaces', {
          name: `${parts.name} ${parts.year}`.trim(),
          count: uses.length,
        })
      : undefined}
    title={parts.name}
    onclick={ontoggle}
  >
    <span class="who">
      <strong>{parts.name}</strong>
      {#if parts.year}<span class="year">{parts.year}</span>{/if}
    </span>
    {#if uses.length > 0}
      <span class="count" title={i18n.t('literature.cited', { count: uses.length })}
        >{formatNumber(uses.length, i18n.locale)}</span
      >
    {/if}
  </button>
  <p class="reference selectable">
    {#each parts.rest as piece, i (i)}{#if piece.italic}<em>{piece.text}</em
        >{:else}{piece.text}{/if}{/each}
  </p>
  {#if open}
    {#if uses.length > 0}
      <ul class="places">
        {#each lines as line (line.path)}
          <li>
            {#if sheets}<span class="sheet" title={project.sheetLabel(line.path)}
                >{project.sheetLabel(line.path)}</span
              >{/if}
            <span class="pages" class:alone={!sheets}
              >{#each line.places as place, i (idOf(place.use))}{i > 0 ? ', ' : ''}{@render page(
                  place.text,
                  [place.use],
                  () => follow(place.use),
                )}{/each}{#if line.bare.length > 0}{line.places.length > 0
                  ? ', '
                  : ''}{@render page(
                  i18n.t('literature.noPage', { count: line.bare.length }),
                  line.bare,
                  () => followNext(line.bare),
                  true,
                )}{/if}</span
            >
          </li>
        {/each}
      </ul>
    {/if}
    <!-- The press keeps the focus where it is: the citation goes where the writer is writing. -->
    <div class="actions" role="presentation" onmousedown={(event) => event.preventDefault()}>
      {#if editor.path && project.mode === 'editor'}
        <Link onclick={() => editor.cite(entry.key)}>{i18n.t('literature.citeHere')}</Link>
      {/if}
      <Link onclick={() => void copy()}>{i18n.t('literature.copy')}</Link>
    </div>
  {/if}
</li>

<style>
  .work {
    position: relative;
    margin-bottom: var(--sp-4);
    padding: var(--sp-8);
    border-radius: var(--r-md);
  }
  /* The hairline to the next entry, in the middle of the gap, as between two sheets. */
  .work::after {
    content: '';
    position: absolute;
    right: var(--sp-8);
    bottom: -2px;
    left: var(--sp-8);
    height: 1px;
    background: var(--color-separator);
    pointer-events: none;
  }
  .work:last-child::after,
  .work.open::after,
  .work:has(+ :global(.open))::after {
    background: none;
  }
  .work.open {
    background: var(--color-open-sheet);
    box-shadow:
      0 0 0 1px var(--color-separator),
      var(--shadow-raised);
  }
  /* A work the open sheet cites: a dot in the pane's margin, so it moves nothing. */
  .dot {
    position: absolute;
    top: 14px;
    left: -2px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--color-accent);
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: var(--sp-8);
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: var(--r-sm);
    background: none;
    color: var(--color-label);
    font: var(--type-body);
    text-align: left;
    cursor: default;
  }
  .head:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .who {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .open .who {
    white-space: normal;
  }
  strong {
    font: var(--type-emphasis);
  }
  .year {
    margin-left: 2px;
    color: var(--color-label-secondary);
    font-variant-numeric: tabular-nums;
  }
  .count {
    flex: none;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
  }
  /* The rest of the reference: three lines hold nearly every one, and all of it is there
     once the entry is open. */
  .reference {
    display: -webkit-box;
    margin: 0;
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-body);
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  .open .reference {
    display: block;
  }
  .places {
    margin: var(--sp-8) 0 0;
    padding: 0;
    list-style: none;
  }
  .places li {
    display: flex;
    gap: var(--sp-12);
    padding: 2px 0;
  }
  .sheet {
    flex: 1 1 0;
    min-width: 40%;
    overflow: hidden;
    color: var(--color-label-secondary);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pages {
    flex: 0 1 auto;
    color: var(--color-label-secondary);
    text-align: right;
  }
  .pages.alone {
    flex: 1;
    text-align: left;
  }
  .page {
    padding: 0;
    border: 0;
    border-radius: 2px;
    background: none;
    color: var(--color-accent);
    font: inherit;
    cursor: pointer;
  }
  .page.none {
    color: var(--color-label-secondary);
  }
  .page:hover,
  .page.last {
    background: var(--color-selection);
    box-shadow: 0 0 0 2px var(--color-selection);
  }
  .page:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--sp-16);
    margin-top: var(--sp-8);
  }
</style>
