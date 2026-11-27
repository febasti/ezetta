import type { SheetAnnotation } from '@core/project/tree'
import { ui } from '../../lib/ui.svelte'
import { editor } from '../editor/editorSession.svelte'
import { sheetsInScope } from '../sidebar/scope'

/** The highlights and comments of one sheet. */
export interface SheetNotes {
  path: string
  items: readonly SheetAnnotation[]
}

/**
 * The highlights and comments in the scope the writer chose: the open sheet, the selected group
 * with its subgroups, or the whole project. The sheets report theirs when they are saved; the open
 * sheet is read from the editor, so the list follows what is being typed.
 */
class AnnotationsStore {
  /** Everything in the scope, by sheet, in the order of the project. */
  private all = $derived.by((): SheetNotes[] => {
    const openPath = editor.path
    const live = editor.liveStats.annotations
    return sheetsInScope(ui.annotationScope).map((node) => ({
      path: node.path,
      items: node.path === openPath ? live : node.annotations,
    }))
  })

  /**
   * The sheets that have something of the kind the writer wants to see. A highlight with a comment
   * is both: it is listed among the comments and among the highlights.
   */
  sheets = $derived.by((): SheetNotes[] => {
    const filter = ui.annotationFilter
    const wanted = ([kind, , , comment]: SheetAnnotation): boolean =>
      filter === 'all' ||
      (filter === 'highlights' ? kind === 'highlight' : kind === 'comment' || comment !== '')
    return this.all
      .map((sheet) => ({ path: sheet.path, items: sheet.items.filter(wanted) }))
      .filter((sheet) => sheet.items.length > 0)
  })

  /** How many comments there are (a highlight's own comment counts as one) and how many highlights. */
  counts = $derived.by(() => {
    let comments = 0
    let highlights = 0
    for (const sheet of this.all)
      for (const [kind, , , comment] of sheet.items) {
        if (kind === 'highlight') highlights += 1
        if (kind === 'comment' || comment !== '') comments += 1
      }
    return { comments, highlights }
  })
}

export const annotations = new AnnotationsStore()
