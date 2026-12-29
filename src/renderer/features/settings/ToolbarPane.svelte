<script lang="ts">
  import { ON_HAIKU } from '@shared/system'
  import { untrack } from 'svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import { confirmDialog } from '../../lib/ui.svelte'
  import { toolbar } from '../../lib/toolbar.svelte'
  import { canBeNamed, isFixed, TOOLBAR_GROUPS } from '../../lib/toolbarLayout'
  import type { ToolbarGroupId, ToolId } from '../../lib/toolbarLayout'
  import type { IconName } from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import ToolButton from '../../ui/kit/ToolbarButton.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { hasMore, toolFor } from '../shell/toolbarTools'

  /**
   * What stands in the toolbar: at the top the toolbar itself as it is now, under it every tool the
   * writer can choose, in the toolbar's groups and order, with whether it is shown and whether its
   * name stands beside its symbol. A change applies at once.
   */
  const look = (id: ToolId): { icon: IconName; label: string; menu: boolean } => {
    const tool = toolFor(id)
    // The heading's symbol follows the caret in the toolbar; here it is the plain one.
    const icon = id === 'heading' ? 'heading' : tool.icon
    return { icon, label: tool.label, menu: tool.menu !== undefined || tool.opens === true }
  }
  const chosen = (ids: readonly ToolbarGroupId[]): { id: ToolbarGroupId; tools: ToolId[] }[] =>
    ids.map((id) => ({
      id,
      tools: TOOLBAR_GROUPS.find((group) => group.id === id)!
        .tools.map((tool) => tool.id)
        .filter((tool) => !isFixed(tool)),
    }))
  /** The groups in two columns. The one tool of the side columns that can be chosen (the outline)
   * stands with the others that show a part of the window. */
  const [side, ...view] = chosen(['panels', 'view'])
  const COLUMNS = [
    chosen(['history', 'text', 'sources']),
    [
      ...chosen(['insert', 'check']),
      { id: 'view' as const, tools: [...side!.tools, ...view[0]!.tools] },
    ],
  ]

  /** The toolbar as drawn: its groups with a tool in them, without the fixed buttons at its ends. */
  const strip = $derived(
    TOOLBAR_GROUPS.map((group) => ({
      id: group.id,
      tools: group.tools
        .map((tool) => tool.id)
        .filter((id) => !isFixed(id) && toolbar.shown(id) && (id !== 'more' || hasMore())),
    })).filter((group) => group.tools.length > 0),
  )
  let bar = $state<HTMLElement>()
  let drawn = $state<HTMLElement>()
  /** The whole toolbar is in sight: one wider than the page is drawn smaller, down to this. */
  const SMALLEST = 0.7
  let scale = $state(1)
  function fit(): void {
    if (!bar || !drawn) return
    const width = drawn.getBoundingClientRect().width / scale
    scale = Math.min(1, Math.max(SMALLEST, bar.clientWidth / width))
  }
  $effect(() => {
    if (!bar || !drawn) return
    const observer = new ResizeObserver(fit)
    observer.observe(bar)
    observer.observe(drawn)
    return () => observer.disconnect()
  })
  /** A tool that was changed is brought into sight, where even the smaller toolbar is too wide. */
  let changed = $state<ToolId | null>(null)
  function change(id: ToolId, choice: { shown: boolean } | { named: boolean }): void {
    toolbar.change(id, choice)
    changed = id
  }
  $effect(() => {
    void toolbar.choices
    const id = untrack(() => changed)
    const tool = id && bar?.querySelector<HTMLElement>(`[data-drawn="${id}"]`)
    if (tool) tool.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  })

  /** The toolbar as it comes: asked first, since the writer's choice of tools is gone with it. */
  async function reset(): Promise<void> {
    const sure = await confirmDialog({
      title: i18n.t('toolbar.settings.reset.title'),
      message: i18n.t('toolbar.settings.reset.message'),
      confirmLabel: i18n.t('toolbar.settings.reset.confirm'),
      danger: true,
    })
    if (sure) toolbar.reset()
  }
</script>

