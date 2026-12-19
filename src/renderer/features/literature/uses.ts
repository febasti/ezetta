import { contextAround, lineOf } from '@core/bib/literature'
import type { Use } from '@core/bib/literature'
import { call } from '../../lib/api'
import { editor } from '../editor/editorSession.svelte'
import { project } from '../sidebar/project.svelte'

/**
 * The places a list of the Literatur tab leads to. A sheet reports only where a citation starts;
 * what stands there is read from its text when the writer asks: the open sheet's from the editor,
 * which is what its places are counted in, every other sheet's from its file.
 */

/** The texts the places are in, by sheet. A sheet that cannot be read has an empty one. */
export async function textsOf(uses: readonly Use[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>()
  for (const path of new Set(uses.map((use) => use.path))) {
    const shown = path === editor.path ? editor.view?.state.doc.toString() : undefined
    const text = shown ?? (await call(window.api.project.readSheet({ path })))?.content
    texts.set(path, text ?? '')
  }
  return texts
}

/** Opens the sheet at the place. */
export const goTo = (use: Use): void =>
  void project.openSheet(use.path, use.at, { shown: use.path === editor.path })

/** A place with what a list says of it: its sheet, its line, and the text around it. */
export interface Place {
  use: Use
  sheet: string
  line: number
  text: string
}

/** A row of the pane is narrow: what leads up to the place tells it, and the first words of it. */
const [BEFORE, BEHIND] = [30, 14]

export async function placesOf(uses: readonly Use[]): Promise<Place[]> {
  const texts = await textsOf(uses)
  return uses.map((use) => {
    const text = texts.get(use.path) ?? ''
    return {
      use,
      sheet: project.sheetLabel(use.path),
      line: lineOf(text, use.at),
      text: contextAround(text, use.at, BEFORE, BEHIND),
    }
  })
}
