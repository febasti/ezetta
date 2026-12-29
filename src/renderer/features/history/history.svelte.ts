import { diffCounts } from '@core/history/diff'
import { changedPlaces, compareParagraphs } from '@core/history/paragraphs'
import type { ComparedParagraph } from '@core/history/paragraphs'
import { projectFile } from '@core/project/paths'
import type { VersionChangesDto, VersionDto, VersionFileDto } from '@shared/history'
import { call, errorText } from '../../lib/api'
import { i18n } from '../../i18n/i18n.svelte'
import { confirmDialog, notify } from '../../lib/ui.svelte'
import { editor } from '../editor/editorSession.svelte'
import { backup } from './backup.svelte'
import { readableForComparison } from './readable'
import { project } from '../sidebar/project.svelte'

/** A file of the chosen version beside the file as it is now. */
export interface Comparison {
  path: string
  /** Null where there is no such file. */
  version: string | null
  current: string | null
  binary: boolean
  versionSize: number | null
  currentSize: number | null
  /** The parts are paragraphs of a sheet, or the lines of another file. */
  by: 'paragraph' | 'line'
  paragraphs: ComparedParagraph[]
  /** Where the changes begin. */
  places: number[]
  /** The words a restore takes away, and those it brings back. */
  lost: number
  back: number
}

/** How many versions are asked about at a time: what they changed, and whether one file changed. */
const BATCH = 60
const PIECE = 400

/**
 * The dialog of the versions of the project, which is the app's window at an earlier time: the
 * versions, newest first, each with what it changed; the sheets that are not the same now; and the
 * text of one, with what bringing it back would change. The app takes the versions by itself; the
 * writer only looks, names the present state, or brings something back.
 */
class HistoryStore {
  open = $state(false)
  tab = $state<'versions' | 'backup'>('versions')
  loading = $state(false)
  busy = $state(false)
  versions = $state.raw<VersionDto[]>([])
  /** What versions changed, as far as it was asked for. */
  changes = $state.raw<ReadonlyMap<string, VersionChangesDto>>(new Map())
  /** Only the versions in which the sheet in the editor changed are listed, with its words. */
  only = $state.raw<{ path: string; words: ReadonlyMap<string, number> } | null>(null)
  /** The chosen version, or null for the present state. */
  selectedId = $state<string | null>(null)
  files = $state.raw<VersionFileDto[]>([])
  /** What each of them would lose and get back, as it is worked out. */
  measured = $state.raw<ReadonlyMap<string, { lost: number; back: number }>>(new Map())
  /** Files there now that the chosen version did not have. */
  newSince = $state(0)
  /**
   * What differs from the chosen version could not be told (the project's folder cannot be read,
   * say): an empty list then does not mean that nothing differs.
   */
  unknown = $state(false)
  /**
   * Folders and files of the project that cannot be read now, and so are not in the comparison:
   * the rest can be looked at and brought back file by file, the whole project not.
   */
  unread = $state.raw<readonly string[]>([])
  selectedPath = $state<string | null>(null)
  /** What is known of the chosen version, its files: false while it is asked for. */
  ready = $state(false)
  comparison = $state.raw<Comparison | null>(null)
  name = $state('')

  private readonly asked = new Set<string>()
  /** The file the writer chose in the list, which is looked at from version to version. */
  private picked: string | null = null
  /**
   * Counts what was chosen, by the writer or by the dialog itself, the same version twice too: an
   * answer that comes late is left out by it, and what looks for a version to show stops as soon
   * as the writer has chosen one.
   */
  private turn = 0

  get enabled(): boolean {
    return project.snapshot?.historyEnabled ?? true
  }

  get selected(): VersionDto | null {
    return this.versions.find((v) => v.id === this.selectedId) ?? null
  }

  /** The versions that are listed. */
  listed = $derived.by((): VersionDto[] => {
    const only = this.only
    return only ? this.versions.filter((v) => only.words.has(v.id)) : this.versions
  })

  /** The file of the sheet in the editor, which the versions can be narrowed to. */
  get sheetFile(): string | null {
    return editor.path === null ? null : projectFile(editor.path)
  }

