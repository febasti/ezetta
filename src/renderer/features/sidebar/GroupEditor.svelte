<script lang="ts">
  import { dirname, isMaterial, MATERIAL } from '@core/project/paths'
  import { tick, untrack } from 'svelte'
  import { keepTab } from '../../editor/popover'
  import { i18n } from '../../i18n/i18n.svelte'
  import { matchesQuery } from '../../lib/commands'
  import { ui } from '../../lib/ui.svelte'
  import FolderIcon, { folderColor, folderIconLabel } from '../../ui/FolderIcon.svelte'
  import { FOLDER_COLORS, FOLDER_ICON_COMPONENTS, FOLDER_ICON_SECTIONS } from '../../ui/folderIcons'
  import { suggestSymbols } from '../../ui/folderSuggestions'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import TextField from '../../ui/kit/TextField.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { project } from './project.svelte'

  /**
   * The look of a group, or of all sheets, in a card beside its row, which stays in sight and
   * shows what is chosen at once: its name, the colour of its symbol, and the symbol, a few that fit
   * and all of them on request. The name applies with Return or when the card is left, since it
   * renames the folder on disk; Escape keeps the old one. The row of all sheets has no folder of its
   * own: its name is only what the row says, and without one it says the app's own ("Manuskript").
   */
  const GAP = 8
  const SUGGESTED = 6
  const COLUMNS = 9

  const node = $derived.by(() => {
    const path = ui.groupEditor?.path
    const found = path === undefined ? null : project.node(path)
    return found?.kind === 'group' ? found : null
  })
  const all = $derived(node?.path === '')
  let name = $state('')
  /** All symbols are open, of which kind, and what is searched for (null: nothing is). */
  let more = $state(false)
  let section = $state<(typeof FOLDER_ICON_SECTIONS)[number]['id']>('topics')
  let query = $state<string | null>(null)
  let card = $state<HTMLElement>()
  let place = $state({ left: 0, top: 0 })

  /** Which group the card is about, to finish it when it goes on to another. */
  let editing: string | null = null

  /** Beside the row, where it has room; the card moves up from the window's foot when it grows. */
  function put(): void {
    const path = ui.groupEditor?.path
    if (!card || path === undefined) return
    const row = document
      .querySelector(`[role="treeitem"][data-path="${CSS.escape(path)}"]`)
      ?.getBoundingClientRect()
    if (!row) return
    const { width, height } = card.getBoundingClientRect()
    place = {
      left: Math.max(GAP, Math.min(row.right + GAP, window.innerWidth - width - GAP)),
      top: Math.max(GAP, Math.min(row.top - GAP, window.innerHeight - height - GAP)),
    }
  }

  $effect(() => {
    // Only the group decides: a new symbol or colour (a new tree) must not put the old name back
    // while it is being typed.
    const path = ui.groupEditor?.path
    untrack(() => {
      if (editing !== null && editing !== path) keep(editing, name)
      editing = path ?? null
      if (path === undefined) return
      name = project.node(path)?.name ?? ''
      more = false
      query = null
    })
    if (path === undefined) return
    void tick().then(() => {
      put()
      const field = card?.querySelector('input')
      field?.focus()
      field?.select()
    })
    document.addEventListener('scroll', put, true)
    window.addEventListener('resize', put)
    return () => {
      document.removeEventListener('scroll', put, true)
      window.removeEventListener('resize', put)
    }
  })
  $effect(() => {
    void [more, query, section]
    void tick().then(put)
  })

  /** Its place among the groups beside it, for a number; the material has no order that counts. */
  const position = $derived.by(() => {
    if (!node || all || isMaterial(node.path)) return null
    const parent = project.node(dirname(node.path))
    if (parent?.kind !== 'group') return null
    const groups = parent.children.filter((c) => c.kind === 'group' && c.path !== MATERIAL)
    return groups.findIndex((c) => c.path === node.path) + 1
  })
  /** The plain folder is the symbol "folder": choosing it stores nothing. */
  const current = $derived(
    node?.icon && Object.hasOwn(FOLDER_ICON_COMPONENTS, node.icon) ? node.icon : 'folder',
  )
  const everyIcon = FOLDER_ICON_SECTIONS.flatMap((s): readonly string[] => s.icons)
  const suggested = $derived(
    suggestSymbols({
      name: name.trim() || (all ? i18n.t('sidebar.allSheets') : ''),
      position,
      current,
      icons: everyIcon,
      labelOf: folderIconLabel,
      count: SUGGESTED,
    }),
  )
  const shown = $derived(
    query === null
      ? (FOLDER_ICON_SECTIONS.find((s) => s.id === section)?.icons ?? [])
      : everyIcon.filter((icon) => matchesQuery(`${folderIconLabel(icon)} ${icon}`, query ?? '')),
  )

  /** Applies a name: the folder's, or what the row of all sheets says. */
  function keep(path: string, typed: string): void {
    if (path === '') void project.setAllLabel(typed)
    else void project.commitRename(path, typed)
  }

  function close(options: { keepName: boolean; toRow: boolean }): void {
    const path = ui.groupEditor?.path
    if (path === undefined) return
    const typed = name
    editing = null
    ui.groupEditor = null
    if (options.keepName) keep(path, typed)
    if (!options.toRow) return
    // Back to the row, which a new name draws anew.
    void tick().then(() =>
      document
        .querySelector<HTMLElement>(`[role="treeitem"][data-path="${CSS.escape(path)}"]`)
        ?.focus(),
    )
  }

  function setIcon(icon: string): void {
    if (node) void project.setIcon(node.path, icon === 'folder' ? null : icon)
  }
  function setColor(color: string | null): void {
    if (node) void project.setColor(node.path, color)
  }

  function toggleMore(): void {
    more = !more
    query = null
    if (more)
      section = FOLDER_ICON_SECTIONS.find((s) =>
        (s.icons as readonly string[]).includes(current),
      )!.id
  }
  function toggleSearch(): void {
    query = query === null ? '' : null
    const next = query === null ? '.bar > button' : '[type=search]'
    void tick().then(() => card?.querySelector<HTMLElement>(next)?.focus())
  }

  /** The arrow keys go through a row of colours or symbols, and up and down through all symbols. */
  function onArrow(event: KeyboardEvent): void {
    const on = event.target as HTMLElement
    const list = on.closest<HTMLElement>('[data-cells]')
    if (!list || !on.matches('[data-cell]')) return
    const columns = list.dataset['cells'] === 'grid' ? COLUMNS : 0
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key]
    if (!step) return
    const cells = Array.from(list.querySelectorAll<HTMLElement>('[data-cell]'))
    cells[Math.min(cells.length - 1, Math.max(0, cells.indexOf(on) + step))]?.focus()
    event.preventDefault()
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      // The search goes first, as everywhere.
      if (query !== null) toggleSearch()
      else close({ keepName: false, toRow: true })
    } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault()
      if (event.target.type !== 'search') close({ keepName: true, toRow: true })
    } else onArrow(event)
  }

  function onFocusout(): void {
    const about = ui.groupEditor
    // Not within the event: a press elsewhere is still finding its place there. The window losing
    // the focus leaves the card as it is.
    setTimeout(() => {
      if (!about || ui.groupEditor !== about || !card || !document.hasFocus()) return
      const on = document.activeElement
      if (card.contains(on)) return
      // What had the focus is gone (the search that was closed, a symbol that is offered no more):
      // nobody left, and the keys stay in the card.
      if (on === null || on === document.body) card.focus()
      else close({ keepName: true, toRow: false })
    })
  }
  /** A press outside closes it even where nothing takes the focus. */
  function onPointerdown(event: PointerEvent): void {
    if (ui.groupEditor && card && !card.contains(event.target as Node))
      close({ keepName: true, toRow: false })
  }

  function tabs(element: HTMLElement): void {
    keepTab(element)
  }
