<script lang="ts">
  import { backupsByReason } from '@core/history/backup'
  import { i18n } from '../../i18n/i18n.svelte'
  import { roving } from '../../lib/roving'
  import { scrollbar } from '../../ui/scrollbar'
  import { backup } from './backup.svelte'
  import PickRow from './PickRow.svelte'
  import { clock, dayName, size } from './signed'

  /** The backups in the folder, under the reason each is kept for; over them the state of the backup. */
  const groups = $derived(backupsByReason(backup.files, Date.now()))
  /** The computer most of them are from: the others say theirs. */
  const usual = $derived.by((): string | null => {
    const counts: Record<string, number> = Object.create(null) as Record<string, number>
    for (const { computer } of backup.files)
      if (computer) counts[computer] = (counts[computer] ?? 0) + 1
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  })
</script>

<div
  class="backups"
  use:scrollbar
  use:roving={{ items: '[data-row]', direction: 'vertical', chosen: ['[aria-current="true"]'] }}
  role="group"
  aria-label={i18n.t('history.tabBackup')}
>
  <PickRow current={backup.chosen === null} onpick={() => (backup.chosen = null)}>
    <span class="line">
      <b>{i18n.t('history.now')}</b>
      {#if backup.status && !backup.status.configured}
        <span class="quiet">{i18n.t('statusbar.backup.none')}</span>
      {/if}
    </span>
  </PickRow>
  {#each groups as group (group.reason)}
    <h3>{i18n.t(`backup.keep.${group.reason}`)}</h3>
    {#each group.files as file (file.name)}
      <div class="backup">
        <PickRow
          current={file.name === backup.chosen}
          title={file.name}
          onpick={() => (backup.chosen = file.name)}
        >
          <span class="line">
            <span class="when">{dayName(file.time, false)}, {clock(file.time)}</span>
            <span class="quiet">{size(file.size)}</span>
          </span>
          {#if file.computer && file.computer !== usual}
            <span class="sub">{i18n.t('history.onComputer', { computer: file.computer })}</span>
          {/if}
        </PickRow>
      </div>
    {/each}
  {/each}
</div>

<style>
  .backups {
    flex: 1;
    min-height: 0;
    /* Down to the dialog's edge, with room for the ring of a focused row. */
    margin: 0 calc(-1 * var(--sp-4)) calc(-1 * var(--sp-16));
    padding: 2px var(--sp-4) var(--sp-16);
    overflow-y: auto;
  }
  .line {
    display: flex;
    gap: var(--sp-8);
  }
  b,
  .when {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  b {
    font: var(--type-emphasis);
  }
  .quiet {
    flex: none;
    color: var(--color-label-secondary);
    font-variant-numeric: tabular-nums;
  }
  .sub {
    display: block;
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  h3 {
    margin: var(--sp-16) var(--sp-8) var(--sp-4);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
</style>
