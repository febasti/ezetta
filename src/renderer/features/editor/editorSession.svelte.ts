import type { ProofIssue } from '@core/proof/issues'
import { citeHere } from './citations'
import { applyIssue, recheck, showIssue } from './proofing'
import { insertGridCommand } from './images'
import { insertTableCommand } from './tables'
import type { CitationOverview } from '@core/typst/citations'
import type { EditorView } from '@codemirror/view'
import type { InlineKind, ParagraphStyle } from '@core/typst/edit'
import { EditorView as CMEditorView } from '@codemirror/view'
import { historyField } from '@codemirror/commands'
import { leaveForm } from '../../editor/excerptTools'
import { activeNote, footnoteField, noteEditorOf, openNote } from '../../editor/footnoteState'
import type { NotesLayout } from '../../editor/footnoteState'
import { mayHoldPassages, noteCount, ownText, readExcerpt, readPassages } from '@core/excerpts/read'
import { printedText } from '@core/excerpts/sheet'
import { parseTypst } from '@core/typst/parser'
import { placeInSight } from '../../editor/scrollPlace'
import type { ScrollPlace } from '../../editor/scrollPlace'
import { analyzeSheet } from '@core/typst/text'
import { Autosaver } from '../../editor/autosave'
import type { SaveState } from '../../editor/autosave'
import { call, errorText, logFileError } from '../../lib/api'
import { notify } from '../../lib/ui.svelte'
import { i18n } from '../../i18n/i18n.svelte'
import { shownOffset, shownText } from '@core/lineEndings'
import { contentHash } from '@core/project/contentHash'
import type { SheetStats } from '@core/project/tree'
import type { MenuItem } from '../../lib/menu.svelte'
import { isExcerpt, isSameOrBelow, rebase } from '@core/project/paths'
import { paragraphMenu, promptLink, runEditorCommand } from './editorCommands'
import { tableField } from '../../editor/tableState'
import { editedCell } from '../../editor/tableWidget'
import type { EditedCell } from '../../editor/tableWidget'
import { IN_A_CELL, IN_A_NOTE, insertNoteInCell } from './cellElements'
import type { EditorCommandId } from './editorCommands'

/** A footnote as the notes panel lists it. */
export interface SheetNote {
  number: number
  text: string
  /** The note's source, drawn with the markup of the text. */
  source: string
}

/**
 * The editor's state as it was when its sheet left the editor (for another sheet, another view, or
 * the pane beside it): its text, its undo history (CodeMirror's state as JSON), where the caret
 * stood, and where it was scrolled to.
 */
export interface KeptState {
  path: string
  text: string
  json: unknown
  caret: number
  scroll: ScrollPlace | null
}

/** Of how many sheets that left the editor the state is kept, the last ones. */
const LEFT_KEPT = 6

/** How a sheet opens, beside where its cursor stands. */
export interface OpenOptions {
  /** Where the text is scrolled to: it takes the place of a pane that was read. */
  scroll?: ScrollPlace
  restore?: KeptState | null
  loaded?: () => void
  /**
   * The cursor's position is one of the text as a pane shows it (the continuous view, the pane
   * beside the editor), not one of the file's text, which is what everything else knows: the two
   * differ in a file with Windows line endings (`core/lineEndings.ts`).
   */
  shown?: boolean
}

/** What the mounted CodeMirror view offers to the store. */
export interface EditorHandle {
  view: EditorView
  getContent(): string
  setContent(text: string): void
  focus(): void
}

