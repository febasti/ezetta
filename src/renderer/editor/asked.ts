/**
 * The paragraph that works of the library are listed for (`features/passages`): a line beside it, for as long as
 * the list is there. It stays with its words while the sheet is written on.
 */
import { RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import type { Extension, Text } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { sourceText } from './source'

export interface AskedRange {
  from: number
  to: number
}

export const setAsked = StateEffect.define<AskedRange | null>()

const line = Decoration.line({ class: 'cm-asked' })

function linesOf(doc: Text, range: AskedRange | null): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  if (range)
    for (let at = range.from; at <= range.to;) {
      const { from, to } = doc.lineAt(at)
      builder.add(from, from, line)
      at = to + 1
    }
  return builder.finish()
}

export const askedField = StateField.define<{ range: AskedRange | null; lines: DecorationSet }>({
  create: () => ({ range: null, lines: Decoration.none }),
  update(value, tr) {
    let { range } = value
    if (range && tr.docChanged) {
      const from = tr.changes.mapPos(range.from, 1)
      const to = tr.changes.mapPos(range.to, 1)
      // A paragraph that is parted goes on as its first half.
      const cut = sourceText(tr.state)
        .slice(from, to)
        .search(/\n[ \t]*\n/)
      range = to <= from || cut === 0 ? null : { from, to: cut < 0 ? to : from + cut }
    }
    for (const effect of tr.effects)
      if (effect.is(setAsked)) {
        const { length } = tr.state.doc
        range = effect.value && { from: effect.value.from, to: Math.min(effect.value.to, length) }
      }
    return range === value.range ? value : { range, lines: linesOf(tr.state.doc, range) }
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.lines),
})

/** The field, and word of every change of the text and of the caret. */
export const askedParagraphs = (follow: (view: EditorView) => void): Extension => [
  askedField,
  EditorView.updateListener.of((update) => {
    if (update.docChanged || update.selectionSet) follow(update.view)
  }),
]
