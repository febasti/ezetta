import { BlockType, EditorView } from '@codemirror/view'

/**
 * How far a text is scrolled, said by the text: a place in it, and how far below the top of its pane
 * that place stands. The distance scrolled in pixels says nothing to another view of the same text:
 * a view only estimates how high the lines, tables and pictures are that it has not drawn yet, so the
 * same distance leads it to another place.
 */
export interface ScrollPlace {
  at: number
  /** From the top of the pane to the top of the line at `at`, in pixels. */
  top: number
}

/**
 * Where the view is scrolled to: at `at` if that is in sight (what was clicked stays under the
 * pointer), else at the first line in sight. Null for a view that shows nothing.
 */
export function placeInSight(view: EditorView, at?: number): ScrollPlace | null {
  const pane = view.scrollDOM.getBoundingClientRect()
  if (pane.height === 0) return null
  const place = (pos: number): ScrollPlace | null => {
    const line = view.coordsAtPos(pos, 1)
    return line && line.bottom > pane.top && line.top < pane.bottom
      ? { at: pos, top: line.top - pane.top }
      : null
  }
  const wanted = at === undefined ? null : place(at)
  if (wanted) return wanted
  for (const block of view.viewportLineBlocks) {
    if (block.type !== BlockType.Text) continue
    const line = place(block.from)
    if (line && line.top >= 0) return line
  }
  // One long paragraph, or a picture, from the top to the foot of the pane.
  const content = view.contentDOM.getBoundingClientRect()
  return place(
    view.posAtCoords({ x: content.left + content.width / 2, y: pane.top + pane.height / 3 }, false),
  )
}

/** Scrolls the view so that the place stands where it stood. */
export function showPlace(view: EditorView, place: ScrollPlace): void {
  view.dispatch({
    effects: EditorView.scrollIntoView(Math.min(place.at, view.state.doc.length), {
      y: 'start',
      yMargin: place.top,
    }),
  })
}
