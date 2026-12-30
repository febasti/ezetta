import { isExcerpt } from '@core/project/paths'
import { nextHeadingStyle } from '@core/typst/edit'
import { GRID_PICKER } from '@core/typst/figureGrids'
import { i18n } from '../../i18n/i18n.svelte'
import type { MessageKey } from '../../i18n/translate'
import { allCommands } from '../../lib/commands'
import { shortcutText } from '../../lib/shortcutText'
import type { Shortcut } from '../../lib/commands'
import { openDropdown } from '../../lib/menu.svelte'
import type { MenuItem } from '../../lib/menu.svelte'
import { toolbar } from '../../lib/toolbar.svelte'
import { hiddenTools, TOOLBAR_GROUPS } from '../../lib/toolbarLayout'
import type { ToolbarGroupId, ToolId } from '../../lib/toolbarLayout'
import {
  proofActive,
  setGroupsVisible,
  setOutlineVisible,
  setRightSidebarVisible,
  setSheetsVisible,
  showRightTab,
  toggleRightSidebar,
  ui,
  rightSidebarShown,
} from '../../lib/ui.svelte'
import type { IconName } from '../../ui/Icon.svelte'
import { editorCommands, styleCommandId } from '../editor/editorCommands'
import type { EditorCommandId } from '../editor/editorCommands'
import { editor } from '../editor/editorSession.svelte'
import { search } from '../editor/search.svelte'
import { exporting } from '../export/export.svelte'
import { project } from '../sidebar/project.svelte'

/** One tool of the toolbar as it is now: how it looks and what it does. */
export interface Tool {
  icon: IconName
  /** Its name: beside the symbol where the writer wants it, and for screen readers. */
  label: string
  /** The tooltip. */
  title: string
  pressed?: boolean
  /** It shows or hides a part of the window: its state is drawn without the accent. */
  shows?: boolean
  disabled?: boolean
  shortcut?: Shortcut | undefined
  /** The entries of a tool that opens a menu. */
  menu?: () => MenuItem[]
  /** Opens something of its own below the button (the table's size picker): it has a chevron too. */
  opens?: boolean
  /** What a click does; `anchor` is the button clicked. Not used by a tool with a menu. */
  run: (anchor: HTMLElement) => void
}

/** Opens the size picker under `anchor`, a tool's button. */
function openSizePicker(
  anchor: HTMLElement,
  request: Omit<NonNullable<typeof ui.sizePicker>, 'x' | 'y' | 'opener'>,
): void {
  const rect = anchor.getBoundingClientRect()
  ui.sizePicker = { x: rect.left, y: rect.bottom + 2, opener: anchor, ...request }
}

/** The formats in the format menu, with the key of each in the caret's format state. */
const FORMAT_TOOLS = [
  { id: 'superscript', formats: 'superscript', icon: 'superscript' },
  { id: 'subscript', formats: 'subscript', icon: 'subscript' },
  { id: 'smallcaps', formats: 'smallcaps', icon: 'letter-case' },
] as const

/** Text tools need an open sheet in the editor. */
const canEdit = (): boolean => project.mode === 'editor' && editor.path !== null

const command = (id: EditorCommandId) => editorCommands.find((c) => c.id === id)!

/** A name with the shortcut it has, for a tooltip. */
const withShortcut = (label: string, shortcut: Shortcut | undefined): string =>
  shortcut ? `${label} (${shortcutText(shortcut)})` : label

/** What an editor command's tool has in common: its tooltip, its shortcut, and running it. */
function text(id: EditorCommandId, icon: IconName, label: string, pressed?: boolean): Tool {
  const { label: name, shortcut } = command(id)
  return {
    icon,
    label,
    title: withShortcut(name(), shortcut),
    shortcut,
    disabled: !canEdit(),
    ...(pressed === undefined ? {} : { pressed: canEdit() && pressed }),
    run: () => editor.run(id),
  }
}

/** A tool for one of the app's commands that is not the editor's own. */
function app(id: string, icon: IconName, label: string): Tool {
  const found = allCommands().find((c) => c.id === id)!
  return {
    icon,
    label,
    title: withShortcut(found.label(), found.shortcut),
    shortcut: found.shortcut,
    run: () => found.run(),
  }
}

