import type { z } from 'zod'
import { applyChanges, changesBetween, mergeSets, setValueForAll } from '@core/export/custom'
import type { Sets, ValueChange } from '@core/export/custom'
import { documentStyle, withPage } from '@core/export/page'
import { resolveStyle } from '@core/export/style'
import { fontProblems } from '@core/export/fonts'
import { TEMPLATE_STYLE } from '@core/export/styles'
import { TITELEI } from '@core/project/paths'
import type {
  exportInfoSchema,
  exportResultSchema,
  exportSelectionSchema,
  typstFolderResultSchema,
} from '@shared/export'
import type { templateDetailSchema, templateEntrySchema } from '@shared/templates'
import { call } from '../../lib/api'
import { i18n } from '../../i18n/i18n.svelte'
import type { Locale } from '../../i18n/translate'
import { confirmDialog, notify, promptDialog, setExportHalf, ui } from '../../lib/ui.svelte'
import type { ExportHalf } from '../../lib/ui.svelte'
import { editor } from '../editor/editorSession.svelte'
import { preview } from './preview.svelte'
import type { Sample } from './preview.svelte'
import { project } from '../sidebar/project.svelte'
import { headingNumbering } from './numbering.svelte'

export type ExportInfo = z.infer<typeof exportInfoSchema>
export type ExportResult = z.infer<typeof exportResultSchema>
export type Profile = ExportInfo['profile']
export type TypstFolderResult = z.infer<typeof typstFolderResultSchema>
export type Selection = z.infer<typeof exportSelectionSchema>
export type TemplateEntry = z.infer<typeof templateEntrySchema>
export type TemplateDetail = z.infer<typeof templateDetailSchema>
export type PropValue = string | boolean

/** The id of the panel with what the export itself needs: citation style, options, warnings, the result. */
export const EXPORT = '__export'

/** The id of the panel with the templates: choosing one, copying, renaming, saving and deleting it. */
export const TEMPLATES = '__templates'

/** The id of the panel for the options of the template, which the document's half offers. */
export const OPTIONS = '__options'

/** The id of the panel with the main file of a Typst template, which stands for all its elements. */
export const MAIN = '__main'
/** The id of the panel with the file a Typst template came with. */
export const STARTER = '__starter'
/** The id of the panel that saves the project as a Typst folder: a way of exporting, for a Typst template. */
export const FOLDER = '__folder'

/** The colours of a template, which its elements name: an entry of their own after the elements. */
export const PALETTE = 'palette'
/** The list of a template's elements, which the design opens with. */
export const ALL = '__all'

/** Pause after the last change before the pages are made again. */
const REFRESH_PAUSE_MS = 600
/** The same after a value of the template, for a document whose pages are made in a moment: a change is seen as it is made. */
const QUICK_PAUSE_MS = 40
const QUICK_MS = 1200

/**
 * The one dialog for templates and export, in two halves over the same pages: the document (its
 * template, its settings, what is still open, the export) and the design of the template (its
 * elements with their values). The templates to choose from take the place of the pages meanwhile.
 * A change of the template is written at once. The profile (template, options, citation style, …)
 * is remembered when the dialog closes or an export is made.
 */
class ExportStore {
  open = $state(false)
  info = $state.raw<ExportInfo | null>(null)
  profile = $state<Profile | null>(null)
  busy = $state(false)
  result = $state.raw<ExportResult | null>(null)
  /** The sheets this export prints, chosen in the sidebar; null for the whole project. Not saved. */
  selection = $state<Selection | null>(null)

  list = $state.raw<TemplateEntry[]>([])
  detail = $state.raw<TemplateDetail | null>(null)
  /** The half shown: the document with what its export needs, or the design of its template. */
  half = $state<ExportHalf>('document')
  /** The templates are shown to choose from, in the place of the pages. */
  choosingTemplate = $state(false)
  /** The panel of the design: an element's id, or one of `ALL`, `OPTIONS`, `MAIN`, `STARTER`, `FOLDER`. */
  private panel = $state(ALL)
  /** The id of a property whose last value was refused, to mark it. */
  refused = $state<string | null>(null)
  /** The first page of each template as a picture (a data URL), by template id. */
  thumbnails = $state.raw<Record<string, string>>({})