</script>

<svelte:window onpointerdown={onPointerdown} />

{#snippet symbol(icon: string)}
  <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a cell of the symbols -->
  <button
    type="button"
    class="cell"
    class:on={current === icon}
    data-cell
    data-icon={icon}
    title={folderIconLabel(icon)}
    aria-label={folderIconLabel(icon)}
    aria-pressed={current === icon}
    onclick={() => setIcon(icon)}
  >
    <FolderIcon {icon} color={node?.color ?? null} size={16} />
  </button>
{/snippet}

{#if ui.groupEditor && node}
  <div
    class="card"
    role="dialog"
    tabindex="-1"
    aria-label={all
      ? i18n.t('groupEditor.title.all', { name: project.allSheetsName })
      : i18n.t('groupEditor.title')}
    style:left="{place.left}px"
    style:top="{place.top}px"
    bind:this={card}
    use:tabs
    onkeydown={onKeydown}
    onfocusout={onFocusout}
  >
    <div class="rows">
      <span class="label" aria-hidden="true">{i18n.t('groupEditor.name')}</span>
      <TextField
        value={name}
        label={i18n.t('groupEditor.name')}
        placeholder={all ? i18n.t('sidebar.allSheets') : undefined}
        onvalue={(typed) => (name = typed)}
      />

      <span class="label" aria-hidden="true">{i18n.t('groupEditor.color')}</span>
      <div
        class="cells"
        role="radiogroup"
        aria-label={i18n.t('groupEditor.color')}
        data-cells="row"
      >
        {#each [null, ...FOLDER_COLORS] as color (color ?? 'default')}
          {@const chosen = (node.color ?? null) === color}
          <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a colour swatch -->
          <button
            type="button"
            class="swatch"
            class:chosen
            data-cell
            role="radio"
            aria-checked={chosen}
            title={i18n.t(color ? `color.${color}` : 'color.default')}
            aria-label={i18n.t(color ? `color.${color}` : 'color.default')}
            style:--swatch={folderColor(color) ?? 'var(--color-label-tertiary)'}
            onclick={() => setColor(color)}><i></i></button
          >
        {/each}
      </div>

      <span class="label" aria-hidden="true">{i18n.t('groupEditor.icon')}</span>
      <div class="cells" role="group" aria-label={i18n.t('groupEditor.icon')} data-cells="row">
        {#each suggested as icon (icon)}{@render symbol(icon)}{/each}
        <span class="more">
          <IconButton
            icon="more"
            label={i18n.t('groupEditor.allIcons')}
            expanded={more}
            onclick={toggleMore}
          />
        </span>
      </div>
    </div>

    {#if more}
      <div class="all">
        <div class="bar">
          {#if query === null}
            <Segmented
              stretch
              label={i18n.t('groupEditor.icon')}
              value={section}
              options={FOLDER_ICON_SECTIONS.map(({ id }) => ({
                value: id,
                label: i18n.t(`icon.section.${id}`),
              }))}
              onchange={(id) => (section = id)}
            />
          {:else}
            <TextField
              value={query}
              type="search"
              label={i18n.t('icon.find')}
              placeholder={i18n.t('icon.find')}
              onvalue={(typed) => (query = typed)}
            />
          {/if}
          <IconButton
            icon={query === null ? 'search' : 'x'}
            label={i18n.t(query === null ? 'icon.find' : 'icon.find.close')}
            onclick={toggleSearch}
          />
        </div>
        <div class="scroll" use:scrollbar>
          {#if shown.length > 0}
            <div class="grid" data-cells="grid">
              {#each shown as icon (icon)}{@render symbol(icon)}{/each}
            </div>
          {:else}
            <p class="none">{i18n.t('icon.noMatch')}</p>
          {/if}
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .card {
    position: fixed;
    z-index: var(--z-popover);
    box-sizing: border-box;
    width: 344px;
    border-radius: var(--r-lg);
    outline: none;
    background: var(--color-window);
    box-shadow: var(--shadow-float);
    color: var(--color-label);
    font: var(--type-body);
  }
  .rows {
    display: grid;
    grid-template-columns: 64px minmax(0, 1fr);
    align-items: center;
    gap: var(--sp-8);
    padding: var(--sp-12) var(--sp-16);
  }
  /* The first of a row stands with its middle over the start of the field above. */
  .cells {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 calc(-1 * var(--sp-4));
  }
  .swatch,
  .cell {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: var(--control-md);
    padding: 0;
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    cursor: default;
  }
  .swatch {
    width: 26px;
  }
  /* The colour as a dot, with a ring when chosen. */
  .swatch i {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--swatch);
  }
  .swatch.chosen i {
    box-shadow:
      0 0 0 2px var(--color-window),
      0 0 0 4px var(--swatch);
  }
  .cell {
    min-width: var(--control-md);
    color: var(--color-label-secondary);
    transition: background var(--duration);
  }
  .cell:hover {
    background: var(--color-control);
  }
  .cell.on {
    background: var(--color-selection);
  }
  .swatch:focus-visible,
  .cell:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 2px var(--color-focus);
  }
  .more {
    display: inline-flex;
    color: var(--color-label-secondary);
  }
  .all {
    padding: var(--sp-8) var(--sp-16) 0;
    border-top: 1px solid var(--color-separator);
  }
  .bar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--sp-8);
    margin-bottom: var(--sp-8);
  }
  /* Five rows and a half of the sixth, so it is seen that more follow. */
  .scroll {
    height: 176px;
    margin: 0 calc(-1 * var(--sp-8));
    padding: 0 var(--sp-8) var(--sp-8);
    overflow-y: auto;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(9, minmax(0, 1fr));
    gap: var(--sp-4) 0;
  }
  .none {
    margin: var(--sp-4) 0;
    color: var(--color-label-secondary);
  }
</style>
