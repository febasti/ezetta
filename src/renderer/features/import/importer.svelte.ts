import type { z } from 'zod'
import type { importResultSchema } from '@shared/import'
import { call } from '../../lib/api'
import { i18n } from '../../i18n/i18n.svelte'
import { editor } from '../editor/editorSession.svelte'
import { project } from '../sidebar/project.svelte'

export type ImportResult = z.infer<typeof importResultSchema>
export type ImportProblem = Extract<ImportResult, { ok: true }>['problems'][number]

/** What the import names itself when it says an element has no place here (`core/import/convert.ts`). */
const OWN_ELEMENTS = ['underline', 'strikeout', 'subfigures', 'figure', 'table'] as const

/** The depths a new sheet can begin at: a heading of level 1 to 4, or none (one sheet). */
export const IMPORT_DEPTHS = [1, 2, 3, 4, 0] as const

/**
 * Importing a Markdown, LaTeX or Word file into the open project, through Pandoc, which comes with
 * the app. The document becomes a new group; what did not come over as it was is listed afterwards,
 * each with its place, and can be copied. A LaTeX document that names files outside its folder is
 * imported only after the writer said whether they are to be read.
 */
class ImportStore {
  open = $state(false)
  busy = $state(false)
  /** How far the import is, once the writer has chosen a file; null while none runs. */
  share = $state<number | null>(null)
  /** The document that waits for an answer, and its files outside its folder. */
  asked = $state.raw<{ file: string; parts: string[] } | null>(null)
  result = $state.raw<ImportResult | null>(null)
  /** The depth of the headings that begin a sheet, kept while the app runs. */
  depth = $state(1)
  copied = $state(false)

  show(): void {
    if (!project.snapshot) return
    this.result = null
    this.asked = null
    this.copied = false
    this.open = true
  }

  close(): void {
    if (this.busy) return
    // An import that waits for an answer is given up.
    if (this.asked) void this.cancel()
    this.asked = null
    this.open = false
  }

  /** Asks for a file and imports it. */
  run(): Promise<void> {
    return this.work(() =>
      window.api.importing.run({
        depth: this.depth,
        dialogTitle: i18n.t('import.chooseTitle'),
        filterName: i18n.t('import.filter'),
        versionName: i18n.t('import.version'),
      }),
    )
  }

  /** Answers the question about the files outside the document's folder. */
  answer(read: boolean): Promise<void> {
    return this.work(() => window.api.importing.goOn({ read }))
  }

  /** Ends the import: nothing is written. */
  async cancel(): Promise<void> {
    await call(window.api.importing.cancel({}))
  }

  private async work(ask: () => ReturnType<typeof window.api.importing.run>): Promise<void> {
    if (this.busy) return
    this.busy = true
    this.copied = false
    this.result = null
    const quiet = window.api.on.importing.progress(({ share }) => (this.share = share))
    try {
      await editor.flush()
      const result = await call(ask())
      this.asked = null
      if (!result || (!result.ok && result.reason === 'cancelled')) return
      if (!result.ok && result.reason === 'parts') {
        this.asked = { file: result.file ?? '', parts: result.parts ?? [] }
        return
      }
      this.result = result
      if (!result.ok) return
      project.apply(result.snapshot)
      const first = result.sheets[0]
      if (first) await project.openInGroup(result.group, first)
    } finally {
      quiet()
      this.share = null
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
