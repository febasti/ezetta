<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { confirmDialog } from '../../lib/ui.svelte'
  import { toolbar } from '../../lib/toolbar.svelte'
  import { canBeNamed, isFixed, TOOLBAR_GROUPS } from '../../lib/toolbarLayout'
  import type { ToolId } from '../../lib/toolbarLayout'
  import Button from '../../ui/kit/Button.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { toolFor } from '../shell/toolbarTools'

  /**
   * What stands in the toolbar: every tool the writer can choose, in the toolbar's groups and
   * order, with whether it is shown and whether its name stands beside its symbol. A change applies
   * at once.
   */
  const look = (id: ToolId): { icon: ReturnType<typeof toolFor>['icon']; label: string } => {
    const tool = toolFor(id)
    // The heading's symbol follows the caret in the toolbar; here it is the plain one.
    return { icon: id === 'heading' ? 'heading' : tool.icon, label: tool.label }
  }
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

<div class="pane">
  <div class="top">
    <p class="hint">{i18n.t('toolbar.settings.hint')}</p>
    <Button
      size="sm"
      variant="plain"
      icon="undo"
      disabled={!toolbar.changed}
      onclick={() => void reset()}
    >
      {i18n.t('toolbar.settings.reset')}
    </Button>
  </div>
  <div class="columns" aria-hidden="true">
    <span class="column">{i18n.t('toolbar.settings.shown')}</span>
    <span class="column">{i18n.t('toolbar.settings.named')}</span>
  </div>
  <div class="list" use:scrollbar tabindex="-1">
    {#each TOOLBAR_GROUPS as group (group.id)}
      <Section title={i18n.t(`toolbar.${group.id}`)}>
        <div role="list">
          {#each group.tools.filter((tool) => !isFixed(tool.id)) as { id } (id)}
            {@const { icon, label } = look(id)}
            <ListRow
              role="listitem"
              aria-selected={undefined}
              tabindex={undefined}
              {icon}
              title={label}
              {...id === 'more' ? { subtitle: i18n.t('toolbar.moreTitle') } : {}}
            >
              {#snippet accessory()}
                <span class="column">
                  <Checkbox
                    label={i18n.t('toolbar.settings.shownOf', { name: label })}
                    checked={toolbar.shown(id)}
                    onchange={(shown) => toolbar.change(id, { shown })}
                  />
                </span>
                <!-- The column stays for a tool without a name, so the boxes keep their places. -->
                <span class="column">
                  {#if canBeNamed(id)}
                    <Checkbox
                      label={i18n.t('toolbar.settings.namedOf', { name: label })}
                      checked={toolbar.named(id)}
                      disabled={!toolbar.shown(id)}
                      onchange={(named) => toolbar.change(id, { named })}
                    />
                  {/if}
                </span>
              {/snippet}
            </ListRow>
          {/each}
        </div>
      </Section>
    {/each}
  </div>
</div>

<style>
  .pane {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--sp-8);
    min-height: 0;
  }
  .top {
    display: flex;
    gap: var(--sp-8);
    align-items: flex-start;
  }
  .hint {
    flex: 1;
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  /* The two columns of boxes, named once over the list: as wide and as far from the edge as in a
     row of it. */
  .columns {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-4);
    padding: 0 var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .column {
    display: inline-flex;
    flex: none;
    justify-content: center;
    width: calc(var(--form-label-width) * 0.6);
  }
  /* The list scrolls on its own, so the hint and the columns' names stay in sight. */
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
</style>