  /** The main file of the Typst template shown, as its field has it (written a moment later). */
  main = $state('')
  /** A Typst template is being fetched and added. */
  adding = $state(false)
  /** What the last "Als Typst-Ordner speichern" did, until the dialog closes or another template is chosen. */
  folder = $state.raw<TypstFolderResult | null>(null)
  private mainTimer: ReturnType<typeof setTimeout> | undefined
  private mainWrite: Promise<void> = Promise.resolve()
  /** What the main file of the template shown holds: the text last read from it or written to it. */
  private mainOnFile = ''

  /** Changes of the template on their way to the main process. */
  private writes = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private thumbTimer: ReturnType<typeof setTimeout> | undefined
  /** The profile as it was last saved, to tell whether closing has anything to write. */
  private saved = ''

  /** The id of the template shown, which is the profile's. */
  selectedId = $derived(this.profile?.template ?? '')
  /** The title page is printed and no author is named. Whether a Typst template prints one is its own business. */
  noAuthors = $derived(this.info?.warnings.noAuthors === true && this.detail?.typst == null)
  /** How many things are still open in the text, which the export would print or leave out. */
  openCount = $derived.by(() => {
    const w = this.info?.warnings
    return w
      ? w.comments +
          w.missingCitations +
          w.checks +
          w.references.length +
          w.unknownCitations.length +
          w.emptyPassages.length +
          w.emptyImages.length +
          w.openComments.length +
          (this.noAuthors ? 1 : 0) +
          (this.missingTemplate !== null ? 1 : 0) +
          (w.oneListByNumber ? 1 : 0) +
          this.fontIssues.length
      : this.fontIssues.length
  })
  /** What the template sets: its base's values with the writer's on top. */
  sets = $derived<Sets>(this.detail ? mergeSets(this.detail.baseSets, this.detail.overrides) : {})
  /** The template's own style: with the paper it was drawn for, whatever the document's is. */
  templateStyle = $derived(resolveStyle({ element: this.sets }, { keepTokens: true }).style)
  /** The style with the document's own page (`withPage`): what the panels show and draw. */
  resolved = $derived(
    this.profile ? withPage(this.templateStyle, this.profile) : this.templateStyle,
  )
  /** The style the pages are set in: that, with the document's own hyphenation. */
  printed = $derived(
    this.profile ? documentStyle(this.templateStyle, this.profile) : this.templateStyle,
  )
  /** The template shown is a Typst template: it has a main file and no values. */
  isTypst = $derived(this.detail?.typst != null)
  /** What the template asks of its fonts that this machine's fonts do not have. */
  fontIssues = $derived(
    this.isTypst ? [] : fontProblems(this.resolved, this.detail?.families ?? []),
  )
  /** What the compiler said of the main file of the Typst template, when it last made the pages. */
  mainProblems = $derived(preview.diagnostics.filter((d) => d.main === true))

  /** The panel that stands for `panel` with the template shown: a Typst template has no elements, any other no main file. */
  private panelFor(panel: string): string {
    const typst = panel === MAIN || panel === STARTER || panel === FOLDER
    if (this.isTypst) return typst ? panel : MAIN
    return typst ? ALL : panel
  }

  /** What is shown, as one name: `EXPORT` for the document, `TEMPLATES`, or a panel of the design. */
  get elementId(): string {
    if (this.choosingTemplate) return TEMPLATES
    return this.half === 'document' ? EXPORT : this.panel
  }

  /** Leads to what is named: every way from one part of the dialog to another goes through here. */
  set elementId(id: string) {
    if (id === TEMPLATES) {
      this.choosingTemplate = true
      return
    }
    if (id !== EXPORT) this.panel = this.panelFor(id)
    this.showHalf(id === EXPORT ? 'document' : 'design')
  }

  /** Shows one of the halves, and the pages again where the templates were. It is remembered. */
  showHalf(half: ExportHalf): void {
    this.choosingTemplate = false
    this.half = half
    if (ui.exportHalf !== half) setExportHalf(half)
    // The document's half shows the document.
    if (half === 'document') this.showSample(null)
  }

