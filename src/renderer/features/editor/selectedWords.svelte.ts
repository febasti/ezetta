import type { Extension } from '@codemirror/state'
import { ViewPlugin } from '@codemirror/view'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { countWordsBetween } from '@core/typst/text'

/** How long a selection rests before it is counted: a drag over a long text counts on the way, but
 * not at every step. */
const REST_MS = 50

/**
 * How many words are selected, for the status bar. The sheet's editor, the small editors of a note
 * and a cell, and the read-only views all report here: what counts is the selection made last.
 */
class SelectedWords {
  count = $state(0)
  /** The view whose selection is counted. */
  private owner: EditorView | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  /** `made`: the selection was made just now. One that only stands there still, in an editor the
   * writer has left for another, does not take the place of what is selected in that one. */
  report(view: EditorView, made: boolean): void {
    if (!view.state.selection.main.empty) {
      if (!made && !view.hasFocus && this.owner !== view) return
      this.owner = view
      this.timer ??= setTimeout(() => this.countNow(), REST_MS)
    } else if (this.owner === view || view.hasFocus) this.clear()
  }

  release(view: EditorView): void {
    if (this.owner === view) this.clear()
  }

  private countNow(): void {
    this.timer = null
    if (!this.owner) return
    const { doc, selection } = this.owner.state
    this.count = countWordsBetween(doc.toString(), selection.main.from, selection.main.to)
  }

  private clear(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.owner = null
    this.count = 0
  }
}

export const selectedWords = new SelectedWords()

/** Lets an editor tell how many words are selected in it. */
export const countSelectedWords: Extension = ViewPlugin.define((view) => ({
  update(update: ViewUpdate) {
    if (update.selectionSet || update.docChanged || update.focusChanged)
      selectedWords.report(view, update.selectionSet)
  },
  destroy() {
    selectedWords.release(view)
  },
}))
