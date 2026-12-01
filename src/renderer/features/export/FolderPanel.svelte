<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Callout from '../../ui/kit/Callout.svelte'
  import { exporting } from './export.svelte'
  import { FOLDER_ICON } from './groupIcons'
  import TypstPanel from './TypstPanel.svelte'

  const saved = $derived(exporting.folder)
</script>

<!-- The project with its Typst template as a folder of its own, to use without the app: a way of
     exporting the project, beside the PDF. -->
{#if exporting.isTypst}
  <TypstPanel icon={FOLDER_ICON} title={i18n.t('templates.typst.save')}>
    <p class="about">{i18n.t('templates.typst.save.about')}</p>
    <div class="actions">
      <Button
        size="sm"
        icon="folder"
        disabled={exporting.busy}
        onclick={() => void exporting.saveTypstFolder()}
      >
        {i18n.t('templates.typst.save.run')}
      </Button>
    </div>
    {#if saved}
      <div class="saved" role="status" aria-live="polite">
        {#if saved.ok}
          <p class="done">
            <span class="mark"><Icon name="circle-check" size={16} /></span>
            <span class="selectable"
              >{i18n.t('templates.typst.save.done', { path: saved.path })}</span
            >
          </p>
          {#if saved.kept.length > 0}
            <Callout tone="warning">
              {i18n.t('templates.typst.save.kept', { files: saved.kept.join(', ') })}
            </Callout>
          {/if}
          {#if saved.missing.length > 0}
            <Callout tone="warning">
              {i18n.t('templates.typst.save.missing', { files: saved.missing.join(', ') })}
            </Callout>
          {/if}
        {:else if saved.reason === 'not_empty'}
          <Callout tone="danger">{i18n.t('templates.typst.save.notEmpty')}</Callout>
        {:else if saved.reason === 'in_project'}
          <Callout tone="danger">{i18n.t('templates.typst.save.inProject')}</Callout>
        {/if}
      </div>
    {/if}
  </TypstPanel>
{/if}

<style>
  .about {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-8);
  }
  /* What the saving did: where the folder is, and what was left as it was. */
  .saved {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
  }
  .done {
    display: flex;
    gap: var(--sp-8);
    margin: 0;
    color: var(--color-label);
    font: var(--type-body);
    overflow-wrap: anywhere;
  }
  .mark {
    display: inline-flex;
    flex: none;
    color: var(--color-success);
  }
</style>