/** The tool as it is now. It reads the stores, so a component that calls it follows them. */
export function toolFor(id: ToolId): Tool {
  switch (id) {
    case 'groups':
      return {
        icon: 'folder',
        label: i18n.t('sidebar.groups'),
        title: i18n.t('toolbar.groupsTitle'),
        pressed: ui.groupsVisible && !ui.outlineVisible,
        shows: true,
        run: () => setGroupsVisible(ui.outlineVisible || !ui.groupsVisible),
      }
    case 'sheets':
      return {
        icon: 'file',
        label: i18n.t('sidebar.sheets'),
        title: i18n.t('toolbar.sheetsTitle'),
        pressed: ui.sheetsVisible && !ui.outlineVisible,
        shows: true,
        run: () => setSheetsVisible(ui.outlineVisible || !ui.sheetsVisible),
      }
    case 'outline':
      return {
        ...app('toggleOutline', 'list-tree', i18n.t('toolbar.outline')),
        pressed: ui.outlineVisible,
        shows: true,
        run: () => setOutlineVisible(!ui.outlineVisible),
      }
    case 'undo':
    case 'redo':
      return {
        ...text(id, id, i18n.t(`toolbar.${id}`)),
        disabled: !canEdit() || !(id === 'undo' ? editor.canUndo : editor.canRedo),
      }
    case 'heading': {
      const { kind } = editor.paragraph
      return {
        // The button shows the level of the heading the caret is in.
        icon:
          editor.paragraph.kind === 'heading' && editor.paragraph.level >= 1
            ? (`heading-${Math.min(editor.paragraph.level, 4)}` as IconName)
            : 'heading',
        label: i18n.t('toolbar.heading'),
        title: i18n.t('toolbar.headingTitle'),
        disabled: !canEdit(),
        pressed: canEdit() && kind === 'heading',
        run: () => editor.run(styleCommandId(nextHeadingStyle(editor.paragraph))),
      }
    }
    case 'emphasis':
      return text('emphasis', 'italic', i18n.t('toolbar.emphasis'), editor.formats.emphasis)
    case 'strong':
      return text('strong', 'bold', i18n.t('toolbar.strong'), editor.formats.strong)
    case 'format':
      return {
        icon: 'typography',
        label: i18n.t('toolbar.format'),
        title: i18n.t('toolbar.formatTitle'),
        disabled: !canEdit(),
        pressed:
          canEdit() &&
          (editor.formats.subscript || editor.formats.superscript || editor.formats.smallcaps),
        menu: () =>
          FORMAT_TOOLS.map(({ id, formats, icon }) => ({
            icon,
            label: command(id).label(),
            checked: editor.formats[formats],
            onselect: () => editor.run(id),
          })),
        run: () => undefined,
      }
    case 'link':
      return text('link', 'link', i18n.t('toolbar.link'))
    case 'list': {
      const { kind } = editor.paragraph
      const entry = (
        style: 'bullet' | 'numbered' | 'term',
        icon: IconName,
        label: string,
      ): MenuItem => ({
        icon,
        label,
        checked: editor.paragraph.kind === style,
        shortcut: command(`style-${style}`).shortcut,
        onselect: () => editor.run(`style-${style}`),
      })
      return {
        icon: 'list-numbers',
        label: i18n.t('toolbar.list'),
        title: i18n.t('toolbar.listTitle'),
        disabled: !canEdit(),
        pressed: canEdit() && (kind === 'bullet' || kind === 'numbered' || kind === 'term'),
        menu: () => [
          entry('bullet', 'list', i18n.t('list.bullet')),
          entry('numbered', 'list-numbers', i18n.t('list.numbered')),
          entry('term', 'list-details', i18n.t('list.term')),
        ],
        run: () => undefined,
      }
    }
    case 'quote': {
      const { kind } = editor.paragraph
      return {
        icon: 'quote',
        label: i18n.t('toolbar.quote'),
        title: i18n.t('toolbar.quote'),
        disabled: !canEdit(),
        pressed: canEdit() && (kind === 'quote' || kind === 'epigraph'),
        menu: () => [
          {
            icon: 'blockquote',
            label: i18n.t('quote.block'),
            checked: editor.paragraph.kind === 'quote',
            onselect: () => editor.run('style-quote'),
          },
          {
            icon: 'align-right',
            label: i18n.t('quote.epigraph'),
            checked: editor.paragraph.kind === 'epigraph',
            onselect: () => editor.run('style-epigraph'),
          },
        ],
        run: () => undefined,
      }
    }
    case 'citation':
      return text('citation', 'citation', i18n.t('toolbar.citation'))
    case 'crossRef':
      return {
        ...text('cross-reference', 'tag', i18n.t('toolbar.crossRef')),
        // An excerpt is no part of the document and refers to nothing in it.
        disabled: !canEdit() || isExcerpt(editor.path ?? ''),
      }
    case 'footnote':
      return text('footnote', 'asterisk', i18n.t('toolbar.footnote'))
    case 'table':
      return {
        icon: 'table',
        label: i18n.t('toolbar.table'),
        title: i18n.t('cmd.table'),
        disabled: !canEdit(),
        opens: true,
        run: (anchor) =>
          openSizePicker(anchor, {
            most: { rows: 8, columns: 8 },
            start: { rows: 3, columns: 3 },
            labels: {
              title: i18n.t('table.pickerTitle'),
              grid: i18n.t('table.pickerGrid'),
              size: (rows, columns) => i18n.t('table.size', { rows, columns }),
            },
            pick: (rows, columns) => editor.insertTable(rows, columns),
          }),
      }
    case 'image':
      return {
        icon: 'image',
        label: i18n.t('toolbar.image'),
        title: withShortcut(command('figure').label(), command('figure').shortcut),
        disabled: !canEdit(),
        menu: () => [
          {
            icon: 'text-caption',
            label: i18n.t('image.insertFigure'),
            onselect: () => editor.run('figure'),
          },
          {
            icon: 'image',
            label: i18n.t('image.insertInline'),
            onselect: () => editor.run('inline-image'),
          },
          // An image grid: its rows and columns are chosen from a grid of sizes that opens beside
          // the entry, as a table's size is chosen under its tool.
          {
            icon: 'layout-grid',
            label: i18n.t('image.insertGrid'),
            sizes: {
              most: GRID_PICKER,
              start: { rows: 1, columns: 2 },
              labels: {
                title: i18n.t('figureGrid.pickerTitle'),
                grid: i18n.t('figureGrid.pickerGrid'),
                size: (rows, columns) => i18n.t('figureGrid.size', { rows, columns }),
              },
              pick: (rows, columns) => editor.insertFigureGrid(rows, columns),
            },
          },
        ],
        run: () => undefined,
      }
    case 'formula':
      return {
        icon: 'formula',
        label: i18n.t('toolbar.formula'),
        title: withShortcut(command('formula').label(), command('formula').shortcut),
        disabled: !canEdit(),
        menu: () => [
          {
            icon: 'formula',
            label: i18n.t('formula.insertInline'),
            onselect: () => editor.run('formula'),
          },
          {
            icon: 'math',
            label: i18n.t('formula.insertDisplay'),
            onselect: () => editor.run('formula-display'),
          },
        ],
        run: () => undefined,
      }
    case 'code':
      return {
        icon: 'code',
        label: i18n.t('toolbar.code'),
        title: withShortcut(command('code').label(), command('code').shortcut),
        disabled: !canEdit(),
        pressed: canEdit() && editor.code !== null,
        menu: () => [
          {
            icon: 'code',
            label: i18n.t('code.insertInline'),
            checked: editor.code === 'inline',
            shortcut: command('code').shortcut,
            onselect: () => editor.run('code'),
          },
          {
            icon: 'code-block',
            label: i18n.t('code.insertBlock'),
            checked: editor.code === 'block',
            onselect: () => editor.run('code-block'),
          },
        ],
        run: () => undefined,
      }
    case 'divider':
      return text('divider', 'separator', i18n.t('toolbar.divider'))
    case 'lineBreak':
      return text('line-break', 'line-break', i18n.t('toolbar.lineBreak'))
    case 'highlight':
      return text('highlight', 'highlighter', i18n.t('toolbar.highlight'), editor.formats.highlight)
    case 'comment':
      return text('comment', 'comment', i18n.t('toolbar.comment'))
    case 'proof':
      return {
        ...app('proofShow', 'spellcheck', i18n.t('toolbar.proof')),
        pressed: proofActive(),
        shows: true,
        run: () => (proofActive() ? setRightSidebarVisible(false) : showRightTab('proof')),
      }
    case 'search':
      return {
        ...app('findReplace', 'search', i18n.t('toolbar.search')),
        pressed: canEdit() && search.open,
        shows: true,
        disabled: !canEdit(),
        run: () => (search.open ? search.close() : search.show(true)),
      }
    case 'export':
      return {
        ...app('export', 'file-export', i18n.t('toolbar.export')),
        run: () => void exporting.show(),
      }
    case 'more':
      return {
        icon: 'more',
        label: i18n.t('toolbar.more'),
        title: i18n.t('toolbar.moreTitle'),
        opens: true,
        run: (anchor) => openDropdown(anchor, () => moreItems(anchor)),
      }
    case 'sidebar':
      return {
        icon: 'panel-right',
        label: i18n.t('toolbar.sidebar'),
        title: i18n.t('cmd.sidebar'),
        pressed: rightSidebarShown(),
        shows: true,
        run: toggleRightSidebar,
      }
  }
}