  /** Opens the dialog on a panel: unsaved text is written first, so the export has what is on the screen. */
  async show(panel: string = EXPORT, sheets: readonly string[] | null = null): Promise<void> {
    if (!project.snapshot) return
    await editor.flush()
    // A selection prints without the front matter until the writer asks for it.
    this.selection = sheets && sheets.length > 0 ? { sheets: [...sheets], titelei: false } : null
    // The profile is read with it: what is open is that of the profile as it is saved.
    const [info, list] = await Promise.all([
      call(window.api.export.info(this.scope())),
      call(window.api.templates.list({})),
    ])
    if (!info || !list) return
    this.info = info
    this.list = list
    this.profile = structuredClone(info.profile) as Profile
    this.saved = JSON.stringify(this.profile)
    this.missingTemplate = info.missingTemplate
    this.result = null
    this.folder = null
    const detail = await call(window.api.templates.get({ id: info.profile.template }))
    if (!detail) return
    this.detail = detail
    this.main = detail.typst?.main ?? ''
    this.mainOnFile = this.main
    this.panel = this.panelFor(this.panel)
    this.choosingTemplate = false
    // It opens as it was left; sheets that were chosen to be exported are the document's business.
    this.half = this.selection ? 'document' : ui.exportHalf
    if (panel !== EXPORT) this.elementId = panel
    this.refused = null
    this.open = true
    void this.loadThumbnails()
  }

  /** Opens the dialog to export only these sheets (the sidebar's "Auswahl exportieren …"). */
  showSelection(sheets: readonly string[]): Promise<void> {
    return this.show(EXPORT, sheets)
  }

  /** What the main process is told of the selection: nothing for the whole project. */
  private scope(): { selection?: Selection } {
    return this.selection ? { selection: $state.snapshot(this.selection) as Selection } : {}
  }

  /** What is open in what is exported, with the highlights as they are chosen now. */
  private readInfo(): Promise<ExportInfo | null> {
    return call(
      window.api.export.info({
        ...this.scope(),
        ...(this.profile ? { marks: this.profile.marks } : {}),
      }),
    )
  }

  /** What becomes of highlights. What is open in a text that is left out is not open any more. */
  async setMarks(marks: Profile['marks']): Promise<void> {
    if (!this.profile || this.profile.marks === marks) return
    const omitted = this.profile.marks === 'omit' || marks === 'omit'
    this.profile.marks = marks
    if (!omitted) return
    const info = await this.readInfo()
    if (info && this.open) this.info = info
  }

  /** Whether a selection prints the front matter; null forgets the selection, for the whole project. */
  async setScope(titelei: boolean | null): Promise<void> {
    if (!this.selection) return
    if (titelei === null) this.selection = null
    else this.selection.titelei = titelei
    this.result = null
    this.refreshPreview(0)
    const info = await this.readInfo()
    if (info && this.open) this.info = info
  }

  /**
   * Asks for a citation style of the writer's own (a CSL file), takes it into the project, and
   * chooses it for the document.
   */
  async addStyle(): Promise<void> {
    const done = await call(
      window.api.export.addStyle({
        dialogTitle: i18n.t('export.citationStyle.pick'),
        filterName: i18n.t('export.citationStyle.filter'),
      }),
    )
    const style = done?.style
    if (!style || !this.info || !this.profile) return
    if (!this.info.styles.some((s) => s.id === style.id))
      this.info = { ...this.info, styles: [...this.info.styles, style] }
    this.profile.citationStyle = style.id
  }

  /**
   * The template the project names and this computer lacks (one of the writer's own, made on
   * another computer), until the writer chooses a template here. The dialog works with another one
   * meanwhile, but the project keeps its own: a change of any other setting does not write the
   * stand-in over it.
   */
  missingTemplate = $state<string | null>(null)

  /** Remembers the profile when it changed, and tells the rest of the app which template it names now. */
  private async save(): Promise<void> {
    const profile = this.profile
    if (!profile || JSON.stringify(profile) === this.saved) return
    const snapshot = {
      ...($state.snapshot(profile) as Profile),
      ...(this.missingTemplate !== null ? { template: this.missingTemplate } : {}),
    }
    if (await call(window.api.export.saveProfile({ profile: snapshot }))) {
      this.saved = JSON.stringify(profile)
    }
  }

  /** Leaves the dialog: the profile is saved, the pages are forgotten, and the chips follow the profile. */
  private async leave(): Promise<void> {
    clearTimeout(this.timer)
    clearTimeout(this.thumbTimer)
    // A template chosen a moment ago is still being read: it is the export's before the profile
    // is saved, or the choice would be lost with the closing.
    await this.choosing
    await this.flushMain()
    this.open = false
    this.past = []
    this.future = []
    preview.profile = null
    preview.selection = null
    preview.reset()
    await this.save()
    if (project.snapshot) void headingNumbering.refresh()
  }

  async close(): Promise<void> {
    if (this.busy) return
    await this.leave()
  }

