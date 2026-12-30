import { StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'

/**
 * Words that something outside the text has just put into it light up for a moment, so that the eye
 * finds them there.
 */

const lit = StateEffect.define<{ from: number; to: number } | null>()
const LIT_MS = 1800

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects)
      if (effect.is(lit))
        return effect.value
          ? Decoration.set(
              Decoration.mark({ class: 'cm-just-put' }).range(effect.value.from, effect.value.to),
            )
          : Decoration.none
    return value.map(tr.changes)
  },
  provide: (own) => EditorView.decorations.from(own),
})

export const justPut: Extension = [
  field,
  EditorView.theme({
    '@keyframes cm-just-put': {
      '0%, 55%': { backgroundColor: 'var(--color-selection)' },
    },
    '.cm-just-put': {
      animation: `cm-just-put ${LIT_MS}ms ease-out`,
      boxDecorationBreak: 'clone',
    },
  }),
]

/** Lights up what was put in, where the editor can. */
export function lightUp(view: EditorView, from: number, to: number): void {
  if (!view.state.field(field, false) || from >= to) return
  view.dispatch({ effects: lit.of({ from, to }) })
  setTimeout(() => {
    if (view.dom.isConnected) view.dispatch({ effects: lit.of(null) })
  }, LIT_MS)
}