/**
 * Three tools stand elsewhere in the menu than in the toolbar, where they are told by their place:
 * under a heading that says what they are, and with a name that says what they do.
 */
const IN_MORE: Partial<Record<ToolId, { group?: ToolbarGroupId | 'project'; label?: MessageKey }>> =
  {
    outline: { group: 'view' },
    export: { group: 'project', label: 'project.export' },
    proof: { label: 'toolbar.proof.more' },
  }

/** What is hidden, by the headings of the menu, in their order; the project's comes last. */
function hiddenByHeading(): { group: ToolbarGroupId | 'project'; tools: ToolId[] }[] {
  const hidden = hiddenTools(toolbar.choices).flatMap(({ tools, group }) =>
    tools.map((id) => ({ id, group: IN_MORE[id]?.group ?? group })),
  )
  return [...TOOLBAR_GROUPS.map(({ id }) => id), 'project' as const]
    .map((group) => ({ group, tools: hidden.filter((tool) => tool.group === group) }))
    .filter(({ tools }) => tools.length > 0)
    .map(({ group, tools }) => ({ group, tools: tools.map(({ id }) => id) }))
}

/**
 * The "More" menu: everything that is not in the toolbar, under the names of the toolbar's groups.
 * A hidden tool with a menu of its own has its entries under its own name (the app's menu does not
 * nest). `anchor` is the More button, for what opens something of its own.
 */