class EditorStore {
  /** The open sheet, or null. */
  path = $state<string | null>(null)
  /** Content the editor mounts with. Bumping `mountKey` remounts the editor. */
  initial = $state('')
  mountKey = $state(0)
  /** Where the cursor starts when a sheet opens from the continuous view (a file offset). */
  initialCursor = $state<number | undefined>(undefined)
  /** Where the text starts scrolled to, when it takes the place of a pane that was read. */
  initialScroll = $state.raw<ScrollPlace | undefined>(undefined)
  /** Counts the edits, so a pane that shows the same sheet read-only can follow the typing. */
  liveVersion = $state(0)
  saveState = $state<SaveState>('saved')
  /** The file changed on disk while there are unsaved edits here. */
  conflict = $state(false)
  /** The open file is gone from the project (moved or deleted outside the app). */
  orphaned = $state(false)
  /**
   * Why the open sheet's text could not be written, in words, from the first save that failed
   * until one goes through. Saving is tried again by itself meanwhile, so the save state goes back
   * and forth; this stays, for the line over the text.
   */
  saveFailure = $state<string | null>(null)
  liveStats = $state<
    Pick<
      SheetStats,
      'words' | 'footnoteWords' | 'chars' | 'footnoteChars' | 'spaces' | 'annotations'
    >
  >({
    words: 0,
    footnoteWords: 0,
    chars: 0,
    footnoteChars: 0,
    spaces: 0,
    annotations: [],
  })
  /** What the open sheet holds when it is an excerpt. */
  excerpt = $state.raw<{ passages: number; notes: number } | null>(null)
  /** How many passages of works stand in the open sheet when it is not one. */
  passages = $state(0)
  /** Whether the open sheet is exported: a passage in it counts as a quotation then, else not at all. */
  isPrinted = $state(true)
  /** Paragraph style at the caret, for the status bar and the toolbar. */
  paragraph = $state<ParagraphStyle>({ kind: 'text' })
  /** Inline formats at the caret, for the pressed states in the toolbar. */
  formats = $state<Record<InlineKind, boolean>>({
    emphasis: false,
    strong: false,
    highlight: false,
    subscript: false,
    superscript: false,
    smallcaps: false,
  })
  /** The caret is in an inline quote, for the pressed state of the quote tool. */
  /** The code the caret is in (code in the text, or a code block), for the code tool. */
  code = $state<'inline' | 'block' | null>(null)
  /** What the open sheet cites right now, for the list of works. Null without a sheet. */
  liveCitations = $state.raw<CitationOverview | null>(null)
  /** The sheet's footnotes in order, for the notes panel. */
  notes = $state.raw<readonly SheetNote[]>([])
  /** Margin cards, the panel instead (no room), or no notes at all. */
  notesLayout = $state<NotesLayout>('none')
  /** The place of the note that is open for writing, among the sheet's notes; null when none is. */
  activeNote = $state<number | null>(null)
  /** The spelling and grammar issues of the open sheet, in text order. */
  issues = $state.raw<readonly ProofIssue[]>([])
  /** The checker is at work on the open sheet (or waits for the server to start). */
  proofChecking = $state(false)
  canUndo = $state(false)
  canRedo = $state(false)

  private handle: EditorHandle | null = null
  private opening = 0
  /** A kept state for the sheet about to be opened; used only if its text is the file's text. */
  private restore: KeptState | null = null
  /**
   * The states of the sheets that left the editor, by path, the last one last. A sheet the writer
   * comes back to has its undo history again, its caret and its place, as long as its file still
   * holds the text it was left with.
   */
  private left = new Map<string, KeptState>()
  private statsTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * The sheet's text as the editor last knew it on disk (read or written), as a `contentHash`. A
   * save sends it, so a file that another program changed meanwhile is not overwritten unseen.
   */
  private base: { path: string; hash: number } | null = null
  /** The writer chose to keep their version: the next save writes over the file on disk. */
  private overwriteNext = false

  private saver = new Autosaver({
    write: (path, content) => this.write(path, content),
    onState: (state) => (this.saveState = state),
  })

