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
  import { finds } from '../zotero/finds.svelte'
  import WorkMarks from '../zotero/WorkMarks.svelte'
  import EntryFrame from './EntryFrame.svelte'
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
  /** What is marked in it in the writer's Zotero, when that is shown. */
  const marked = $derived(finds.workOf(entry.key))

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

<EntryFrame
  name={parts.name}
  year={parts.year}
  rest={parts.rest}
  {open}
  count={uses.length > 0 ? formatNumber(uses.length, i18n.locale) : ''}
  countTitle={i18n.t('literature.cited', { count: uses.length })}
  label={uses.length > 0
    ? i18n.t('literature.showPlaces', {
        name: `${parts.name} ${parts.year}`.trim(),
        count: uses.length,
      })
    : undefined}
  dot={here ? i18n.t('literature.here') : undefined}
  {ontoggle}
>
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
      <WorkMarks work={marked} />
    {/if}
    <!-- The press keeps the focus where it is: the citation goes where the writer is writing. -->
    <div class="actions" role="presentation" onmousedown={(event) => event.preventDefault()}>
      {#if editor.path && project.mode === 'editor'}
        <Link onclick={() => editor.cite(entry.key)}>{i18n.t('literature.citeHere')}</Link>
      {/if}
      <Link onclick={() => void copy()}>{i18n.t('literature.copy')}</Link>
    </div>
  {/if}
</EntryFrame>

<style>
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
