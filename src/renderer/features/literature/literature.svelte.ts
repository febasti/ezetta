import { summarizeLiterature } from '@core/bib/literature'
import { countWorks } from '@core/bib/search'
import type { SheetCitations, Use } from '@core/bib/literature'
import type { SheetNodeDto } from '@shared/project'
import { ui } from '../../lib/ui.svelte'
import type { Scope } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { editor } from '../editor/editorSession.svelte'
import { sheetsInScope } from '../sidebar/scope'

const fromNode = (node: SheetNodeDto): SheetCitations => ({
  path: node.path,
  citations: node.citations,
  missing: node.missingCitations,
  checks: node.citationChecks,
})

/**
 * The works cited in the scope the writer chose: the open sheet, the selected group with
 * its subgroups, or the whole project. The sheets report what they cite when they are saved; the
 * open sheet is read from the editor, so the list follows what is being typed.
 */
function sheetsOf(scope: Scope): SheetCitations[] {
  const live = editor.liveCitations
  const openPath = editor.path
  return sheetsInScope(scope).map((node) =>
    live && node.path === openPath
      ? { path: node.path, citations: live.works, missing: live.missing, checks: live.checks }
      : fromNode(node),
  )
}

class LiteratureStore {
  /** The sheets in the scope, in the order of the project. */
  sheets = $derived(sheetsOf(ui.literatureScope))

  summary = $derived.by(() => {
    void bibliography.version // the bibliography was read again
    return summarizeLiterature(this.sheets, bibliography.lookup)
  })

  /** Where the project cites each work: what the Bibliothek shows of a work, in any scope. */
  places = $derived.by((): ReadonlyMap<string, Use[]> => {
    void bibliography.version
    const sheets = ui.literatureScope === 'project' ? this.sheets : sheetsOf('project')
    return new Map(
      summarizeLiterature(sheets, bibliography.lookup).works.map((work) => [work.key, work.uses]),
    )
  })

  /**
   * How many works each scope cites, for the menu of the scopes: those the bibliography has, as
   * the list counts them.
   */
  counts = $derived.by((): Record<Scope, number> => {
    void bibliography.version
    const live = editor.liveCitations
    const known = (keys: Iterable<string>): number =>
      [...keys].filter((key) => bibliography.lookup(key) !== undefined).length
    const count = (scope: Scope): number =>
      known(
        countWorks(
          sheetsInScope(scope).map((node) =>
            live && node.path === editor.path ? live.works : node.citations,
          ),
        ).keys(),
      )
    return { sheet: count('sheet'), group: count('group'), project: known(this.uses.keys()) }
  })

  /** How often the project cites each work, whatever scope the list shows. */
  uses = $derived.by((): ReadonlyMap<string, number> => {
    const live = editor.liveCitations
    return countWorks(
      sheetsInScope('project').map((node) =>
        live && node.path === editor.path ? live.works : node.citations,
      ),
    )
  })

  /** The keys the open sheet cites, for the dot in the list. */
  citedHere = $derived(new Set((editor.liveCitations?.works ?? []).map(([key]) => key)))
}

export const literature = new LiteratureStore()
