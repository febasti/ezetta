import type { z } from 'zod'
import { PANDOC_URL } from '@core/export/pandoc/program'
import type { pandocInfoSchema, pandocResultSchema } from '@shared/export'
import { call } from '../../lib/api'
import { i18n } from '../../i18n/i18n.svelte'
import { editor } from '../editor/editorSession.svelte'
import { project } from '../sidebar/project.svelte'

export type PandocInfo = z.infer<typeof pandocInfoSchema>
export type PandocResult = z.infer<typeof pandocResultSchema>

/**
 * The export as a Word file. Pandoc writes the file, and the writer installs Pandoc: the dialog
 * says when it is missing. The export takes the text and its structure, not the look of a
 * template; what it shows of highlights and comments is the project's choice, the same as for the
 * PDF.
 */
class PandocStore {
  open = $state(false)
  info = $state.raw<PandocInfo | null>(null)
  busy = $state(false)
  result = $state.raw<PandocResult | null>(null)
  marks = $state(false)
  comments = $state(false)
  numberHeadings = $state(true)

  async show(): Promise<void> {
    if (!project.snapshot) return
    await editor.flush()
    const [info, exportInfo] = await Promise.all([
      call(window.api.pandoc.info({})),
      call(window.api.export.info({})),
    ])
    if (!info || !exportInfo) return
    this.info = info
    this.marks = exportInfo.profile.marks === 'show'
    this.comments = exportInfo.profile.comments === 'footnote'
    this.result = null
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

  /** Asks for a Word file whose styles the export takes, or goes back to Pandoc's own. */
  async chooseReference(choose: boolean): Promise<void> {
    const answer = await call(
      window.api.pandoc.reference({
        choose,
        dialogTitle: i18n.t('pandoc.reference.choose'),
        filterName: i18n.t('pandoc.filter'),
      }),
    )
    if (answer && this.info) this.info = { ...this.info, reference: answer.reference }
  }

  async run(): Promise<void> {
    if (this.busy || this.info?.state !== 'ready') return
    this.busy = true
    this.result = null
    try {
      await editor.flush()
      const title = (project.snapshot?.title ?? 'Export').replace(/[\\/:*?"<>|]/g, '-')
      this.result = await call(
        window.api.pandoc.run({
          format: 'docx',
          marks: this.marks ? 'show' : 'hide',
          comments: this.comments ? 'footnote' : 'remove',
          numberHeadings: this.numberHeadings,
          dialogTitle: i18n.t('pandoc.saveTitle'),
          filterName: i18n.t('pandoc.filter'),
          fileName: `${title}.docx`,
        }),
      )
    } finally {
      this.busy = false
    }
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

export const pandoc = new PandocStore()
