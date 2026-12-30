import { defaultKeymap, redo, undo } from '@codemirror/commands'
import { Annotation, EditorState, Prec } from '@codemirror/state'
import { drawSelection, EditorView, keymap } from '@codemirror/view'
import type { KeyBinding } from '@codemirror/view'
import {
  activeCiteField,
  citeConfig,
  citeField,
  citePlace,
  missingField,
} from '../../editor/citeState'
import { codeConfig, codeField } from '../../editor/codeState'
import { mathConfig, mathField } from '../../editor/mathState'
import { quoteConfig, quoteField } from '../../editor/quoteState'
import { quoteInput } from '../../editor/quoteInput'
import { labelsFacet, markupExtension, showSourceFacet } from '../../editor/markup'
import type { CellEditorHandle, CellEditorOptions } from '../../editor/tableState'
import { cspNonceExtension, noBrowserProofing } from '../../editor/theme'
import { typstLanguage } from '../../editor/typst'
import { cellElements, IN_A_CELL } from './cellElements'
import { citeEditor, citeLabelsFacet } from './citeEditor'
import { noteCompletion } from './completion'
import { toCodeMirrorKey } from '../../lib/shortcut'
import { codeKeymap, editorCommands } from './editorCommands'
import { mathEditor } from './mathEditor'
import { pasteIntoPiece, rememberCopies } from './pasteText'
import { editor } from './editorSession.svelte'
import { countSelectedWords } from './selectedWords.svelte'

/** Marks a change the sheet sent to the cell's editor, which is not typing. */
const fromDocument = Annotation.define<boolean>()

// The editor sits inside the sheet's editor, so the sheet's theme (a column width and a large
// bottom padding for the writing surface) also reaches it. The doubled selector (`&.cm-editor`)
// makes these rules win over them. The type is the cell's: nothing is set here but inherited.
const cellTheme = EditorView.theme({
  '&': { backgroundColor: 'transparent', color: 'inherit' },
  '&.cm-focused': { outline: 'none' },
  '&.cm-editor .cm-scroller': {
    fontFamily: 'inherit',
    fontSize: 'inherit',
    lineHeight: 'inherit',
    overflow: 'visible',
  },
  '&.cm-editor .cm-content': {
    maxWidth: 'none',
    minWidth: '1ch',
    margin: '0',
    padding: '0',
    caretColor: 'var(--color-label)',
  },
  '&.cm-editor .cm-line': { padding: '0' },
  '.cm-cursor': { borderLeftColor: 'var(--color-label)' },
  // Stronger than the sheet's: the cell that is typed in has the selection's ground itself.
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    { backgroundColor: 'color-mix(in srgb, var(--color-accent) 30%, transparent)' },
  // The sheet's editor gives what has the focus inside it the system's own selection, which would
  // lie over this one. (In a code block the selection is that one, in the app's colour.)
  '&.cm-editor .cm-content .cm-line:not(.cm-code-block)::selection, &.cm-editor .cm-content .cm-line:not(.cm-code-block) ::selection':
    { backgroundColor: 'transparent !important' },
})

/**
 * The shortcuts of the text's commands in a cell. What stands in a line of text runs in the cell;
 * the others do nothing there, where they would otherwise change another place of the sheet.
 */
function cellKeymap(): KeyBinding[] {
  return editorCommands.flatMap((command) =>
    command.shortcut
      ? [
          {
            key: toCodeMirrorKey(command.shortcut),
            preventDefault: true,
            run: () => {
              if (IN_A_CELL.has(command.id)) editor.run(command.id)
              return true
            },
          },
        ]
      : [],
  )
}

/**
 * Mounts a small editor on a cell of a table in `host`, with the look and the tools of the text:
 * citations are chips with their editor, `@` offers the works, the marks of emphasis are hidden,
 * formulas are drawn and have their window, quotes have their marks, code is a box of lines, and
 * cross-references and footnotes show as in the text. It holds the cell's text and nothing else;
 * what is typed is told to the table (`onInput`), which writes it into the sheet, so there is one
 * undo history: the sheet's. The keys that move between cells are the table's (it hears them
 * before this editor does).
 */
export function mountCellEditor(
  host: HTMLElement,
  view: EditorView,
  options: CellEditorOptions,
): CellEditorHandle {
  const labels = view.state.facet(citeLabelsFacet)
  const nested = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: options.text,
      extensions: [
        drawSelection(),
        EditorView.lineWrapping,
        Prec.high(
          keymap.of([
            ...cellKeymap(),
            { key: 'Mod-z', run: () => undo(view), preventDefault: true },
            { key: 'Mod-Shift-z', run: () => redo(view), preventDefault: true },
            { key: 'Mod-y', run: () => redo(view), preventDefault: true },
          ]),
        ),
        keymap.of(defaultKeymap),
        typstLanguage.extension,
        // Text from another program is escaped as in the sheet; what the app copied is markup.
        rememberCopies,
        EditorView.domEventHandlers({ paste: (event, cell) => pasteIntoPiece(event, cell) }),
        citeField,
        missingField,
        activeCiteField,
        citeConfig.of({ ...view.state.facet(citeConfig), onOpen: undefined }),
        ...(labels ? [citeLabelsFacet.of(labels)] : []),
        // A cell has no room to make under its line: the card opens over the table.
        citePlace.of('window'),
        citeEditor,
        noteCompletion,
        // Formulas are drawn and have their window, as in the text.
        mathField,
        mathConfig.of({ ...view.state.facet(mathConfig), onOpen: undefined }),
        mathEditor,
        // A quote in the text has its marks drawn. A cell has no block quotes to offer.
        quoteField,
        quoteConfig.of({ ...view.state.facet(quoteConfig), blockFromWords: Infinity }),
        quoteInput(() => view.state.facet(showSourceFacet)),
        // A code block is a box of lines, with its language in the corner and no caption of its own.
        codeField,
        codeConfig.of({ ...view.state.facet(codeConfig), captions: false }),
        Prec.high(keymap.of(codeKeymap())),
        markupExtension({
          showSource: view.state.facet(showSourceFacet),
          labels: view.state.facet(labelsFacet),
        }),
        cellElements(view, options.at),
        cellTheme,
        countSelectedWords,
        ...cspNonceExtension(),
        noBrowserProofing(view.contentDOM.lang || 'de', options.label),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || update.transactions.some((tr) => tr.annotation(fromDocument)))
            return
          options.onInput(update.state.doc.toString())
        }),
      ],
    }),
  })
  return {
    view: nested,
    text: () => nested.state.doc.toString(),
    selection: () => {
      const { from, to } = nested.state.selection.main
      return { from, to }
    },
    select(from, to) {
      const length = nested.state.doc.length
      nested.dispatch({
        selection: { anchor: Math.min(from, length), head: Math.min(to, length) },
      })
    },
    focus: () => nested.focus(),
    setText(text) {
      if (text === nested.state.doc.toString()) return
      nested.dispatch({
        changes: { from: 0, to: nested.state.doc.length, insert: text },
        annotations: fromDocument.of(true),
      })
    },
    destroy: () => nested.destroy(),
  }
}
