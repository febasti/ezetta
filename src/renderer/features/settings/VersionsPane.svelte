<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Switch from '../../ui/kit/Switch.svelte'
  import { backup } from '../history/backup.svelte'
  import { history } from '../history/history.svelte'
  import { project } from '../sidebar/project.svelte'
  import SettingsPage from './SettingsPage.svelte'
  import { settings } from './settings.svelte'

  /**
   * Whether versions are kept and where the project is backed up to: set here, and looked at in their
   * own dialog, which the links lead to. The backup folder is this project's on this computer: it is
   * kept with the app, by the project's folder, since another computer has other folders.
   */
  const status = $derived(backup.status)
  // The page may be the first place that asks for the backup's state.
  $effect(() => {
    if (project.snapshot) void backup.refresh()
  })
  const when = (time: number): string =>
    new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(time)
  /** Leaves the settings for the dialog of the versions, on one of its two tabs. */
  function look(tab: 'versions' | 'backup'): void {
    settings.close()
    void history.show(tab)
  }
</script>

<SettingsPage title={i18n.t('settings.page.versions')}>
  <Form>
    <FormRow label={i18n.t('settings.versions')}>
      <Switch checked={history.enabled} onchange={(on) => void history.setEnabled(on)}>
        {i18n.t('history.auto')}
      </Switch>
      <span class="more">
        <Link onclick={() => look('versions')}>{i18n.t('settings.versions.look')}</Link>
      </span>
    </FormRow>
    <FormRow label={i18n.t('settings.backup.folder')}>
      <div class="folder">
        {#if status?.configured}
          <span class="path selectable" class:problem={!status.reachable} title={status.folder}
            >{status.folder}</span
          >
        {:else}
          <span class="path none-yet">{i18n.t('settings.backup.none')}</span>
        {/if}
        <Button size="sm" disabled={backup.busy} onclick={() => void backup.chooseFolder()}>
          {status?.configured ? i18n.t('backup.change') : i18n.t('settings.backup.choose')}
        </Button>
        {#if status?.configured}
          <Button size="sm" variant="plain" onclick={() => void backup.disable()}>
            {i18n.t('backup.off')}
          </Button>
        {/if}
      </div>
      {#if status?.configured}
        <p class="state" class:problem={!status.reachable || !!status.error}>
          {#if !status.reachable}
            {i18n.t('statusbar.backup.problem')}
          {:else if status.running}
            {i18n.t('backup.running')}
          {:else if status.lastAt !== null}
            {i18n.t('settings.backup.last', { when: when(status.lastAt) })}
          {:else}
            {i18n.t('settings.backup.never')}
          {/if}
        </p>
      {/if}
      <span class="more">
        <Link onclick={() => look('backup')}>{i18n.t('settings.backup.look')}</Link>
      </span>
    </FormRow>
  </Form>
</SettingsPage>

<style>
  /* The way to the dialog where versions and backups are looked at, under what is set here. */
  .more {
    font: var(--type-body);
  }
  /* The backup folder: its path, which may be long, and the buttons after it. */
  .folder {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    min-height: var(--control-md);
    min-width: 0;
  }
  .path {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--color-label);
    font: var(--type-body);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .path.none-yet {
    color: var(--color-label-secondary);
  }
  .path.problem,
  .state.problem {
    color: var(--color-danger);
  }
  .state {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
</style>
