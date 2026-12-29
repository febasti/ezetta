import type { SheetAnnotation } from '@core/project/tree'
import { ui } from '../../lib/ui.svelte'
import type { Scope } from '../../lib/ui.svelte'
import { editor } from '../editor/editorSession.svelte'
import { sheetsInScope } from '../sidebar/scope'

/** The highlights and comments of one sheet. */
export interface SheetNotes {
  path: string
  items: readonly SheetAnnotation[]
}

interface Counts {
  comments: number
  highlights: number
}
function countOf(sheets: readonly SheetNotes[]): Counts {
  const kinds = sheets.flatMap((sheet) => sheet.items.map(([kind]) => kind))
  const highlights = kinds.filter((kind) => kind === 'highlight').length
  return { comments: kinds.length - highlights, highlights }
}

/**
 * The highlights and comments in the scope the writer chose: the open sheet, the selected group
 * with its subgroups, or the whole project. The sheets report theirs when they are saved; the open
 * sheet is read from the editor, so the list follows what is being typed.
 */
class AnnotationsStore {
  /** Everything in a scope, by sheet, in the order of the project. */
  private inScope(scope: Scope): SheetNotes[] {
    const openPath = editor.path
    const live = editor.liveStats.annotations
    return sheetsInScope(scope).map((node) => ({
      path: node.path,
      items: node.path === openPath ? live : node.annotations,
    }))
  }
  private all = $derived(this.inScope(ui.annotationScope))

  /** The sheets that have something of the kind the writer wants to see. */
  sheets = $derived.by((): SheetNotes[] => {
    const filter = ui.annotationFilter
    const wanted = ([kind]: SheetAnnotation): boolean =>
      filter === 'all' || (filter === 'highlights' ? kind === 'highlight' : kind === 'comment')
    return this.all
      .map((sheet) => ({ path: sheet.path, items: sheet.items.filter(wanted) }))
      .filter((sheet) => sheet.items.length > 0)
  })

  /** How many comments and highlights the scope has, and the whole project. */
  counts = $derived(countOf(this.all))
  inProject = $derived(countOf(this.inScope('project')))
  /** How many of both each scope has, for the menu that chooses one. */
  totals = $derived.by((): Record<Scope, number> => {
    const total = ({ comments, highlights }: Counts): number => comments + highlights
    return {
      sheet: total(countOf(this.inScope('sheet'))),
      group: total(countOf(this.inScope('group'))),
      project: total(this.inProject),
    }
  })
}

export const annotations = new AnnotationsStore()
