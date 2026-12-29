import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { askInputRule, askSource } from '@core/questions/ask'
import { questionField } from './questionState'
import { sourceText } from './source'

const made = StateEffect.define<number>()

/** Where a question ends that the last key made; nothing else was done since. */
const justMade = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(made)) return effect.value
    return tr.docChanged || tr.selection ? null : value
  },
})

/**
 * Typing the last sign of `??a question??` makes it a question. That is a step of its own in the
 * history: Cmd+Z right after it gives back what was typed. Whoever ends the question itself with a
 * question mark types three: the third goes into the question. `off`: what is typed stays as typed.
 */
export function questionInput(off: () => boolean): Extension {
  return [
    justMade,
    EditorView.inputHandler.of((view, from, to, text) => {
      const { state } = view
      if (text !== '?' || from !== to || off() || state.selection.ranges.length !== 1) return false
      if (state.field(justMade) === from) {
        const question = state.field(questionField).find((one) => one.to === from)
        if (question) {
          const insert = askSource(`${question.question}?`)
          view.dispatch({
            changes: { from: question.from, to: question.to, insert },
            selection: { anchor: question.from + insert.length },
            userEvent: 'input.type',
          })
          return true
        }
      }
      const change = askInputRule(sourceText(state), from, text, syntaxTree(state))
      if (!change) return false
      view.dispatch({
        changes: { from, insert: text },
        selection: { anchor: from + 1 },
        userEvent: 'input.type',
      })
      const end = change.from + change.insert.length
      view.dispatch({
        changes: { ...change, to: from + 1 },
        selection: { anchor: end },
        effects: made.of(end),
        annotations: isolateHistory.of('full'),
        userEvent: 'input.type',
      })
      return true
    }),
  ]
}
