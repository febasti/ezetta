import { syntaxTree } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'
import { insertAsk } from '@core/questions/ask'
import { activeQuestionField, openQuestion } from '../../editor/questionState'
import { sourceText } from '../../editor/source'
import { i18n } from '../../i18n/i18n.svelte'
import { notify } from '../../lib/ui.svelte'
import { questions } from '../questions/questions.svelte'

/**
 * Makes a question to the literature of the chosen words, or an empty one at the caret, which is
 * written in its card. A note has no room for a card, and so no questions.
 */
export function askLiterature(view: EditorView): void {
  if (!questions.ready)
    return notify('info', i18n.t(questions.status === 'off' ? 'question.off' : 'question.noModel'))
  if (view.state.field(activeQuestionField, false) === undefined) return
  const { from, to } = view.state.selection.main
  const change = insertAsk({ doc: sourceText(view.state), tree: syntaxTree(view.state), from, to })
  if (!change) return
  const start = change.from + change.insert.indexOf('/*')
  view.dispatch({
    changes: change,
    selection: { anchor: change.insert.lastIndexOf('*/') + 2 + change.from },
    scrollIntoView: true,
    userEvent: 'input',
  })
  if (from === to) openQuestion(view, start)
}
