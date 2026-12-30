import { isSameOrBelow, rebase, dirname, basename } from '@core/project/paths'
import { EXCERPTS, isExcerpt, MATERIAL, slotOf, TITELEI } from '@core/project/paths'
import type { TiteleiSlot } from '@core/project/paths'
import { findNode, flattenSheets, outsideGroups, structureSheets } from '@core/project/tree'
import { offsetsAfter } from '@core/typst/footnotes'
import { chipText } from '@core/bib/cite'
import type { WorkList } from '@core/bib/lists'
import type { QuoteStyle } from '@core/typst/quoteStyle'
import { fromTuple } from '@core/typst/targets'
import type { SheetTargets } from '@core/typst/targets'
import type { FootnoteOffsets, FootnoteSummary } from '@core/typst/footnotes'
import type {
  GroupNodeDto,
  RecentDto,
  SheetNodeDto,
  SnapshotDto,
  StatusDto,
  TiteleiDto,
  TreeNodeDto,
} from '@shared/project'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { flushSettings } from '../../lib/settings'
import type { DropSlot } from '../../lib/dropSlot'
import { confirmDialog, notify, promptDialog } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { excerptDesk } from '../editor/excerptDesk.svelte'
import { editor } from '../editor/editorSession.svelte'
import type { OpenOptions } from '../editor/editorSession.svelte'
import { split } from '../editor/split.svelte'

/** How long a closing window waits for its own settings to be saved. */
const SETTINGS_AT_CLOSE_MS = 1000
/** How long after the writer moved on the place in the project is told to the main process. */
const PLACE_AFTER_MS = 1000

/** The rest of a sheet's node for an excerpt, which is no part of the text and counts for nothing. */
const NO_PART_OF_THE_TEXT = {
  kind: 'sheet',
  export: false,
  inExport: false,
  status: 'draft',
  goal: null,
  footnoteWords: 0,
  chars: 0,
  footnoteChars: 0,
  spaces: 0,
  footnotes: 0,
  footnotesAfterChapter: null,
  figures: 0,
  tables: 0,
  citations: [],
  missingCitations: [],
  citationChecks: [],
  targets: [],
  annotations: [],
} satisfies Partial<SheetNodeDto>

/** An excerpt in the list of them: a sheet by the name of its work. */
export interface ExcerptNode extends SheetNodeDto {
  work: string | null
  passageCount: number
  /** Another number when its text is another. */
  stamp: number
}

const asGroup = (node: TreeNodeDto | null): GroupNodeDto | null =>
  node?.kind === 'group' ? node : null

