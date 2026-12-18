<script lang="ts">
  import type { MissingNodeDto, SheetNodeDto } from '@shared/project'
  import { editor } from '../editor/editorSession.svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import { clearDrag, drag, dropTarget } from '../../lib/dnd.svelte'
  import { formatNumber } from '../../lib/format'
  import { openContextMenu } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import { isMaterial, slotOf } from '@core/project/paths'
  import Icon from '../../ui/Icon.svelte'
  import { exporting } from '../export/export.svelte'
  import { project } from './project.svelte'

  interface Props {
    node: SheetNodeDto | MissingNodeDto
  }
  let { node }: Props = $props()

  const selected = $derived(project.selection.includes(node.path))
  /** The slot of the Titelei this sheet fills, or null for a sheet of the document. Such a sheet stays where it is: it is not dragged, and has no say in the export. */
  const slot = $derived(slotOf(node.path))
  /** A sheet that is excluded from the export itself is a scrapsheet in its place: no status. */
  const scratch = $derived(node.kind === 'sheet' && !node.export)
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
   * gets what is left of three lines. */
  const shown = $derived.by(() => {
    if (node.kind !== 'sheet') return []
    const entries = node.preview.slice(0, 2)
    let budget = 3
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
    const nodes = targets.map((p) => project.node(p))
    const onlySheets = nodes.every((n) => n?.kind === 'sheet')
    const allExcluded = nodes.every((n) => n !== null && n.kind !== 'missing' && !n.export)
    const anyScratch = nodes.some((n) => n?.kind === 'sheet' && !n.export)
    // What of the chosen rows a PDF of its own can print: the writing sheets of the document.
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
          ]
        : []),
      { separator: true },
      ...(printable.length > 0
        ? [
            {
              label: i18n.t(targets.length === 1 ? 'menu.exportSheet' : 'menu.exportSelection'),
              onselect: () => void exporting.showSelection(printable),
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
    void project.clickRow(node.path, {
      extend: event.shiftKey,
      toggle: event.metaKey || event.ctrlKey,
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
  draggable={node.kind !== 'missing' && slot === null}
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
  {#if node.kind === 'missing'}
    <span class="sheet-heading missing-name">{node.name}</span>
    <span class="sheet-text">{i18n.t('sidebar.missingHint')}</span>
  {:else}
    {#if slot !== null}<span class="role">{i18n.t(`titelei.slot.${slot}`)}</span>{/if}
    <span class="lines">
      {#each shown as entry, index (index)}
        {#if entry.level > 0}
          <span class="sheet-heading">{entry.text}</span>
        {:else}
          <span class="sheet-text" style:--clamp={entry.clamp}>{entry.text}</span>
        {/if}
      {:else}
        <span class="empty">{i18n.t('sidebar.emptySheet')}</span>
      {/each}
    </span>
  {/if}
  <div class="meta">
    {#if node.kind === 'sheet' && scratch}
      <span class="status scrapsheet">
        <Icon name="note" size={13} />
        {i18n.t('sidebar.scrapsheet')}
      </span>
    {:else if node.kind === 'sheet'}
      <span class="status">
        <span class="dot {node.status}"></span>
        {i18n.t(`status.${node.status}`)}
      </span>
    {:else}
      <span class="status warn">
        <Icon name="warning" size={13} />
        {i18n.t('sidebar.missing')}
      </span>
    {/if}
    {#if node.kind !== 'missing' && !node.inExport && !scratch && !isMaterial(node.path)}
      <span class="icon" title={i18n.t('sidebar.notInExport')}
        ><Icon name="eye-off" size={13} /></span
      >
      <span class="sr-only">{i18n.t('sidebar.notInExport')}</span>
    {/if}
    {#if node.kind === 'sheet'}
      <span class="count">{formatNumber(node.words, i18n.locale)}</span>
    {/if}
  </div>
</div>

<style>
  /* A sheet is a small card on the sidebar's ground: the first
     lines on top, its status and word count under them. The one in the editor stands on the
     selection's ground; chosen ones have a neutral ring, unless the one in the editor is the only
     one chosen. Made of the foundation's values only. */
  .row {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    margin-bottom: var(--sp-8);
    padding: var(--sp-8) var(--sp-12);
    border: 1px solid var(--color-separator);
    border-radius: var(--r-md);
    background: var(--color-window);
    color: var(--color-label);
    cursor: default;
    user-select: none;
  }
  /* The sheet that is in the editor stands on the selection's ground. The ring says which other cards
     are chosen (a right click on another card, several chosen at once). */
  .row.open {
    background: var(--color-selection);
  }
  .row.ringed {
    border-color: var(--color-label-secondary);
    box-shadow: inset 0 0 0 1px var(--color-label-secondary);
  }
  .row:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .row.ringed:focus-visible {
    box-shadow:
      inset 0 0 0 1px var(--color-label-secondary),
      0 0 0 3px var(--color-focus);
  }
  .row.inside {
    border-color: var(--color-accent);
    box-shadow: inset 0 0 0 1px var(--color-accent);
  }
  /* A scrapsheet: a sheet that is not in the export, drawn as a note on the side, dashed, without a status. */
  .row.scratch:not(.open) {
    background: transparent;
  }
  .row.scratch {
    border-style: dashed;
  }
  .status.scrapsheet {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
    color: var(--color-label-secondary);
  }
  .row.missing {
    border-style: dashed;
    background: transparent;
  }
  /* The ring of a chosen or an inside row is a solid line: next to a dashed edge both would show. */
  .row.scratch.ringed,
  .row.scratch.inside,
  .row.missing.ringed,
  .row.missing.inside {
    border-style: solid;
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
    top: calc(-1 * var(--sp-4) - 1.5px);
  }
  .row.after::after {
    bottom: calc(-1 * var(--sp-4) - 1.5px);
  }
  .role {
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .lines {
    display: flex;
    flex-direction: column;
    min-width: 0;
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
  .empty {
    color: var(--color-label-secondary);
    font: var(--type-body);
    font-style: italic;
  }
  .missing-name {
    color: var(--color-label-secondary);
    text-decoration: line-through;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .status {
    display: inline-flex;
    flex: 1;
    align-items: center;
    gap: var(--sp-4);
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }
  .status.warn {
    color: var(--color-warning);
  }
  .count {
    flex: none;
    font-variant-numeric: tabular-nums;
  }
  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-label-tertiary);
  }
  .dot.revised {
    background: var(--color-warning);
  }
  .dot.final {
    background: var(--color-success);
  }
  .icon {
    display: inline-flex;
    flex: none;
  }
</style>
