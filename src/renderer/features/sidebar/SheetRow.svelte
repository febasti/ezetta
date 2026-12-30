<script lang="ts">
  import type { MissingNodeDto, SheetNodeDto } from '@shared/project'
  import { editor } from '../editor/editorSession.svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import { clearDrag, drag, dropTarget } from '../../lib/dnd.svelte'
  import { formatNumber } from '../../lib/format'
  import { openContextMenu } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import { isExcerpt, isMaterial, slotOf } from '@core/project/paths'
  import Icon from '../../ui/Icon.svelte'
  import StatusDot from '../../ui/kit/StatusDot.svelte'
  import { exporting } from '../export/export.svelte'
  import { pandoc } from '../pandoc/pandoc.svelte'
  import { project } from './project.svelte'

  interface Props {
    node: SheetNodeDto | MissingNodeDto
  }
  let { node }: Props = $props()

  const selected = $derived(project.selection.includes(node.path))
  /** The slot of the Titelei this sheet fills, or null for a sheet of the document. Such a sheet stays where it is: it is not dragged, and has no say in the export. */
  const slot = $derived(slotOf(node.path))
  /** An excerpt is a sheet of its own kind: it has no status, stays where it is, and is chosen alone. */
  const excerpt = $derived(isExcerpt(node.path))
  /** A sheet that is excluded from the export itself is a scrapsheet in its place: no status. */
  const scratch = $derived(node.kind === 'sheet' && !node.export && !excerpt)
  /** Of an excerpt the number of its passages is said, not that of its words. */
  const passages = $derived(
    excerpt ? (project.excerpts.find((one) => one.path === node.path)?.passageCount ?? 0) : null,
  )
  const isOpen = $derived(node.kind === 'sheet' && editor.path === node.path)
  /**
   * The ring of a chosen card. The sheet in the editor stands on the selection's ground already, so
   * it has none while it is the only one chosen: the ring is for several, or for another one.
   */
  const ringed = $derived(selected && !(isOpen && project.selection.length === 1))
  const marked = $derived(dropTarget.path === node.path ? dropTarget.position : null)
  /** Being dragged: drawn paler while the drag lasts. */
  const dragged = $derived(drag.dimmed && drag.paths.includes(node.path))
  /** The first lines of the sheet, as the row draws them: a heading is one bold line, a paragraph
   * gets what is left of three lines (two without a heading, and for a scrapsheet). */
  const shown = $derived.by(() => {
    if (node.kind !== 'sheet') return []
    const heading = (node.preview[0]?.[0] ?? 0) > 0
    const entries = node.preview.slice(0, heading ? 2 : 1)
    let budget = heading ? 3 : 2
    return entries.map(([level, text], index) => {
      if (level > 0) {
        budget -= 1
        return { level, text, clamp: 1 }
      }
      const later = entries.slice(index + 1).some(([next]) => next > 0)
      return { level, text, clamp: Math.max(1, budget - (later ? 1 : 0)) }
    })
  })
  /** What a context-menu action applies to: the whole selection if this row is part of it. */
  const targets = $derived(selected ? project.selection : [node.path])

  function menuItems(): MenuItem[] {
    if (node.kind === 'missing') {
      return [
        ...project.relinkCandidates(node.path).map((candidate) => ({
          label: i18n.t('menu.relink', { name: candidate.name }),
          onselect: () => void project.relink(node.path, candidate.path),
        })),
        { label: i18n.t('menu.remove'), onselect: () => void project.removeMissing(node.path) },
      ]
    }
    if (excerpt)
      return [
        {
          label: i18n.t('split.openBeside'),
          onselect: () => void project.openBeside(node.path),
        },
        {
          label: i18n.t('menu.showInFolder'),
          onselect: () => void project.showInFolder(node.path),
        },
        { separator: true },
        {
          label: i18n.t('menu.delete'),
          danger: true,
          onselect: () => void project.remove([node.path]),
        },
      ]
    const nodes = targets.map((p) => project.node(p))
    const onlySheets = nodes.every((n) => n?.kind === 'sheet')
    const allExcluded = nodes.every((n) => n !== null && n.kind !== 'missing' && !n.export)
    const anyScratch = nodes.some((n) => n?.kind === 'sheet' && !n.export)
    // What of the chosen rows can be exported on its own: the writing sheets of the document.
    const printable = nodes.flatMap((n) => (n?.kind === 'sheet' && n.inExport ? [n.path] : []))
    return [
      ...(onlySheets && !anyScratch
        ? (['draft', 'revised', 'final'] as const).map((status) => ({
            label: i18n.t('menu.setStatus', { status: i18n.t(`status.${status}`) }),
            checked: nodes.every((n) => n?.kind === 'sheet' && n.status === status),
            onselect: () => void project.setStatus(targets, status),
          }))
        : []),
      ...(onlySheets && targets.length === 1
        ? [
            { label: i18n.t('menu.setGoal'), onselect: () => void project.setGoal(node.path) },
            {
              label: i18n.t('split.openBeside'),
              onselect: () => void project.openBeside(node.path),
            },
            {
              label: i18n.t('menu.showInFolder'),
              onselect: () => void project.showInFolder(node.path),
            },
          ]
        : []),
      { separator: true },
      ...(printable.length > 0
        ? [
            {
              label: i18n.t(targets.length === 1 ? 'menu.exportSheet' : 'menu.exportSelection'),
              submenu: [
                {
                  label: i18n.t('menu.export.pdf'),
                  onselect: () => void exporting.showSelection(printable),
                },
                {
                  label: i18n.t('menu.export.pandoc'),
                  onselect: () => void pandoc.show(printable),
                },
              ],
            },
          ]
        : []),
      ...(targets.some(isMaterial) || targets.some((p) => slotOf(p) !== null)
        ? []
        : [
            {
              label: onlySheets
                ? i18n.t(allExcluded ? 'menu.markWritingSheet' : 'menu.markScrapsheet')
                : i18n.t(allExcluded ? 'menu.includeExport' : 'menu.excludeExport'),
              onselect: () => void project.setExport(targets, allExcluded),
            },
          ]),
      // A sheet has no name to change: the list shows its first lines. A missing file
      // is shown by the name it had.
      { separator: true },
      { label: i18n.t('menu.delete'), danger: true, onselect: () => void project.remove(targets) },
    ]
  }

  function activate(event: MouseEvent | KeyboardEvent): void {
    if (node.kind === 'missing') return project.select(node.path)
    // Option-click (Alt-click elsewhere) reads the sheet beside the one being written.
    if (event.altKey && node.kind === 'sheet') return void project.openBeside(node.path)
    // Excerpts are read one at a time, never several as one text.
    void project.clickRow(node.path, {
      extend: event.shiftKey && !excerpt,
      toggle: (event.metaKey || event.ctrlKey) && !excerpt,
    })
  }

  const draggedPaths = (): string[] => (selected ? [...project.selection] : [node.path])
