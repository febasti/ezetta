import { diffCounts, diffWords } from '@core/history/diff'
import type { DiffPiece } from '@core/history/diff'
import type { VersionDto, VersionFileDto } from '@shared/history'
import { call, errorText } from '../../lib/api'
import { i18n } from '../../i18n/i18n.svelte'
import { confirmDialog, notify } from '../../lib/ui.svelte'
import { editor } from '../editor/editorSession.svelte'
import { backup } from './backup.svelte'
import { readableForComparison } from './readable'
import { project } from '../sidebar/project.svelte'

/**
 * The dialog of the versions of the project: the versions, newest first; what one
 * changed; and, for a sheet, what bringing it back would change. The app takes the versions by
 * itself; the writer only looks, names one, or restores a sheet.
 */
class HistoryStore {
  open = $state(false)
  tab = $state<'versions' | 'backup'>('versions')
  loading = $state(false)
  busy = $state(false)
  versions = $state.raw<VersionDto[]>([])
  selectedId = $state<string | null>(null)
  files = $state.raw<VersionFileDto[]>([])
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
  /** Whether bringing everything back also takes those away (to the trash). */
  removeNew = $state(false)
  selectedPath = $state<string | null>(null)
  /** The chosen file in the version and now, with what a restore would change. */
  comparison = $state.raw<{
    version: string | null
    current: string | null
    binary: boolean
    versionSize: number | null
    currentSize: number | null
    pieces: DiffPiece[]
    lost: number
    back: number
  } | null>(null)
  naming = $state(false)
  name = $state('')

  get enabled(): boolean {
    return project.snapshot?.historyEnabled ?? true
  }

  get selected(): VersionDto | null {
    return this.versions.find((v) => v.id === this.selectedId) ?? null
  }

  /** Opens the dialog. Unsaved text is written first, so what is on the screen is what is shown. */
  async show(tab: 'versions' | 'backup' = 'versions'): Promise<void> {
    if (!project.snapshot) return
    await editor.flush()
    this.tab = tab
    this.open = true
    if (tab === 'backup') {
      void backup.refresh()
      void backup.loadFiles()
    }
    this.naming = false
    this.name = ''
    await this.load(null)
  }

  close(): void {
    // Closing while a save or restore is going on is fine: the main process finishes it either way.
    this.open = false
  }

  /** Reads the list again, and chooses `keep` (or the newest version). */
  async load(keep: string | null): Promise<void> {
    this.loading = true
    try {
      const result = await call(window.api.history.list({}))
      if (!result) return
      this.versions = result.versions
      const id = result.versions.find((v) => v.id === keep)?.id ?? result.versions[0]?.id ?? null
      await this.select(id)
    } finally {
      this.loading = false
    }
  }

  async select(id: string | null): Promise<void> {
    this.selectedId = id
    this.selectedPath = null
    this.comparison = null
    this.files = []
    this.newSince = 0
    this.removeNew = false
    this.unknown = false
    this.unread = []
    if (id === null) return
    const result = await call(window.api.history.files({ id }))
    if (this.selectedId !== id) return
    this.unknown = result === null
    if (!result) return
    this.files = result.files
    this.newSince = result.newSince
    this.unread = result.unread
    const first = result.files[0]
    if (first) await this.selectFile(first.path)
  }

  async selectFile(path: string): Promise<void> {
    const id = this.selectedId
    if (id === null) return
    this.selectedPath = path
    this.comparison = null
    const result = await call(window.api.history.compare({ id, path }))
    if (!result || this.selectedId !== id || this.selectedPath !== path) return
    // A sheet is compared as the editor shows it, not as its source: the restore brings back
    // the source itself.
    const shown = (text: string | null): string =>
      text !== null && path.endsWith('.typ') ? readableForComparison(text) : (text ?? '')
    const pieces = result.binary ? [] : diffWords(shown(result.current), shown(result.version))
    this.comparison = { ...result, pieces, ...diffCounts(pieces) }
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
      this.naming = false
      this.name = ''
      this.busy = false
      await this.load(result.version?.id ?? null)
    } finally {
      this.busy = false
    }
  }

  /** Brings the chosen sheet back as it was in the chosen version. */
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
      this.busy = false
      await this.load(id)
      await this.selectFile(path)
    } finally {
      this.busy = false
    }
  }

  /** Brings every file back that is not the same now, after asking: it is a big step, even though the state before is kept. */
  async restoreAll(): Promise<void> {
    const version = this.selected
    if (!version || this.busy || this.files.length + (this.removeNew ? this.newSince : 0) === 0)
      return
    // Not the whole project while a part of it cannot be compared.
    if (this.unread.length > 0) return
    const when = new Intl.DateTimeFormat(i18n.locale, {
      dateStyle: 'long',
      timeStyle: 'short',
    }).format(version.time)
    const confirmed = await confirmDialog({
      title: i18n.t('history.restoreAllTitle'),
      message:
        i18n.t('history.restoreAllMessage', { count: this.files.length, when }) +
        (this.removeNew && this.newSince > 0
          ? ' ' + i18n.t('history.restoreAllRemove', { count: this.newSince })
          : ''),
      confirmLabel: i18n.t('history.restoreAllConfirm'),
    })
    if (!confirmed) return
    this.busy = true
    try {
      await editor.flush()
      const result = await call(
        window.api.history.restoreAll({ id: version.id, removeNew: this.removeNew }),
      )
      if (result) {
        project.apply(result.snapshot)
        // What stopped it is several sentences: it stays long enough to be read.
        if (result.notRestored + result.notRemoved > 0)
          notify('error', this.stoppedText(result), 15_000)
        else notify('info', i18n.t('history.restoredAll', { count: result.restored }))
      }
      this.busy = false
      // Read again also when it failed or stopped partway: the state before is a version by then,
      // and what differs from the chosen one is no longer what the dialog shows.
      await this.load(version.id)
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
    await this.load(this.selectedId)
  }
}

export const history = new HistoryStore()