  /** Opens the dialog. Unsaved text is written first, so what is on the screen is what is shown. */
  async show(tab: 'versions' | 'backup' = 'versions'): Promise<void> {
    if (!project.snapshot) return
    await editor.flush()
    this.tab = tab
    this.open = true
    this.name = ''
    this.only = null
    this.changes = new Map()
    this.asked.clear()
    this.picked = null
    const turn = this.reset(null)
    if (tab === 'backup') this.showBackups()
    await this.load()
    await this.choose(turn)
  }

  showBackups(): void {
    this.tab = 'backup'
    backup.chosen = null
    void backup.refresh()
    void backup.loadFiles()
  }

  close(): void {
    // Closing while a save or restore is going on is fine: the main process finishes it either way.
    this.open = false
  }

  /** Reads the list again. */
  private async load(): Promise<void> {
    this.loading = true
    try {
      const result = await call(window.api.history.list({}))
      if (result) this.versions = result.versions
    } finally {
      this.loading = false
    }
  }

  /**
   * On opening: the newest version that is not the same as now, so that there is something to see.
   * The versions before it that changed nothing (the one taken a moment ago, one only named) are
   * passed over without comparing the whole project with each. A version the writer presses
   * meanwhile stays.
   */
  private async choose(opened: number): Promise<void> {
    let turn = opened
    if (this.turn !== turn) return
    for (const [at, version] of this.versions.entries()) {
      const before = this.versions[at - 1]
      if (before) {
        await this.loadChanges([before.id])
        if (this.turn !== turn) return
        const changed = this.changes.get(before.id)
        if (changed && changed.sheets.length + changed.others === 0) continue
      }
      // The writer went elsewhere meanwhile, or there it is.
      if (!(await this.select(version.id)) || this.files.length > 0 || this.unknown) return
      turn = this.turn
      // Two that are the same as now, and a third: the text was taken back to what it was.
      if (at >= 2) break
    }
    this.present()
  }

  /** Chooses the present state. */
  present(): void {
    this.reset(null)
  }

  /** Chooses a version, of which nothing is known yet; answers with the turn this is. */
  private reset(id: string | null): number {
    this.turn += 1
    this.selectedId = id
    this.selectedPath = null
    this.comparison = null
    this.files = []
    this.measured = new Map()
    this.newSince = 0
    this.unknown = false
    this.unread = []
    this.ready = false
    return this.turn
  }

  /** Asks what versions changed, for those that are in sight and not known. */
  async loadChanges(ids: readonly string[]): Promise<void> {
    const wanted = new Set(ids.filter((id) => !this.asked.has(id)))
    if (wanted.size === 0) return
    for (const id of wanted) this.asked.add(id)
    const pairs = this.versions.flatMap((version, at) =>
      wanted.has(version.id) ? [{ id: version.id, before: this.versions[at + 1]?.id ?? null }] : [],
    )
    for (let from = 0; from < pairs.length; from += BATCH) {
      const result = await call(
        window.api.history.changes({ versions: pairs.slice(from, from + BATCH) }),
      )
      if (!result) return
      this.changes = new Map([
        ...this.changes,
        ...result.changes.map((c): [string, VersionChangesDto] => [c.id, c]),
      ])
    }
  }

  /** Lists only the versions in which the sheet in the editor changed, or all of them. */
  async narrow(on: boolean): Promise<void> {
    const path = this.sheetFile
    if (!on || path === null) {
      this.only = null
      return
    }
    this.only = { path, words: new Map() }
    // The newest text of the sheet that is not the one of now, as soon as it is found.
    let searching = true
    let turn = this.turn
    for await (const ids of this.changedIn(path)) {
      if (!searching) continue
      for (const id of ids) {
        if (this.turn !== turn || !(await this.select(id))) searching = false
        else if (this.files.some((file) => file.path === path)) searching = false
        if (!searching) break
        turn = this.turn
      }
    }
    if (searching && this.turn === turn && this.only?.path === path) this.present()
  }

