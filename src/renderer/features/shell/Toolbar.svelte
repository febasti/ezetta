<script lang="ts">
  import { tick } from 'svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import { openContextMenu, openDropdown } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import { toolbar } from '../../lib/toolbar.svelte'
  import { canBeNamed, isFixed, TOOLBAR_GROUPS } from '../../lib/toolbarLayout'
  import type { ToolbarGroup, ToolbarSide, ToolId } from '../../lib/toolbarLayout'
  import ToolButton from '../../ui/kit/ToolbarButton.svelte'
  import { settings } from '../settings/settings.svelte'
  import { hasMore, toolFor } from './toolbarTools'

  /** The groups of one side that have a tool to show: a group left empty goes with its hairline. */
  const groupsOf = (side: ToolbarSide): { group: ToolbarGroup; tools: ToolId[] }[] =>
    TOOLBAR_GROUPS.filter((group) => group.side === side)
      .map((group) => ({
        group,
        tools: group.tools
          .map((tool) => tool.id)
          .filter((id) => toolbar.shown(id) && (id !== 'more' || hasMore())),
      }))
      .filter(({ tools }) => tools.length > 0)

  /**
   * Tools carry their names, where the writer wants them, while the toolbar has room for them. In a
   * narrower window they are all icons (the name stays the tooltip), so the bar still fits; it only
   * scrolls when even that is not enough. `wide` is the width the toolbar needed with the names,
   * measured when they no longer fit, to know when they fit again.
   */
  let bar: HTMLDivElement | undefined = $state()
  let compact = $state(false)
  let wide = 0
  const fit = (): void => {
    if (!bar) return
    if (!compact) {
      if (bar.scrollWidth > bar.clientWidth) {
        wide = bar.scrollWidth
        compact = true
      }
    } else if (bar.clientWidth >= wide) compact = false
  }
  $effect(() => {
    if (!bar) return
    const observer = new ResizeObserver(fit)
    observer.observe(bar)
    return () => observer.disconnect()
  })
  // The names are measured again when they have other lengths (another language) or when the
  // writer changes what stands in the toolbar.
  $effect(() => {
    void i18n.locale
    void toolbar.choices
    compact = false
    void tick().then(fit)
  })

  /** A right click: hide the tool under it or show its name, or open the toolbar's settings. */
  function onContextmenu(event: MouseEvent): void {
    const id = (event.target as Element).closest<HTMLElement>('[data-tool]')?.dataset['tool'] as
      ToolId | undefined
    const customize: MenuItem = {
      label: i18n.t('toolbar.customize'),
      onselect: () => settings.show('toolbar'),
    }
    if (!id || isFixed(id)) return openContextMenu(event, [customize])
    const named = toolbar.named(id)
    const showName: MenuItem = {
      label: i18n.t('toolbar.showName'),
      checked: named,
      onselect: () => toolbar.change(id, { named: !named }),
    }
    openContextMenu(event, [
      ...(canBeNamed(id) ? [showName] : []),
      {
        label: i18n.t('toolbar.hideTool', { name: toolFor(id).label }),
        onselect: () => toolbar.change(id, { shown: false }),
      },
      { separator: true },
      customize,
    ])
  }
</script>

{#snippet side(name: ToolbarSide)}
  {#each groupsOf(name) as { group, tools } (group.id)}
    <div class="group" role="group" aria-label={i18n.t(`toolbar.${group.id}`)}>
      {#each tools as id (id)}
        {@const tool = toolFor(id)}
        <span class="slot" data-tool={id}>
          <ToolButton
            icon={tool.icon}
            label={tool.label}
            title={tool.title}
            showLabel={toolbar.named(id) && !compact}
            menu={tool.menu !== undefined || tool.opens === true}
            disabled={tool.disabled === true}
            {...tool.pressed === undefined ? {} : { pressed: tool.pressed }}
            onclick={(event) => {
              const button = event.currentTarget as HTMLElement
              const { menu } = tool
              if (menu) openDropdown(button, menu(button))
              else tool.run(button)
            }}
          />
        </span>
      {/each}
    </div>
  {/each}
{/snippet}

<div
  class="toolbar"
  role="toolbar"
  tabindex="-1"
  aria-label={i18n.t('toolbar.label')}
  bind:this={bar}
  oncontextmenu={onContextmenu}
>
  <div class="side left">{@render side('left')}</div>
  <div class="center">{@render side('center')}</div>
  <div class="side right">{@render side('right')}</div>
</div>

<style>
  /* The toolbar is the title bar on macOS: its tools stand on the window's ground, without cards,
     and its empty space moves the window (base.css). A short hairline between two groups. */
  .toolbar {
    display: grid;
    /* The sides take equal room, so the tools between them are centred on the toolbar; in a window
       too narrow for that, each side keeps what its tools need and the toolbar scrolls. */
    grid-template-columns: minmax(max-content, 1fr) auto minmax(max-content, 1fr);
    flex: none;
    align-items: center;
    gap: var(--sp-8);
    height: calc(var(--titlebar-height) + 1px);
    padding: 0 var(--sp-12);
    border-bottom: 1px solid var(--color-separator);
    background: var(--color-window);
    overflow-x: auto;
    -webkit-app-region: drag;
  }
  .toolbar :global(button),
  .toolbar :global(select),
  .toolbar :global(input) {
    -webkit-app-region: no-drag;
  }
  .side {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
  }
  .side.right {
    justify-content: flex-end;
  }
  /* The traffic lights (macOS) sit before the left tools. The room is inside the left side, whose
     column is as wide as the right one, so the tools between them stay centred on the window. */
  .side:not(.right) {
    padding-left: max(0px, calc(var(--chrome-inset, 0px) - var(--sp-12)));
  }
  .center {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-8);
  }
  .group {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-4);
  }
  .group + .group::before {
    content: '';
    width: 1px;
    height: var(--sp-16);
    margin: 0 var(--sp-4) 0 0;
    background: var(--color-separator);
  }
  /* Around each tool, so a right click finds it, also on one that is disabled. */
  .slot {
    display: inline-flex;
    flex: none;
  }
</style>
