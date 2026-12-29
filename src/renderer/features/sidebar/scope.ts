import { TITELEI } from '@core/project/paths'
import { flattenSheets } from '@core/project/tree'
import type { SheetNodeDto } from '@shared/project'
import type { Scope } from '../../lib/ui.svelte'
import { editor } from '../editor/editorSession.svelte'
import { project } from './project.svelte'

/** What each scope is called: the sheet as the app names it, the group, the project's title. */
export function scopeName(scope: Scope): string {
  const title = project.snapshot?.title ?? ''
  if (scope === 'sheet') return editor.path ? project.sheetLabel(editor.path) : ''
  if (scope === 'project' || project.selectedGroup === TITELEI) return title
  return project.selectedGroup === ''
    ? project.allSheetsName
    : (project.currentGroup?.name ?? title)
}

/**
 * The sheets a list of the right sidebar looks at, in the order of the project: the open sheet, the
 * selected group with its subgroups, or the whole project. What is left out of the export is not
 * part of the thesis and is left out here too, unless that is what is being looked at (the open
 * sheet itself, or a group that is left out).
 */
export function sheetsInScope(scope: Scope): SheetNodeDto[] {
  const snapshot = project.snapshot
  if (!snapshot) return []
  if (scope === 'sheet' && editor.path) {
    const node = project.node(editor.path)
    if (node?.kind === 'sheet') return [node]
  }
  const selected = project.node(project.selectedGroup)
  const root = scope !== 'project' && selected?.kind === 'group' ? selected : snapshot.tree
  return flattenSheets(root).flatMap(({ node }) =>
    node.kind === 'sheet' && (node.inExport || !root.inExport) ? [node] : [],
  )
}
