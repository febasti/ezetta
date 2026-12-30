import { syntaxTree } from '@codemirror/language'
import { Facet, StateEffect, StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { scanAsks } from '@core/questions/ask'
import type { Ask } from '@core/questions/ask'
import type { Outcome } from '@core/questions/merge'
import { fullTree, sourceText } from './source'

/** The questions to the literature in the text (`core/questions/ask.ts`), and which one is open. */

/**
 * What the sign of a question says; `near`: there are passages, but nothing read them for it;
 * `idle`: nobody looks for it, or nothing could be found.
 */
export type QuestionSign = Outcome | 'busy' | 'near' | 'idle'

export interface QuestionConfig {
  sign: (question: string) => QuestionSign
  labels: {
    /** What the signs say. */
    signs: Record<QuestionSign, string>
    /** Accessible name of a question with its sign. */
    question: (question: string, sign: string) => string
    /** What stands in one without words. */
    empty: string
  }
  /** What a press on a question does where it cannot be opened in place (a read-only view). */
  onOpen?: (view: EditorView, from: number) => void
}

const NO_SIGNS = { busy: '', near: '', idle: '', found: '', several: '', unsure: '', none: '' }

export const questionConfig = Facet.define<Partial<QuestionConfig>, QuestionConfig>({
  combine: (values) => ({
    sign: () => 'idle',
    labels: { signs: NO_SIGNS, question: (question) => question, empty: '' },
    ...(Object.assign({}, ...values) as Partial<QuestionConfig>),
  }),
})

export const questionField = StateField.define<readonly Ask[]>({
  create: (state) => scanAsks(fullTree(state), sourceText(state)),
  update(value, tr) {
    if (!tr.docChanged && syntaxTree(tr.state) === syntaxTree(tr.startState)) return value
    const now = scanAsks(fullTree(tr.state), sourceText(tr.state))
    return now.length === 0 && value.length === 0 ? value : now
  },
})

export interface ActiveQuestion {
  from: number
  /** One for each time it is opened, so its card knows it is the same one. */
  opening: object
}

const openEffect = StateEffect.define<number>()
const closeEffect = StateEffect.define<null>()

export const activeQuestionField = StateField.define<ActiveQuestion | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(openEffect)) return { from: effect.value, opening: {} }
      if (effect.is(closeEffect)) return null
    }
    if (value === null || !tr.docChanged) return value
    const from = tr.changes.mapPos(value.from, 1)
    // Taken out of the text, or taken back by an undo.
    return tr.state.field(questionField).some((one) => one.from === from)
      ? { ...value, from }
      : null
  },
})

/** The question that is open. */
export function activeQuestion(state: EditorState): Ask | undefined {
  const active = state.field(activeQuestionField, false)
  return active
    ? state.field(questionField).find((question) => question.from === active.from)
    : undefined
}

/** Opens the question at `pos`, or does what a read-only view does instead. */
export function openQuestion(view: EditorView, pos: number): void {
  const { onOpen } = view.state.facet(questionConfig)
  if (onOpen) return onOpen(view, pos)
  // In a note there is no room for its card, and no field for it.
  if (view.state.field(activeQuestionField, false) === undefined) return
  const question = view.state.field(questionField).find((one) => one.from <= pos && pos < one.to)
  if (question) view.dispatch({ effects: openEffect.of(question.from) })
}

export function closeQuestion(view: EditorView): void {
  view.dispatch({ effects: closeEffect.of(null) })
}
