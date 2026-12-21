<script lang="ts">
  import type { MarkedWork } from '@core/zotero/library'
  import type { BibEntry } from '@core/bib/bibtex'
  import { referenceParts } from '@core/bib/reference'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import { roving } from '../../lib/roving'
  import { ui } from '../../lib/ui.svelte'
  import EntryFrame from '../literature/EntryFrame.svelte'
  import { project } from '../sidebar/project.svelte'
  import { finds, FINDS_COUNTS } from './finds.svelte'
  import MarkRow from './MarkRow.svelte'
  import WorkEdge from './WorkEdge.svelte'

  /** A book on the shelf: who, when and what in two lines, its edge, and opened its marks. */
  interface Props {
    work: MarkedWork
    entry: BibEntry
    /** Its place: the way to it through the collections. */
    id: string
    /** How deep it stands in the tree of collections. */
    depth?: number
    onmark: (key: string) => void
  }
  let { work, entry, id, depth = 0, onmark }: Props = $props()

  const parts = $derived(referenceParts(entry, project.snapshot?.language ?? 'de'))
  const open = $derived(finds.shelf === id)
  const listed = $derived(work.marks.filter(finds.isListed))
  /** What was just put in stays to be seen until the writer goes on to another. */
  const rows = $derived(
    open
      ? work.marks.filter(
          (mark) => listed.includes(mark) || (finds.chosen === mark.key && finds.chosenAt === id),
        )
      : [],
  )
</script>

<EntryFrame
  name={parts.name}
  year={parts.year}
  rest={parts.rest}
  short
  {open}
  {depth}
  count={formatNumber(listed.length, i18n.locale)}
  countTitle={i18n.t(FINDS_COUNTS[ui.findsFilter], { count: listed.length })}
  ontoggle={() => {
    finds.shelf = open ? null : id
    if (finds.chosenAt === id) finds.choose(null)
  }}
>
  <div class="edge"><WorkEdge {work} at={id} {onmark} /></div>
  {#if open}
    <ul
      data-place={id}
      aria-label={i18n.t('finds.marks')}
      use:roving={{ items: '[data-row]', direction: 'vertical', chosen: ['[aria-expanded=true]'] }}
    >
      {#each rows as mark (mark.key)}<MarkRow {mark} at={id} />{/each}
    </ul>
  {/if}
</EntryFrame>

<style>
  .edge {
    margin-top: var(--sp-4);
  }
  ul {
    margin: var(--sp-8) calc(-1 * var(--sp-8)) 0;
    padding: 0;
    list-style: none;
  }
</style>
