import { syntaxTree } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'
import { thesaurusLanguage } from '@core/thesaurus/lookup'
import { markAt, markChoices, setMark } from '@core/typst/quoteTyping'
import type { MarkAt, MarkChoice } from '@core/typst/quoteTyping'
import { chosenBlock, excerptField, isExcerptText } from '../../editor/excerptState'
import { passageTools, runPassageTool } from '../../editor/excerptTools'
import { quoteConfig } from '../../editor/quoteState'
import { sourceText } from '../../editor/source'
import { i18n } from '../../i18n/i18n.svelte'
import type { MenuItem } from '../../lib/menu.svelte'
import { popupContextMenu } from '../../lib/menu.svelte'
import { setShowSource, ui } from '../../lib/ui.svelte'
import { fits } from '../passages/fits.svelte'
import { questions } from '../questions/questions.svelte'
import { passages } from '../passages/passages.svelte'
import { proof } from '../proof/proof.svelte'
import { editorCommands, paragraphMenu, runEditorCommand } from './editorCommands'
import type { EditorCommandId } from './editorCommands'
import { editor } from './editorSession.svelte'
import { synonymDialog } from './thesaurus.svelte'
import { wordInContext } from './synonyms'
import type { WordInContext } from './synonyms'

/** A command of the editor as a menu item, with its shortcut. */
function command(view: EditorView, id: EditorCommandId, checked?: boolean): MenuItem {
  const found = editorCommands.find((c) => c.id === id)!
  return {
    label: found.label(),
    ...(found.shortcut ? { shortcut: found.shortcut } : {}),
    ...(checked !== undefined ? { checked } : {}),
    onselect: () => {
      view.focus()
      runEditorCommand(view, id)
    },
  }
}

/** The system's own cut, copy, paste, and select all; the app's own menu does them by hand. */
const clipboard = (
  view: EditorView | null,
  role: 'cut' | 'copy' | 'paste' | 'selectAll',
  label: string,
  disabled: boolean,
  fallback: () => void,
): MenuItem => ({
  label,
  role,
  disabled,
  onselect: () => {
    view?.focus()
    fallback()
  },
})

/**
 * What a quotation mark under the pointer can be: set by Typst (Automatisch, with what it makes of
 * the mark), a fixed opening or closing mark of the project's kind, an apostrophe, or straight.
 */
function quoteMarkItems(view: EditorView, mark: MarkAt): MenuItem[] {
  const marks = view.state.facet(quoteConfig).marks
  const { role } = mark
  const label = (choice: MarkChoice): string =>
    choice !== 'auto'
      ? i18n.t(`quoteMark.${choice}`)
      : role
        ? i18n.t('quoteMark.auto', { role: i18n.t(`quoteMark.role.${role}`) })
        : i18n.t('quoteMark.automatic')
  const checked = (choice: MarkChoice): boolean =>
    choice === 'auto' ? mark.state === 'auto' : mark.state === choice
  return [
    { label: i18n.t(mark.double ? 'quoteMark.double' : 'quoteMark.single'), disabled: true },
    ...markChoices(mark).map((choice): MenuItem => ({
      label: label(choice),
      checked: checked(choice),
      onselect: () => {
        view.focus()
        if (checked(choice)) return
        view.dispatch({ changes: setMark(mark, choice, marks), userEvent: 'input.format' })
      },
    })),
    { separator: true },
  ]
}

/** What a right click at `pos` offers: the issue under it first, then editing, format, and insert. */
export function editorMenuItems(
  view: EditorView,
  pos: number | null,
  word: WordInContext | null = null,
  quoteMark: MarkAt | null = null,
): MenuItem[] {
  const { empty } = view.state.selection.main
  const issue = pos === null ? undefined : editor.issues.find((i) => i.from <= pos && pos <= i.to)
  const items: MenuItem[] = []
  if (quoteMark && !view.state.readOnly) items.push(...quoteMarkItems(view, quoteMark))

  if (issue) {
    for (const value of issue.replacements.slice(0, 4))
      items.push({ label: value, onselect: () => editor.applyIssue(issue, value) })
    if (issue.replacements.length === 0) items.push({ label: issue.shortMessage, disabled: true })
    if (issue.category === 'spelling')
      items.push({
        label: i18n.t('proof.addToProject'),
        onselect: () => void proof.addWord('project', issue.text),
      })
    items.push(
      { label: i18n.t('proof.ignore'), onselect: () => proof.ignore(issue) },
      { separator: true },
    )
  }

  // Synonyms for the word open in a dialog, which looks them up (the first lookup starts the
  // helper, so the menu itself never waits). Not in a language without a thesaurus.
  if (word && thesaurusLanguage(proof.settings.language))
    items.push(
      { label: i18n.t('thesaurus.menu'), onselect: () => synonymDialog.open(view, word) },
      ...(passages.ready ? [] : [{ separator: true as const }]),
    )
  if (passages.ready)
    items.push(
      {
        label: i18n.t(empty ? 'fits.menu' : 'fits.menu.selection'),
        onselect: () => void fits.ask(),
      },
      { separator: true },
    )

  if (questions.ready) items.push(command(view, 'question'), { separator: true })

  items.push(
    { ...command(view, 'undo'), disabled: !editor.canUndo },
    { ...command(view, 'redo'), disabled: !editor.canRedo },
    { separator: true },
    clipboard(view, 'cut', i18n.t('edit.cut'), empty, () => document.execCommand('cut')),
    clipboard(view, 'copy', i18n.t('edit.copy'), empty, () => document.execCommand('copy')),
    clipboard(view, 'paste', i18n.t('edit.paste'), false, () => document.execCommand('paste')),
    clipboard(view, 'selectAll', i18n.t('edit.selectAll'), false, () =>
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } }),
    ),
    { separator: true },
    command(view, 'emphasis', editor.formats.emphasis),
    command(view, 'strong', editor.formats.strong),
    command(view, 'link'),
    { label: i18n.t('toolbar.paragraph'), submenu: paragraphMenu(view, editor.paragraph) },
    {
      label: i18n.t('toolbar.insert'),
      submenu: [
        command(view, 'footnote'),
        command(view, 'citation'),
        ...(isExcerptText(view.state) ? [] : [command(view, 'cross-reference')]),
        command(view, 'figure'),
        command(view, 'inline-image'),
        command(view, 'figure-grid'),
        command(view, 'table'),
        command(view, 'formula'),
        command(view, 'formula-display'),
        command(view, 'code-block'),
        command(view, 'divider'),
        command(view, 'comment'),
      ],
    },
    { separator: true },
    {
      label: i18n.t('toolbar.source'),
      checked: ui.showSource,
      onselect: () => setShowSource(!ui.showSource),
    },
  )
  return items
}