  /**
   * One save of the autosaver. While a conflict is open, a save is not made by the timer (the
   * autosaver is paused) but only when the writer moves on (another sheet, quitting): then their
   * text is written, and the file's text on disk goes to the trash as a copy, which a notice names.
   */
  private async write(path: string, content: string): Promise<boolean | 'held'> {
    const base = this.base?.path === path ? this.base.hash : undefined
    const overwrite = this.conflict || this.overwriteNext
    const result = await window.api.project
      .writeSheet({ path, content, base, overwrite })
      .catch(() => null)
    if (result === null) {
      // The call itself did not come back: no reason to name.
      if (this.path === path) this.saveFailure = i18n.t('error.io.unknown')
      return false
    }
    if (!result.ok) {
      if (result.error.code === 'conflict') {
        // Another program changed the file since it was read: the writer decides.
        if (this.path === path) {
          this.conflict = true
          this.saver.pause()
        }
        return 'held'
      }
      if (result.error.code === 'not_found' || result.error.code === 'invalid_path')
        this.orphaned = true
      // A file that is gone has its own line over the text; any other reason is said in words.
      else if (this.path === path) this.saveFailure = errorText(result.error)
      logFileError(result.error)
      return false
    }
    if (this.path === path) this.saveFailure = null
    this.base = { path, hash: contentHash(content) }
    if (overwrite && this.path === path) {
      // This save settled the conflict in favour of the writer's text: saving goes on as usual.
      this.overwriteNext = false
      if (this.conflict) {
        this.conflict = false
        this.saver.resume()
      }
    }
    const kept = result.value.kept
    if (kept)
      notify(
        'info',
        i18n.t(kept.trashed ? 'editor.keptInTrash' : 'editor.keptBeside', { name: kept.name }),
        12_000,
      )
    return true
  }

  /** Text that could not be written: what is left after a flush when saving failed. */
  get hasUnsaved(): boolean {
    return this.saver.hasPending
  }

  setIssues(issues: readonly ProofIssue[]): void {
    this.issues = issues
  }

  setProofChecking(checking: boolean): void {
    this.proofChecking = checking
  }

  /** Checks the whole sheet again, ignoring what the checker answered before. */
  recheck(): void {
    if (this.handle) recheck(this.handle.view)
  }

  /** Shows an issue in the text (scrolled to, marked) without selecting it; null takes the mark away. */
  showIssue(issue: ProofIssue | null): void {
    if (this.handle) showIssue(this.handle.view, issue)
  }

  /** Puts a suggestion in the place of an issue. The issue leaves the list at once. */
  applyIssue(issue: ProofIssue, value: string): void {
    if (this.handle && applyIssue(this.handle.view, issue, value))
      this.issues = this.issues.filter((i) => i !== issue)
  }

  private attachListeners = new Set<(handle: EditorHandle) => void>()

  /** Called whenever an editor view is mounted, for features that keep state outside of it. */
  onAttach(listener: (handle: EditorHandle) => void): void {
    this.attachListeners.add(listener)
  }

  /** The mounted view, or null when no sheet is open in the editor. */
  get view(): EditorView | null {
    return this.handle?.view ?? null
  }

  focus(): void {
    this.handle?.focus()
  }

  attach(handle: EditorHandle): void {
    this.handle = handle
    for (const listener of this.attachListeners) listener(handle)
  }

  detach(handle: EditorHandle): void {
    if (this.handle === handle) this.handle = null
  }