/** Name that does not clash with existing entries of the same folder (case-insensitive). */
export function uniqueName(base: string, taken: readonly string[]): string {
  const key = (name: string): string => name.normalize('NFC').toLowerCase()
  const isTaken = (name: string): boolean => taken.some((t) => key(t) === key(name))
  if (!isTaken(base)) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base} ${n}`
    if (!isTaken(candidate)) return candidate
  }
}

class ProjectStore {
  /** Replaced as a whole by every update, never changed in place, so it is not made deeply reactive (160 sheets of nested data would be proxied on every access). */
  snapshot = $state.raw<SnapshotDto | null>(null)
  /** Group shown in the sheets column ("" is the top level). */
  selectedGroup = $state('')
  /** Selected rows of the sheets column. */
  selection = $state<string[]>([])
  /** The row being renamed inline. */
  renaming = $state<string | null>(null)
  recent = $state<RecentDto[]>([])
  ready = $state(false)
  /**
   * Counts the times a project was opened or closed in this window. What belongs to one project
   * and is not in its snapshot (its backup, its dictionary, the numbering of its template) is read
   * again when this changes: a project can take the place of another without the window noticing.
   */
  opened = $state(0)
  /** What the editor area shows: one sheet for editing, the continuous read-only view, or the form of the Titelei. */
  mode = $state<'editor' | 'flow' | 'titelei'>('editor')
  /**
   * Counts what was asked to be shown. A sheet is written before another view takes its place, and
   * the writer may have gone on by then: the last one asked for is shown.
   */
  private asked = 0
  /** The continuous view shows the selected group, or the sheets selected with Cmd or Shift. */
  flowKind = $state<'group' | 'selection'>('group')
  /** Bumped when files changed on disk behind the app, so the continuous view reloads. */
  contentStamp = $state(0)

  private anchor: string | null = null
  /** The place is told a moment after it changed; while the project goes back to its place, not at all. */
  private placeTimer: ReturnType<typeof setTimeout> | null = null
  private returning = false

  /** What a cross-reference can point at, sheet by sheet in project order (from the sheet statistics). */
  targetSheets = $derived.by((): SheetTargets[] =>
    this.snapshot
      ? flattenSheets(this.snapshot.tree).flatMap(({ node }) =>
          node.kind === 'sheet'
            ? [
                {
                  path: node.path,
                  inExport: node.inExport,
                  targets: node.targets.map(fromTuple),
                },
              ]
            : [],
        )
      : [],
  )

  currentGroup = $derived(
    asGroup(this.snapshot ? findNode(this.snapshot.tree, this.selectedGroup) : null),
  )

  /**
   * The excerpts, by the names of their works ("Simmel 1903"), each with the title of its work as
   * its text. One whose work is not in the bibliography any more goes by its citation key.
   */
  excerpts = $derived.by((): ExcerptNode[] => {
    void bibliography.version
    const { excerpts = [], language = 'de' } = this.snapshot ?? {}
    return excerpts
      .map(({ path, work, passages, words, stamp }) => {
        const entry = work === null ? undefined : bibliography.lookup(work)
        const name = basename(path).replace(/\.typ$/i, '')
        const title = entry ? chipText(entry, { language }) : (work ?? name)
        const preview: SheetNodeDto['preview'] = [[1, title]]
        if (entry?.title) preview.push([0, entry.title])
        const sheet = { path, name, words, title, preview }
        return { ...NO_PART_OF_THE_TEXT, ...sheet, work, passageCount: passages, stamp }
      })
      .sort((a, b) => a.title.localeCompare(b.title, language) || (a.path < b.path ? -1 : 1))
  })
  /** The excerpt that was open last: the list of them opens on it. */
  private lastExcerpt: string | null = null
  /** The sheet of the text that was open last: an excerpt goes beside it. */
  private lastSheet: string | null = null

  /** The excerpt of a work, if it has one. */
  excerptOf(work: string): ExcerptNode | null {
    return this.excerpts.find((one) => one.work === work) ?? null
  }

  /**
   * What the sheets column lists: the group's own sheets and those of all groups below it, except
   * the folders that are excluded from the export, which stand outside (a chosen one lists all of its own).
   */
  flatRows = $derived(this.currentGroup ? structureSheets(this.currentGroup) : [])

  /** The folders of the material, the top level of the section beside the document. */
  materialFolders = $derived.by((): GroupNodeDto[] => {
    const material = this.snapshot ? findNode(this.snapshot.tree, MATERIAL) : null
    return material?.kind === 'group'
      ? material.children.filter((c): c is GroupNodeDto => c.kind === 'group')
      : []
  })

  /**
   * Folders marked as not in the export in the document itself (a project written by hand: the
   * app moves such a folder into the material when it opens the project), which stand outside too.
   */
  markedFolders = $derived(
    this.snapshot ? outsideGroups(this.snapshot.tree).filter((g) => g.path !== MATERIAL) : [],
  )

  /** Everything the section of the material shows, in its order. */
  outside = $derived<GroupNodeDto[]>([
    ...this.materialFolders,
    ...(this.markedFolders as GroupNodeDto[]),
  ])

  /**
   * Sheets in the continuous view, in list order. A folder shows its sheets without the scrapsheets
   * (sheets kept out of the export, which are no part of the text); sheets the writer chose are shown.
   */
  flowPaths = $derived(
    this.flatRows.flatMap((r) =>
      r.node.kind === 'sheet' &&
      (this.flowKind === 'group' ? r.node.export : this.selection.includes(r.node.path))
        ? [r.node.path]
        : [],
    ),
  )

  /**
   * The goal of what the continuous view shows: the chosen group's, or the project's for "Alle
   * Blätter". None for sheets chosen one by one, which make no unit with a goal.
   */
  get flowGoal(): number | null {
    if (this.mode !== 'flow' || this.flowKind !== 'group') return null
    return this.selectedGroup === ''
      ? (this.snapshot?.goalWords ?? null)
      : (this.currentGroup?.goal ?? null)
  }

  /** What the row of all sheets says: the name the writer gave it, or the app's own. */
  get allSheetsName(): string {
    return this.tree?.name || i18n.t('sidebar.allSheets')
  }

  get tree(): GroupNodeDto | null {
    return this.snapshot?.tree ?? null
  }

  /** The title page fields and the sheets of the Titelei's slots. */
  get titelei(): TiteleiDto | null {
    return this.snapshot?.titelei ?? null
  }

  /** The sheet of a slot of the Titelei by its tree path (`:titelei/abstract.typ`), an excerpt by its own, else the node of the tree. */
  node(path: string): TreeNodeDto | null {
    if (!this.snapshot) return null
    const slot = slotOf(path)
    if (slot !== null) return this.snapshot.titelei.slots[slot]
    if (isExcerpt(path)) return this.excerpts.find((one) => one.path === path) ?? null
    return findNode(this.snapshot.tree, path)
  }

  /** Sets up subscriptions and loads what is already open (the project of the last session). */
  async init(): Promise<void> {
    window.api.on.project.changed(({ snapshot, externallyChanged }) => {
      this.apply(snapshot)
      if (externallyChanged.length > 0) this.contentStamp += 1
      editor.onProjectChanged(externallyChanged, (path) => this.node(path)?.kind === 'sheet')
    })
    // The window is closing: write what is unsaved. What could not be written (a full disk, a
    // folder that is gone) is not given up silently: the question goes back with the answer.
    window.api.on.app.flushRequested(() => {
      // A field of a form saves what was typed when it is left (the Titelei's fields): it is left
      // now, so that its words go to the project before the window does.
      const focused = document.activeElement
      if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement)
        focused.blur()
      const path = editor.path
      // Said at once, so the main process knows the page is at it and waits for a slow disk; the
      // question is the one to ask if the writing does not end.
      const pending =
        editor.hasUnsaved && path !== null
          ? {
              message: i18n.t('quit.saving.message'),
              detail: i18n.t('quit.saving.detail', { name: this.sheetLabel(path) }),
              cancel: i18n.t('quit.unsaved.cancel'),
              discard: i18n.t('quit.saving.close'),
            }
          : null
      void window.api.app.flushStarted({ pending })
      // The window's own settings with the text (a column moved a moment ago is not sent yet),
      // and where the writer is in the project, for the next start. But the closing waits for the
      // text only: these get a second.
      const settings = Promise.race([
        Promise.all([flushSettings(), this.keepPlace()]),
        new Promise<void>((done) => setTimeout(done, SETTINGS_AT_CLOSE_MS)),
      ])
      // Quitting leaves the text: an open conflict is settled for the writer's text.
      void Promise.allSettled([editor.flushLeaving(), settings]).then(() => {
        const path = editor.path
        const unsaved =
          editor.hasUnsaved && path !== null
            ? {
                message: i18n.t('quit.unsaved.message'),
                detail: i18n.t('quit.unsaved.detail', { name: this.sheetLabel(path) }),
                cancel: i18n.t('quit.unsaved.cancel'),
                discard: i18n.t('quit.unsaved.discard'),
              }
            : null
        void window.api.app.flushDone({ unsaved })
      })
    })
    // Leaving a sheet whose text could not be written asks the same question as quitting.
    editor.askUnsaved = (path) =>
      confirmDialog({
        title: i18n.t('quit.unsaved.message'),
        message: i18n.t('quit.unsaved.detail', { name: this.sheetLabel(path) }),
        confirmLabel: i18n.t('quit.unsaved.discard'),
        cancelLabel: i18n.t('quit.unsaved.cancel'),
        danger: true,
      })
    const current = await call(window.api.project.current({}))
    if (current?.snapshot) {
      this.apply(current.snapshot, true)
      this.opened += 1
      await this.returnToPlace()
    }
    await this.refreshRecent()
    this.ready = true
    // Where the writer is in the project is kept for the next time it is opened: told a moment
    // after the group, the view or the sheet changed, and after each save (the caret moves on).
    $effect.root(() => {
      $effect(() => {
        void [this.selectedGroup, this.mode, editor.path, editor.saveState, this.opened]
        if (this.placeTimer) clearTimeout(this.placeTimer)
        this.placeTimer = setTimeout(() => void this.keepPlace(), PLACE_AFTER_MS)
      })
    })
  }

  /**
   * Tells the main process where the writer is in the open project (the group that is listed, the
   * sheet in the editor, the caret in it), which keeps it for this computer: the project opens
   * there the next time. Called before the project is left, too.
   */
  private async keepPlace(): Promise<void> {
    if (this.placeTimer) clearTimeout(this.placeTimer)
    this.placeTimer = null
    if (!this.snapshot || this.returning) return
    const sheet = this.mode === 'editor' ? editor.path : null
    const caret = sheet === null ? null : (editor.view?.state.selection.main.head ?? null)
    // Not worth a word to the writer when it fails: the project then opens at its start.
    await window.api.project
      .setPlace({ group: this.selectedGroup, sheet, caret })
      .catch(() => undefined)
  }

  /**
   * Goes back to where the project was left on this computer: its sheet with the caret where it
   * stood, or the group that was being read. What is no longer there (a sheet deleted or moved
   * meanwhile, on another computer) is left out, down to the project's start.
   */
  private async returnToPlace(): Promise<void> {
    this.returning = true
    try {
      const answer = await window.api.project.place({}).catch(() => null)
      const place = answer?.ok ? answer.value.place : null
      if (!place || !this.snapshot) return
      const group = this.isListed(place.group) ? place.group : ''
      if (place.sheet !== null && this.node(place.sheet)?.kind === 'sheet') {
        this.selectedGroup = group
        await this.openSheet(place.sheet, place.caret ?? undefined, { shown: true })
      } else if (group === TITELEI) {
        this.selectedGroup = TITELEI
        await this.showTitelei()
      } else if (group === EXCERPTS) {
        this.selectedGroup = EXCERPTS
        await this.showExcerpts()
      } else if (group !== '') {
        this.selectedGroup = group
        await this.enterFlow('group')
      }
    } finally {
      this.returning = false
    }
  }

  async refreshRecent(): Promise<void> {
    const result = await call(window.api.project.recent({}))
    if (result) this.recent = result.projects
  }

  /** Takes the targets of a sheet that was written from here, ahead of the snapshot the watcher sends. */
  noteTargets(path: string, targets: SheetNodeDto['targets']): void {
    if (!this.snapshot) return
    const patch = (node: TreeNodeDto): TreeNodeDto =>
      node.kind === 'group'
        ? { ...node, children: node.children.map(patch) }
        : node.kind === 'sheet' && node.path === path
          ? { ...node, targets }
          : node
    this.snapshot = { ...this.snapshot, tree: patch(this.snapshot.tree) as GroupNodeDto }
  }

  /** Whether the groups' column has this row: a group, the Titelei, or the excerpts while there are any. */
  private isListed(group: string): boolean {
    if (group === EXCERPTS) return this.excerpts.length > 0
    return group === TITELEI || asGroup(this.node(group)) !== null
  }

  /** Takes a newer snapshot. A snapshot with a lower revision than the current one is stale. */
  apply(snapshot: SnapshotDto, replace = false): void {
    if (!replace && this.snapshot && snapshot.revision < this.snapshot.revision) return
    this.snapshot = snapshot
    void bibliography.sync(snapshot.bibliographyStamp)
    this.tellPrinted(editor.path)
    if (!this.isListed(this.selectedGroup)) this.selectedGroup = ''
    this.selection = this.selection.filter((p) => this.node(p) !== null)
    if (this.renaming !== null && this.node(this.renaming) === null) this.renaming = null
  }

  /** Tells the editor whether its sheet is in the export. */
  private tellPrinted(path: string | null): void {
    const node = path === null ? null : this.node(path)
    if (node?.kind === 'sheet') editor.setPrinted(node.inExport)
  }

  // --- projects -------------------------------------------------------------------------------

  /** Makes a project that the main process opened (a restored backup) the open one. */
  async adopt(snapshot: SnapshotDto | null | undefined): Promise<void> {
    if (!snapshot) return
    await editor.close({ force: true })
    editor.forget()
    split.reset()
    this.selectedGroup = ''
    this.selection = []
    this.renaming = null
    this.asked += 1
    this.mode = 'editor'
    this.apply(snapshot, true)
    this.opened += 1
    await this.returnToPlace()
    await this.refreshRecent()
  }

  /**
   * Before another project takes this one's place: the text is written (false when it could not be
   * and the writer went back to it), and the place in this project is kept.
   */
  private async leaveProject(): Promise<boolean> {
    if (!(await editor.settle())) return false
    await this.keepPlace()
    return true
  }

  async createProject(): Promise<void> {
    if (!(await this.leaveProject())) return
    const result = await call(
      window.api.project.create({
        language: i18n.locale,
        dialogTitle: i18n.t('dialog.newProject'),
      }),
    )
    await this.adopt(result?.snapshot)
    // A new project opens on its first sheet, ready to be written on. One made in a folder that
    // holds sheets already has its own.
    if (result?.snapshot && this.isEmpty) await this.createSheet('')
  }

  async openProject(): Promise<void> {
    if (!(await this.leaveProject())) return
    const result = await call(
      window.api.project.open({ dialogTitle: i18n.t('dialog.openProject') }),
    )
    await this.adopt(result?.snapshot)
  }

  /**
   * Opens a copy of the example project that comes with the app, in the language of the interface.
   * A copy the writer has changed is kept unless they say to start over: the original is never touched.
   */
  async openExample(): Promise<void> {
    if (!(await this.leaveProject())) return
    const language = i18n.locale === 'de' ? 'de' : 'en'
    let result = await call(window.api.project.openExample({ language }))
    if (result?.status === 'modified') {
      const startOver = await confirmDialog({
        title: i18n.t('example.modified.title'),
        message: i18n.t('example.modified.message'),
        confirmLabel: i18n.t('example.startOver'),
        cancelLabel: i18n.t('example.keep'),
        danger: true,
      })
      result = await call(
        window.api.project.openExample({ language, choice: startOver ? 'fresh' : 'continue' }),
      )
    }
    if (result?.status === 'opened') {
      await this.adopt(result.snapshot)
      await this.refreshRecent()
    }
  }

  async openRecent(path: string): Promise<void> {
    if (!(await this.leaveProject())) return
    const result = await call(window.api.project.openRecent({ path }))
    await this.adopt(result?.snapshot)
    await this.refreshRecent()
  }

  async closeProject(): Promise<void> {
    if (!(await editor.settle())) return
    await this.keepPlace()
    if (!(await editor.close())) return
    editor.forget()
    split.reset()
    await call(window.api.project.close({}))
    this.snapshot = null
    this.opened += 1
    bibliography.clear()
    this.asked += 1
    this.mode = 'editor'
    this.selection = []
    this.selectedGroup = ''
    await this.refreshRecent()
  }

  // --- selection ------------------------------------------------------------------------------

  selectGroup(path: string): void {
    const before = { group: this.selectedGroup, selection: this.selection, anchor: this.anchor }
    this.selectedGroup = path
    this.selection = []
    this.anchor = null
    const shown =
      path === TITELEI
        ? this.showTitelei()
        : path === EXCERPTS
          ? this.showExcerpts()
          : this.enterFlow('group')
    void shown.then((moved) => {
      // The writer went back to text that could not be saved: the columns show its place again.
      if (moved || this.selectedGroup !== path) return
      this.selectedGroup = before.group
      this.selection = before.selection
      this.anchor = before.anchor
    })
  }

  /** Shows the form of the title page fields in the editor area. Unsaved text is written first. */
  async showTitelei(): Promise<boolean> {
    const asked = ++this.asked
    if (this.mode !== 'titelei' && !(await editor.close({ yields: true }))) return false
    if (asked !== this.asked) return true
    this.selection = []
    this.mode = 'titelei'
    return true
  }

  /**
   * Shows an excerpt: the one that was open last, or the first. They are read one at a time, never
   * as one text.
   */
  private async showExcerpts(): Promise<boolean> {
    const path = (this.lastExcerpt && this.node(this.lastExcerpt)?.path) ?? this.excerpts[0]?.path
    return path === undefined ? true : this.openSheet(path)
  }

  /**
   * Makes the excerpt of a work, or opens the one it has. Where the work has marks in Zotero they
   * are its passages: Zotero has to be open then, and reading the PDFs takes a moment.
   */
  async openExcerpt(work: string): Promise<void> {
    const there = this.excerptOf(work)
    if (there) {
      await this.openSheet(there.path)
      return
    }
    const made = await call(window.api.project.createExcerpt({ work }))
    if (!made) return
    this.apply(made.snapshot)
    if (made.pictures > 0)
      notify('info', i18n.t('excerpt.withoutPictures', { count: made.pictures }), 8000)
    // Of a work without marks there is nothing in it yet: it opens with the fields for a passage.
    if (made.empty) excerptDesk.firstByHand = made.path
    await this.openSheet(made.path)
  }

  /** Shows the continuous view. Unsaved text is written first and the editor is released, so the
   * view reads current files and coming back to a sheet reads them fresh. */
  async enterFlow(kind: 'group' | 'selection'): Promise<boolean> {
    const asked = ++this.asked
    if (this.mode !== 'flow' && !(await editor.close({ yields: true }))) return false
    if (asked !== this.asked) return true
    this.flowKind = kind
    this.mode = 'flow'
    return true
  }

  /** A click on a sheet row: one sheet opens for editing, several show together. */
  async clickRow(path: string, how: { extend?: boolean; toggle?: boolean } = {}): Promise<void> {
    const open = editor.path
    this.select(path, how)
    const sheets = this.selection.filter((p) => this.node(p)?.kind === 'sheet')
    const moved =
      sheets.length > 1
        ? await this.enterFlow('selection')
        : sheets.length === 1
          ? await this.openSheet(sheets[0]!)
          : await this.enterFlow('group')
    // The writer went back to text that could not be saved: its row is the selected one again.
    if (!moved && open !== null && editor.path === open) {
      this.selection = [open]
      this.anchor = open
    }
  }

  /** Selects a row of the sheets column. `extend` is shift, `toggle` is cmd or ctrl. */
  select(path: string, how: { extend?: boolean; toggle?: boolean } = {}): void {
    const rows = this.flatRows.map((r) => r.node.path)
    if (how.extend && this.anchor !== null && rows.includes(this.anchor)) {
      const [a, b] = [rows.indexOf(this.anchor), rows.indexOf(path)]
      this.selection = rows.slice(Math.min(a, b), Math.max(a, b) + 1)
    } else if (how.toggle) {
      this.selection = this.selection.includes(path)
        ? this.selection.filter((p) => p !== path)
        : [...this.selection, path]
      this.anchor = path
    } else {
      this.selection = [path]
      this.anchor = path
    }
  }

  /**
   * Opens one sheet for editing, optionally with the cursor at a position in the file's text (or,
   * with `shown`, in the text as a pane shows it).
   */
  async openSheet(path: string, cursor?: number, options: OpenOptions = {}): Promise<boolean> {
    this.asked += 1
    this.mode = 'editor'
    const moved = await editor.open(path, cursor, options)
    if (moved && editor.path === path) {
      this.tellPrinted(path)
      this.reveal(path)
    }
    return moved
  }

  /**
   * Shows the sheet that is in the editor in the columns too, however it was opened (a heading of
   * the outline, a match of the search, a place in a list): it is the chosen sheet, unless it is
   * one of several that are, and a list that does not hold it gives way to one that does.
   */
  private reveal(path: string): void {
    if (!this.selection.includes(path)) {
      this.selection = [path]
      this.anchor = path
    }
    if (slotOf(path) !== null) {
      this.selectedGroup = TITELEI
      return
    }
    if (isExcerpt(path)) {
      this.selectedGroup = EXCERPTS
      this.lastExcerpt = path
      return
    }
    this.lastSheet = path
    const tree = this.snapshot?.tree
    if (!tree) return
    const lists = (group: string): boolean => {
      const node = asGroup(findNode(tree, group))
      return node !== null && structureSheets(node).some((row) => row.node.path === path)
    }
    if (lists(this.selectedGroup)) return
    // The row of all sheets holds every sheet of the document; one of the material is in its folder's list.
    this.selectedGroup = lists('') ? '' : dirname(path)
  }

  /** Shows a group with one of its sheets open for writing, as a click on the sheet's card does. */
  async openInGroup(group: string, path: string): Promise<boolean> {
    this.selectedGroup = group
    this.selection = [path]
    this.anchor = path
    return this.openSheet(path)
  }

  /**
   * Shows a sheet read-only beside the one in the editor. Without a sheet in the editor there is
   * nothing to stand beside: it opens in the editor. An excerpt serves the sheet beside it: with one
   * in the editor the sheet takes the editor, and the excerpt goes beside it. Asked to be put beside
   * itself, it goes beside the sheet that was open last.
   */
  async openBeside(path: string): Promise<void> {
    const open = this.mode === 'editor' ? editor.path : null
    if (open === null) {
      await this.openSheet(path)
      return
    }
    const sheet = path === open ? this.lastSheet : path
    if (isExcerpt(open) && sheet && !isExcerpt(sheet) && this.node(sheet)?.kind === 'sheet') {
      if ((await this.openSheet(sheet)) && editor.path === sheet) split.openBeside(open)
      return
    }
    split.openBeside(path)
  }

  // --- structure --------------------------------------------------------------------------------

  private siblingNames(parent: string): string[] {
    return (asGroup(this.node(parent))?.children ?? []).map((c) => c.name)
  }

  /** How a sheet is named in lists and messages: its first heading or first words, never its file. */
  sheetLabel(path: string): string {
    const node = this.node(path)
    if (node?.kind === 'sheet') return node.title || i18n.t('sidebar.emptySheet')
    return node?.name ?? basename(path)
  }

  /**
   * Makes an empty sheet (its file gets a generated name) and opens it, ready to type in. It goes
   * right behind the sheet the writer is at (the one in the editor, else the one chosen last), in
   * that sheet's folder; with no such sheet in the list it is the last of the selected group. The
   * list stays the one it was, and shows the new card.
   */
  async createSheet(parent?: string): Promise<void> {
    const at = parent === undefined ? this.sheetAt() : null
    const folder = at !== null ? dirname(at) : (parent ?? this.groupForNew())
    const result = await call(
      window.api.project.createSheet({ parent: folder, ...(at !== null ? { after: at } : {}) }),
    )
    if (!result) return
    this.apply(result.snapshot)
    if (at === null) this.selectedGroup = folder
    this.selection = [result.path]
    this.anchor = result.path
    await this.openSheet(result.path)
  }

  /** The project has no sheet at all. */
  get isEmpty(): boolean {
    return this.snapshot !== null && flattenSheets(this.snapshot.tree).length === 0
  }

  /** The project has one sheet: its first. */
  get hasOneSheet(): boolean {
    return this.snapshot !== null && flattenSheets(this.snapshot.tree).length === 1
  }

  /**
   * The sheet of the list the writer is at, for what is made next to it: the one in the editor, or
   * the one chosen last. None in the Titelei (its sheets are fixed) or among the excerpts, and none
   * that the list does not show.
   */
  private sheetAt(): string | null {
    if (this.isApart) return null
    const listed = this.flatRows.flatMap((r) => (r.node.kind === 'sheet' ? [r.node.path] : []))
    const open = this.mode === 'editor' ? editor.path : null
    if (open !== null && listed.includes(open)) return open
    return this.selection.findLast((path) => listed.includes(path)) ?? null
  }

  /** The list shows what is no part of the document's tree: the Titelei, or the excerpts. */
  private get isApart(): boolean {
    return this.selectedGroup === TITELEI || this.selectedGroup === EXCERPTS
  }

  /** Where a new sheet or group goes: the selected group; beside the document, its top. */
  private groupForNew(): string {
    return this.isApart ? '' : this.selectedGroup
  }

  /** Makes the sheet of a slot of the Titelei and opens it, ready to type in. */
  async createSlot(slot: TiteleiSlot): Promise<void> {
    const result = await call(window.api.project.createSlot({ slot }))
    if (!result) return
    this.apply(result.snapshot)
    this.selectedGroup = TITELEI
    this.selection = [result.path]
    await this.openSheet(result.path)
  }

  /** Changes title page fields; what is not given stays. */
  async setTitelei(patch: {
    subtitle?: string
    authors?: { name: string; affiliation: string }[]
    date?: string
    version?: string
    head?: string
    foot?: string
    image?: string
  }): Promise<void> {
    const result = await call(window.api.project.setTitelei(patch))
    if (result) this.apply(result.snapshot)
  }

  async createGroup(parent = this.groupForNew()): Promise<void> {
    const name = uniqueName(i18n.t('sidebar.defaultGroupName'), this.siblingNames(parent))
    const result = await call(window.api.project.createGroup({ parent, name }))
    if (!result) return
    this.apply(result.snapshot)
    this.renaming = result.path
    if (parent === this.selectedGroup) this.selection = [result.path]
  }

  /** Renames the project (the title in project.toml). The folder on disk keeps its name. */
  async renameProject(title: string): Promise<void> {
    const trimmed = title.trim()
    if (trimmed === '' || trimmed === this.snapshot?.title) return
    const result = await call(window.api.project.setTitle({ title: trimmed }))
    if (result) this.apply(result.snapshot)
  }

  /** Asks for a new project name in a dialog (used when the groups column is hidden). */
  async promptRenameProject(): Promise<void> {
    const answer = await promptDialog({
      title: i18n.t('prompt.projectTitle'),
      label: i18n.t('prompt.projectTitleLabel'),
      initial: this.snapshot?.title ?? '',
      confirm: i18n.t('prompt.rename'),
    })
    if (answer !== null) await this.renameProject(answer)
  }

  async commitRename(path: string, name: string): Promise<void> {
    this.renaming = null
    if (path === '') return this.renameProject(name)
    const node = this.node(path)
    const trimmed = name.trim()
    if (!node || trimmed === '' || trimmed === node.name) return
    await editor.flush()
    const result = await call(window.api.project.rename({ path, name: trimmed }))
    if (!result) return
    this.remap(path, result.path)
    this.apply(result.snapshot)
  }

  /** Keeps selection, the sheets column, and the editor pointing at the same things after a move. */
  private remap(from: string, to: string): void {
    if (from === to) return
    editor.pathChanged(from, to)
    split.pathChanged(from, to)
    this.selection = this.selection.map((p) => (isSameOrBelow(p, from) ? rebase(p, from, to) : p))
    if (isSameOrBelow(this.selectedGroup, from))
      this.selectedGroup = rebase(this.selectedGroup, from, to)
  }

  async remove(paths: readonly string[]): Promise<void> {
    const nodes = paths.map((p) => this.node(p)).filter((n): n is TreeNodeDto => n !== null)
    if (nodes.length === 0) return
    const first = nodes[0]!
    const message =
      nodes.length > 1
        ? i18n.t('confirm.deleteMany', { count: nodes.length })
        : first.kind === 'group'
          ? i18n.t('confirm.deleteGroup', { count: first.sheetCount })
          : i18n.t(isExcerpt(first.path) ? 'confirm.deleteExcerpt' : 'confirm.deleteSheet')
    const confirmed = await confirmDialog({
      title:
        nodes.length > 1
          ? i18n.t('confirm.deleteManyTitle', { count: nodes.length })
          : i18n.t('confirm.deleteTitle', {
              name: first.kind === 'sheet' ? this.sheetLabel(first.path) : first.name,
            }),
      message,
      confirmLabel: i18n.t('confirm.delete'),
      danger: true,
    })
    if (!confirmed) return
    for (const node of nodes) {
      if (editor.isAffected(node.path)) await editor.close({ force: true })
      if (split.other !== null && isSameOrBelow(split.other, node.path)) split.close()
      const result = await call(window.api.project.remove({ path: node.path }))
      if (!result) return
      this.apply(result.snapshot)
    }
    this.selection = []
    // The editor's sheet is gone, the one beside it is not: that one takes the editor.
    const beside = split.other
    if (beside !== null && editor.path === null) {
      split.close()
      await this.openSheet(beside)
    }
  }

  /** Moves items into `toParent`. `index` is the position among the siblings that stay behind. */
  async move(paths: readonly string[], toParent: string, index?: number): Promise<void> {
    await editor.flush()
    // Several items keep the order they are listed in, whatever order they were chosen in.
    const listed = this.listed()
    const order = [...paths].sort((a, b) => listed.indexOf(a) - listed.indexOf(b))
    // The item the moved ones go before; none for the end of the group.
    const before = index === undefined ? undefined : this.siblingsWithout(toParent, paths)[index]
    let previous: string | null = null
    for (const path of order) {
      if (isSameOrBelow(toParent, path)) continue // a group cannot move into itself
      // Counted in the list as it is now (the main process takes only this item out of it): the
      // first goes before the item at `index`, each other one right after the one moved before it.
      let at: number | undefined
      if (index !== undefined) {
        const now = this.siblingsWithout(toParent, [path])
        const after: string | null = previous
        if (after !== null) at = now.indexOf(after) + 1
        else if (before !== undefined) at = now.indexOf(before)
      }
      const result: { path: string; snapshot: SnapshotDto } | null = await call(
        window.api.project.move({ path, toParent, ...(at === undefined ? {} : { index: at }) }),
      )
      if (!result) return
      this.remap(path, result.path)
      this.apply(result.snapshot)
      previous = result.path
    }
  }

  /** Every item of the tree as it is listed (depth first): the order moved items keep. */
  private listed(): string[] {
    const paths: string[] = []
    const walk = (node: TreeNodeDto): void => {
      paths.push(node.path)
      for (const child of asGroup(node)?.children ?? []) walk(child)
    }
    if (this.snapshot) walk(this.snapshot.tree)
    return paths
  }

  /** Moves paths to a place in the list of sheets: before or after a row, or to the group's end. */
  async dropAt(paths: readonly string[], slot: DropSlot): Promise<void> {
    if ('end' in slot) return this.move(paths, this.selectedGroup)
    if (paths.some((p) => isSameOrBelow(slot.path, p))) return
    const parent = dirname(slot.path)
    const siblings = this.siblingsWithout(parent, paths)
    await this.move(
      paths,
      parent,
      siblings.indexOf(slot.path) + (slot.position === 'after' ? 1 : 0),
    )
  }

  /** Children of a folder as they stay after `moving` paths are taken out: the base for indexes. */
  siblingsWithout(parent: string, moving: readonly string[]): string[] {
    return (asGroup(this.node(parent))?.children ?? [])
      .filter((c) => !moving.includes(c.path))
      .map((c) => c.path)
  }

  async setStatus(paths: readonly string[], status: StatusDto): Promise<void> {
    for (const path of paths) {
      const result = await call(
        window.api.project.setItem({ path, status: status === 'draft' ? null : status }),
      )
      if (result) this.apply(result.snapshot)
    }
  }

  async setExport(paths: readonly string[], included: boolean): Promise<void> {
    for (const path of paths) {
      const result = await call(
        window.api.project.setItem({ path, export: included ? null : false }),
      )
      if (result) this.apply(result.snapshot)
    }
  }

  /** Sets the symbol of a folder in the sidebar. `null` goes back to the plain folder. */
  async setIcon(path: string, icon: string | null): Promise<void> {
    const result = await call(window.api.project.setItem({ path, icon }))
    if (result) this.apply(result.snapshot)
  }

  /** What the row of all sheets says. Nothing typed: the app's own name for it. The project's title stays. */
  async setAllLabel(typed: string): Promise<void> {
    const label = typed.trim().slice(0, 100) || null
    if (label === (this.tree?.name || null)) return
    const result = await call(window.api.project.setItem({ path: '', label }))
    if (result) this.apply(result.snapshot)
  }

  /** Sets the colour of a folder's symbol. `null` goes back to the plain grey. */
  async setColor(path: string, color: string | null): Promise<void> {
    const result = await call(window.api.project.setItem({ path, color }))
    if (result) this.apply(result.snapshot)
  }

  /**
   * Asks for a word goal and sets it: of a sheet, of a group, or (`''`, all sheets) of the
   * whole project. An empty answer takes the goal away.
   */
  async setGoal(path: string): Promise<void> {
    const node = path === '' ? null : this.node(path)
    if (path !== '' && node?.kind !== 'sheet' && node?.kind !== 'group') return
    const current =
      path === '' ? (this.snapshot?.goalWords ?? null) : node && 'goal' in node ? node.goal : null
    const answer = await promptDialog({
      title: i18n.t(
        path === ''
          ? 'prompt.goalTitle.project'
          : node?.kind === 'group'
            ? 'prompt.goalTitle.group'
            : 'prompt.goalTitle',
        { name: node?.name ?? '' },
      ),
      label: i18n.t('prompt.goalLabel'),
      initial: current === null ? '' : String(current),
      confirm: i18n.t('prompt.set'),
      inputMode: 'numeric',
      // Empty takes the goal away; anything else must hold a number, or the goal would go on a
      // word that was meant as one ("viel").
      refuse: (value) =>
        value.trim() === '' || /\d/.test(value) ? null : i18n.t('prompt.goalInvalid'),
    })
    if (answer === null) return
    const typed = Number.parseInt(answer.replaceAll(/[^\d]/g, ''), 10)
    const words = Number.isFinite(typed) && typed > 0 ? typed : null
    const result =
      path === ''
        ? await call(window.api.project.setGoal({ words }))
        : await call(window.api.project.setItem({ path, goal: words }))
    if (result) this.apply(result.snapshot)
  }

  /**
   * The words a goal of `group` is measured against: its writing sheets, the ones in the export
   * (scrapsheets are no part of the text), as the group's continuous view shows them.
   */
  writingWords(group: GroupNodeDto): number {
    return this.writingSheets(group).reduce((sum, sheet) => sum + sheet.words, 0)
  }

  /** The writing sheets of `group` and below: the ones in the export, without the scrapsheets. */
  writingSheets(group: GroupNodeDto): SheetNodeDto[] {
    return flattenSheets(group).flatMap(({ node }) =>
      node.kind === 'sheet' && node.export ? [node] : [],
    )
  }

  async setFootnoteRestart(restart: 'continuous' | 'chapter'): Promise<void> {
    const result = await call(window.api.project.setFootnoteRestart({ restart }))
    if (result) this.apply(result.snapshot)
  }

  /** Asks for a .bib file with the system dialog and adds it to the project's literature files. */
  async addBibliography(): Promise<void> {
    const result = await call(
      window.api.project.addBibliography({
        dialogTitle: i18n.t('dialog.chooseBibliography'),
        filterName: i18n.t('dialog.bibliographyFilter'),
      }),
    )
    if (result?.snapshot) this.apply(result.snapshot)
  }

  /** Takes a literature file out of the project's list; the file stays where it is. */
  async removeBibliography(path: string): Promise<void> {
    const result = await call(window.api.project.removeBibliography({ path }))
    if (result) this.apply(result.snapshot)
  }

  /** Puts the works of a literature file into a list of sources, or back into the literature (null). */
  async setBibliographyList(path: string, list: WorkList | null): Promise<void> {
    const result = await call(window.api.project.setBibliographyList({ path, list }))
    if (result) this.apply(result.snapshot)
  }

  /** Asks for the .bib file that takes the place of a literature file that moved or is gone. */
  async relinkBibliography(path: string): Promise<void> {
    const result = await call(
      window.api.project.relinkBibliography({
        path,
        dialogTitle: i18n.t('dialog.chooseBibliography'),
        filterName: i18n.t('dialog.bibliographyFilter'),
      }),
    )
    if (result?.snapshot) this.apply(result.snapshot)
  }

  /** Shows a sheet's file or a group's folder in the system's file manager. */
  async showInFolder(path: string): Promise<void> {
    await call(window.api.project.reveal({ path }))
  }

  /** Shows a literature file in the system's file manager. */
  async revealBibliography(path: string): Promise<void> {
    await call(window.api.project.revealBibliography({ path }))
  }

  /** Changes the spelling and grammar settings of the project. */
  async setProofing(patch: {
    language?: string | null
    level?: 'default' | 'picky'
    disabledRules?: string[]
    disabledCategories?: string[]
  }): Promise<void> {
    const result = await call(window.api.project.setProofing(patch))
    if (result) this.apply(result.snapshot)
  }

  async setLanguage(language: 'de' | 'en'): Promise<void> {
    const result = await call(window.api.project.setLanguage({ language }))
    if (result) this.apply(result.snapshot)
  }

  async setQuoteBlockMarks(blockMarks: boolean): Promise<void> {
    const result = await call(window.api.project.setQuoteBlockMarks({ blockMarks }))
    if (result) this.apply(result.snapshot)
  }

  async setQuoteStyle(style: QuoteStyle): Promise<void> {
    const result = await call(window.api.project.setQuoteStyle({ style }))
    if (result) this.apply(result.snapshot)
  }

  async removeMissing(path: string): Promise<void> {
    const result = await call(window.api.project.removeMissing({ path }))
    if (result) this.apply(result.snapshot)
  }

  async relink(missingPath: string, targetPath: string): Promise<void> {
    const result = await call(window.api.project.relink({ missingPath, targetPath }))
    if (result) this.apply(result.snapshot)
  }

  /** Unlisted items (on disk, not yet in the manifest) next to a missing entry, as relink targets. */
  relinkCandidates(missingPath: string): TreeNodeDto[] {
    if (!this.snapshot) return []
    const isSheet = missingPath.toLowerCase().endsWith('.typ')
    const parent = asGroup(this.node(dirname(missingPath)))
    const unlisted = new Set(
      this.snapshot.warnings.flatMap((w) => (w.kind === 'unlisted' ? [w.path] : [])),
    )
    return (parent?.children ?? []).filter(
      (c) => c.kind === (isSheet ? 'sheet' : 'group') && unlisted.has(c.path),
    )
  }

  /** The sheets in the export that come before this one in project order: their footnotes, figures
   * and tables are counted first, so the numbers run on across the project. */
  private exportedBefore(path: string): SheetNodeDto[] {
    const before: SheetNodeDto[] = []
    if (this.snapshot) {
      for (const { node } of flattenSheets(this.snapshot.tree)) {
        if (node.kind !== 'sheet') continue
        if (node.path === path) break
        if (node.inExport) before.push(node)
      }
    }
    return before
  }

  /** Where footnote numbering stands at the start of a sheet. */
  footnoteOffsets(path: string): FootnoteOffsets {
    return offsetsAfter(
      this.exportedBefore(path).map((node): FootnoteSummary => ({
        count: node.footnotes,
        afterLastChapter: node.footnotesAfterChapter,
      })),
    )
  }

  /** The numbered figures in the sheets before this one. */
  figureOffset(path: string): number {
    return this.exportedBefore(path).reduce((sum, node) => sum + node.figures, 0)
  }

  /** The numbered tables in the sheets before this one. */
  tableOffset(path: string): number {
    return this.exportedBefore(path).reduce((sum, node) => sum + node.tables, 0)
  }

  /** The listings (code blocks with a caption) in the sheets before this one. */
  listingOffset(path: string): number {
    return this.exportedBefore(path).reduce(
      (sum, node) => sum + node.targets.filter(([kind]) => kind === 'lst').length,
      0,
    )
  }

  /** All sheets in tree order, for quick open. */
  allSheets(): { path: string; name: string; text: string; folder: string }[] {
    const out: { path: string; name: string; text: string; folder: string }[] = []
    const walk = (group: GroupNodeDto): void => {
      for (const child of group.children) {
        if (child.kind === 'group') walk(child)
        else if (child.kind === 'sheet')
          out.push({
            path: child.path,
            name: this.sheetLabel(child.path),
            text: child.preview.map(([, text]) => text).join(' '),
            folder: dirname(child.path),
          })
      }
    }
    if (this.snapshot) walk(this.snapshot.tree)
    return out
  }
}

export const project = new ProjectStore()