</script>

<div
  class="row"
  class:ringed
  class:open={isOpen}
  class:dragged
  class:missing={node.kind === 'missing'}
  class:scratch
  class:before={marked === 'before'}
  class:after={marked === 'after'}
  class:inside={marked === 'inside'}
  role="option"
  aria-selected={selected}
  aria-current={isOpen ? 'true' : undefined}
  tabindex="0"
  data-row
  data-path={node.path}
  draggable={node.kind !== 'missing' && slot === null && !excerpt}
  onclick={activate}
  oncontextmenu={(e) => {
    if (!selected) project.select(node.path)
    openContextMenu(e, menuItems())
  }}
  onkeydown={(e) => {
    if (e.key === 'Enter') activate(e)
    else if ((e.key === 'Delete' || e.key === 'Backspace') && node.kind !== 'missing')
      void project.remove(targets)
  }}
  ondragstart={(e) => {
    drag.paths = draggedPaths()
    e.dataTransfer?.setData(
      'text/plain',
      node.kind === 'sheet' ? project.sheetLabel(node.path) : node.name,
    )
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
    // Paler only once the browser has taken the picture that follows the pointer.
    setTimeout(() => (drag.dimmed = drag.paths.length > 0), 0)
  }}
  ondragend={clearDrag}
>
  <!-- What the sheet is, in one place at the end of its first line: how long, and its status as a
       circle that fills. Both have their words for the tooltip and for screen readers. -->
  <div class="meta">
    {#if node.kind !== 'missing' && !node.inExport && !scratch && !excerpt && !isMaterial(node.path)}
      <span class="sign" title={i18n.t('sidebar.notInExport')}
        ><Icon name="eye-off" size={13} /></span
      >
      <span class="sr-only">{i18n.t('sidebar.notInExport')}</span>
    {/if}
    {#if passages !== null}
      <span class="count" aria-hidden="true">{formatNumber(passages, i18n.locale)}</span>
      <span class="sr-only">{i18n.t('excerpt.passages', { count: passages })}</span>
    {:else if node.kind === 'sheet'}
      <span class="count">{formatNumber(node.words, i18n.locale)}</span>
      {#if scratch}
        <span class="sign" title={i18n.t('sidebar.scrapsheet')}><Icon name="note" size={13} /></span
        >
        <span class="sr-only">{i18n.t('sidebar.scrapsheet')}</span>
      {:else}
        <span class="sign" title={i18n.t(`status.${node.status}`)}
          ><StatusDot status={node.status} /></span
        >
        <span class="sr-only">{i18n.t(`status.${node.status}`)}</span>
      {/if}
    {:else}
      <span class="warn"><Icon name="warning" size={13} />{i18n.t('sidebar.missing')}</span>
    {/if}
  </div>
  {#if node.kind === 'missing'}
    <span class="sheet-heading missing-name">{node.name}</span>
    <span class="sheet-text">{i18n.t('sidebar.missingHint')}</span>
  {:else}
    {#if slot !== null}<span class="role">{i18n.t(`titelei.slot.${slot}`)}</span>{/if}
    {#each shown as entry, index (index)}
      {#if entry.level > 0}
        <span class="sheet-heading">{entry.text}</span>
      {:else}
        <span class="sheet-text" style:--clamp={entry.clamp}>{entry.text}</span>
      {/if}
    {:else}
      <span class="sheet-text empty">{i18n.t('sidebar.emptySheet')}</span>
    {/each}
  {/if}
</div>

<style>
  /* A sheet is an entry of the list, on the sidebar's ground: its first line with its length and
     status at the end, the text after it below, and a hairline to the next. The one in the editor is
     the only white one, as the page beside it; a chosen one has a neutral ring, unless the one in the
     editor is the only one chosen. */
  .row {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: var(--sp-8);
    margin-bottom: var(--sp-4);
    padding: var(--sp-8);
    border-radius: var(--r-md);
    color: var(--color-label);
    cursor: default;
    user-select: none;
  }
  /* The first line shares its row with the length and the status; what follows has the whole width. */
  .row > :not(.meta) {
    grid-column: 1 / -1;
  }
  .row > .meta + * {
    grid-row: 1;
    grid-column: 1;
  }
  .meta {
    grid-row: 1;
    grid-column: 2;
  }
  /* The hairline to the next entry, in the middle of the gap; none beside the open sheet or a chosen
     one, whose own edge is the line, and none under the last. */
  .row::after {
    content: '';
    position: absolute;
    right: var(--sp-8);
    bottom: -2px;
    left: var(--sp-8);
    height: 1px;
    background: var(--color-separator);
    pointer-events: none;
  }
  .row:last-child::after,
  .row.open::after,
  .row.ringed::after,
  .row:has(+ :global(.open))::after,
  .row:has(+ :global(.ringed))::after {
    background: none;
  }
  .row.open {
    background: var(--color-open-sheet);
    box-shadow:
      0 0 0 1px var(--color-separator),
      var(--shadow-raised);
  }
  .row.ringed {
    box-shadow: inset 0 0 0 2px var(--color-label-secondary);
  }
  .row:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .row.ringed:focus-visible {
    box-shadow:
      inset 0 0 0 2px var(--color-label-secondary),
      0 0 0 3px var(--color-focus);
  }
  .row.inside {
    box-shadow: inset 0 0 0 2px var(--color-accent);
  }
  /* A scrapsheet: a sheet that is not in the export. Its words are a note's, and the sign of a note
     stands where the others have their status. */
  .row.scratch .sheet-text {
    font-style: italic;
  }
  .row.dragged {
    opacity: 0.45;
  }
  /* Where a dragged sheet would land: a line the width of the row, in the middle of the gap between
     two rows (the gap under the last row is `.drop-end` in the list). */
  .row.before::before,
  .row.after::after {
    content: '';
    position: absolute;
    right: 0;
    left: 0;
    height: 3px;
    border-radius: 2px;
    background: var(--color-accent);
    pointer-events: none;
  }
  .row.before::before {
    top: -3.5px;
  }
  .row.after::after {
    bottom: -3.5px;
  }
  .role {
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .sheet-heading,
  .sheet-text {
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .sheet-heading {
    font: var(--type-emphasis);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sheet-text {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--clamp, 3);
    line-clamp: var(--clamp, 3);
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .missing-name {
    color: var(--color-label-secondary);
    text-decoration: line-through;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    height: 18px;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .count {
    font-variant-numeric: tabular-nums;
  }
  /* The signs stand in a column of their own down the list, whatever each is. */
  .sign {
    display: inline-flex;
    justify-content: center;
    width: 10px;
  }
  .warn {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
    color: var(--color-warning);
  }
</style>
