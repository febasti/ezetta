import type { z } from 'zod'
import { PANDOC_TRAITS, PANDOC_URL } from '@core/export/pandoc/program'
import type { PandocFormat } from '@core/export/pandoc/program'
import type { pandocInfoSchema, pandocResultSchema } from '@shared/export'
import { call } from '../../lib/api'
import { i18n } from '../../i18n/i18n.svelte'
import { editor } from '../editor/editorSession.svelte'
import { project } from '../sidebar/project.svelte'

export type PandocInfo = z.infer<typeof pandocInfoSchema>
export type PandocResult = z.infer<typeof pandocResultSchema>

/**
 * The export through Pandoc, in the format the writer chooses (Word, LaTeX, Markdown, HTML, EPUB).
 * Pandoc writes the file, and the writer installs Pandoc: the dialog says when it is missing. The
 * export takes the text and its structure, not the look of a template; what it shows of highlights
 * and comments is the project's choice, the same as for the PDF.
 */
class PandocStore {
  open = $state(false)
  info = $state.raw<PandocInfo | null>(null)
  busy = $state(false)
  result = $state.raw<PandocResult | null>(null)
  /** The format, kept while the app runs. */
  format = $state<PandocFormat>('docx')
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

  /** The name of the file that sets the look of the chosen format, or null for Pandoc's own. */
  get look(): string | null {
    return this.info?.looks[this.format] ?? null
  }

  /** Another format: what the last export said was about the other one. */
  setFormat(format: PandocFormat): void {
    if (this.busy || format === this.format) return
    this.format = format
    this.result = null
  }

  /** Asks for the file that sets the look of the chosen format, or goes back to Pandoc's own. */
  async chooseLook(choose: boolean): Promise<void> {
    const format = this.format
    const kind = PANDOC_TRAITS[format].look?.kind
    if (!kind) return
    const answer = await call(
      window.api.pandoc.look({
        format,
        choose,
        dialogTitle: i18n.t(`pandoc.look.${kind}.choose`),
        filterName: i18n.t(`pandoc.look.${kind}.filter`),
      }),
    )
    if (!answer || !this.info) return
    const looks = { ...this.info.looks }
    if (answer.look === null) delete looks[format]
    else looks[format] = answer.look
    this.info = { ...this.info, looks }
  }

  /** Whether the chosen format takes a citation style: LaTeX has biblatex's own. */
  get styled(): boolean {
    return PANDOC_TRAITS[this.format].citations !== 'biblatex'
  }

  /** Asks for the citation style of the exports, a CSL file, or goes back to Pandoc's own. */
  async chooseStyle(choose: boolean): Promise<void> {
    const answer = await call(
      window.api.pandoc.style({
        choose,
        dialogTitle: i18n.t('pandoc.style.choose'),
        filterName: i18n.t('pandoc.style.filter'),
      }),
    )
    if (answer && this.info) this.info = { ...this.info, style: answer.style }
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
          format: this.format,
          marks: this.marks ? 'show' : 'hide',
          comments: this.comments ? 'footnote' : 'remove',
          numberHeadings: this.numberHeadings,
          dialogTitle: i18n.t('pandoc.saveTitle'),
          filterName: i18n.t(`pandoc.filter.${this.format}`),
          fileName: `${title}.${PANDOC_TRAITS[this.format].extension}`,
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
