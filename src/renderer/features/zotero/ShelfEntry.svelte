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
  import { finds } from './finds.svelte'
  import MarkRow from './MarkRow.svelte'
  import WorkEdge from './WorkEdge.svelte'

  /** A book on the shelf: who, when and what in two lines, its edge, and opened its marks. */
  interface Props {
    work: MarkedWork
    entry: BibEntry
    onmark: (key: string) => void
  }
  let { work, entry, onmark }: Props = $props()

  const parts = $derived(referenceParts(entry, project.snapshot?.language ?? 'de'))
  const open = $derived(finds.shelf === work.key)
  const listed = $derived(ui.findsFilter === 'all' ? work.marks : finds.openOf(work))
  /** What was just put in stays to be seen until the writer goes on to another. */
  const rows = $derived(
    open
      ? work.marks.filter(
          (mark) => listed.includes(mark) || (finds.chosen === mark.key && !finds.chosenNear),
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
  count={formatNumber(listed.length, i18n.locale)}
  countTitle={ui.findsFilter === 'all'
    ? i18n.t('finds.count', { count: listed.length })
    : i18n.t('finds.open', { count: listed.length })}
  ontoggle={() => {
    finds.shelf = open ? null : work.key
    if (!finds.chosenNear) finds.choose(null)
  }}
>
  <div class="edge"><WorkEdge {work} {onmark} /></div>
  {#if open}
    <ul
      aria-label={i18n.t('finds.marks')}
      use:roving={{ items: '[data-row]', direction: 'vertical', chosen: ['[aria-expanded=true]'] }}
    >
      {#each rows as mark (mark.key)}<MarkRow {mark} />{/each}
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
