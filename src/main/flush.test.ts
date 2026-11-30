import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { awaitFlush, FLUSH_LIMIT_MS, FLUSH_START_MS } from './flush'
import type { UnsavedQuestion } from './flush'

const question = (message: string): UnsavedQuestion => ({
  message,
  detail: '',
  cancel: 'Zurück',
  discard: 'Schließen',
})

/** What the wait has answered so far: `undefined` while it is still waiting. */
function watch(answer: Promise<UnsavedQuestion | null>): () => UnsavedQuestion | null | undefined {
  let seen: UnsavedQuestion | null | undefined
  void answer.then((value) => (seen = value))
  return () => seen
}

describe('awaitFlush', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('asks the page to write, and lets the window close when the page is through', async () => {
    const send = vi.fn()
    const wait = awaitFlush(send)
    expect(send).toHaveBeenCalledTimes(1)
    wait.started(null)
    wait.done(null)
    await expect(wait.answer).resolves.toBeNull()
  })

  it('passes on the question about text that could not be written', async () => {
    const wait = awaitFlush(() => undefined)
    wait.started(question('noch nicht'))
    wait.done(question('nicht geschrieben'))
    await expect(wait.answer).resolves.toMatchObject({ message: 'nicht geschrieben' })
  })

  it('does not wait long for a page that says nothing', async () => {
    const wait = awaitFlush(() => undefined)
    const seen = watch(wait.answer)
    await vi.advanceTimersByTimeAsync(FLUSH_START_MS - 1)
    expect(seen()).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(seen()).toBeNull()
  })

  it('waits for a page that has begun as long as a slow disk takes, then has the writer asked', async () => {
    const wait = awaitFlush(() => undefined)
    const seen = watch(wait.answer)
    wait.started(question('noch nicht gespeichert'))
    // Well past the short wait: the page is at work, the window stays.
    await vi.advanceTimersByTimeAsync(FLUSH_START_MS * 3)
    expect(seen()).toBeUndefined()
    await vi.advanceTimersByTimeAsync(FLUSH_LIMIT_MS)
    expect(seen()).toMatchObject({ message: 'noch nicht gespeichert' })
  })

  it('closes after the long wait when the page had nothing unsaved', async () => {
    const wait = awaitFlush(() => undefined)
    const seen = watch(wait.answer)
    wait.started(null)
    await vi.advanceTimersByTimeAsync(FLUSH_LIMIT_MS)
    expect(seen()).toBeNull()
  })

  it('takes the first answer and no later one', async () => {
    const wait = awaitFlush(() => undefined, { startMs: 10, limitMs: 20 })
    wait.done(null)
    wait.started(question('zu spät'))
    wait.done(question('zu spät'))
    await vi.advanceTimersByTimeAsync(100)
    await expect(wait.answer).resolves.toBeNull()
  })
})
