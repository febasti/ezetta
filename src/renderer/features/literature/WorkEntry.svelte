<script lang="ts">
  import { tick } from 'svelte'
  import type { BibEntry } from '@core/bib/bibtex'
  import type { Use } from '@core/bib/literature'
  import { asIndex, citedPlaces } from '@core/bib/places'
  import { marksForExcerpt } from '@core/excerpts/make'
  import { referenceParts, referenceText } from '@core/bib/reference'
  import type { LibraryMark, MarkedWork } from '@core/zotero/library'
  import { i18n } from '../../i18n/i18n.svelte'
  import { call } from '../../lib/api'
  import { formatNumber } from '../../lib/format'
  import { notify } from '../../lib/ui.svelte'
  import type { LiteratureView, Scope } from '../../lib/ui.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { editor } from '../editor/editorSession.svelte'
  import { project } from '../sidebar/project.svelte'
  import { finds } from '../zotero/finds.svelte'
  import MarkRow from '../zotero/MarkRow.svelte'
  import WorkEdge from '../zotero/WorkEdge.svelte'
  import WorkMarks from '../zotero/WorkMarks.svelte'
  import EntryFrame from './EntryFrame.svelte'
  import { goTo, textsOf } from './uses'

  /**
   * A work as a row of the Literatur tab, the same in both halves: who and when, with the number of
   * its citations at the end where it is cited, and the rest of the reference under it (three lines
   * in Zitiert, one in the Bibliothek). A work marked in Zotero shows the edge of its book. Opened
   * it is the white one, and lists where it is cited, a line for each sheet with the pages named
   * there as in the index of a book, then what is marked in it, then what can be done with it.
   */
  interface Props {
    entry: BibEntry
    /** What Zotero has marked in it. */
    work?: MarkedWork | null
    /** Where it is cited, in what is looked at. */
    uses?: readonly Use[]
    /** How the number of citations is counted: in the chosen scope, or in the project. */
    scope: Scope
    open: boolean
    /** The open sheet cites it, where that says something. */
    here?: boolean
    /** Several sheets are looked at: their names stand before the pages. */
    sheets?: boolean
    /** The half it stands in. */
    half: LiteratureView
    /** Its place: the same work stands in several collections, and in the search. */
    at: string
    /** The marks an opened work lists. */
    listed?: (mark: LibraryMark) => boolean
    /** The marks that have a flag on the edge; all where it is not said. */
    flagged?: ((mark: LibraryMark) => boolean) | undefined
    /** Marks the search found in it, listed under it while it is closed. */
    found?: readonly { mark: LibraryMark; bold: { from: number; to: number }[] }[]
    /** Rows that are drawn only when they come near the visible part of the list. */
    lazy?: boolean
    ontoggle: () => void
  }
  let {
    entry,
    work = null,
    uses = [],
    scope,
    open,
    here = false,
    sheets = true,
    half,
    at,
    listed = () => true,
    flagged,
    found = [],
    lazy = false,
    ontoggle,
  }: Props = $props()

  const language = $derived(project.snapshot?.language ?? 'de')
  const parts = $derived(referenceParts(entry, language))
  const marked = $derived(work && work.marks.length > 0 ? work : null)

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

  const excerpt = $derived(project.excerptOf(entry.key))
  /** What an excerpt is made of: marks with words, which Zotero has. */
  const canExcerpt = $derived(marked !== null && marksForExcerpt(marked).length > 0)
  let making = $state(false)
  async function openExcerpt(): Promise<void> {
    making = true
    await project.openExcerpt(entry.key)
    making = false
  }

  let body = $state<HTMLElement>()
  /** A flag, or a mark the search found, opens the work at its mark. */
  async function lead(key: string): Promise<void> {
    if (!open) ontoggle()
    finds.unfolded[half] = true
    if (finds.chosen !== key || finds.chosenAt !== at) finds.choose(key, at)
    await tick()
    body
      ?.querySelector(`[data-marks] [data-mark="${CSS.escape(key)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }
  // A mark the search found is pressed: its work opens at it.
  $effect(() => {
    if (open || found.length === 0 || finds.chosenAt !== at) return
    const key = finds.chosen
    if (key && found.some(({ mark }) => mark.key === key)) void lead(key)
  })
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

<EntryFrame
  name={parts.name}
  year={parts.year}
  rest={parts.rest}
  short={half === 'library'}
  {open}
  {lazy}
  count={uses.length > 0 ? formatNumber(uses.length, i18n.locale) : ''}
  countTitle={i18n.t(`literature.citedIn.${scope}`, { count: uses.length })}
  label={uses.length > 0
    ? i18n.t('literature.showPlaces', {
        name: `${parts.name} ${parts.year}`.trim(),
        count: uses.length,
      })
    : undefined}
  dot={here ? i18n.t('literature.here') : undefined}
  {ontoggle}
>
  <div class="inside" role="presentation" bind:this={body} onmousedown={finds.keepWriting}>
    {#if marked}
      <div class="edge">
        <WorkEdge
          work={marked}
          {at}
          {...flagged ? { only: flagged } : {}}
          onmark={(key) => void lead(key)}
        />
      </div>
    {/if}
    {#if !open && found.length > 0}
      <ul class="found" aria-label={i18n.t('finds.marks')}>
        {#each found as { mark, bold } (mark.key)}<MarkRow {mark} {at} {bold} />{/each}
      </ul>
    {/if}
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
      {#if marked}
        <WorkMarks work={marked} {at} {half} {listed} />
      {/if}
      <!-- The press keeps the focus where it is: the citation goes where the writer is writing. -->
      <div class="actions" role="presentation" onmousedown={(event) => event.preventDefault()}>
        {#if editor.path && project.mode === 'editor'}
          <Link onclick={() => editor.cite(entry.key)}>{i18n.t('literature.citeHere')}</Link>
        {/if}
        {#if making}
          <span role="status">{i18n.t('excerpt.making')}</span>
        {:else if excerpt || canExcerpt}
          <Link onclick={() => void openExcerpt()}
            >{i18n.t(excerpt ? 'excerpt.open' : 'excerpt.make')}</Link
          >
        {/if}
        <Link onclick={() => void copy()}>{i18n.t('literature.copy')}</Link>
        {#if work && finds.on}
          <Link onclick={() => void finds.show(null, work)}>{i18n.t('finds.show')}</Link>
        {/if}
      </div>
    {/if}
  </div>
</EntryFrame>

<style>
  .edge {
    margin-top: var(--sp-8);
  }
  .found {
    margin: var(--sp-4) calc(-1 * var(--sp-8)) 0;
    padding: 0;
    list-style: none;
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