<div class="desk">
  <div class="bar" role="img" aria-label={i18n.t('settings.page.toolbar')} bind:this={bar}>
    <!-- A picture of the toolbar: its tools do nothing here. -->
    <div class="strip" inert style:zoom={scale} bind:this={drawn}>
      {#each strip as group (group.id)}
        <span class="group">
          {#each group.tools as id (id)}
            {@const { icon, label, menu } = look(id)}
            <span data-drawn={id}>
              <ToolButton
                {icon}
                {label}
                {menu}
                showLabel={toolbar.named(id)}
                onclick={() => undefined}
              />
            </span>
          {/each}
        </span>
      {/each}
    </div>
  </div>
</div>
<div class="list" use:scrollbar>
  {#each COLUMNS as groups, column (column)}
    <div class="column">
      {#each groups as group, index (group.id)}
        <div class="head" class:first={index === 0}>
          <h4 id="toolbar-group-{group.id}">{i18n.t(`toolbar.${group.id}`)}</h4>
          {#if index === 0}
            <span class="box" aria-hidden="true">{i18n.t('toolbar.settings.shown')}</span>
            <span class="box" aria-hidden="true">{i18n.t('toolbar.settings.named')}</span>
          {/if}
        </div>
        <div role="list" aria-labelledby="toolbar-group-{group.id}">
          {#each group.tools as id (id)}
            {@const { icon, label } = look(id)}
            <ListRow
              role="listitem"
              aria-selected={undefined}
              tabindex={undefined}
              {icon}
              title={label}
              muted={!toolbar.shown(id)}
            >
              {#snippet accessory()}
                <span class="box">
                  <Checkbox
                    label={i18n.t('toolbar.settings.shownOf', { name: label })}
                    checked={toolbar.shown(id)}
                    onchange={(shown) => change(id, { shown })}
                  />
                </span>
                <!-- The column stays for a tool without a name, so the boxes keep their places. -->
                <span class="box">
                  {#if canBeNamed(id)}
                    <Checkbox
                      label={i18n.t('toolbar.settings.namedOf', { name: label })}
                      checked={toolbar.named(id)}
                      disabled={!toolbar.shown(id)}
                      onchange={(named) => change(id, { named })}
                    />
                  {/if}
                </span>
              {/snippet}
            </ListRow>
          {/each}
        </div>
      {/each}
    </div>
  {/each}
</div>
<div class="foot">
  <Button
    size="sm"
    variant={ON_HAIKU ? 'secondary' : 'plain'}
    icon="undo"
    disabled={!toolbar.changed}
    onclick={() => void reset()}
  >
    {i18n.t('toolbar.settings.reset')}
  </Button>
</div>

<style>
  /* The toolbar as it is now, on a desk of its own. */
  .desk {
    flex: none;
    padding: calc(var(--sp-32) + var(--sp-16)) var(--sp-16) var(--sp-24);
    border-bottom: 1px solid var(--color-separator);
    background: var(--color-panel);
  }
  .bar {
    display: flex;
    align-items: center;
    height: var(--titlebar-height);
    overflow-x: auto;
    scrollbar-width: none;
    border-radius: var(--r-md);
    background: var(--color-window);
    box-shadow: var(--shadow-paper);
  }
  /* In the middle while it fits. */
  .strip {
    display: flex;
    align-items: center;
    flex: none;
    width: max-content;
    margin: 0 auto;
    padding: 0 var(--sp-8);
  }
  .group {
    display: flex;
    flex: none;
    align-items: center;
  }
  .group + .group::before {
    content: '';
    width: 1px;
    height: var(--sp-16);
    margin: 0 var(--sp-4);
    background: var(--color-separator);
  }
  .list {
    display: grid;
    flex: 1;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sp-24);
    align-content: start;
    min-height: 0;
    padding: var(--sp-16) var(--sp-24) 0;
    overflow-y: auto;
  }
  .head {
    display: flex;
    gap: var(--sp-4);
    align-items: baseline;
    margin: var(--sp-8) 0 var(--sp-4);
    padding: 0 var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .head.first {
    margin-top: 0;
  }
  h4 {
    flex: 1;
    margin: 0;
    font: inherit;
  }
  .box {
    display: inline-flex;
    flex: none;
    justify-content: center;
    width: 56px;
    white-space: nowrap;
  }
  .foot {
    display: flex;
    flex: none;
    padding: var(--sp-4) var(--sp-16) var(--sp-12) calc(var(--sp-16) + var(--sp-4));
  }
</style>
