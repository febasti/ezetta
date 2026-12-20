import { summarizeLiterature } from '@core/bib/literature'
import { countWorks } from '@core/bib/search'
import type { SheetCitations } from '@core/bib/literature'
import type { SheetNodeDto } from '@shared/project'
import { ui } from '../../lib/ui.svelte'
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
class LiteratureStore {
  /** The sheets in the scope, in the order of the project. */
  sheets = $derived.by((): SheetCitations[] => {
    const live = editor.liveCitations
    const openPath = editor.path
    return sheetsInScope(ui.literatureScope).map((node) =>
      live && node.path === openPath
        ? { path: node.path, citations: live.works, missing: live.missing, checks: live.checks }
        : fromNode(node),
    )
  })

  summary = $derived.by(() => {
    void bibliography.version // the bibliography was read again
    return summarizeLiterature(this.sheets, bibliography.lookup)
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
