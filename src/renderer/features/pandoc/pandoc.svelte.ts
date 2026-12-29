import type { z } from 'zod'
import { PANDOC_TRAITS } from '@core/export/pandoc/program'
import type { PandocFormat } from '@core/export/pandoc/program'
import { styleFileOf } from '@core/export/styles'
import type {
  exportInfoSchema,
  exportSelectionSchema,
  pandocCheckSchema,
  pandocChoiceSchema,
  pandocInfoSchema,
  pandocResultSchema,
} from '@shared/export'
import { call } from '../../lib/api'
import { i18n } from '../../i18n/i18n.svelte'
import { notify } from '../../lib/ui.svelte'
import { editor } from '../editor/editorSession.svelte'
import { project } from '../sidebar/project.svelte'

export type PandocInfo = z.infer<typeof pandocInfoSchema>
export type PandocResult = z.infer<typeof pandocResultSchema>
export type PandocCheck = z.infer<typeof pandocCheckSchema>
export type PandocChoice = z.infer<typeof pandocChoiceSchema>
type Selection = z.infer<typeof exportSelectionSchema>
type Warnings = z.infer<typeof exportInfoSchema>['warnings']

/** A format until something is chosen for it: the text alone, with its headings numbered. */
const START: PandocChoice = { marks: 'hide', comments: false, numberHeadings: true }

/**
 * The export through Pandoc, in the format the writer chooses (Word, LaTeX, Markdown, HTML, EPUB).
 * Pandoc comes with the app and writes the file. The export takes the text and its structure, not
 * the look of a template. Each format has choices of its own, apart from the PDF's, and this
 * computer remembers them for the project.
 */
class PandocStore {
  open = $state(false)
  info = $state.raw<PandocInfo | null>(null)
  busy = $state(false)
  /** How far the export is, once the writer has named its file; null while none runs. */
  share = $state<number | null>(null)
  result = $state.raw<PandocResult | null>(null)
  format = $state<PandocFormat>('docx')
  /** What the text would not bring along, as far as it is known without Pandoc. */
  private found = $state.raw<PandocResult['problems']>([])
  /** The citation of the sample, as the project's citation style sets it. */
  citation = $state.raw<PandocCheck['citation']>(null)
  /** What is open in the text for every export. */
  warnings = $state.raw<Warnings | null>(null)
  /** Only these sheets are exported; null for the whole project. */
  selection = $state<Selection | null>(null)
  /** The name of the project's citation style. */
  styleName = $state('')

  /** What is chosen for the format. */
  get choice(): PandocChoice {
    return this.info?.choices[this.format] ?? START
  }

  /** What does not come along: after an export all of it, else what can be told before. */
  get problems(): (Omit<PandocResult['problems'][number], 'kind'> & {
    kind: PandocResult['problems'][number]['kind'] | 'emptyImage'
  })[] {
    const problems = this.result?.problems.length ? this.result.problems : this.found
    return [
      ...problems,
      ...(this.warnings?.emptyImages ?? []).map(({ sheet, line }) => ({
        kind: 'emptyImage' as const,
        sheet,
        line,
        detail: '',
      })),
    ]
  }

