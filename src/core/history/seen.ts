/**
 * Which files of a project a version can take as unchanged without reading them.
 *
 * Text never: a sheet, the project file and a bibliography are read and compared by their content
 * for every version. They are small, they are what the writer wrote, and no date tells two edits of
 * the same length in the same moment apart.
 *
 * A file that is not text (a picture, a PDF, a file too large to compare word by word) is taken as
 * unchanged while the file system says of it what it said when the file was last read: its size,
 * both of its dates to the nanosecond, and its place on the disk (`stampOf`). That spares reading
 * hundreds of megabytes of pictures for every version. Four things keep it honest:
 *
 * - The file system is tried first (`trialStep`): a file of the store is written in place and
 *   given its old date back. Only where that shows in the file's stamp is any stamp trusted. A
 *   disk that keeps one date and no more (FAT, as on many sticks and cards) does not show it, and
 *   there every file is read every time.
 * - A stamp counts only once the file was read at least `SETTLE_MS` after the stamp was first seen,
 *   with the same stamp before and after that reading. A file system that keeps its dates to two
 *   seconds cannot hide a second write from a reading that late, whatever its clock says.
 * - Every file is read at least every `FULL_CHECK_MS`, whatever the stamps say (`fullDue`), and
 *   before files are written over by a restore.
 * - A file that holds something else under the stamp it was trusted with ends the trust for good:
 *   from then on every file is read every time.
 */

/** A stamp is trusted once its file was read this long after the stamp was first seen. */
export const SETTLE_MS = 60 * 1000

/** Every file is read at least this often, whatever the stamps say. */
export const FULL_CHECK_MS = 7 * 24 * 60 * 60 * 1000

/** What a file system says of a file, as far as it tells that the file was written. */
export interface FileFacts {
  size: bigint
  /** When its content was last written, in nanoseconds. */
  mtimeNs: bigint
  /** When the file itself was last changed (written, renamed, replaced), in nanoseconds. */
  ctimeNs: bigint
  /** Its place on the disk: a file written anew under the same name has another. */
  ino: bigint
}

/** The facts as one text, to compare and to store. */
export const stampOf = (facts: FileFacts): string =>
  `${facts.size}.${facts.mtimeNs}.${facts.ctimeNs}.${facts.ino}`

/** A file as it was just read. */
export interface Reading {
  /** Its stamp before the reading, and after it. */
  before: string
  after: string
  /** The id of what it holds. */
  oid: string
  /** Not text (see `isBinary`). */
  binary: boolean
}

/** The file of the trial as the file system shows it: its place on the disk, and its stamp. */
export interface TrialFile {
  ino: string
  stamp: string
}

interface Seen {
  stamp: string
  oid: string
  /** When the stamp was first seen, in milliseconds. */
  since: number
  /** Read late enough after that: the stamp stands for what the file holds. */
  sure: boolean
}

interface Trial extends TrialFile {
  /** When the stamp was first seen, in milliseconds. */
  since: number
  /** Whether the file system showed the change. Null while the trial is not done. */
  tells: boolean | null
}

const OID = /^[0-9a-f]{40}$/
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

export class SeenFiles {
  private readonly files = new Map<string, Seen>()
  private trusted = true
  private trial: Trial | null = null
  /** When every file was last read, in milliseconds. */
  private checked: number | null = null
  private dirty = false

  /** What a file holds, known without reading it, or null when it has to be read. */
  known(path: string, stamp: string): string | null {
    if (!this.trusted || this.trial?.tells !== true) return null
    const seen = this.files.get(path)
    return seen?.sure && seen.stamp === stamp ? seen.oid : null
  }

  /**
   * Takes note of a file that was read. `now` is a time not before the stamp was taken and not
   * after the reading began, so that `SETTLE_MS` between two of them is at least that long between
   * the first sight of a stamp and the reading that confirms it. False when the file was trusted
   * to be unchanged and is not: its content changed and nothing the file system says of it did.
   * No stamp is trusted after that.
   */
  read(path: string, reading: Reading, now: number): boolean {
    if (!this.trusted) return true
    const before = this.files.get(path)
    const still = reading.after === reading.before
    const same = before !== undefined && before.stamp === reading.before
    // Another content under a stamp that stood for one. On a file system that the trial found to
    // show every change this must not be; on one that does not, no stamp was trusted anyway.
    const other = same && still && before.sure && before.oid !== reading.oid
    if (other && this.trial?.tells === true) {
      this.trusted = false
      this.files.clear()
      this.trial = null
      this.dirty = true
      return false
    }
    // Written while it was read, or text: nothing is known of it without reading it.
    if (!still || !reading.binary) {
      if (this.files.delete(path)) this.dirty = true
      return true
    }
    if (same && before.sure && !other) return true
    // A clock that was set back must not keep a stamp waiting for ever.
    const since = same && !other ? Math.min(before.since, now) : now
    const next: Seen = {
      stamp: reading.before,
      oid: reading.oid,
      since,
      sure: now - since >= SETTLE_MS,
    }
    if (!same || before.oid !== next.oid || before.since !== since || next.sure) this.dirty = true
    this.files.set(path, next)
    return true
  }