  /**
   * Opens a sheet. Unsaved text of the previous one is written first. `scroll` starts the text
   * scrolled that far; `restore` is a kept state of this sheet (with its undo history; without one,
   * the state the sheet had when it last left this editor), taken only if its text is exactly
   * what the file holds now, else the sheet opens fresh from the file; `loaded`
   * runs in the same moment the sheet is taken, so what depends on it changes with it. Resolves
   * false only when the editor stayed with its sheet, whose text could not be written (`settle`).
   */
  async open(path: string, cursor?: number, options: OpenOptions = {}): Promise<boolean> {
    // Also when it is there already: what was about to take its place does not any more.
    this.opening += 1
    if (path === this.path && cursor === undefined && options.restore === undefined) {
      this.handle?.focus()
      return true
    }
    // A place in the sheet that is open already (one of its headings in the outline, a note, a
    // citation): the caret goes there. Reading the sheet anew would begin its undo history anew.
    if (
      path === this.path &&
      cursor !== undefined &&
      options.restore === undefined &&
      options.scroll === undefined
    ) {
      if (await this.moveWithin(path, cursor, options.shown === true)) {
        options.loaded?.()
        return true
      }
      // While a conflict is open the editor's text is not the file's, so a place counted in the
      // file is not found in it; reading the sheet anew would decide the conflict. It stays.
      if (this.conflict) {
        this.handle?.focus()
        return true
      }
    }
    const ticket = ++this.opening
    if (!(await this.settle())) return false
    const result = await call(window.api.project.readSheet({ path }))
    if (ticket !== this.opening || result === null) return true
    // A place in the file is the same place in the editor only when counted as the editor counts.
    this.initialCursor =
      cursor === undefined || options.shown ? cursor : shownOffset(result.content, cursor)
    this.initialScroll = options.scroll
    this.leave()
    this.restore =
      (options.restore?.path === path ? options.restore : null) ?? this.left.get(path) ?? null
    this.left.delete(path)
    options.loaded?.()
    this.load(path, result.content)
    return true
  }

  /** Keeps the state of the sheet that is about to leave the editor, for when it comes back. */
  private leave(): void {
    const state = this.keepState()
    if (!state) return
    this.left.delete(state.path)
    this.left.set(state.path, state)
    for (const path of this.left.keys()) {
      if (this.left.size <= LEFT_KEPT) break
      this.left.delete(path)
    }
  }

  /** Forgets the sheets that left the editor: another project, or none. */
  forget(): void {
    this.left.clear()
  }

  /**
   * Puts the caret at a place of the sheet that is in the editor. A place counted in the file's
   * text (`shown` false) is that place in the editor only while the editor holds the file's text:
   * what is unsaved is written first, and the file is read to count as the editor counts. False
   * when the caret could not be put there (no editor, or it holds another text than the file).
   */
  private async moveWithin(path: string, cursor: number, shown: boolean): Promise<boolean> {
    const handle = this.handle
    if (!handle) return false
    let at = cursor
    if (!shown) {
      await this.flush()
      if (this.saver.hasPending) return false
      const result = await window.api.project.readSheet({ path })
      if (!result.ok || this.path !== path || this.handle !== handle) return false
      if (shownText(result.value.content) !== handle.getContent()) return false
      at = shownOffset(result.value.content, cursor)
    }
    const view = handle.view
    const place = Math.min(Math.max(0, at), view.state.doc.length)
    view.dispatch({
      selection: { anchor: place },
      effects: CMEditorView.scrollIntoView(place, { y: 'center' }),
      userEvent: 'select',
    })
    handle.focus()
    return true
  }

  /**
   * The kept state to mount with, if there is one for this sheet and its text is the text the
   * editor mounts with (the file's). Asked once: a state that does not match is dropped.
   */
  takeRestore(text: string): KeptState | null {
    const kept = this.restore
    this.restore = null
    return kept !== null && kept.path === this.path && kept.text === text ? kept : null
  }

  /** The open sheet's state, to keep while it is shown read-only beside the editor. */
  keepState(): KeptState | null {
    const handle = this.handle
    if (!handle || this.path === null) return null
    return {
      path: this.path,
      text: handle.getContent(),
      json: handle.view.state.toJSON({ history: historyField }),
      caret: handle.view.state.selection.main.head,
      scroll: placeInSight(handle.view),
    }
  }

  /** The open sheet's text as it is in the editor now (saved or not), or null. */
  currentText(): string | null {
    return this.handle?.getContent() ?? null
  }

  private load(path: string, content: string): void {
    this.base = { path, hash: contentHash(content) }
    this.overwriteNext = false
    this.path = path
    this.initial = content
    this.mountKey += 1
    this.conflict = false
    this.orphaned = false
    this.saveFailure = null
    this.stopStats()
    // Of the text as the editor has it, as after every keystroke: its places are counted in that.
    this.count(path, shownText(content))
  }