/**
 * The context menu of the text, as the system's own. A right click outside the selection
 * puts the caret there first, so the menu is about what was clicked.
 */
export function openEditorContextMenu(view: EditorView, event: MouseEvent): void {
  event.preventDefault()
  // A field inside a widget (a table cell, a caption) is a text field: it gets the editing items only.
  if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) {
    const field = event.target
    const none = field.selectionStart === field.selectionEnd
    void popupContextMenu(
      event.clientX,
      event.clientY,
      [
        clipboard(null, 'cut', i18n.t('edit.cut'), none, () => document.execCommand('cut')),
        clipboard(null, 'copy', i18n.t('edit.copy'), none, () => document.execCommand('copy')),
        clipboard(null, 'paste', i18n.t('edit.paste'), false, () => document.execCommand('paste')),
        clipboard(null, 'selectAll', i18n.t('edit.selectAll'), false, () => field.select()),
      ],
      field,
    )
    return
  }
  // A quotation mark drawn by the editor is found by its element, a fixed one by the text.
  const drawn = event.target instanceof Element ? event.target.closest('.cm-smart-quote') : null
  const pos = drawn
    ? view.posAtDOM(drawn)
    : view.posAtCoords({ x: event.clientX, y: event.clientY })
  const { from, to } = view.state.selection.main
  if (pos !== null && (pos < from || pos > to) && !view.state.readOnly)
    view.dispatch({ selection: { anchor: pos } })
  if (chosenBlock(view.state) && !ui.showSource) {
    void popupContextMenu(event.clientX, event.clientY, passageItems(view), view.contentDOM)
    return
  }
  const context = pos === null || view.state.readOnly ? null : wordInContext(view, pos)
  const under = drawn && pos !== null ? pos : charUnder(view, event, pos)
  const state = view.state
  const quoteMark =
    under === null || ui.showSource
      ? null
      : markAt(syntaxTree(state), sourceText(state), under, state.facet(quoteConfig).marks)
  void showMenu(view, event, pos, context, quoteMark)
}

/** What can be done with a passage of an excerpt. Its words are the source's, so there is no cutting. */
function passageItems(view: EditorView): MenuItem[] {
  const block = chosenBlock(view.state)
  const passage = block && view.state.field(excerptField)?.passages[block.passage]
  if (!passage) return []
  return passageTools(view.state, passage).map(({ id, label, disabled }): MenuItem => ({
    label,
    disabled,
    onselect: () => runPassageTool(view, id),
  }))
}

/** The character under the pointer: the one after `pos` or the one before it, or none. */
function charUnder(view: EditorView, event: MouseEvent, pos: number | null): number | null {
  if (pos === null) return null
  for (const at of [pos, pos - 1]) {
    if (at < 0 || at >= view.state.doc.length) continue
    const start = view.coordsAtPos(at, 1)
    const end = view.coordsAtPos(at + 1, -1)
    if (!start || !end || start.top !== end.top) continue
    if (
      event.clientX >= Math.min(start.left, end.left) &&
      event.clientX <= Math.max(start.left, end.left) &&
      event.clientY >= start.top &&
      event.clientY <= start.bottom
    )
      return at
  }
  return null
}

async function showMenu(
  view: EditorView,
  event: MouseEvent,
  pos: number | null,
  word: WordInContext | null,
  quoteMark: MarkAt | null,
): Promise<void> {
  await popupContextMenu(
    event.clientX,
    event.clientY,
    editorMenuItems(view, pos, word, quoteMark),
    view.contentDOM,
  )
}
