import { autocompletion, currentCompletions } from '@codemirror/autocomplete'
import type { CompletionSource } from '@codemirror/autocomplete'
import { Prec } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import { icon } from '../../editor/icons'
import { atMenuRow, atSource, atWords, isAt, nothingMarked } from './atMenu'
import { dismissSlash, isSlash, slashSource } from './slashMenu'

/**
 * The menus that open at the caret while typing, in CodeMirror's one completion list: `@` offers
 * works and cross-references (`atMenu.ts`), `/` at the start of a line what a paragraph can be
 * and what can be inserted (`slashMenu.ts`). Each has a look of its own (`editor/theme.ts`).
 */
const completion = (sources: CompletionSource[]): Extension => [
  autocompletion({
    override: sources,
    icons: false,
    tooltipClass: (state) => {
      const first = currentCompletions(state)[0]
      return isSlash(first) ? 'cm-slash-menu' : isAt(first) ? 'cm-at-menu' : ''
    },
    optionClass: (option) => (isAt(option) ? `cm-at-row ${option.row}` : ''),
    addToOptions: [
      {
        // Before the label (CodeMirror's own icons sit at 20, the label at 50).
        position: 20,
        render: (option, _state, view) =>
          isSlash(option)
            ? icon(option.icon, 16, 'cm-completionKind')
            : isAt(option)
              ? atMenuRow.picture(option, view)
              : null,
      },
      // Between the label (50) and the detail (80).
      { position: 60, render: (option) => (isAt(option) ? atMenuRow.title(option) : null) },
      { position: 70, render: (option) => (isAt(option) ? atMenuRow.side(option) : null) },
    ],
    defaultKeymap: true,
  }),
  atWords,
  nothingMarked,
]

/** The sheet's editor: the `@` menu and the slash menu. Escape in the slash menu goes before the list's own. */
export const editorCompletion: Extension = [
  Prec.highest(keymap.of([{ key: 'Escape', run: dismissSlash }])),
  completion([atSource, slashSource]),
]

/** A note's text: the `@` menu only (a note has no paragraphs of its own kinds). */
export const noteCompletion: Extension = completion([atSource])