  /** Counts the open sheet. In an excerpt only the notes are the writer's words. */
  private count(path: string, text: string): void {
    const held = isExcerpt(path)
      ? readExcerpt(parseTypst(text), text)
      : mayHoldPassages(text)
        ? readPassages(parseTypst(text), text)
        : null
    this.excerpt =
      held && isExcerpt(path)
        ? { passages: held.passages.length, notes: noteCount(text, held) }
        : null
    this.passages = this.excerpt ? 0 : (held?.passages.length ?? 0)
    if (!held) this.liveStats = analyzeSheet(text)
    else {
      const isOwn = isExcerpt(path) || !this.isPrinted
      this.liveStats = analyzeSheet(isOwn ? ownText(text, held) : printedText(text, held))
    }
  }

  /** The open sheet is exported, or no longer: with passages in it that changes what it counts. */
  setPrinted(isPrinted: boolean): void {
    if (this.isPrinted === isPrinted) return
    this.isPrinted = isPrinted
    if (this.passages > 0 && this.path !== null && this.view)
      this.count(this.path, this.view.state.doc.toString())
  }

  /** A count of the sheet that is still due goes: it would count the text that was left. */
  private stopStats(): void {
    if (this.statsTimer) clearTimeout(this.statsTimer)
    this.statsTimer = null
  }

  /**
   * Closes the open sheet. Resolves false when it stays open: its text could not be written, and
   * the writer went back to it. With `force` it closes whatever happens (its file is going away, or
   * the project has already been replaced). With `yields` a sheet that is opened while the text is
   * still being written stays: it was asked for later.
   */
  async close(options: { force?: boolean; yields?: boolean } = {}): Promise<boolean> {
    const ticket = ++this.opening
    if (options.force) await this.flushLeaving()
    else if (!(await this.settle())) return false
    if (options.yields && ticket !== this.opening) return true
    this.leave()
    this.path = null
    this.initial = ''
    this.initialCursor = undefined
    this.initialScroll = undefined
    this.restore = null
    this.conflict = false
    this.orphaned = false
    this.saveFailure = null
    this.overwriteNext = false
    this.base = null
    this.saver.discard()
    this.stopStats()
    this.mountKey += 1
    return true
  }

  /** The step that keeps the open sheet where it is, while one runs (`hold`). */
  private held: Promise<void> | null = null

  /**
   * Keeps the open sheet in the editor until `step` has ended: whatever would leave it meanwhile
   * (another sheet, another view, closing) waits. For a step that changes this sheet in the editor
   * and others on disk as one, and would leave this one out if the writer went on in between.
   */
  async hold<T>(step: () => Promise<T>): Promise<T> {
    while (this.held) await this.held
    const run = step()
    const ended = run.then(
      () => undefined,
      () => undefined,
    )
    this.held = ended
    try {
      return await run
    } finally {
      if (this.held === ended) this.held = null
    }
  }

  /**
   * Asks the writer about text that could not be written, before it is left behind: true to give
   * it up, false to go back to it. Set by the project, which knows what the sheets are called.
   * Until then nothing is given up.
   */
  askUnsaved: (path: string) => Promise<boolean> = () => Promise.resolve(false)

  /**
   * Writes what is unsaved, before the text in the editor is left (another sheet, another view,
   * another project). Text that could not be written (a full disk, a folder that is gone) is not
   * dropped silently: the writer is asked. Resolves true when the editor may move on.
   */
  async settle(): Promise<boolean> {
    // A step that needs this sheet where it is has not ended yet.
    while (this.held) await this.held
    await this.flushLeaving()
    // This save found that the file changed on disk: moving on settles it for the writer's text,
    // and the file's goes to the trash as a copy (see `write`).
    if (this.saver.hasPending && this.conflict) await this.flushLeaving()
    if (!this.saver.hasPending || this.path === null) return true
    if (!(await this.askUnsaved(this.path))) return false
    this.saver.discard()
    return true
  }

