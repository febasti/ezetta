<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Dialog from '../../ui/kit/Dialog.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import { backup } from './backup.svelte'
  import BackupList from './BackupList.svelte'
  import BackupPage from './BackupPage.svelte'
  import { history } from './history.svelte'
  import NowPage from './NowPage.svelte'
  import VersionFiles from './VersionFiles.svelte'
  import VersionList from './VersionList.svelte'
  import VersionText from './VersionText.svelte'

  /**
   * Versions and backup, laid out as the app's window is: the versions where the groups are, the
   * sheets that are not the same now beside them, and the text of one. The backups have the same
   * place as the versions. The first row of both lists is the present.
   */

  /** The other half has something to see to: the project is not backed up, or it did not work. */
  const concern = $derived(
    backup.status !== null &&
      (backup.status.configured
        ? !backup.status.reachable || backup.status.error !== null
        : backup.status.elsewhere === null),
  )
</script>

{#if history.open}
  <Dialog
    title={i18n.t('history.dialogTitle')}
    closeLabel={i18n.t('history.close')}
    width="large"
    position="center"
    sideWidth="roomy"
    sideGround="groups"
    onclose={() => history.close()}
  >
    {#snippet side()}
      <div class="halves">
        <Segmented
          stretch
          views
          label={i18n.t('history.dialogTitle')}
          value={history.tab}
          options={[
            { value: 'versions', label: i18n.t('history.tabVersions') },
            { value: 'backup', label: i18n.t('history.tabBackup') },
          ]}
          onchange={(tab) => {
            if (tab === 'backup') history.showBackups()
            else history.tab = tab
          }}
        />
        {#if concern && history.tab === 'versions'}<span class="concern"></span>{/if}
      </div>
      {#if history.tab === 'backup'}<BackupList />{:else}<VersionList />{/if}
    {/snippet}
    <div class="columns">
      {#if history.tab === 'backup'}
        <section class="main"><BackupPage /></section>
      {:else if history.selectedId === null}
        <section class="main">
          {#if !history.loading}<NowPage />{/if}
        </section>
      {:else}
        {#if history.only === null}<VersionFiles />{/if}
        <section class="main"><VersionText /></section>
      {/if}
    </div>
  </Dialog>
{/if}

<style>
  .halves {
    position: relative;
    flex: none;
    margin: 0 var(--sp-8) var(--sp-8);
  }
  /* Something to see to in the other half: a dot in the colour the status bar says it in. */
  .concern {
    position: absolute;
    top: var(--sp-8);
    right: var(--sp-8);
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-warning);
    pointer-events: none;
  }
  .columns {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  .main {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    overflow-y: auto;
  }
</style>
