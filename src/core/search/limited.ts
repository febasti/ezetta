/**
 * Work done by a worker under a time limit: one piece at a time, in the order asked. A piece that
 * is not done after its limit ends with `SLOW`, and its worker is stopped (the only way to end a
 * regular expression that runs away); the next piece gets a new one. Who runs the worker (a thread
 * of the main process, a Web Worker of the page) and who counts the time are given from outside,
 * so the rules are the same in both places and can be tested without either.
 */
import { SLOW, SUPERSEDED } from './job'

/** A worker: it is given one piece of work at a time and answers through what `Spawn` was given. */
export interface JobWorker<J> {
  post(job: J): void
  stop(): void
}

export type Spawn<J, A> = (
  onAnswer: (answer: A) => void,
  onFail: (cause: unknown) => void,
) => JobWorker<J>

export interface Clock {
  /** Runs `run` after `ms`; the function returned takes that back. */
  after(ms: number, run: () => void): () => void
}

export interface Limits {
  /** How long a piece of work may take. */
  limitMs: number
  /** How much longer the first piece of a new worker may take: the worker has to start. */
  startMs: number
  /** A worker with nothing to do for this long is stopped. */
  idleMs: number
}

export const SEARCH_LIMITS: Limits = { limitMs: 1500, startMs: 3000, idleMs: 30_000 }

export interface LimitedRunner<J, A> {
  /**
   * Does the work, after what was asked before it. With a `key`, earlier work of the same key is
   * given up for this one (it ends with `SUPERSEDED`): only the newest question of a kind is worth
   * an answer. What waits is taken out; what is being done is stopped with its worker, so a
   * question that runs away never holds up the one typed after it.
   */
  run(job: J, key?: string): Promise<A | typeof SLOW | typeof SUPERSEDED>
  /** Stops the worker and gives up what waits. */
  stop(): void
}

interface Piece<J, A> {
  job: J
  key: string | undefined
  resolve: (answer: A | typeof SLOW | typeof SUPERSEDED) => void
  reject: (cause: unknown) => void
}

export function limitedRunner<J, A>(
  spawn: Spawn<J, A>,
  clock: Clock,
  limits: Limits = SEARCH_LIMITS,
): LimitedRunner<J, A> {
  let worker: JobWorker<J> | null = null
  let running: (Piece<J, A> & { cancel: () => void }) | null = null
  let waiting: Piece<J, A>[] = []
  let idle: (() => void) | null = null

  const drop = (): void => {
    worker?.stop()
    worker = null
  }
  /** The running piece ends: its clock stops, and the next one begins. */
  const finish = (end: (piece: Piece<J, A>) => void): void => {
    const piece = running
    if (!piece) return
    running = null
    piece.cancel()
    end(piece)
    next()
  }
  const onAnswer = (answer: A): void => finish((piece) => piece.resolve(answer))
  const onFail = (cause: unknown): void => {
    drop()
    finish((piece) => piece.reject(cause))
  }

  function next(): void {
    if (running) return
    idle?.()
    idle = null
    const piece = waiting.shift()
    if (!piece) {
      if (worker) idle = clock.after(limits.idleMs, drop)
      return
    }
    let allowed = limits.limitMs
    try {
      if (!worker) {
        worker = spawn(onAnswer, onFail)
        allowed += limits.startMs
      }
      running = {
        ...piece,
        cancel: clock.after(allowed, () => {
          drop()
          finish((late) => late.resolve(SLOW))
        }),
      }
      worker.post(piece.job)
    } catch (cause) {
      running?.cancel()
      running = null
      drop()
      piece.reject(cause)
      next()
    }
  }

  return {
    run(job, key) {
      return new Promise((resolve, reject) => {
        if (key !== undefined) {
          for (const old of waiting) if (old.key === key) old.resolve(SUPERSEDED)
          waiting = waiting.filter((old) => old.key !== key)
        }
        waiting.push({ job, key, resolve, reject })
        if (key !== undefined && running?.key === key) {
          drop()
          finish((old) => old.resolve(SUPERSEDED))
        } else next()
      })
    },
    stop() {
      for (const piece of waiting) piece.resolve(SUPERSEDED)
      waiting = []
      idle?.()
      idle = null
      const piece = running
      running = null
      piece?.cancel()
      piece?.resolve(SUPERSEDED)
      drop()
    },
  }
}