  /**
   * Writes what is unsaved, before a step that reads the project (an export, a version, a dialog).
   * While a conflict with the file on disk is open nothing is written: the writer decides it, and
   * the step meanwhile sees the file as it is on disk.
   */
  async flush(): Promise<void> {
    await this.saver.flush({ respectPause: true })
  }

  /**
   * Writes what is unsaved as the text is left (another sheet, the pane beside it, quitting): also
   * while a conflict is open, which this settles for the writer's text (see `write`).
   */
  async flushLeaving(): Promise<void> {
    // What is being typed into a passage of an excerpt is not in the text yet.
    if (this.handle) leaveForm(this.handle.view)
    await this.saver.flush()
  }

  /** Tries now to write what could not be written (the writer made room, plugged the drive in). */
  retrySave(): void {
    void this.saver.flush({ respectPause: true })
  }

  /** The editor lost focus. Saves, unless a conflict with the file on disk is still open. */
  async flushOnBlur(): Promise<void> {
    await this.saver.flush({ respectPause: true })
  }

  /** Runs a text command (emphasis, heading, comment, …) on the open sheet. */
  run(id: EditorCommandId): void {
    if (!this.handle) return
    // While a note is open for writing, what the tools do is done in the note.
    const note = noteEditorOf(this.handle.view)
    // While a cell of a table is being typed in, what the tools do is done in the cell.
    const cell = note ? null : editedCell(this.handle.view)
    if (cell) return this.runInCell(this.handle.view, cell, id)
    if (note) return this.runInNote(this.handle.view, note, id)
    // A menu gives focus back to its button: typing goes on in the editor, and a command that
    // opens a popover moves the focus there itself, after this.
    this.handle.focus()
    runEditorCommand(this.handle.view, id)
  }

  /** Cites a work where the writer is writing: at the caret, also that of an open note or a cell. */
  cite(key: string): void {
    const spot = this.spot()
    if (!spot) return
    spot.view.focus()
    if (!citeHere(spot.view, key)) notify('info', i18n.t('literature.noPlace'))
  }

  /**
   * Where the writer is writing: the sheet, an open note, or the cell of a table that is typed in.
   * `inline`: there is room for words, and none for a block. Null without an open sheet.
   */
  spot(): { view: EditorView; inline: boolean } | null {
    if (!this.handle) return null
    const view = this.handle.view
    const small = noteEditorOf(view) ?? editedCell(view)?.editor.view
    return { view: small ?? view, inline: small !== undefined }
  }

  /** Where in the sheet a block belongs that is put in now: at the caret, or behind the note or the table. */
  blockPlace(): number {
    const { view } = this.handle!
    const cell = editedCell(view)
    const table = cell && view.state.field(tableField).find((one) => one.from === cell.table)
    if (table) return table.end
    return (
      (noteEditorOf(view) ? activeNote(view.state)?.from : undefined) ??
      view.state.selection.main.to
    )
  }

  /**
   * Holds the place the writer is writing at while something else needs the focus, which closes an
   * open note. The function it gives leads back there, and says whether it could.
   */
  holdSpot(): () => Promise<boolean> {
    const { path, handle } = this
    const spot = this.spot()
    if (!handle || !spot) return () => Promise.resolve(false)
    const { view } = handle
    const note = noteEditorOf(view) ? activeNote(view.state)?.from : undefined
    const { anchor, head } = spot.view.state.selection.main
    return async () => {
      if (this.path !== path || this.handle !== handle) return false
      if (note === undefined) {
        this.spot()?.view.focus()
        return true
      }
      if (!noteEditorOf(view)) openNote(view, note)
      // Its card is drawn in one of the next frames.
      for (let i = 0; i < 20 && !noteEditorOf(view); i += 1)
        await new Promise((done) => setTimeout(done, 16))
      const editor = noteEditorOf(view)
      if (!editor) return false
      const { length } = editor.state.doc
      editor.focus()
      editor.dispatch({
        selection: { anchor: Math.min(anchor, length), head: Math.min(head, length) },
      })
      return true
    }
  }

