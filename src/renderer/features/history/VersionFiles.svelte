<script lang="ts">
  import { isMaterial, isTitelei } from '@core/project/paths'
  import type { VersionFileDto } from '@shared/history'
  import { i18n } from '../../i18n/i18n.svelte'
  import { roving } from '../../lib/roving'
  import Button from '../../ui/kit/Button.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { history } from './history.svelte'
  import PickRow from './PickRow.svelte'
  import { signed } from './signed'

  /**
   * What is not the same now as in the chosen version: the sheets, as the window lists them, with
   * the words each would get back and lose, then the other files. Under them, bringing all back.
   */
  const sheets = $derived(history.files.filter((file) => file.sheet !== null))
  const others = $derived(history.files.filter((file) => file.sheet === null))

  /** Where a sheet stands: its group, by its path. */
  function placeOf(file: VersionFileDto): string {
    const sheet = file.sheet ?? ''
    if (isTitelei(sheet)) return i18n.t('titelei.title')
    const groups = sheet.split('/').slice(isMaterial(sheet) ? 1 : 0, -1)
    return [...(isMaterial(sheet) ? [i18n.t('sidebar.material')] : []), ...groups].join(' / ')
  }
  const numbers = (file: VersionFileDto): string => {
    const of = history.measured.get(file.path)
    return of ? [signed(of.back), signed(-of.lost)].filter(Boolean).join(' ') : ''
  }
  /** What cannot be read and is left out of the comparison: the first few by name, the rest counted. */
  const unreadNote = $derived.by((): string => {
    const named = history.unread.slice(0, 3)
    const more = history.unread.length - named.length
    return i18n.t('history.unread', {
      paths: named.join(', ') + (more > 0 ? i18n.t('history.unreadMore', { count: more }) : ''),
    })
  })
</script>

{#snippet row(file: VersionFileDto)}
  <div class="file" class:current={file.path === history.selectedPath}>
    <PickRow
      current={file.path === history.selectedPath}
      onpick={() => void history.selectFile(file.path)}
    >
      <span class="line">
        <span class="title"
          >{file.sheet === null ? file.path : file.title || i18n.t('history.noText')}</span
        >
        <span class="count">{numbers(file)}</span>
      </span>
      {#if file.change === 'deleted'}
        <span class="place deleted"
          >{[i18n.t('history.deletedSince'), isMaterial(file.sheet ?? '') ? placeOf(file) : '']
            .filter(Boolean)
            .join(', ')}</span
        >
      {:else if file.sheet !== null && placeOf(file)}
        <span class="place">{placeOf(file)}</span>
      {/if}
    </PickRow>
  </div>
{/snippet}

<div class="column">
  <h3>
    {#if sheets.length > 0}
      {i18n.t('history.differSheets', { count: sheets.length })}
    {:else if others.length > 0}
      {i18n.t('history.differFiles', { count: others.length })}
    {/if}
  </h3>
  {#if history.unread.length > 0}<p class="hint" role="note">{unreadNote}</p>{/if}
  <div
    class="files"
    use:scrollbar
    use:roving={{ items: '[data-row]', direction: 'vertical', chosen: ['[aria-current="true"]'] }}
    role="group"
    aria-label={i18n.t('history.differFiles', { count: history.files.length })}
  >
    {#each sheets as file (file.path)}{@render row(file)}{/each}
    {#if others.length > 0}
      {#if sheets.length > 0}<h4>{i18n.t('history.others')}</h4>{/if}
      {#each others as file (file.path)}{@render row(file)}{/each}
    {/if}
  </div>
  {#if history.ready && !history.unknown && history.files.length + history.newSince > 0}
    <div class="all">
      {#if history.newSince > 0}
        <p class="hint">{i18n.t('history.newSince', { count: history.newSince })}</p>
      {/if}
      <div class="wide">
        <Button
          disabled={history.busy || history.unread.length > 0}
          onclick={() => void history.restoreAll()}
        >
          {i18n.t(history.files.length > 0 ? 'history.restoreAllButton' : 'history.removeOnly')}
        </Button>
      </div>
    </div>
  {/if}
</div>

<style>
  .column {
    display: flex;
    flex: none;
    flex-direction: column;
    width: 236px;
    min-height: 0;
    background: var(--color-sidebar);
  }
  h3 {
    flex: none;
    min-height: 18px;
    margin: 0;
    padding: var(--sp-16) var(--sp-16) var(--sp-12);
    color: var(--color-label);
    font: var(--type-emphasis);
  }
  h4 {
    margin: var(--sp-16) var(--sp-8) var(--sp-4);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .files {
    flex: 1;
    min-height: 0;
    padding: 2px var(--sp-8);
    overflow-y: auto;
  }
  .file {
    position: relative;
    padding: 1px 0;
  }
  .file :global(.pick) {
    padding: var(--sp-8);
  }
  /* A hairline between two sheets, none beside the white one. */
  .file + .file::before {
    content: '';
    position: absolute;
    top: 0;
    right: var(--sp-8);
    left: var(--sp-8);
    height: 1px;
    background: var(--color-separator);
  }
  .file.current::before,
  .file.current + .file::before {
    background: none;
  }
  .line {
    display: flex;
    gap: var(--sp-8);
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font: var(--type-emphasis);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    flex: none;
    color: var(--color-label-secondary);
    font-variant-numeric: tabular-nums;
  }
  .place {
    display: block;
    padding-top: 2px;
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .place.deleted {
    color: var(--color-danger);
  }
  .hint {
    flex: none;
    margin: 0;
    padding: 0 var(--sp-16) var(--sp-12);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .all {
    flex: none;
    padding: var(--sp-12) var(--sp-16) var(--sp-16);
  }
  /* The button is as wide as the column. */
  .wide {
    display: grid;
  }
  .all .hint {
    padding: 0 0 var(--sp-8);
  }
</style>
