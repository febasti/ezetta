import { modalOpen } from './modal'
import { redo, undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import type { AppMenu, AppMenuItem } from '@shared/menu'
import { ON_HAIKU } from '@shared/system'
import { i18n } from '../i18n/i18n.svelte'
import type { MessageKey } from '../i18n/translate'
import { editor } from '../features/editor/editorSession.svelte'
import { split } from '../features/editor/split.svelte'
import { allCommands } from './commands'
import type { Command } from './commands'
import { isMac, toAccelerator } from './shortcut'
import { rightSidebarShown, ui } from './ui.svelte'

/**
 * The menu bar on macOS and Haiku: every command of the app in the places a user of the system looks
 * for it (on a Mac Ablage, Bearbeiten, Format, Einfügen, Darstellung, Fenster, Hilfe; Haiku has no
 * menu of the app itself, so its entries are in Datei; what needs Pandoc is grey, which has no package
 * there). It is described here, from the
 * commands of `commands.ts`, and sent to the main process whenever a label, a state or the
 * language changes; a chosen item comes back as its command's id. The keys stay the page's: a
 * shortcut reaches the menu only when the page did not handle it.
 */

type Role = NonNullable<AppMenuItem['role']>

type Entry =
  | 'separator'
  /** A command; `checked` makes it a checkbox, `radio` one of a group; `never` keeps it grey. */
  | {
      command: string
      label?: MessageKey
      checked?: () => boolean
      radio?: boolean
      never?: boolean
    }
  /** One of the system's own items, with the label in the app's language. */
  | { role: Role; label: () => string }
  | { submenu: MessageKey; entries: Entry[] }

const appName = (): string => document.title || 'Ezetta'

/** Undo and redo of the place being typed in: an editor's own history, or the field's. */
const UNDO = 'menu-undo'
const REDO = 'menu-redo'

type Layout = { label: MessageKey | 'app'; role?: 'window' | 'help'; entries: Entry[] }[]

/** The styles of a paragraph, the same on both systems. */
const PARAGRAPH: Entry = {
  submenu: 'menu.paragraph',
  entries: [
    { command: 'editor-style-text' },
    { command: 'editor-style-heading-1' },
    { command: 'editor-style-heading-2' },
    { command: 'editor-style-heading-3' },
    { command: 'editor-style-heading-4' },
    'separator',
    { command: 'editor-style-bullet' },
    { command: 'editor-style-numbered' },
    { command: 'editor-style-term' },
    'separator',
    { command: 'editor-style-quote' },
    { command: 'editor-style-epigraph' },
  ],
}

/**
 * Haiku's menus. A name does not repeat its menu's ("Fußnote" in Einfügen), and the window's own
 * entries (minimize, zoom) are not here: its title tab has them.
 */
function haikuLayout(): Layout {
  const tab = (shown: 'literature' | 'proof' | 'stats' | 'notes'): Entry => ({
    command: `${shown}Show`,
    label: `right.tab.${shown}`,
  })
  return [
    {
      label: 'menu.haiku.file',
      entries: [
        { command: 'newProject' },
        { command: 'openProject' },
        { command: 'closeProject' },
        'separator',
        { command: 'newSheet' },
        { command: 'newGroup' },
        'separator',
        { command: 'titelei' },
        { command: 'history' },
        'separator',
        { command: 'export' },
        { command: 'exportPandoc', never: true },
        { command: 'importDocument', never: true },
        'separator',
        { command: 'settings' },
        { command: 'about', label: 'menu.haiku.about' },
        'separator',
        { role: 'quit', label: () => i18n.t('menu.haiku.quit') },
      ],
    },
    {
      label: 'menu.edit',
      entries: [
        { command: UNDO, label: 'cmd.undo' },
        { command: REDO, label: 'cmd.redo' },
        'separator',
        { role: 'cut', label: () => i18n.t('menu.cut') },
        { role: 'copy', label: () => i18n.t('menu.copy') },
        { role: 'paste', label: () => i18n.t('menu.haiku.paste') },
        { role: 'selectAll', label: () => i18n.t('menu.haiku.selectAll') },
        'separator',
        { command: 'find', label: 'menu.haiku.find' },
        { command: 'findReplace', label: 'menu.haiku.replace' },
        { command: 'findNext' },
        { command: 'findPrevious' },
      ],
    },
    {
      label: 'menu.format',
      entries: [
        { command: 'editor-strong', label: 'toolbar.strong' },
        { command: 'editor-emphasis', label: 'toolbar.emphasis' },
        { command: 'editor-highlight', label: 'toolbar.highlight' },
        'separator',
        { command: 'editor-superscript' },
        { command: 'editor-subscript' },
        { command: 'editor-smallcaps' },
        { command: 'editor-code' },
        'separator',
        { command: 'editor-link', label: 'toolbar.link' },
        PARAGRAPH,
        { command: 'editor-quote-inline' },
      ],
    },
    {
      label: 'menu.insert',
      entries: [
        { command: 'editor-footnote', label: 'toolbar.footnote' },
        { command: 'editor-citation', label: 'menu.haiku.citation' },
        { command: 'editor-cross-reference', label: 'menu.haiku.crossReference' },
        'separator',
        { command: 'editor-figure', label: 'menu.haiku.figure' },
        { command: 'editor-inline-image', label: 'menu.haiku.inlineImage' },
        { command: 'editor-figure-grid', label: 'menu.haiku.figureGrid' },
        { command: 'editor-table', label: 'toolbar.table' },
        'separator',
        { command: 'editor-formula', label: 'toolbar.formula' },
        { command: 'editor-formula-display', label: 'menu.haiku.formulaDisplay' },
        'separator',
        { command: 'editor-comment', label: 'toolbar.comment' },
      ],
    },
    {
      label: 'menu.haiku.view',
      entries: [
        { command: 'toggleGroups', label: 'menu.groups', checked: () => ui.groupsVisible },
        { command: 'toggleSheets', label: 'menu.sheets', checked: () => ui.sheetsVisible },
        { command: 'toggleOutline', label: 'menu.outline', checked: () => ui.outlineVisible },
        'separator',
        { command: 'split', label: 'menu.haiku.split', checked: () => split.other !== null },
        'separator',
        { command: 'sidebar', label: 'menu.haiku.sidebar', checked: () => rightSidebarShown() },
        tab('literature'),
        tab('proof'),
        tab('stats'),
        tab('notes'),
        'separator',
        { command: 'showSource', label: 'menu.source', checked: () => ui.showSource },
        { command: 'toolbarCustomize' },
      ],
    },
  ]
}

function macLayout(): Layout {
  const name = { name: appName() }
  return [
    {
      label: 'app',
      entries: [
        { command: 'about' },
        'separator',
        { command: 'settings' },
        'separator',
        { role: 'services', label: () => i18n.t('menu.app.services') },
        'separator',
        { role: 'hide', label: () => i18n.t('menu.app.hide', name) },
        { role: 'hideOthers', label: () => i18n.t('menu.app.hideOthers') },
        { role: 'unhide', label: () => i18n.t('menu.app.unhide') },
        'separator',
        { role: 'quit', label: () => i18n.t('menu.app.quit', name) },
      ],
    },
    {
      label: 'menu.file',
      entries: [
        { command: 'newProject' },
        { command: 'openProject' },
        { command: 'closeProject' },
        'separator',
        { command: 'newSheet' },
        { command: 'newGroup' },
        'separator',
        { command: 'titelei' },
        { command: 'history' },
        'separator',
        { command: 'export' },
        { command: 'exportPandoc' },
        { command: 'importDocument' },
      ],
    },
    {
      label: 'menu.edit',
      entries: [
        { command: UNDO, label: 'menu.undo' },
        { command: REDO, label: 'menu.redo' },
        'separator',
        { role: 'cut', label: () => i18n.t('menu.cut') },
        { role: 'copy', label: () => i18n.t('menu.copy') },
        { role: 'paste', label: () => i18n.t('menu.paste') },
        { role: 'selectAll', label: () => i18n.t('menu.selectAll') },
        'separator',
        {
          submenu: 'menu.find',
          entries: [
            { command: 'find' },
            { command: 'findReplace' },
            { command: 'findNext' },
            { command: 'findPrevious' },
          ],
        },
      ],
    },
    {
      label: 'menu.format',
      entries: [
        { command: 'editor-strong' },
        { command: 'editor-emphasis' },
        { command: 'editor-highlight' },
        'separator',
        { command: 'editor-subscript' },
        { command: 'editor-superscript' },
        { command: 'editor-smallcaps' },
        { command: 'editor-code' },
        'separator',
        { command: 'editor-link' },
        'separator',
        PARAGRAPH,
        { command: 'editor-quote-inline' },
      ],
    },
    {
      label: 'menu.insert',
      entries: [
        { command: 'editor-footnote' },
        { command: 'editor-citation' },
        { command: 'editor-cross-reference' },
        'separator',
        { command: 'editor-figure' },
        { command: 'editor-inline-image' },
        { command: 'editor-figure-grid' },
        { command: 'editor-table' },
        'separator',
        { command: 'editor-formula' },
        { command: 'editor-formula-display' },
        'separator',
        { command: 'editor-comment' },
      ],
    },
    {
      label: 'menu.view',
      entries: [
        { command: 'toggleGroups', label: 'menu.groups', checked: () => ui.groupsVisible },
        { command: 'toggleSheets', label: 'menu.sheets', checked: () => ui.sheetsVisible },
        { command: 'toggleOutline', label: 'menu.outline', checked: () => ui.outlineVisible },
        'separator',
        { command: 'split', label: 'cmd.split', checked: () => split.other !== null },
        'separator',
        { command: 'sidebar', label: 'menu.sidebar', checked: () => rightSidebarShown() },
        { command: 'literatureShow' },
        { command: 'proofShow' },
        { command: 'statsShow' },
        { command: 'notesShow' },
        'separator',
        { command: 'showSource', label: 'menu.source', checked: () => ui.showSource },
        { command: 'toolbarCustomize' },
        'separator',
        { role: 'togglefullscreen', label: () => i18n.t('menu.fullscreen') },
      ],
    },
    {
      label: 'menu.window',
      role: 'window',
      entries: [
        { role: 'minimize', label: () => i18n.t('menu.minimize') },
        { role: 'zoom', label: () => i18n.t('menu.zoom') },
        'separator',
        { role: 'front', label: () => i18n.t('menu.front') },
      ],
    },
    {
      // Without items of its own: macOS puts its search of the menu items in this menu.
      label: 'menu.help',
      role: 'help',
      entries: [],
    },
  ]
}

/** The menu bar as it is now: labels in the app's language, each command enabled or not. */
export function describeAppMenu(): AppMenu {
  const commands: readonly Command[] = allCommands()
  const item = (entry: Entry): AppMenuItem | null => {
    if (entry === 'separator') return { type: 'separator' }
    if ('role' in entry) return { role: entry.role, label: entry.label() }
    if ('submenu' in entry)
      return {
        label: i18n.t(entry.submenu),
        submenu: entry.entries.map(item).filter((i): i is AppMenuItem => i !== null),
      }
    if (entry.command === UNDO || entry.command === REDO)
      return {
        id: entry.command,
        label: i18n.t(entry.label!),
        accelerator: entry.command === UNDO ? 'CmdOrCtrl+Z' : 'CmdOrCtrl+Shift+Z',
      }
    const command = commands.find((c) => c.id === entry.command)
    if (!command) return null
    return {
      id: command.id,
      label: entry.label ? i18n.t(entry.label, { name: appName() }) : command.label(),
      enabled: !entry.never && (command.available?.() ?? true),
      ...(entry.checked
        ? { type: entry.radio ? 'radio' : 'checkbox', checked: entry.checked() }
        : {}),
      ...(command.shortcut ? { accelerator: toAccelerator(command.shortcut) } : {}),
    }
  }
  return {
    menus: (ON_HAIKU ? haikuLayout() : macLayout()).map((top) => ({
      label: top.label === 'app' ? appName() : i18n.t(top.label),
      ...(top.role ? { role: top.role } : {}),
      items: top.entries.map(item).filter((i): i is AppMenuItem => i !== null),
    })),
  }
}

/** A field outside the editors (a dialog's input) has the focus: text commands are not for it. */
function typingElsewhere(): boolean {
  const active = document.activeElement
  if (!active || active === document.body) return false
  return (
    !active.closest('.cm-editor') && active.matches('input, textarea, select, [contenteditable]')
  )
}

/** Runs what was chosen in the menu bar (or a shortcut the page left to it). */
export function runMenuCommand(id: string): void {
  if (id === UNDO || id === REDO) {
    const host = document.activeElement?.closest<HTMLElement>('.cm-editor')
    const view = host ? EditorView.findFromDOM(host) : null
    if (view) (id === UNDO ? undo : redo)(view)
    else document.execCommand(id === UNDO ? 'undo' : 'redo')
    return
  }
  // The window's commands wait while a dialog is open over it.
  if (modalOpen()) return
  const command = allCommands().find((c) => c.id === id)
  if (!command || !(command.available?.() ?? true)) return
  // A text command acts on the sheet, never on a field of a dialog that happens to have the focus.
  if (command.id.startsWith('editor-') && (typingElsewhere() || !editor.view)) return
  command.run()
}

/** Keeps the menu bar in step with the app, on the systems that have one. Returns a function that stops it. */
export function initAppMenu(): () => void {
  if (!isMac() && !ON_HAIKU) return () => undefined
  const off = window.api.on.app.menuCommand(({ id }) => runMenuCommand(id))
  let last = ''
  const stop = $effect.root(() => {
    $effect(() => {
      const menu = describeAppMenu()
      const json = JSON.stringify(menu)
      if (json === last) return
      last = json
      void window.api.app.setMenu(menu)
    })
  })
  return () => {
    stop()
    off()
  }
}
