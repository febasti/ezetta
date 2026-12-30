<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Dialog from '../../ui/kit/Dialog.svelte'
  import PageList from '../../ui/kit/PageList.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { project } from '../sidebar/project.svelte'
  import AboutPane from './AboutPane.svelte'
  import AppearancePane from './AppearancePane.svelte'
  import BibliographyPane from './BibliographyPane.svelte'
  import GeneralPane from './GeneralPane.svelte'
  import TextLanguagePane from './TextLanguagePane.svelte'
  import PdfSearchPane from '../models/PdfSearchPane.svelte'
  import ShortcutsPane from './ShortcutsPane.svelte'
  import ToolbarPane from './ToolbarPane.svelte'
  import VersionsPane from './VersionsPane.svelte'
  import { APP_PAGES, PROJECT_PAGES, settings } from './settings.svelte'

  /**
   * The settings: at the left the app's own pages, and under the open project's title those that
   * belong to it and are kept with it. Changes apply at once.
   */
  const named = <T extends { id: (typeof settings)['page'] }>(page: T): T & { label: string } => ({
    ...page,
    label: i18n.t(`settings.page.${page.id}`),
  })
  const title = $derived(project.snapshot?.title)
  const groups = $derived([
    { pages: APP_PAGES.map(named) },
    ...(title === undefined ? [] : [{ title, pages: PROJECT_PAGES.map(named) }]),
  ])
  /** Without a project its pages are not there: the window is then on the first page. */
  const page = $derived(
    groups.some((group) => group.pages.some(({ id }) => id === settings.page))
      ? settings.page
      : 'general',
  )
</script>

{#if settings.open}
  <Dialog
    title={i18n.t('settings.title')}
    closeLabel={i18n.t('settings.close')}
    position="center"
    onclose={() => settings.close()}
  >
    {#snippet side()}
      <div class="list" use:scrollbar>
        <PageList
          {groups}
          label={i18n.t('settings.title')}
          value={page}
          idPrefix="settings-tab"
          panelId="settings-panel"
          onchange={(id) => (settings.page = id)}
        />
      </div>
    {/snippet}
    <div id="settings-panel" class="panel" role="tabpanel" aria-labelledby="settings-tab-{page}">
      {#if page === 'general'}
        <GeneralPane />
      {:else if page === 'appearance'}
        <AppearancePane />
      {:else if page === 'toolbar'}
        <ToolbarPane />
      {:else if page === 'shortcuts'}
        <ShortcutsPane />
      {:else if page === 'pdfs'}
        <PdfSearchPane />
      {:else if page === 'bibliography'}
        <BibliographyPane />
      {:else if page === 'versions'}
        <VersionsPane />
      {:else if page === 'text'}
        <TextLanguagePane />
      {:else}
        <AboutPane />
      {/if}
    </div>
  </Dialog>
{/if}

<style>
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .panel {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
</style>
