/**
 * What works of the library are listed for (`features/passages`), for as long as the list is there:
 * a line beside paragraphs, and one under words the writer chose in a paragraph. It stays with its
 * words while the sheet is written on.
 */
import { RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import type { Extension, Text } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { sourceText } from './source'

export interface AskedRange {
  from: number
  to: number
  /** The writer chose it; otherwise it is a paragraph. */
  chosen: boolean
}

export const setAsked = StateEffect.define<AskedRange | null>()

const line = Decoration.line({ class: 'cm-asked' })
const words = Decoration.mark({ class: 'cm-asked-words' })

function linesOf(doc: Text, range: AskedRange | null): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const inLine = range && doc.lineAt(range.from)
  if (range?.chosen && inLine!.to >= range.to && range.to - range.from < inLine!.length)
    builder.add(range.from, range.to, words)
  else if (range)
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
      const { chosen } = range
      const from = tr.changes.mapPos(range.from, 1)
      // What is written at the end of a paragraph belongs to it, and not to words that were chosen.
      const to = tr.changes.mapPos(range.to, chosen ? -1 : 1)
      // A paragraph that is parted goes on as its first half.
      const cut = chosen
        ? -1
        : sourceText(tr.state)
            .slice(from, to)
            .search(/\n[ \t]*\n/)
      range = to <= from || cut === 0 ? null : { chosen, from, to: cut < 0 ? to : from + cut }
    }
    for (const effect of tr.effects)
      if (effect.is(setAsked)) {
        const { length } = tr.state.doc
        range = effect.value && { ...effect.value, to: Math.min(effect.value.to, length) }
      }
    return range === value.range ? value : { range, lines: linesOf(tr.state.doc, range) }
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.lines),
})

/** The field, and word of every change of the text and of the selection. */
export const askedText = (follow: (view: EditorView) => void): Extension => [
  askedField,
  EditorView.updateListener.of((update) => {
    if (update.docChanged || update.selectionSet) follow(update.view)
  }),
]