  /**
   * Finds the versions in which a file changed, a piece of the list at a time, and adds them to
   * `only` as they are found: a year of versions takes a while to read through. Ends when the
   * writer looks at something else.
   */
  private async *changedIn(path: string): AsyncGenerator<string[]> {
    const versions = this.versions
    let words = new Map<string, number>()
    for (let from = 0; from < versions.length; from += PIECE) {
      const result = await call(
        window.api.history.of({
          path,
          ids: versions.slice(from, from + PIECE).map((v) => v.id),
          before: versions[from + PIECE]?.id ?? null,
        }),
      )
      if (!result || this.only?.path !== path || this.versions !== versions || !this.open) return
      words = new Map([...words, ...result.versions.map((v): [string, number] => [v.id, v.words])])
      this.only = { path, words }
      yield result.versions.map((v) => v.id)
    }
  }

  /** Chooses a version and reads what it holds; false when something else was chosen meanwhile. */
  async select(id: string): Promise<boolean> {
    const keep = this.only?.path ?? this.picked ?? this.sheetFile
    const turn = this.reset(id)
    const result = await call(window.api.history.files({ id }))
    if (this.turn !== turn) return false
    this.ready = true
    this.unknown = result === null
    if (!result) return true
    this.files = inProjectOrder(result.files)
    this.newSince = result.newSince
    this.unread = result.unread
    const first =
      this.files.find((file) => file.path === keep) ?? (this.only ? undefined : this.files[0])
    if (first) await this.look(first.path)
    if (this.turn !== turn) return false
    if (!this.only) void this.measure(id)
    return true
  }

  /** The words every sheet would lose and get back, one sheet after the other. */
  private async measure(id: string): Promise<void> {
    for (const file of this.files) {
      if (file.sheet === null || this.measured.has(file.path)) continue
      const comparison = await this.compare(id, file.path)
      if (this.selectedId !== id || !this.open) return
      if (comparison) this.note(comparison)
    }
  }

  private note({ path, lost, back }: Comparison): void {
    this.measured = new Map([...this.measured, [path, { lost, back }]])
  }

  private async compare(id: string, path: string): Promise<Comparison | null> {
    const result = await call(window.api.history.compare({ id, path }))
    if (!result) return null
    // A sheet is compared as the editor shows it, not as its source: the restore brings back
    // the source itself.
    const sheet = path.endsWith('.typ')
    const shown = (text: string | null): string =>
      text === null ? '' : sheet ? readableForComparison(text, true) : text
    const by = sheet ? 'paragraph' : 'line'
    const paragraphs = result.binary
      ? []
      : compareParagraphs(shown(result.current), shown(result.version), by)
    const counts = paragraphs.map((p) => diffCounts(p.pieces))
    return {
      ...result,
      path,
      by,
      paragraphs,
      places: changedPlaces(paragraphs),
      lost: counts.reduce((sum, c) => sum + c.lost, 0),
      back: counts.reduce((sum, c) => sum + c.back, 0),
    }
  }

  /** A press on a file of the list. */
  async selectFile(path: string): Promise<void> {
    this.picked = path
    await this.look(path)
  }

  private async look(path: string): Promise<void> {
    const id = this.selectedId
    if (id === null) return
    this.selectedPath = path
    const comparison = await this.compare(id, path)
    if (this.selectedId !== id || this.selectedPath !== path) return
    this.comparison = comparison
    if (comparison) this.note(comparison)
  }

  /** Names the project as it is now. */
  async saveNamed(): Promise<void> {
    const name = this.name.trim()
    if (name === '' || this.busy) return
    this.busy = true
    try {
      await editor.flush()
      const result = await call(window.api.history.save({ name }))
      if (!result) return
      this.name = ''
      notify('info', i18n.t('history.saved', { name }))
      await this.load()
    } finally {
      this.busy = false
    }
  }

  /** Brings the chosen file back as it was in the chosen version. */
  async restore(): Promise<void> {
    const id = this.selectedId
    const path = this.selectedPath
    if (id === null || path === null || this.busy) return
    this.busy = true
    try {
      await editor.flush()
      const result = await call(window.api.history.restore({ id, path }))
      if (!result) return
      project.apply(result.snapshot)
      notify('info', i18n.t('history.restored'))
      await this.again(id)
    } finally {
      this.busy = false
    }
  }

