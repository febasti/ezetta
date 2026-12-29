<script lang="ts">
  import { PRINTED_LISTS } from '@core/bib/lists'
  import type { PrintedList } from '@core/bib/lists'
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { project } from '../sidebar/project.svelte'
  import PassagesSetting from '../passages/PassagesSetting.svelte'
  import { passages } from '../passages/passages.svelte'
  import QuestionsSetting from '../questions/QuestionsSetting.svelte'
  import { zotero } from '../zotero/zotero.svelte'
  import ZoteroSetting from '../zotero/ZoteroSetting.svelte'
  import SettingsPage from './SettingsPage.svelte'

  /**
   * The literature files the project's citations come from, kept in its file: which ones, what each
   * holds, whether it is still there; add one, take one out, point to it again where it moved to.
   */
  const files = $derived(project.snapshot?.bibliographyFiles ?? [])
  /** The name of a file, and the folder it is in ("" for the project's own folder). */
  const nameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path
  const folderOf = (path: string): string =>
    path.slice(0, -nameOf(path).length).replace(/[\\/]$/, '')
  /** Inside the project a file's folder is said from the project; outside, in full. */
  const inProject = (path: string): boolean => !/^([\\/]|[A-Za-z]:)/.test(path)
  const whereOf = (path: string): string =>
    inProject(path)
      ? folderOf(path) === ''
        ? i18n.t('settings.bib.inProject')
        : i18n.t('settings.bib.inProjectFolder', { folder: folderOf(path) })
      : folderOf(path)
  /** The lists a file's works can go into: the literature first, as most files are. */
  const listOptions = $derived(
    ['literature' as const, ...PRINTED_LISTS.filter((list) => list !== 'literature')].map(
      (list) => ({ value: list, label: i18n.t(`workList.${list}`) }),
    ),
  )
</script>

<SettingsPage title={i18n.t('settings.page.bibliography')}>
  <div class="pane">
    <p class="hint">{i18n.t('settings.bib.hint')}</p>
    {#if files.length === 0}
      <p class="none">{i18n.t('settings.bib.none')}</p>
    {:else}
      <ul class="files" aria-label={i18n.t('settings.bib.title')}>
        {#each files as file (file.path)}
          <li>
            <ListRow
              role="group"
              aria-selected={undefined}
              aria-label={nameOf(file.path)}
              tabindex={-1}
              title={nameOf(file.path)}
              subtitle={file.missing ? i18n.t('settings.bib.missing') : whereOf(file.path)}
              muted={file.missing}
            >
              {#snippet leading()}
                {#if file.missing}
                  <span class="warn"><Icon name="warning" size={16} /></span>
                {:else}
                  <Icon name="book" size={16} />
                {/if}
              {/snippet}
              {#snippet accessory()}
                <span class="tools" title={file.path}>
                  {#if file.missing}
                    <Button size="sm" onclick={() => void project.relinkBibliography(file.path)}>
                      {i18n.t('settings.bib.relink')}
                    </Button>
                  {:else}
                    <span class="list">
                      <Select
                        size="sm"
                        value={file.list ?? 'literature'}
                        options={listOptions}
                        label={i18n.t('settings.bib.list', { name: nameOf(file.path) })}
                        onchange={(list: PrintedList) =>
                          void project.setBibliographyList(
                            file.path,
                            list === 'literature' ? null : list,
                          )}
                      />
                    </span>
                    <span
                      class="count"
                      title={file.shadowed > 0 ? i18n.t('settings.bib.shadowedHint') : undefined}
                    >
                      {i18n.t('settings.bib.works', { count: file.works })}{#if file.shadowed > 0}
                        · {i18n.t('settings.bib.shadowed', { count: file.shadowed })}{/if}
                    </span>
                    <IconButton
                      icon="folder"
                      size="sm"
                      label={i18n.t('settings.bib.reveal', { name: nameOf(file.path) })}
                      onclick={() => void project.revealBibliography(file.path)}
                    />
                  {/if}
                  <IconButton
                    icon="x"
                    size="sm"
                    label={i18n.t('settings.bib.remove', { name: nameOf(file.path) })}
                    onclick={() => void project.removeBibliography(file.path)}
                  />
                </span>
              {/snippet}
            </ListRow>
          </li>
        {/each}
      </ul>
    {/if}
    <div class="actions">
      <Button icon="plus" onclick={() => void project.addBibliography()}>
        {i18n.t('settings.bib.add')}
      </Button>
    </div>
    <ZoteroSetting />
    {#if zotero.status !== null && zotero.status.state !== 'off'}
      <PassagesSetting />
      {#if passages.ready}<QuestionsSetting />{/if}
    {/if}
  </div>
</SettingsPage>

<style>
  .pane {
    display: flex;
    flex-direction: column;
    gap: var(--sp-12);
  }
  .hint,
  .none {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .none {
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  /* The files as a list under hairlines: each a row with what it holds and what can be done. */
  .files {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .files li + li {
    border-top: 1px solid var(--color-separator);
  }
  .files :global(.row) {
    padding-right: 0;
    padding-left: 0;
  }
  .tools {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
  }
  /* The list of each file, in one column: as wide as its longest name. */
  .list {
    display: inline-flex;
    width: 168px;
    margin-right: var(--sp-4);
  }
  .list :global(.select) {
    flex: 1;
  }
  /* The count in a column of its own, so the buttons after it stand under one another. */
  .count {
    min-width: 6em;
    text-align: right;
    margin-right: var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .warn {
    display: inline-flex;
    color: var(--color-warning);
  }
  .actions {
    display: flex;
  }
</style>