  /** Forgets the files that are not in the project any more. */
  keep(paths: { has(path: string): boolean }): void {
    for (const path of this.files.keys())
      if (!paths.has(path)) {
        this.files.delete(path)
        this.dirty = true
      }
  }

  /**
   * The trial of the file system the project lies on, in two steps a while apart: `begin` (write
   * the trial's file and give it a fixed date), then `finish` (write other bytes of the same
   * length into it, in place, and give it the same date again). A file system that keeps a second
   * date, of the change itself, shows a new stamp after that; one that does not shows the old
   * stamp, and no stamp of it says that a file was not written.
   *
   * `file` is the trial's file as it is now (null: there is none). The answer says which step to
   * do now, if any. What the trial found holds while the file is the same file: a project that was
   * copied to another disk has a new one, and is tried again.
   */
  trialStep(file: TrialFile | null, now: number): 'begin' | 'finish' | null {
    if (!this.trusted) return null
    const trial = this.trial
    if (trial === null || file === null || file.ino !== trial.ino) {
      if (trial !== null) this.dirty = true
      this.trial = null
      return 'begin'
    }
    if (trial.tells !== null) return null
    // Something else touched the file (a service that syncs the folder marks what it has sent):
    // the wait starts again from this stamp.
    if (file.stamp !== trial.stamp || now < trial.since) {
      trial.stamp = file.stamp
      trial.since = now
      this.dirty = true
      return null
    }
    return now - trial.since >= SETTLE_MS ? 'finish' : null
  }

  /** The first step was done: the trial's file, as it is after it. */
  trialBegun(file: TrialFile, now: number): void {
    this.trial = { ...file, since: now, tells: null }
    this.dirty = true
  }

  /** The second step was done: the trial's file, as it is after it. */
  trialFinished(file: TrialFile): void {
    if (this.trial === null) return
    this.trial = { ...file, since: this.trial.since, tells: file.stamp !== this.trial.stamp }
    this.dirty = true
  }

  /** Whether every file is to be read now, whatever is known of it. */
  fullDue(now: number): boolean {
    if (!this.trusted || this.checked === null) return true
    return now < this.checked || now - this.checked >= FULL_CHECK_MS
  }

  /** Every file was read at `now`. */
  fullDone(now: number): void {
    if (!this.trusted || this.checked === now) return
    this.checked = now
    this.dirty = true
  }

  /** Whether there is something to save that was not saved yet. */
  get changed(): boolean {
    return this.dirty
  }

  saved(): void {
    this.dirty = false
  }

  /** As a list, not a table by path: a file of the project may be called `__proto__`. */
  serialize(): string {
    const trial = this.trial
    return JSON.stringify({
      version: 1,
      trusted: this.trusted,
      trial: trial && [trial.ino, trial.stamp, trial.since, trial.tells],
      checked: this.checked,
      files: [...this.files].map(([path, seen]) =>
        seen.sure ? [path, seen.stamp, seen.oid] : [path, seen.stamp, seen.oid, seen.since],
      ),
    })
  }

  /**
   * Reads what `serialize` wrote. Anything else (no file, a damaged one, one of a later kind) is
   * nothing known: every file is read, which costs time once and loses nothing.
   */
  static parse(text: string | null): SeenFiles {
    const out = new SeenFiles()
    if (text === null) return out
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      return out
    }
    if (typeof data !== 'object' || data === null) return out
    const { version, trusted, trial, checked, files } = data as Record<string, unknown>
    if (version !== 1 || typeof trusted !== 'boolean' || !Array.isArray(files)) return out
    if (!trusted) {
      out.trusted = false
      return out
    }
    if (checked !== null && !isTime(checked)) return out
    let tried: Trial | null = null
    if (trial !== null) {
      if (!Array.isArray(trial) || trial.length !== 4) return out
      const [ino, stamp, since, tells] = trial as unknown[]
      if (typeof ino !== 'string' || typeof stamp !== 'string' || !isTime(since)) return out
      if (tells !== null && typeof tells !== 'boolean') return out
      tried = { ino, stamp, since, tells }
    }
    const read = new Map<string, Seen>()
    for (const row of files as unknown[]) {
      if (!Array.isArray(row) || (row.length !== 3 && row.length !== 4)) return out
      const [path, stamp, oid, since] = row as unknown[]
      if (typeof path !== 'string' || typeof stamp !== 'string') return out
      if (typeof oid !== 'string' || !OID.test(oid)) return out
      if (row.length === 4 && !isTime(since)) return out
      read.set(path, {
        stamp,
        oid,
        since: row.length === 4 ? (since as number) : 0,
        sure: row.length === 3,
      })
    }
    for (const [path, seen] of read) out.files.set(path, seen)
    out.trial = tried
    out.checked = checked
    return out
  }
}
