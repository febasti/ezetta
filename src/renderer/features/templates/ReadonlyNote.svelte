<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import { exporting } from '../export/export.svelte'

  /**
   * What a built-in template is here for, under the head of every panel of it and in sight with it:
   * its values are to be read, and a copy, a button away, is the writer's to change.
   */
</script>

<div class="note">
  <p>{i18n.t('templates.readonly')}</p>
  <Button size="sm" disabled={exporting.busy} onclick={() => void exporting.duplicate()}>
    {i18n.t('templates.duplicate')}
  </Button>
</div>

<style>
  .note {
    display: flex;
    gap: var(--sp-8);
    align-items: center;
    justify-content: space-between;
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  p {
    margin: 0;
  }
</style>