  /**
   * Another template: it is the export's from now on, and its properties are shown. A choice the
   * writer made stays where the new template has that option; one that was only the old template's
   * default gives way to the new template's.
   */
  select(id: string): Promise<void> {
    const taken = this.choosing.then(() => this.take(id))
    this.choosing = taken.catch(() => undefined)
    return taken
  }

  /** The choices of a template that are under way, one after the other; closing waits for them. */
  private choosing: Promise<void> = Promise.resolve()

  private async take(id: string): Promise<void> {
    await this.flushMain()
    const detail = await call(window.api.templates.get({ id }))
    if (!detail) return
    const profile = this.profile
    // The writer's own choice: the project is no longer kept at a template this computer lacks.
    this.missingTemplate = null
    if (profile && profile.template !== id) {
      const from = this.info?.templates.find((t) => t.id === profile.template)
      const to = this.info?.templates.find((t) => t.id === id)
      const kept: Profile['options'] = {}
      for (const [key, value] of Object.entries(profile.options)) {
        const before = from?.options.find((o) => o.id === key)
        if (to?.options.some((o) => o.id === key) && before && value !== before.default)
          kept[key] = value
      }
      profile.options = kept
      profile.template = id
      // A Typst template sets its own citation style until the writer chooses one; a template of
      // the app has none of its own.
      const styles = this.info?.styles ?? []
      if (detail.typst) profile.citationStyle = TEMPLATE_STYLE
      else if (!styles.some((s) => s.id === profile.citationStyle))
        profile.citationStyle = styles[0]?.id ?? profile.citationStyle
    }
    this.detail = detail
    this.main = detail.typst?.main ?? ''
    this.mainOnFile = this.main
    this.folder = null
    this.panel = this.panelFor(this.panel)
    this.refused = null
  }