  /** After something was brought back: the state before it is a version now. */
  private async again(id: string): Promise<void> {
    await this.load()
    if (this.only) void this.renew(this.only.path)
    await this.select(id)
  }

  /** Reads again which versions changed the sheet the list is narrowed to. */
  private async renew(path: string): Promise<void> {
    const pieces = this.changedIn(path)
    while (!(await pieces.next()).done);
  }

  /**
   * Brings every file back that is not the same now, after asking: it is a big step, even though the
   * state before is kept. Files that came since stay, unless the writer says otherwise there; where
   * nothing else differs, they are what the question is about.
   */
  async restoreAll(): Promise<void> {
    const version = this.selected
    const count = this.files.length
    if (!version || this.busy || count + this.newSince === 0) return
    // Not the whole project while a part of it cannot be compared.
    if (this.unread.length > 0) return
    const when = new Intl.DateTimeFormat(i18n.locale, {
      dateStyle: 'long',
      timeStyle: 'short',
    }).format(version.time)
    let removeNew = count === 0
    const confirmed = await confirmDialog(
      count === 0
        ? {
            title: i18n.t('history.removeOnlyTitle'),
            message: i18n.t('history.removeOnlyMessage', { count: this.newSince, when }),
            confirmLabel: i18n.t('history.removeOnlyConfirm'),
            danger: true,
          }
        : {
            title: i18n.t('history.restoreAllTitle'),
            message: i18n.t('history.restoreAllMessage', { count, when }),
            confirmLabel: i18n.t('history.restoreAllConfirm'),
            ...(this.newSince > 0
              ? {
                  option: {
                    label: i18n.t('history.removeNew', { count: this.newSince }),
                    onchange: (checked: boolean) => void (removeNew = checked),
                  },
                }
              : {}),
          },
    )
    if (!confirmed) return
    this.busy = true
    try {
      await editor.flush()
      const result = await call(window.api.history.restoreAll({ id: version.id, removeNew }))
      if (result) {
        project.apply(result.snapshot)
        // What stopped it is several sentences: it stays long enough to be read.
        if (result.notRestored + result.notRemoved > 0)
          notify('error', this.stoppedText(result), 15_000)
        else if (count === 0) notify('info', i18n.t('history.restored'))
        else notify('info', i18n.t('history.restoredAll', { count: result.restored }))
      }
      // Read again also when it failed or stopped partway: the state before is a version by then,
      // and what differs from the chosen one is no longer what the dialog shows.
      await this.again(version.id)
    } finally {
      this.busy = false
    }
  }

  /** What to say of a restore of the whole project that stopped before it was done. */
  private stoppedText(result: {
    restored: number
    notRestored: number
    notRemoved: number
    reason: string | null
  }): string {
    const parts = [
      i18n.t('history.restoreAllStopped', { restored: result.restored, left: result.notRestored }),
    ]
    if (result.notRemoved > 0)
      parts.push(i18n.t('history.restoreAllNotRemoved', { count: result.notRemoved }))
    if (result.reason !== null) {
      // The system's message (which file, which call) goes to the log: the notice may leave it out.
      console.error(`[io] ${result.reason}`)
      parts.push(errorText({ code: 'io', message: result.reason }))
    }
    return parts.join(' ')
  }

  async setEnabled(enabled: boolean): Promise<void> {
    const result = await call(window.api.history.setEnabled({ enabled }))
    if (!result) return
    project.apply(result.snapshot)
    if (this.open) await this.load()
  }
}

/** The sheets as the project has them, then those that are gone, then the other files. */
function inProjectOrder(files: readonly VersionFileDto[]): VersionFileDto[] {
  const places = new Map(project.targetSheets.map((sheet, at) => [sheet.path, at]))
  const rank = (file: VersionFileDto): number =>
    file.sheet === null
      ? places.size + 1
      : file.change === 'deleted'
        ? places.size
        : (places.get(file.sheet) ?? places.size)
  // Stable: files of one rank stay in the order of their paths.
  return [...files].sort((a, b) => rank(a) - rank(b))
}

export const history = new HistoryStore()