export function moreItems(anchor: HTMLElement): MenuItem[] {
  return hiddenByHeading().flatMap(({ group, tools }) => {
    const found = tools.map((id) => {
      const label = IN_MORE[id]?.label
      return label ? { ...toolFor(id), label: i18n.t(label) } : toolFor(id)
    })
    const single = found.filter((tool) => !tool.menu)
    const items: MenuItem[] =
      single.length > 0 ? [{ heading: true, label: i18n.t(`toolbar.${group}`) }] : []
    for (const tool of single)
      items.push({
        icon: tool.icon,
        label: tool.icon === 'table' ? i18n.t('toolbar.tableInsert') : tool.label,
        disabled: tool.disabled === true,
        ...(tool.pressed ? { checked: true } : {}),
        ...(tool.shortcut ? { shortcut: tool.shortcut } : {}),
        onselect: () => tool.run(anchor),
      })
    for (const tool of found) {
      if (!tool.menu) continue
      items.push({ heading: true, label: tool.label })
      items.push(
        ...tool.menu().map(({ checked, ...item }) => ({
          ...item,
          ...(checked ? { checked } : {}),
          disabled: tool.disabled === true,
        })),
      )
    }
    return items
  })
}

/** Whether anything is left for the "More" menu. */
export const hasMore = (): boolean => hiddenTools(toolbar.choices).length > 0