  /**
   * A tool while a note is open for writing: what its small editor can show is done there, undo and
   * redo are the sheet's, and a tool that has no place in a note does nothing (`IN_A_NOTE`). A link
   * asks for its address in a field of its own, which takes the focus and closes the note: it is written
   * into the sheet where the note's text stands, and the note is opened again.
   */
  private runInNote(view: EditorView, note: EditorView, id: EditorCommandId): void {
    if (!IN_A_NOTE.has(id)) return
    if (id === 'undo' || id === 'redo') return runEditorCommand(view, id)
    if (id === 'link') {
      const open = activeNote(view.state)
      if (!open) return
      const { from, contentFrom } = open
      void promptLink(note, (result, left) => {
        if (result.changes.length > 0)
          view.dispatch({
            changes: result.changes.map((change) => ({
              ...change,
              from: contentFrom + change.from,
              to: contentFrom + change.to,
            })),
            userEvent: 'input.format',
          })
        if (!left) openNote(view, from)
      })
      return
    }
    note.focus()
    runEditorCommand(note, id)
  }

  /**
   * A tool while a cell of a table is being typed in. The cell has a small editor of its own, as a
   * note has: what stands in a line of text is done there. Undo and redo are the sheet's. A
   * cross-reference is picked in the sheet's window, which writes at the sheet's caret, so that is
   * put where the cell's is. A tool that has no place in a cell (a heading, a figure, a code
   * block) does nothing: at the sheet's caret, which is somewhere else, it would change another
   * place.
   */
  private runInCell(view: EditorView, cell: EditedCell, id: EditorCommandId): void {
    if (!IN_A_CELL.has(id)) return
    if (id === 'undo' || id === 'redo') return runEditorCommand(view, id)
    if (id === 'cross-reference') {
      view.dispatch({ selection: { anchor: cell.from + cell.editor.selection().to } })
      return runEditorCommand(view, id)
    }
    if (id === 'footnote') return insertNoteInCell(view, cell)
    cell.editor.focus()
    runEditorCommand(cell.editor.view, id)
  }

  setToolState(
    formats: Record<InlineKind, boolean>,
    code: 'inline' | 'block' | null,
    canUndo: boolean,
    canRedo: boolean,
  ): void {
    this.code = code
    if (
      formats.emphasis !== this.formats.emphasis ||
      formats.strong !== this.formats.strong ||
      formats.highlight !== this.formats.highlight ||
      formats.subscript !== this.formats.subscript ||
      formats.superscript !== this.formats.superscript ||
      formats.smallcaps !== this.formats.smallcaps
    ) {
      this.formats = formats
    }
    this.canUndo = canUndo
    this.canRedo = canRedo
  }

  /** Items of the paragraph style menu for the status bar. */
  paragraphMenuItems(): MenuItem[] {
    return this.handle ? paragraphMenu(this.handle.view, this.paragraph) : []
  }

  /** Inserts a table of this size at the caret and starts editing it. */
  insertTable(rows: number, columns: number): void {
    if (!this.handle) return
    this.handle.focus()
    insertTableCommand(this.handle.view, rows, columns)
  }

  /** Inserts a grid of this many frames for pictures at the caret, and chooses it. */
  insertFigureGrid(rows: number, columns: number): void {
    if (!this.handle) return
    this.handle.focus()
    insertGridCommand(this.handle.view, rows, columns)
  }

  setCitations(overview: CitationOverview | null): void {
    this.liveCitations = overview
  }

  /** Takes the sheet's notes. Positions are left out: typing that only moves notes changes nothing here. */
  setNotes(notes: readonly SheetNote[]): void {
    const same =
      notes.length === this.notes.length &&
      notes.every(
        (note, i) =>
          note.number === this.notes[i]!.number &&
          note.text === this.notes[i]!.text &&
          note.source === this.notes[i]!.source,
      )
    if (!same) this.notes = notes
  }

