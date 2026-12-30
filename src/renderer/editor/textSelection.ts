import { drawSelection, EditorView, layer, RectangleMarker } from '@codemirror/view'
import type { Extension } from '@codemirror/state'

const DRAWN = 'cm-text-selection'

/**
 * The selection of the sheet, as wide as the column of text. CodeMirror draws it from edge to edge of
 * the content, with the room at both sides of the text, where the signs of a heading hang: its first
 * line began at the text, and every other one stood out to the left of it.
 */
const inTheColumn = layer({
  above: false,
  class: `${DRAWN}-layer`,
  update: (update) => update.docChanged || update.selectionSet || update.viewportChanged,
  markers(view) {
    const content = view.contentDOM.getBoundingClientRect()
    const style = getComputedStyle(view.contentDOM)
    // Markers are placed from the corner of what scrolls.
    const edge = view.scrollDOM.getBoundingClientRect().left - view.scrollDOM.scrollLeft
    const left = content.left + parseFloat(style.paddingLeft) - edge
    const right = content.right - parseFloat(style.paddingRight) - edge
    return view.state.selection.ranges
      .filter((range) => !range.empty)
      .flatMap((range) => RectangleMarker.forRange(view, DRAWN, range))
      .flatMap((box) => {
        const from = Math.max(box.left, left)
        const to = Math.min(box.left + (box.width ?? 0), right)
        if (to > from) return [new RectangleMarker(DRAWN, from, box.top, to - from, box.height)]
        // Nothing of it is in the column. A box from the very edge of the content is the start of a
        // line of which nothing is selected (the empty last one); any other is the signs of a
        // heading selected on their own, which are all there is to show.
        return Math.abs(box.left - (content.left - edge)) < 1 ? [] : [box]
      })
  },
})

const theme = EditorView.theme({
  // CodeMirror's own drawing of it; that of a small editor inside the text (a cell) stays.
  '& > .cm-scroller > .cm-selectionLayer': { display: 'none' },
  [`.${DRAWN}`]: { backgroundColor: 'var(--color-selection)' },
  // The system draws its selection too, over the pictures, tools and empty fields among the text.
  // Only in a field that is typed in (which has a rule of its own) it says something.
  '.cm-content ::selection': { backgroundColor: 'transparent' },
})

/** Draws the caret and the selection of the sheet's editor. */
export const textSelection: Extension = [
  // No caret beside a selection, as in the system's own fields: next to a chosen picture it was as
  // high as the picture.
  drawSelection({ drawRangeCursor: false }),
  inTheColumn,
  theme,
]
