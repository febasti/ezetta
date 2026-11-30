/**
 * Waiting for the page to write unsaved text before its window closes or the app quits.
 *
 * The page is asked to write, and says at once that it has begun (`started`), with the question to
 * ask should the writing not end; when it is through it says so (`done`), with the question about
 * what could not be written, if anything. A page that says nothing at all cannot save anything
 * either (it hangs, or is gone): the wait for it is short. A page that has begun is at work, and
 * the writing is as slow as the disk (a drive that was asleep, a share far away): the wait for it is
 * long, and at its end the writer is asked instead of losing the text without a word.
 */

/** The question put to the writer before a window closes with text that is not on disk. */
export interface UnsavedQuestion {
  message: string
  detail: string
  cancel: string
  discard: string
}

/** How long the page has to say that it has begun to write. */
export const FLUSH_START_MS = 3000
/** How long the writing may take once it has begun, before the writer is asked. */
export const FLUSH_LIMIT_MS = 30_000

export interface FlushWait {
  /** The question to ask before closing, or null when the window may close without one. */
  answer: Promise<UnsavedQuestion | null>
  /** The page has begun to write; `pending` is what to ask if it does not finish in time. */
  started(pending: UnsavedQuestion | null): void
  /** The page is through; `unsaved` is what to ask about text that could not be written. */
  done(unsaved: UnsavedQuestion | null): void
}

/** Tells the page to write (`send`) and waits for it as described above. */
export function awaitFlush(
  send: () => void,
  options: { startMs?: number; limitMs?: number } = {},
): FlushWait {
  let settle: (question: UnsavedQuestion | null) => void = () => undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let settled = false
  const answer = new Promise<UnsavedQuestion | null>((resolve) => {
    settle = (question) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(question)
    }
  })
  // Nothing from the page: it does not answer, and the window closes as it would without it.
  timer = setTimeout(() => settle(null), options.startMs ?? FLUSH_START_MS)
  send()
  return {
    answer,
    started(pending) {
      if (settled) return
      clearTimeout(timer)
      timer = setTimeout(() => settle(pending), options.limitMs ?? FLUSH_LIMIT_MS)
    },
    done: (unsaved) => settle(unsaved),
  }
}
