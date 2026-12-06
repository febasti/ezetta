import type { z } from 'zod'
import { PANDOC_URL } from '@core/export/pandoc/program'
import type { pandocInfoSchema } from '@shared/export'
import type { importResultSchema } from '@shared/import'
import { call } from '../../lib/api'
import { i18n } from '../../i18n/i18n.svelte'
import { editor } from '../editor/editorSession.svelte'
import { project } from '../sidebar/project.svelte'

type PandocInfo = z.infer<typeof pandocInfoSchema>
export type ImportResult = z.infer<typeof importResultSchema>
export type ImportProblem = Extract<ImportResult, { ok: true }>['problems'][number]

/** What the import names itself when it says an element has no place here (`core/import/convert.ts`). */
const OWN_ELEMENTS = ['underline', 'strikeout', 'subfigures', 'figure', 'table'] as const

/** The depths a new sheet can begin at: a heading of level 1 to 4, or none (one sheet). */
export const IMPORT_DEPTHS = [1, 2, 3, 4, 0] as const

/**
 * Importing a Markdown, LaTeX or Word file into the open project, through Pandoc (the writer's own
 * installation, as for the export). The document becomes a new group; what did not come over as
 * it was is listed afterwards, each with its place, and can be copied.
 */
class ImportStore {
  open = $state(false)
  info = $state.raw<PandocInfo | null>(null)
  busy = $state(false)
  result = $state.raw<ImportResult | null>(null)
  /** The depth of the headings that begin a sheet, kept while the app runs. */
  depth = $state(1)
  copied = $state(false)

  async show(): Promise<void> {
    if (!project.snapshot) return
    const info = await call(window.api.pandoc.info({}))
    if (!info) return
    this.info = info
    this.result = null
    this.copied = false
    this.open = true
  }

  close(): void {
    if (!this.busy) this.open = false
  }

  /** Looks for Pandoc again, after the writer installed it. */
  async check(): Promise<void> {
    const info = await call(window.api.pandoc.info({}))
    if (info) this.info = info
  }

  async openInstallPage(): Promise<void> {
    await call(window.api.app.openExternal({ url: PANDOC_URL }))
  }

  async run(): Promise<void> {
    if (this.busy || this.info?.state !== 'ready') return
    this.busy = true
    this.copied = false
    try {
      await editor.flush()
      const result = await call(
        window.api.importing.run({
          depth: this.depth,
          dialogTitle: i18n.t('import.chooseTitle'),
          filterName: i18n.t('import.filter'),
          versionName: i18n.t('import.version'),
        }),
      )
      if (!result || (!result.ok && result.reason === 'cancelled')) return
      this.result = result
      if (!result.ok) return
      project.apply(result.snapshot)
      const first = result.sheets[0]
      if (first) await project.openInGroup(result.group, first)
    } finally {
      this.busy = false
    }
  }

  /** Where a problem is, in the writer's words: the sheet and the line, or nothing. */
  place(problem: ImportProblem): string {
    if (problem.sheet === '') return ''
    return `${project.sheetLabel(problem.sheet)} · ${i18n.t('export.line', { line: problem.line })}`
  }

  said(problem: ImportProblem): string {
    const own = OWN_ELEMENTS.find((name) => name === problem.detail)
    if (problem.kind === 'element' && own) return i18n.t(`import.element.${own}`)
    return i18n.t(`import.problem.${problem.kind}`, { detail: problem.detail })
  }

  /** The report as text: what was imported, and each problem on a line of its own. */
  report(): string {
    const result = this.result
    if (!result?.ok) return ''
    const lines = [i18n.t('import.done', { file: result.file, group: result.group })]
    for (const problem of result.problems) {
      const place = this.place(problem)
      lines.push(place ? `${place}: ${this.said(problem)}` : this.said(problem))
    }
    return lines.join('\n')
  }

  async copy(): Promise<void> {
    const done = await call(window.api.app.copyText({ text: this.report() }))
    if (done) this.copied = true
  }

  /** Closes the dialog and opens the sheet at the line. */
  async goTo(sheet: string, line: number): Promise<void> {
    const read = await call(window.api.project.readSheet({ path: sheet }))
    let offset = 0
    if (read && line > 1) {
      const lines = read.content.split('\n')
      offset = lines.slice(0, Math.min(line - 1, lines.length)).join('\n').length + 1
    }
    this.open = false
    await project.openSheet(sheet, offset)
  }
}

export const importer = new ImportStore()
