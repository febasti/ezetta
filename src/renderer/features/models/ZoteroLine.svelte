<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import { zotero } from '../zotero/zotero.svelte'

  /** What has to be done in Zotero before its PDFs can be read; nothing while all is well. */
  const state = $derived(zotero.status?.state)
</script>

{#if state === 'off'}
  <div>
    <p>{i18n.t('pdfs.zotero.needed')}</p>
    <Button onclick={() => void zotero.setOn(true)}>{i18n.t('pdfs.zotero.connect')}</Button>
  </div>
{:else if state === 'denied' || state === 'outdated' || state === 'failed'}
  <div>
    <p>{i18n.t(`settings.zotero.${state}`)}</p>
    {#if state !== 'outdated'}
      <Button disabled={zotero.asking} onclick={() => void zotero.look()}>
        {i18n.t('settings.zotero.again')}
      </Button>
    {/if}
  </div>
{/if}

<style>
  div {
    display: flex;
    align-items: center;
    gap: var(--sp-16);
  }
  p {
    flex: 1;
    margin: 0;
  }
</style>
