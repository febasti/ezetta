<script lang="ts">
  import { EXCERPTS, TITELEI } from '@core/project/paths'
  import { i18n } from '../../i18n/i18n.svelte'
  import { clearDrag, drag, DROP_END, dropTarget } from '../../lib/dnd.svelte'
  import { slotAt } from '../../lib/dropSlot'
  import type { DropSlot } from '../../lib/dropSlot'
  import { openDropdown } from '../../lib/menu.svelte'
  import { ui, setOutlineVisible } from '../../lib/ui.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import FolderIcon from '../../ui/FolderIcon.svelte'
  import Icon from '../../ui/Icon.svelte'
  import { editor } from '../editor/editorSession.svelte'
  import { tick } from 'svelte'
  import { groupMenuItems } from './groupMenu'
  import { project } from './project.svelte'
  import SheetRow from './SheetRow.svelte'
  import TiteleiList from './TiteleiList.svelte'
  import { roving } from '../../lib/roving'
  import { scrollbar } from '../../ui/scrollbar'

  const group = $derived(project.currentGroup)

  /** The folder of a heading, for its symbol and colour. */
  function groupOf(folder: string) {
    const node = project.node(folder)
    return node?.kind === 'group' ? node : null
  }
  /** The list of the excerpts: they are made at their work, and are neither moved nor grouped. */
  const isExcerpts = $derived(project.selectedGroup === EXCERPTS)
  const title = $derived(
    isExcerpts
      ? i18n.t('excerpt.title')
      : project.selectedGroup === ''
        ? (project.snapshot?.title ?? '')
        : (group?.name ?? ''),
  )

  interface Section {
    folder: string
    /** Heading shown above the section, or null for the group's own leading sheets. */
    heading: string | null
    rows: (typeof project.flatRows)[number]['node'][]
  }

  /** Flat rows grouped by folder, with a heading wherever the folder changes. The group's own
   * sheets at the very top need no heading. */
  const sections = $derived.by((): Section[] => {
    const base = project.selectedGroup
    if (isExcerpts) return [{ folder: base, heading: null, rows: project.excerpts }]
    const out: Section[] = []
    for (const { node, folder } of project.flatRows) {
      const last = out.at(-1)
      if (last && last.folder === folder) {
        last.rows.push(node)
        continue
      }
      const relative = folder.slice(base === '' ? 0 : base.length + 1)
      const heading = folder === base ? title : relative.split('/').join(' › ')
      out.push({
        folder,
        heading: out.length === 0 && folder === base ? null : heading,
        rows: [node],
      })
    }
    return out
  })

  let rowsElement = $state<HTMLElement>()

  // The card of the sheet in the editor is in sight: a sheet opened from elsewhere (the outline, a
  // match of the search), or a new one at the end of a long list, would be open out of view.
  $effect(() => {
    const open = editor.path
    const list = rowsElement
    void project.selectedGroup
    if (open === null || !list) return
    void tick().then(() => {
      const card = [...list.querySelectorAll<HTMLElement>('[data-row]')].find(
        (row) => row.dataset['path'] === open,
      )
      if (!card) return
      // Only this list moves (`scrollIntoView` would move every box around it as well).
      const [box, at] = [list.getBoundingClientRect(), card.getBoundingClientRect()]
      // The name of its group stays at the top of the list, over the cards that scroll under it.
      const name = card.closest('[role="group"]')?.querySelector('.heading')
      const top = box.top + (name?.clientHeight ?? 0)
      if (at.top < top) list.scrollTop -= top - at.top + 8
      else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom + 8
    })
  })

  /**
   * Where a drag at the pointer would land, from the pointer's height among the rows: the rows have
   * gaps and headings between them, and there is room under the last one, so every height lands
   * somewhere and the line that shows it is always there.
   */
  function slotOf(event: DragEvent): DropSlot | null {
    const rows = [...(rowsElement?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].map(
      (row) => {
        const { top, bottom } = row.getBoundingClientRect()
        return { path: row.dataset['path']!, top, bottom }
      },
    )
    return slotAt(event.clientY, rows, (path) =>
      drag.paths.some((p) => path === p || path.startsWith(`${p}/`)),
    )
  }

  function onDragOver(event: DragEvent): void {
    if (drag.paths.length === 0 || isExcerpts) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    const slot = slotOf(event)
    if (slot === null) dropTarget.path = null
    else if ('end' in slot) dropTarget.path = DROP_END
    else {
      dropTarget.path = slot.path
      dropTarget.position = slot.position
    }
  }

  function onDragLeave(event: DragEvent): void {
    if (!rowsElement?.contains(event.relatedTarget as Node | null)) dropTarget.path = null
  }

  async function onDrop(event: DragEvent): Promise<void> {
    event.preventDefault()
    const paths = [...drag.paths]
    const slot = slotOf(event)
    clearDrag()
    if (paths.length && slot) await project.dropAt(paths, slot)
  }
</script>

{#if project.selectedGroup === TITELEI}
  <TiteleiList />
{:else}
  <section class="column" aria-label={i18n.t('sidebar.sheets')}>
    <header>
      {#if ui.groupsVisible}
        <h2>{title}</h2>
      {:else}
        <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the column’s title, which opens the menu of groups -->
        <button
          class="switcher"
          aria-haspopup="menu"
          aria-label={i18n.t('sidebar.switchGroup')}
          onclick={(e) => openDropdown(e.currentTarget, groupMenuItems())}
        >
          <span class="switcher-name">{title}</span>
          <Icon name="chevron-down" size={14} />
        </button>
      {/if}
      {#if !ui.groupsVisible}
        <IconButton
          icon="list-tree"
          label={i18n.t('outline.title')}
          onclick={() => setOutlineVisible(true)}
        />
      {/if}
      {#if !isExcerpts}
        <IconButton
          icon="plus"
          label={i18n.t('sidebar.newSheet')}
          onclick={() => void project.createSheet()}
        />
      {/if}
    </header>
    <div
      class="rows"
      use:scrollbar
      use:roving={{
        items: '[data-row]',
        direction: 'vertical',
        chosen: ['[aria-current="true"]', '[aria-selected="true"]'],
      }}
      role="listbox"
      tabindex="-1"
      aria-multiselectable="true"
      aria-label={i18n.t('sidebar.sheets')}
      bind:this={rowsElement}
      ondragover={onDragOver}
      ondragleave={onDragLeave}
      ondrop={onDrop}
    >
      {#if sections.length}
        {#each sections as section, index (`${index}:${section.folder}`)}
          <div
            class="group"
            class:unnamed={section.heading === null}
            role="group"
            aria-label={section.heading ?? title}
          >
            {#if section.heading !== null}
              <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a subgroup’s heading in the list, which opens the group -->
              <button
                class="heading"
                tabindex="-1"
                title={section.heading}
                onclick={() => project.selectGroup(section.folder)}
              >
                <FolderIcon
                  icon={groupOf(section.folder)?.icon ?? null}
                  color={groupOf(section.folder)?.color ?? null}
                  size={14}
                />
                <span>{section.heading}</span>
              </button>
            {/if}
            {#each section.rows as node (node.path)}
              <SheetRow {node} />
            {/each}
          </div>
        {/each}
      {:else}
        <EmptyState
          icon="file"
          title={i18n.t('sidebar.empty')}
          text={i18n.t('sidebar.emptyHint')}
        />
      {/if}
      <!-- Under the last row: a drop there puts the sheet at the end of the group. -->
      {#if dropTarget.path === DROP_END}<div class="drop-end" aria-hidden="true"></div>{/if}
    </div>
  </section>
{/if}

<style>
  .column {
    display: flex;
    flex-direction: column;
    min-width: 0;
    height: 100%;
  }
  header {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-4);
    height: var(--bar-height);
    padding: 0 var(--sp-8) 0 var(--sp-16);
  }
  h2,
  .switcher {
    flex: 1;
    min-width: 0;
    margin: 0;
    color: var(--color-label);
    font: var(--type-emphasis);
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* With the groups column hidden, the title switches the group. */
  .switcher {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    height: var(--control-md);
    margin-left: calc(-1 * var(--sp-8));
    padding: 0 var(--sp-8);
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    cursor: default;
    transition: background var(--duration);
  }
  .switcher-name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .switcher:hover {
    background: var(--color-control);
  }
  .switcher:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .rows {
    flex: 1;
    overflow-y: auto;
    padding: 0 var(--sp-8) var(--sp-16);
    /* A card that gets the focus is not scrolled under the name of its group. */
    scroll-padding-top: calc(var(--row-single) + var(--sp-8));
  }
  /* The group's own sheets at the top have no name over them. */
  .group.unnamed {
    padding-top: var(--sp-8);
  }
  /* The line of the drop under the last row, in the gap that row leaves; it takes no room. */
  .drop-end {
    position: relative;
    height: 0;
  }
  .drop-end::before {
    content: '';
    position: absolute;
    top: -3.5px;
    right: 0;
    left: 0;
    height: 3px;
    border-radius: 2px;
    background: var(--color-accent);
  }
  /* A subgroup's name above its sheets, with the folder's symbol: the structure of the list, so it
     stays at the top while the sheets of the group scroll by, until the next group's takes its
     place. Its ground reaches over the edges of the cards under it. */
  .heading {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    width: calc(100% + 2 * var(--sp-8));
    height: var(--row-single);
    margin: 0 calc(-1 * var(--sp-8)) var(--sp-4);
    padding: 0 var(--sp-16);
    border: 0;
    background: var(--color-sidebar);
    color: var(--color-label);
    font: var(--type-emphasis);
    text-align: left;
    cursor: default;
  }
  .heading:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 3px var(--color-focus);
    border-radius: var(--r-sm);
  }
  /* Its symbol stands back (one with a colour of its own keeps it). */
  .heading :global(.folder-icon) {
    color: var(--color-label-tertiary);
  }
  .heading > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
