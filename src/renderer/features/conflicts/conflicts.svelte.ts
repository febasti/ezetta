import { diffCounts } from '@core/history/diff'
import { changedPlaces, compareParagraphs } from '@core/history/paragraphs'
import type { ComparedParagraph } from '@core/history/paragraphs'
import type { ConflictChoice, ConflictCopyDto } from '@shared/conflicts'
import { call } from '../../lib/api'
import { i18n } from '../../i18n/i18n.svelte'
import { notify } from '../../lib/ui.svelte'
import { editor } from '../editor/editorSession.svelte'
import { readableForComparison } from '../history/readable'
import { project } from '../sidebar/project.svelte'

/**
 * The conflict copies of the project: files that a service which syncs the folder between
 * computers kept in two texts. The status bar says that there are some; the dialog shows the two
 * texts of each and lets the writer keep one of them, or both.
 */
class ConflictsStore {
  conflicts = $state.raw<ConflictCopyDto[]>([])
  open = $state(false)
  busy = $state(false)
  selectedPath = $state<string | null>(null)
  /** The chosen file and its copy, with how they differ. */
  comparison = $state.raw<{
    original: string | null
    copy: string | null
    binary: boolean
    originalSize: number | null
    copySize: number | null
    by: 'paragraph' | 'line'
    paragraphs: ComparedParagraph[]
    places: number[]
    lost: number
    back: number
  } | null>(null)

  get selected(): ConflictCopyDto | null {
    return this.conflicts.find((c) => c.path === this.selectedPath) ?? null
  }

  init(): void {
    window.api.on.conflicts.changed(({ conflicts }) => this.apply(conflicts))
  }

  /** Asks for the copies of the open project (the event tells of every later change). */
  async refresh(): Promise<void> {
    if (!project.snapshot) return this.apply([])
    const result = await call(window.api.conflicts.list({}))
    if (result) this.apply(result.conflicts)
  }

  private apply(conflicts: ConflictCopyDto[]): void {
    this.conflicts = conflicts
    if (!this.open) return
    if (conflicts.length === 0) this.open = false
    else if (!conflicts.some((c) => c.path === this.selectedPath))
      void this.select(conflicts[0]!.path)
  }

  /** Opens the dialog. Unsaved text is written first, so what is on the screen is what is compared. */
  async show(): Promise<void> {
    if (!project.snapshot || this.conflicts.length === 0) return
    await editor.flush()
    this.open = true
    await this.select(this.selected?.path ?? this.conflicts[0]!.path)
  }

  close(): void {
    this.open = false
  }

  async select(path: string): Promise<void> {
    this.selectedPath = path
    this.comparison = null
    const result = await call(window.api.conflicts.compare({ path }))
    if (!result || this.selectedPath !== path) return
    // A sheet is compared as the editor shows it, not as its source.
    const sheet = path.endsWith('.typ')
    const shown = (text: string | null): string =>
      text !== null && sheet ? readableForComparison(text, true) : (text ?? '')
    const by = sheet ? 'paragraph' : 'line'
    const paragraphs = result.binary
      ? []
      : compareParagraphs(shown(result.original), shown(result.copy), by)
    const counts = paragraphs.map((p) => diffCounts(p.pieces))
    this.comparison = {
      ...result,
      by,
      paragraphs,
      places: changedPlaces(paragraphs),
      lost: counts.reduce((sum, c) => sum + c.lost, 0),
      back: counts.reduce((sum, c) => sum + c.back, 0),
    }
  }

  /** Keeps the file's text, the copy's, or both. */
  async resolve(keep: ConflictChoice): Promise<void> {
    const path = this.selectedPath
    if (path === null || this.busy) return
    this.busy = true
    try {
      await editor.flush()
      const result = await call(window.api.conflicts.resolve({ path, keep }))
      if (!result) return
      project.apply(result.snapshot)
      notify('info', i18n.t(`conflicts.done.${keep}`))
      this.apply(result.conflicts)
    } finally {
      this.busy = false
    }
  }
}

export const conflicts = new ConflictsStore()
