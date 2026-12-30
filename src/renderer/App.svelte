<script lang="ts">
  import { onMount } from 'svelte'
  import EditorPane from './features/editor/EditorPane.svelte'
  import SizePicker from './features/shell/SizePicker.svelte'
  import LinkField from './features/editor/LinkField.svelte'
  import GroupEditor from './features/sidebar/GroupEditor.svelte'
  import StatusBar from './features/shell/StatusBar.svelte'
  import Toolbar from './features/shell/Toolbar.svelte'
  import Welcome from './features/shell/Welcome.svelte'
  import { proof } from './features/proof/proof.svelte'
  import { project } from './features/sidebar/project.svelte'
  import Sidebar from './features/sidebar/Sidebar.svelte'
  import { allCommands, matches } from './lib/commands'
  import { notify, rightSidebarShown, ui } from './lib/ui.svelte'
  import { i18n } from './i18n/i18n.svelte'
  import RightSidebar from './features/shell/RightSidebar.svelte'
  import ExportDialog from './features/export/ExportDialog.svelte'
  import PandocDialog from './features/pandoc/PandocDialog.svelte'
  import { pandoc } from './features/pandoc/pandoc.svelte'
  import ImportDialog from './features/import/ImportDialog.svelte'
  import { importer } from './features/import/importer.svelte'
  import { headingNumbering } from './features/export/numbering.svelte'
  import { zotero } from './features/zotero/zotero.svelte'
  import { backup } from './features/history/backup.svelte'
  import HistoryDialog from './features/history/HistoryDialog.svelte'
  import ConflictsDialog from './features/conflicts/ConflictsDialog.svelte'
  import { conflicts } from './features/conflicts/conflicts.svelte'
  import SynonymDialog from './features/editor/SynonymDialog.svelte'
  import SettingsDialog from './features/settings/SettingsDialog.svelte'
  import { models } from './features/models/models.svelte'
  import { passages } from './features/passages/passages.svelte'
  import { questions } from './features/questions/questions.svelte'
  import { settings } from './features/settings/settings.svelte'
  import Dialogs from './ui/Dialogs.svelte'
  import Guarded from './ui/Guarded.svelte'
  import { exporting } from './features/export/export.svelte'
  import { history } from './features/history/history.svelte'
  import MenuHost from './ui/MenuHost.svelte'
  import Toast from './ui/Toast.svelte'
  import { initWindowChrome } from './lib/windowChrome'
  import { initAppMenu } from './lib/appMenu.svelte'
  import { modalOpen } from './lib/modal'

  onMount(() => {
    initWindowChrome()
    proof.init()
    backup.init()
    zotero.init()
    passages.init()
    models.init()
    questions.init(() => project.opened)
    conflicts.init()
    void project.init().then(() => void conflicts.refresh())
    window.api.on.app.settingsRequested(() => settings.show())
    // Versions that could no longer be read: said once, and it stays long enough to be read.
    window.api.on.history.setAside(({ folder }) =>
      notify('error', i18n.t('history.setAside', { folder }), 30_000),
    )
    return initAppMenu()
  })

  // What belongs to one project and is not in its snapshot is read when a project opens, also
  // when it takes the place of another (this depends on which project is open, not on its
  // changes): the numbering of the export's template, which the cross-reference chips follow, the
  // state of its backup (on the welcome screen there is none to ask about), and its dictionary.
  const hasProject = $derived(project.snapshot !== null)
  $effect(() => {
    void project.opened
    if (hasProject) void headingNumbering.refresh()
    else headingNumbering.reset()
    void backup.projectChanged(hasProject)
    proof.projectChanged()
  })

  // Everywhere the text is drawn (the sheet, a note, a cell) its passages in quotation marks are
  // marked; whether they have a colour is one switch at the top of the page.
  $effect(() => {
    document.documentElement.toggleAttribute('data-color-quoted', ui.colorQuoted)
  })

  // Without a project the window is the small fixed launcher of the welcome page; main starts it so
  // when nothing is open, and this follows a project opening and closing. The settings need more room
  // than it has: it is larger while they are open.
  $effect(() => {
    if (project.ready)
      void window.api.app.setWindowMode({ launcher: !hasProject, roomy: settings.open })
  })

  function onKeydown(event: KeyboardEvent): void {
    // The window's commands wait while a dialog is open over it.
    if (modalOpen()) return
    for (const command of allCommands()) {
      if (
        command.shortcut &&
        !command.inEditor &&
        (command.available?.() ?? true) &&
        matches(event, command.shortcut)
      ) {
        event.preventDefault()
        command.run()
        return
      }
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<!-- The window itself: out of reach while a dialog is open over it (`lib/modal.ts`). -->
<div class="window" data-window>
  {#if project.ready}
    {#if project.snapshot}
      <Toolbar />
      <div class="shell">
        {#if ui.outlineVisible || ui.groupsVisible || ui.sheetsVisible}
          <Guarded pane><Sidebar /></Guarded>
        {/if}
        <Guarded pane><EditorPane /></Guarded>
        {#if rightSidebarShown()}
          <Guarded pane><RightSidebar /></Guarded>
        {/if}
      </div>
      <StatusBar />
    {:else}
      <Welcome />
    {/if}
  {/if}
</div>
{#if !project.snapshot}
  <!-- Without the toolbar, a strip at the top moves the window (macOS, title bar merged). -->
  <div class="drag-strip" aria-hidden="true"></div>
{/if}

<MenuHost />
<Dialogs />
<Guarded onfail={() => void exporting.close()}><ExportDialog /></Guarded>
<Guarded onfail={() => pandoc.close()}><PandocDialog /></Guarded>
<Guarded onfail={() => importer.close()}><ImportDialog /></Guarded>
<Guarded onfail={() => history.close()}><HistoryDialog /></Guarded>
<Guarded onfail={() => conflicts.close()}><ConflictsDialog /></Guarded>
<Guarded><SynonymDialog /></Guarded>
<Guarded onfail={() => settings.close()}><SettingsDialog /></Guarded>
<Toast />
<SizePicker />
<LinkField />
<GroupEditor />

<style>
  /* No box of its own: its parts are laid out as the app's. */
  .window {
    display: contents;
  }
  .shell {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  :global(#app) {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
</style>
