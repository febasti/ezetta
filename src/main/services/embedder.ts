import { DIMENSIONS } from '@core/passages/store'
import type { Embedder } from '@core/ports'

/**
 * Runs the model in a page of its own (`renderer/engine`), which has no way to the app but two
 * questions it asks at its own address: it fetches texts, and brings back their vectors. The page
 * is opened with the first text and closed when there has been nothing to do for a while, which
 * gives its memory back (almost 2 GB).
 */

/** A page that runs the model. */
export interface EnginePage {
  close(): void
}

/** What the page asks: `work` is answered when there is some. */
export interface EngineDesk {
  /** The texts that are next; null when the page is no longer wanted. */
  work(): Promise<{ id: number; texts: readonly string[] } | null>
  done(id: number, vectors: Float32Array): void
  /** The model cannot be run in this way. */
  failed(reason: string): void
}

export interface EmbedderDeps {
  /** Opens the page. `graphics`: on the graphics card, else on the processor. */
  open: (desk: EngineDesk, options: { graphics: boolean }) => EnginePage
  log: (message: string, cause?: unknown) => void
  /** A piece of work gets this long; the first also loads the model. */
  limitMs?: number
  idleMs?: number
}

/** So many texts are handed over at a time. */
export const AT_ONCE = 32
/** An old computer without a graphics card needs a minute for this many. */
const LIMIT_MS = 10 * 60_000
const IDLE_MS = 15_000

interface Piece {
  id: number
  texts: readonly string[]
  ahead: boolean
  resolve: (vectors: Float32Array) => void
  reject: (cause: unknown) => void
}

export function createEmbedder({
  open,
  log,
  limitMs = LIMIT_MS,
  idleMs = IDLE_MS,
}: EmbedderDeps): Embedder {
  let page: EnginePage | null = null
  /** It is being opened, and may ask for work before that is done. */
  let opening = false
  /** Another page than the one that asks: whatever an old one still says is not heard. */
  let turn = 0
  let graphics = true
  let ids = 0
  let waiting: Piece[] = []
  let running: Piece | null = null
  let asking: ((piece: { id: number; texts: readonly string[] } | null) => void) | null = null
  let limit: ReturnType<typeof setTimeout> | undefined
  let idle: ReturnType<typeof setTimeout> | undefined

  function close(): void {
    turn += 1
    clearTimeout(limit)
    clearTimeout(idle)
    asking?.(null)
    asking = null
    page?.close()
    page = null
  }

  function fail(reason: string): void {
    close()
    const piece = running
    running = null
    if (graphics) {
      // Not every graphics card can run it. The processor always can, only slower.
      graphics = false
      log(`the model does not run on the graphics card: ${reason}`)
      if (piece) waiting.unshift(piece)
      next()
      return
    }
    log(`the model does not run: ${reason}`)
    const cause = new Error(reason)
    piece?.reject(cause)
    for (const one of waiting) one.reject(cause)
    waiting = []
  }

  const watch = (): void => {
    clearTimeout(limit)
    limit = setTimeout(() => fail('it took too long'), limitMs)
    limit.unref()
  }

  function start(): void {
    const mine = turn
    const heard = (): boolean => turn === mine
    const desk: EngineDesk = {
      work: () =>
        new Promise((resolve) => {
          if (!heard()) return resolve(null)
          asking?.(null)
          asking = resolve
          next()
        }),
      done(id, vectors) {
        if (!heard() || running?.id !== id) return
        const piece = running
        if (vectors.length !== piece.texts.length * DIMENSIONS || !vectors.every(Number.isFinite))
          return fail('it answered with something else than vectors')
        clearTimeout(limit)
        running = null
        piece.resolve(vectors)
        next()
      },
      failed: (reason) => {
        if (heard()) fail(reason)
      },
    }
    watch()
    opening = true
    try {
      const opened = open(desk, { graphics })
      if (heard()) page = opened
      else opened.close()
    } catch (cause) {
      opening = false
      return fail(String(cause))
    }
    opening = false
    next()
  }

  function next(): void {
    clearTimeout(idle)
    if (running || opening) return
    if (waiting.length === 0) {
      if (page) {
        idle = setTimeout(close, idleMs)
        idle.unref()
      }
      return
    }
    if (!page) return start()
    if (!asking) return
    running = waiting.shift()!
    const answer = asking
    asking = null
    watch()
    answer({ id: running.id, texts: running.texts })
  }

  return {
    async embed(texts, { ahead = false } = {}) {
      // Those of about one length go together: the model fills all of a piece up to its longest.
      const order = texts.map((_, i) => i).sort((a, b) => texts[a]!.length - texts[b]!.length)
      const pieces: Promise<Float32Array>[] = []
      for (let from = 0; from < texts.length; from += AT_ONCE)
        pieces.push(
          new Promise((resolve, reject) => {
            ids += 1
            const piece = {
              id: ids,
              texts: order.slice(from, from + AT_ONCE).map((i) => texts[i]!),
              ahead,
              resolve,
              reject,
            }
            const behind = ahead ? waiting.findIndex((one) => !one.ahead) : -1
            waiting.splice(behind < 0 ? waiting.length : behind, 0, piece)
          }),
        )
      next()
      const vectors = new Float32Array(texts.length * DIMENSIONS)
      for (const [i, part] of (await Promise.all(pieces)).entries())
        for (const [row, at] of order.slice(i * AT_ONCE, (i + 1) * AT_ONCE).entries())
          vectors.set(part.subarray(row * DIMENSIONS, (row + 1) * DIMENSIONS), at * DIMENSIONS)
      return vectors
    },
    stop() {
      close()
      const stopped = new Error('stopped')
      running?.reject(stopped)
      running = null
      for (const piece of waiting) piece.reject(stopped)
      waiting = []
    },
  }
}