  /** Opens the dialog, for the whole project or for some of its sheets (from the sidebar). */
  async show(sheets?: readonly string[]): Promise<void> {
    if (!project.snapshot) return
    await editor.flush()
    this.selection = sheets ? { sheets: [...sheets], titelei: false } : null
    const info = await call(window.api.pandoc.info({}))
    if (!info) return
    this.info = info
    this.format = info.format ?? 'docx'
    const exportInfo = await call(window.api.export.info(this.scope()))
    if (!exportInfo) return
    this.warnings = exportInfo.warnings
    // A style only a Typst template can mean is the app's first one here. What the app adds to the
    // names of its own, "(Autor, Jahr)", the sample shows.
    const { styles, profile } = exportInfo
    const style = styles.find(({ id }) => id === profile.citationStyle) ?? styles[0]
    this.styleName =
      style && styleFileOf(style.id) === null
        ? style.label.replace(/ \([^)]*\)$/, '')
        : (style?.label ?? '')
    this.result = null
    this.found = []
    await this.check()
    this.open = true
  }

  /** What is exported, for the main process: the selection, if there is one, and the highlights. */
  private scope(): { selection?: Selection; marks: PandocChoice['marks'] } {
    return {
      ...(this.selection ? { selection: $state.snapshot(this.selection) as Selection } : {}),
      marks: this.choice.marks,
    }
  }

  /** Looks again at what is open: a text that is left out has nothing open. */
  private async readWarnings(): Promise<void> {
    const format = this.format
    const info = await call(window.api.export.info(this.scope()))
    if (info && this.open && this.format === format) this.warnings = info.warnings
  }

  /** Whether a selection brings the Titelei along; null forgets it, for the whole project. */
  async setScope(titelei: boolean | null): Promise<void> {
    if (!this.selection || this.busy) return
    if (titelei === null) this.selection = null
    else this.selection = { ...this.selection, titelei }
    this.result = null
    await Promise.all([this.readWarnings(), this.check()])
  }

  close(): void {
    if (!this.busy) this.open = false
  }

  /** Looks at the text as the format would take it. An answer to an older question is not taken. */
  private asked = 0
  private async check(): Promise<void> {
    const mine = (this.asked += 1)
    const answer = await call(
      window.api.pandoc.check({
        format: this.format,
        numberHeadings: this.choice.numberHeadings,
        language: i18n.locale,
        ...this.scope(),
      }),
    )
    if (!answer || mine !== this.asked) return
    this.found = answer.problems
    this.citation = answer.citation
  }

  /** The name of the file that sets the look of the chosen format, or null for Pandoc's own. */
  get look(): string | null {
    return this.info?.looks[this.format] ?? null
  }

  private setLook(look: string | null): void {
    if (!this.info) return
    const looks = { ...this.info.looks }
    if (look === null) delete looks[this.format]
    else looks[this.format] = look
    this.info = { ...this.info, looks }
  }

  /** Another format: what the last export said was about the other one. */
  setFormat(format: PandocFormat): void {
    if (this.busy || format === this.format) return
    const before = this.choice.marks
    this.format = format
    this.result = null
    void this.keep()
    void this.check()
    if ((before === 'omit') !== (this.choice.marks === 'omit')) void this.readWarnings()
  }

  /** Changes what is chosen for the format. */
  choose(change: Partial<PandocChoice>): void {
    if (!this.info) return
    const before = this.choice.marks
    const choice = { ...this.choice, ...change }
    this.info = { ...this.info, choices: { ...this.info.choices, [this.format]: choice } }
    void this.keep()
    const omitted = (before === 'omit') !== (choice.marks === 'omit')
    if (omitted) void this.readWarnings()
    // A reference to a heading without a number is another one.
    if (omitted || change.numberHeadings !== undefined) void this.check()
  }

  private async keep(): Promise<void> {
    await call(window.api.pandoc.keep({ format: this.format, ...this.choice }))
  }

  /** Asks for the file that sets the look of the chosen format, or goes back to Pandoc's own. */
  async chooseLook(choose: boolean): Promise<void> {
    const kind = PANDOC_TRAITS[this.format].look?.kind
    if (!kind) return
    const answer = await call(
      window.api.pandoc.look({
        format: this.format,
        choose,
        dialogTitle: i18n.t(`pandoc.look.${kind}.choose`),
        filterName: i18n.t(`pandoc.look.${kind}.filter`),
      }),
    )
    if (answer) this.setLook(answer.look)
  }

  /** Saves Pandoc's own file for the look, for the writer to change, and takes it as the look. */
  async savePattern(): Promise<void> {
    const look = PANDOC_TRAITS[this.format].look
    if (!look?.pattern) return
    const answer = await call(
      window.api.pandoc.pattern({
        format: this.format,
        dialogTitle: i18n.t('pandoc.look.pattern'),
        filterName: i18n.t(`pandoc.look.${look.kind}.filter`),
        fileName: `${i18n.t('pandoc.look.pattern.name')}.${look.extensions[0]}`,
      }),
    )
    if (answer && answer.look !== null) this.setLook(answer.look)
  }

  async run(): Promise<void> {
    if (this.busy || !this.info) return
    this.busy = true
    this.result = null
    const quiet = window.api.on.pandoc.progress(({ share }) => (this.share = share))
    try {
      await editor.flush()
      const name = project.snapshot?.title ?? 'Export'
      const title = (
        this.selection ? i18n.t('export.selectionFile', { title: name }) : name
      ).replace(/[\\/:*?"<>|]/g, '-')
      const { comments, numberHeadings } = this.choice
      this.result = await call(
        window.api.pandoc.run({
          format: this.format,
          comments: comments ? 'footnote' : 'remove',
          numberHeadings,
          ...this.scope(),
          dialogTitle: i18n.t('pandoc.saveTitle'),
          filterName: i18n.t(`pandoc.filter.${this.format}`),
          fileName: `${title}.${PANDOC_TRAITS[this.format].extension}`,
        }),
      )
    } finally {
      quiet()
      this.share = null
      this.busy = false
    }
  }

  /** Ends the export that runs: nothing is written. */
  async cancel(): Promise<void> {
    await call(window.api.pandoc.cancel({}))
  }

  /** Opens the file the last export wrote, or shows it (or the file for the look) in its folder. */
  async showFile(how: 'open' | 'reveal', look = false): Promise<void> {
    const answer = await call(
      window.api.pandoc.show({ how, ...(look ? { look: this.format } : {}) }),
    )
    if (answer && !answer.shown && this.result?.ok)
      notify('error', i18n.t('export.result.notShown', { path: this.result.path }))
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