  /**
   * Saves the project as a plain Typst project, with the Typst template shown: a folder that
   * compiles without the app, for a journal that wants the sources or for another Typst editor.
   */
  async saveTypstFolder(): Promise<void> {
    const profile = this.profile
    const detail = this.detail
    if (!profile || !detail?.typst || this.busy) return
    this.busy = true
    this.folder = null
    try {
      await this.flushMain()
      await editor.flush()
      const title = (project.snapshot?.title ?? 'Export').replace(/[\\/:*?"<>|]/g, '-')
      const result = await call(
        window.api.export.saveTypstFolder({
          profile: $state.snapshot(profile) as Profile,
          dialogTitle: i18n.t('templates.typst.save.title'),
          name: `${title} – ${detail.name.replace(/[\\/:*?"<>|]/g, '-')}`,
        }),
      )
      if (result && !(result.ok === false && result.reason === 'cancelled')) this.folder = result
    } finally {
      this.busy = false
    }
  }

  /** The main file of the Typst template shown, as typed: it is written after a moment, and the pages follow. */
  setMain(text: string): void {
    const detail = this.detail
    if (!detail?.typst || text === this.main) return
    this.main = text
    clearTimeout(this.mainTimer)
    this.mainTimer = setTimeout(() => void this.flushMain(), REFRESH_PAUSE_MS)
  }

  /** Writes the main file now when the field has another text than the file. */
  private flushMain(): Promise<void> {
    clearTimeout(this.mainTimer)
    const detail = this.detail
    if (!detail?.typst || detail.typst.main === this.main) return this.mainWrite
    const text = this.main
    const typst = detail.typst
    // Shown as written at once, so the same text is not sent twice.
    this.detail = { ...detail, typst: { ...typst, main: text } }
    this.mainWrite = this.mainWrite.then(async () => {
      const done = await call(window.api.templates.setMain({ id: detail.id, text }))
      const now = this.detail
      if (!done) {
        // Not written: the file holds what it held, so the next pause in the typing, an export
        // and the closing of the dialog write it again.
        if (now?.id === detail.id && now.typst?.main === text)
          this.detail = { ...now, typst: { ...now.typst, main: this.mainOnFile } }
        return
      }
      if (now?.id === detail.id) this.mainOnFile = text
      if (this.open && this.detail?.id === detail.id) {
        this.refreshPreview(0)
        clearTimeout(this.thumbTimer)
        this.thumbTimer = setTimeout(() => void this.loadThumbnails(detail.id), REFRESH_PAUSE_MS)
      }
    })
    return this.mainWrite
  }

  /** Puts the main file back to what the app proposes from the template's starter. */
  async resetMain(): Promise<void> {
    const detail = this.detail
    if (!detail?.typst) return
    const sure = await confirmDialog({
      title: i18n.t('templates.typst.reset.title'),
      message: i18n.t('templates.typst.reset.message'),
      confirmLabel: i18n.t('templates.typst.reset.confirm'),
      danger: true,
    })
    if (!sure) return
    await this.flushMain()
    const result = await call(window.api.templates.resetMain({ id: detail.id }))
    if (!result || this.detail?.id !== detail.id || !this.detail.typst) return
    this.detail = { ...this.detail, typst: { ...this.detail.typst, main: result.main } }
    this.main = result.main
    this.mainOnFile = result.main
    this.refreshPreview(0)
  }

  /** What the writer is told before a Typst template is added: it is a program. */
  private trusted(): Promise<boolean> {
    return confirmDialog({
      title: i18n.t('templates.typst.add.title'),
      message: i18n.t('templates.typst.add.message'),
      confirmLabel: i18n.t('templates.typst.add.confirm'),
    })
  }

  /** Adds a template of Typst Universe by its name, and shows its main file. */
  async addTypst(): Promise<void> {
    if (this.adding) return
    const source = await promptDialog({
      title: i18n.t('templates.typst.add.title'),
      label: i18n.t('templates.typst.add.label'),
      initial: '',
      confirm: i18n.t('prompt.add'),
    })
    if (source === null || source.trim() === '' || !(await this.trusted())) return
    this.adding = true
    notify('info', i18n.t('templates.typst.adding'), 60_000)
    try {
      const result = await call(window.api.templates.addTypst({ source, name: '' }))
      if (!result) return
      if (result.id === null) {
        notify('error', i18n.t('templates.typst.failed', { problem: result.problem ?? '' }))
        return
      }
      await this.reload(result.id)
      this.elementId = MAIN
      notify('info', i18n.t('templates.file.added', { name: this.detail?.name ?? '' }))
    } finally {
      this.adding = false
    }
  }

  /** Adds a folder as a Typst template, and shows its main file. */
  async addTypstFolder(): Promise<void> {
    if (this.adding || !(await this.trusted())) return
    this.adding = true
    try {
      const result = await call(
        window.api.templates.addTypstFolder({
          dialogTitle: i18n.t('templates.typst.folder.title'),
          name: '',
        }),
      )
      if (!result?.id) return
      await this.reload(result.id)
      this.elementId = MAIN
      notify('info', i18n.t('templates.file.added', { name: this.detail?.name ?? '' }))
    } finally {
      this.adding = false
    }
  }

  /** Reads the shown template again from what is saved. */
  private async refreshDetail(id: string): Promise<void> {
    const detail = await call(window.api.templates.get({ id }))
    if (detail && this.detail?.id === id) this.detail = detail
  }

  /** Makes the pages again, at once or after the pause that lets a burst of changes count as one. */
  refreshPreview(pause = REFRESH_PAUSE_MS): void {
    clearTimeout(this.timer)
    if (!this.open || !this.profile) return
    this.timer = setTimeout(() => {
      preview.profile = $state.snapshot(this.profile) as Profile
      preview.selection = this.scope().selection ?? null
      void preview.refresh()
    }, pause)
  }

  /** Shows the sample with every element in place of the text, or the text again (null). */
  showSample(sample: Sample | null): void {
    const next = this.isTypst ? null : sample
    if (preview.sample === next) return
    preview.sample = next
    this.refreshPreview(0)
  }

  /** The values of the template as they were when a drag of one began. */
  private dragged: { id: string; sets: Sets } | null = null
  private following: Promise<void> | null = null

  /**
   * A value while it is dragged: shown at once, and written and set on the pages as fast as those
   * are made. One change for the way back, however long the drag was.
   */
  drag(element: string, prop: string, value: string): void {
    const detail = this.detail
    if (!detail || detail.builtin) return
    this.dragged ??= { id: detail.id, sets: detail.overrides }
    const next = setValueForAll(detail.baseSets, detail.overrides, element, prop, value)
    if (!next.ok) return
    this.detail = { ...detail, overrides: next.sets }
    this.following ??= this.follow()
  }

  /** Ends a drag: what it came to is one change, which can be taken back at once. */
  drop(): void {
    const before = this.dragged
    this.dragged = null
    const detail = this.detail
    if (!before || detail?.id !== before.id) return
    if (changesBetween(before.sets, detail.overrides).length === 0) return
    this.remember({ id: before.id, overrides: before.sets })
    clearTimeout(this.thumbTimer)
    this.thumbTimer = setTimeout(() => void this.loadThumbnails(detail.id), REFRESH_PAUSE_MS)
  }

  /** Writes what a drag has come to and makes the pages of it, until it has come to rest. */
  private async follow(): Promise<void> {
    const id = this.detail!.id
    let written = this.dragged?.sets ?? this.detail!.overrides
    this.writes += 1
    for (;;) {
      const now = this.detail
      if (now?.id !== id) break
      const changes = changesBetween(written, now.overrides)
      if (changes.length === 0) break
      written = now.overrides
      if (!(await call(window.api.templates.setMany({ id, changes })))) break
      preview.profile = $state.snapshot(this.profile) as Profile
      clearTimeout(this.timer)
      await preview.refresh()
    }
    this.writes -= 1
    this.following = null
  }

  /** The pictures of the templates: all of them when the dialog opens, one again when its template changed. */
  async loadThumbnails(only?: string): Promise<void> {
    const language = i18n.locale
    await Promise.all(
      this.list
        .filter((t) => only === undefined || t.id === only)
        .map(async (t) => {
          // Not through `call`: a missing picture is no reason for an error message.
          const result = await window.api.export.thumbnail({ template: t.id, language })
          if (result.ok && result.value.png)
            this.thumbnails = {
              ...this.thumbnails,
              [t.id]: `data:image/png;base64,${result.value.png}`,
            }
        }),
    )
  }

  /** Reads the templates (and so the options the export offers) again; the profile keeps its choices. */
  private async reload(selectId?: string): Promise<void> {
    const [info, list] = await Promise.all([this.readInfo(), call(window.api.templates.list({}))])
    if (info) this.info = info
    if (list) this.list = list
    if (selectId) await this.select(selectId)
    if (this.profile && !this.list.some((t) => t.id === this.profile!.template) && info)
      await this.select(info.profile.template)
    void this.loadThumbnails()
  }

  /** Makes a template of the writer's own from the one shown. */
  async duplicate(): Promise<void> {
    const source = this.list.find((t) => t.id === this.selectedId)
    if (!source) return
    const name = await promptDialog({
      title: i18n.t('templates.duplicate.title'),
      label: i18n.t('templates.duplicate.label'),
      initial: i18n.t('templates.duplicate.initial', { name: source.name[this.lang] }),
      confirm: i18n.t('prompt.create'),
    })
    if (name === null) return
    const made = await call(window.api.templates.create({ baseId: source.id, name }))
    if (made) await this.reload(made.id)
  }

  async rename(): Promise<void> {
    const entry = this.list.find((t) => t.id === this.selectedId)
    if (!entry || entry.builtin) return
    const name = await promptDialog({
      title: i18n.t('templates.rename.title'),
      label: i18n.t('templates.duplicate.label'),
      initial: entry.name[this.lang],
      confirm: i18n.t('prompt.rename'),
    })
    if (name === null) return
    const done = await call(window.api.templates.rename({ id: entry.id, name }))
    if (done) await this.reload(entry.id)
  }

  async remove(): Promise<void> {
    const entry = this.list.find((t) => t.id === this.selectedId)
    if (!entry || entry.builtin) return
    const sure = await confirmDialog({
      title: i18n.t('templates.remove.title'),
      message: i18n.t('templates.remove.message', { name: entry.name[this.lang] }),
      confirmLabel: i18n.t('templates.remove.confirm'),
      danger: true,
    })
    if (!sure) return
    const done = await call(window.api.templates.remove({ id: entry.id }))
    if (!done) return
    notify('info', i18n.t('templates.removed', { name: entry.name[this.lang] }))
    this.thumbnails = Object.fromEntries(
      Object.entries(this.thumbnails).filter(([id]) => id !== entry.id),
    )
    await this.reload(entry.base ?? this.list.find((t) => t.builtin)?.id)
  }

  /** Saves the template shown as a file, to share it or keep it elsewhere. */
  async exportFile(): Promise<void> {
    const entry = this.list.find((t) => t.id === this.selectedId)
    if (!entry || entry.builtin || entry.typst) return
    const name = entry.name[this.lang].replace(/[\\/:*?"<>|]/g, '-')
    const result = await call(
      window.api.templates.exportFile({
        id: entry.id,
        dialogTitle: i18n.t('templates.file.saveTitle'),
        filterName: i18n.t('templates.file.filter'),
        fileName: `${name}.ezetta-template`,
      }),
    )
    if (result?.path) notify('info', i18n.t('templates.file.saved', { path: result.path }))
  }

  /** Adds the template in a file as one of the writer's own, and shows it. */
  async importFile(): Promise<void> {
    const result = await call(
      window.api.templates.importFile({
        dialogTitle: i18n.t('templates.file.loadTitle'),
        filterName: i18n.t('templates.file.filter'),
      }),
    )
    if (!result?.id) return
    await this.reload(result.id)
    notify('info', i18n.t('templates.file.added', { name: this.detail?.name ?? '' }))
  }

  /** Changes the default of an option of the template shown, or whether the document's half offers it; null takes a field back to the base's. */
  async setOption(
    option: string,
    patch: { default?: PropValue | null; hidden?: boolean | null },
  ): Promise<void> {
    const detail = this.detail
    if (!detail || detail.builtin) return
    // Shown at once, so a click is not undone by the answer to an earlier one still on its way.
    this.detail = {
      ...detail,
      options: detail.options.map((o) =>
        o.id !== option
          ? o
          : ({
              ...o,
              ...(patch.default !== undefined ? { default: patch.default ?? o.baseDefault } : {}),
              ...(patch.hidden !== undefined ? { hidden: patch.hidden ?? false } : {}),
            } as typeof o),
      ),
    }
    this.writes += 1
    const result = await call(window.api.templates.setOption({ id: detail.id, option, ...patch }))
    this.writes -= 1
    // The pages follow: an option the document does not set prints as the template's default.
    if (result) this.refreshPreview()
    // What is saved is taken once no other change is still on its way (it would not have it yet).
    if (result && this.writes === 0 && this.detail?.id === detail.id) {
      this.detail = { ...this.detail, options: result.options }
      const info = await this.readInfo()
      if (info) this.info = info
    }
  }

  /**
   * The values of the writer's own template before each change, newest last, and those a step back
   * left: Cmd+Z in the dialog steps back, with Shift forth again. Kept while the dialog is open.
   */
  private past = $state<{ id: string; sets: Sets; layout: boolean }[]>([])
  private future = $state<{ id: string; sets: Sets }[]>([])
  /** Whether a change of the shown template can be taken back, or made again. */
  canUndo = $derived(this.past.some((step) => step.id === this.detail?.id))
  canRedo = $derived(this.future.some((step) => step.id === this.detail?.id))
  /** Whether the last change of the shown template was a layout of the title page. */
  layoutUndo = $derived.by(() => {
    const last = this.past.at(-1)
    // Until the next change, and once: a step back is a change too.
    return last !== undefined && last.layout && last.id === this.detail?.id && !this.canRedo
  })

  /** Keeps the values as they are, before a change. */
  private remember(detail: { id: string; overrides: Sets }, layout = false): void {
    this.past = [...this.past.slice(-99), { id: detail.id, sets: detail.overrides, layout }]
    this.future = []
  }

  /** Takes the last change of the shown template back. */
  async undoValues(): Promise<void> {
    const detail = this.detail
    if (!detail || detail.builtin) return
    // A step that changed nothing (a value that was refused, or set to what it was) is passed over.
    for (;;) {
      const index = this.past.findLastIndex((step) => step.id === detail.id)
      if (index < 0) return
      const step = this.past[index]!
      this.past = this.past.filter((_, i) => i !== index)
      const changes = changesBetween(detail.overrides, step.sets)
      if (changes.length === 0) continue
      this.future = [...this.future, { id: detail.id, sets: detail.overrides }]
      await this.writeMany(changes)
      return
    }
  }

  /** Makes the change again that was taken back last. */
  async redoValues(): Promise<void> {
    const detail = this.detail
    if (!detail || detail.builtin) return
    const index = this.future.findLastIndex((step) => step.id === detail.id)
    if (index < 0) return
    const step = this.future[index]!
    this.future = this.future.filter((_, i) => i !== index)
    this.past = [...this.past, { id: detail.id, sets: detail.overrides, layout: false }]
    await this.writeMany(changesBetween(detail.overrides, step.sets))
  }

  /** Sets a value of the shown template, or with `null` takes it back to the base's. */
  async set(element: string, prop: string, value: PropValue | null): Promise<void> {
    const detail = this.detail
    if (!detail || detail.builtin) return
    this.remember(detail)
    // Shown at once, as the main process will write it (a value for all headings reaches every
    // level), so a click is not undone by the answer to an earlier one still on its way.
    const optimistic = setValueForAll(detail.baseSets, detail.overrides, element, prop, value)
    if (optimistic.ok) this.detail = { ...detail, overrides: optimistic.sets }
    this.writes += 1
    const result = await call(window.api.templates.set({ id: detail.id, element, prop, value }))
    this.writes -= 1
    if (!result) {
      this.refused = `${element}.${prop}`
      // Refused: back to what is saved.
      if (this.writes === 0 && this.detail?.id === detail.id) await this.refreshDetail(detail.id)
      return
    }
    this.refused = null
    this.written(detail.id, result.overrides)
  }

  /**
   * Sets several values of the shown template in one write (a layout of the title page); `null`
   * takes one back. `layout` says that it is a layout, whose way back the layouts show themselves.
   */
  async setMany(changes: ValueChange[], layout = false): Promise<void> {
    const detail = this.detail
    if (!detail || detail.builtin || changes.length === 0) return
    this.remember(detail, layout)
    await this.writeMany(changes)
  }

  private async writeMany(changes: ValueChange[]): Promise<void> {
    const detail = this.detail
    if (!detail || detail.builtin || changes.length === 0) return
    const optimistic = applyChanges(detail.overrides, changes)
    if (optimistic.ok) this.detail = { ...detail, overrides: optimistic.sets }
    this.writes += 1
    const result = await call(window.api.templates.setMany({ id: detail.id, changes }))
    this.writes -= 1
    if (!result) {
      if (this.writes === 0 && this.detail?.id === detail.id) await this.refreshDetail(detail.id)
      return
    }
    this.written(detail.id, result.overrides)
  }

  /** What was written: taken once no other change is still on its way; the pages and the template's picture follow. */
  private written(id: string, overrides: Sets): void {
    if (this.writes === 0 && this.detail?.id === id) this.detail = { ...this.detail, overrides }
    const quick = preview.took > 0 && preview.took < QUICK_MS
    this.refreshPreview(quick ? QUICK_PAUSE_MS : REFRESH_PAUSE_MS)
    // The template's picture follows, after the same pause.
    clearTimeout(this.thumbTimer)
    this.thumbTimer = setTimeout(() => void this.loadThumbnails(id), REFRESH_PAUSE_MS)
  }

  /** Asks where to save, and exports. */
  async run(): Promise<void> {
    if (!this.profile || this.busy) return
    this.busy = true
    this.result = null
    this.elementId = EXPORT
    try {
      await this.flushMain()
      await editor.flush()
      const safe = (text: string): string => text.replace(/[\\/:*?"<>|]/g, '-').trim()
      const title = safe(project.snapshot?.title ?? 'Export')
      // A selection is named after its one sheet's first line, or as a selection of the project.
      const chosen = this.selection?.sheets ?? []
      const name =
        chosen.length === 0
          ? title
          : chosen.length === 1
            ? `${title} – ${safe(project.sheetLabel(chosen[0]!)).slice(0, 60).trim()}`
            : i18n.t('export.selectionFile', { title })
      const result = await call(
        window.api.export.run({
          profile: $state.snapshot(this.profile) as Profile,
          ...this.scope(),
          dialogTitle: i18n.t('export.saveTitle'),
          filterName: i18n.t('export.filter'),
          fileName: `${name.slice(0, 190)}.pdf`,
        }),
      )
      this.result = result
      // The profile was saved with the export: the chips follow its numbering.
      void headingNumbering.refresh()
    } finally {
      this.busy = false
    }
  }

  /**
   * Opens the PDF the last export wrote with the system's program for it, or shows it in the file
   * manager. The main process knows which file that is; where it cannot be opened (it was moved,
   * or no program is set for it), its place is said.
   */
  async showFile(how: 'open' | 'reveal'): Promise<void> {
    const answer = await call(window.api.export.show({ how }))
    if (answer && !answer.shown && this.result?.ok)
      notify('error', i18n.t('export.result.notShown', { path: this.result.path }))
  }

  /** Leaves the dialog for the Titelei, where the authors are entered. */
  async goToTitelei(): Promise<void> {
    await this.leave()
    project.selectGroup(TITELEI)
  }

  /** Opens the sheet a message is about, at its line. */
  async goTo(sheet: string, line: number): Promise<void> {
    const read = await call(window.api.project.readSheet({ path: sheet }))
    let offset = 0
    if (read && line > 1) {
      const lines = read.content.split('\n')
      offset = lines.slice(0, Math.min(line - 1, lines.length)).join('\n').length + 1
    }
    await this.leave()
    await project.openSheet(sheet, offset)
  }

  private get lang(): Locale {
    return i18n.locale
  }
}

export const exporting = new ExportStore()