  setActiveNote(index: number | null): void {
    if (this.activeNote !== index) this.activeNote = index
  }

  setNotesLayout(layout: NotesLayout): void {
    this.notesLayout = layout
  }

  /** Scrolls the marker of the sheet's `index`-th note into view and opens its editor. */
  openNote(index: number): void {
    const view = this.handle?.view
    const note = view?.state.field(footnoteField)[index]
    if (!view || !note) return
    view.dispatch({ effects: CMEditorView.scrollIntoView(note.from, { y: 'center' }) })
    openNote(view, note.from)
  }

  setParagraph(style: ParagraphStyle): void {
    const current = this.paragraph
    if (
      current.kind !== style.kind ||
      (current.kind === 'heading' && style.kind === 'heading' && current.level !== style.level)
    ) {
      this.paragraph = style
    }
  }

  /** The editor reports a change in the document. */
  edited(): void {
    if (this.path === null || this.handle === null) return
    const handle = this.handle
    this.saver.edit(this.path, () => handle.getContent())
    this.liveVersion += 1
    const path = this.path
    this.stopStats()
    this.statsTimer = setTimeout(() => {
      this.statsTimer = null
      // Counted only while this text is still the one in the editor.
      if (this.handle !== handle || this.path !== path) return
      this.count(path, handle.getContent())
    }, 250)
  }

  /**
   * Shows what is on disk in place of the editor's text. The writer asks for that in a conflict,
   * and gives up their edits by it. A reload the app makes by itself (`keepEdits`: the file
   * changed outside while nothing was unsaved) gives up none: what was typed while the file was
   * being read stays, and makes it a conflict the writer decides.
   */
  async reload(options: { keepEdits?: boolean } = {}): Promise<void> {
    const path = this.path
    if (path === null) return
    const result = await call(window.api.project.readSheet({ path }))
    // Another sheet took the editor while the file was read: this text is not for it.
    if (result === null || this.path !== path) return
    if (options.keepEdits && this.saver.hasPending) {
      this.conflict = true
      this.saver.pause()
      return
    }
    this.saver.discard() // also resumes autosave
    this.saveFailure = null
    this.conflict = false
    this.overwriteNext = false
    this.base = { path, hash: contentHash(result.content) }
    this.initial = result.content
    this.handle?.setContent(result.content)
    this.count(path, shownText(result.content))
  }

  /** Keeps the text in the editor and writes it over the file on disk. */
  keepMine(): void {
    this.conflict = false
    this.overwriteNext = true
    this.saver.resume()
    this.edited()
  }

  /** A snapshot arrived. `changed` lists sheets whose disk content differs from what the app knows. */
  onProjectChanged(changed: readonly string[], sheetExists: (path: string) => boolean): void {
    if (this.path === null) return
    this.orphaned = !sheetExists(this.path)
    if (this.orphaned || !changed.includes(this.path)) return
    if (this.saver.hasPending) {
      // Do not let a timer save overwrite the other version before the writer has chosen.
      this.conflict = true
      this.saver.pause()
    } else void this.reload({ keepEdits: true })
  }

  /** A group or sheet was renamed or moved inside the app. */
  pathChanged(from: string, to: string): void {
    if (this.path !== null && isSameOrBelow(this.path, from))
      this.path = rebase(this.path, from, to)
    if (this.base !== null && isSameOrBelow(this.base.path, from))
      this.base = { ...this.base, path: rebase(this.base.path, from, to) }
    // Text that is not written yet goes to the sheet where it is now.
    this.saver.moved((path) => (isSameOrBelow(path, from) ? rebase(path, from, to) : path))
    for (const [path, state] of [...this.left]) {
      if (!isSameOrBelow(path, from)) continue
      this.left.delete(path)
      const moved = rebase(path, from, to)
      this.left.set(moved, { ...state, path: moved })
    }
  }

  isAffected(path: string): boolean {
    return this.path !== null && isSameOrBelow(this.path, path)
  }
}

export const editor = new EditorStore()
