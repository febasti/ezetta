export type SaveState = 'saved' | 'unsaved' | 'saving' | 'error'

export interface AutosaverOptions {
  /**
   * Writes the content. Resolves true on success; false (or a throw) is a failure, tried again in a
   * moment. `held`: not written, and not to be tried again by itself (the file changed on disk, and
   * the writer decides); the text stays pending.
   */
  write: (path: string, content: string) => Promise<boolean | 'held'>
  onState: (state: SaveState) => void
  delayMs?: number
  retryMs?: number
}

interface Job {
  path: string
  read: () => string
}

/**
 * Debounced autosave: saves shortly after typing stops, always flushes on demand
 * (blur, switching sheets, quitting), never overlaps two writes, and keeps the text pending after a
 * failure so the next attempt retries it. The content is read when the write starts, so a write
 * always carries the latest text.
 *
 * Text is pending by sheet: what could not be written of one sheet stays pending when the next
 * sheet is edited, and is tried again with it.
 */
export class Autosaver {
  /** What is to be written, by path, in the order it came. */
  private jobs = new Map<string, Job>()
  /** What a write that is under way took from `jobs`. */
  private writing: Job[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private chain: Promise<void> = Promise.resolve()
  private paused = false
  /** Counts the times pending text was given up: a write begun before is not tried again after. */
  private discards = 0
  /** The writes that are queued or under way. The last of them says how the saving ended. */
  private queued = 0
  state: SaveState = 'saved'

  constructor(private readonly options: AutosaverOptions) {}

  /** The text of `path` changed. `read` returns its current content. */
  edit(path: string, read: () => string): void {
    // Never carry edits across sheets: what another sheet has pending is written now.
    if ([...this.jobs.keys()].some((other) => other !== path)) void this.flush()
    this.jobs.set(path, { path, read })
    this.set('unsaved')
    this.schedule(this.options.delayMs ?? 800)
  }

  /** Writes pending text now and resolves when nothing is left to write. With `respectPause`, a
   * paused saver writes nothing (used for blur, which must not settle a conflict by itself). */
  async flush(options: { respectPause?: boolean } = {}): Promise<void> {
    if (this.paused && options.respectPause) return this.chain
    this.clearTimer()
    await this.drain()
  }

  /** Stops the timer-driven saves, for example while a conflict with the file on disk is open.
   * Edits stay pending, and an explicit `flush` (switching sheets, quitting) still writes them. */
  pause(): void {
    this.paused = true
    this.clearTimer()
  }

  resume(): void {
    this.paused = false
    if (this.jobs.size > 0) this.schedule(this.options.delayMs ?? 800)
  }

  /** Forgets pending text without writing it (the file was reloaded from disk). A write that is
   * under way ends as it ends; if it fails, its text is not tried again. */
  discard(): void {
    this.clearTimer()
    this.paused = false
    this.jobs.clear()
    this.discards += 1
    if (this.state !== 'saving') this.set('saved')
  }

  /** Sheets were renamed or moved: text that is pending for one is written to where it is now. */
  moved(to: (path: string) => string): void {
    const pending = [...this.jobs.values()]
    this.jobs.clear()
    for (const job of [...pending, ...this.writing]) job.path = to(job.path)
    for (const job of pending) this.jobs.set(job.path, job)
  }

  get hasPending(): boolean {
    return this.jobs.size > 0 || this.state === 'saving'
  }

  private schedule(ms: number): void {
    this.clearTimer()
    if (this.paused) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.drain()
    }, ms)
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private drain(): Promise<void> {
    const jobs = [...this.jobs.values()]
    if (jobs.length === 0) return this.chain
    this.jobs.clear()
    this.set('saving')
    this.queued += 1
    const discards = this.discards
    this.chain = this.chain.then(async () => {
      let held = false
      let failed = false
      for (const job of jobs) {
        this.writing = [job]
        let saved: boolean | 'held'
        try {
          saved = await this.options.write(job.path, job.read())
        } catch {
          saved = false
        }
        this.writing = []
        if (saved === true) continue
        // Given up while it was written: not tried again.
        if (this.discards !== discards) continue
        if (saved === 'held') held = true
        else failed = true
        // Kept for the next attempt, unless a newer edit of the sheet is pending already.
        if (!this.jobs.has(job.path)) this.jobs.set(job.path, job)
      }
      this.queued -= 1
      if (failed) {
        this.set('error')
        this.schedule(this.options.retryMs ?? 3000)
      } else if (held) this.set('unsaved')
      else if (this.queued > 0) return
      else if (this.jobs.size === 0) this.set('saved')
      // An edit came while this was written: it is unsaved, and its own save is scheduled.
      else if (this.state === 'saving') this.set('unsaved')
    })
    return this.chain
  }

  private set(state: SaveState): void {
    if (this.state === state) return
    this.state = state
    this.options.onState(state)
  }
}
