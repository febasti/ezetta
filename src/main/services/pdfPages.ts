import { Worker } from 'node:worker_threads'
import type { PdfPages } from '@core/ports'
import { SLOW, SUPERSEDED } from '@core/search/job'
import { limitedRunner } from '@core/search/limited'

export interface PdfJob {
  path: string
  /** Counted from 0. */
  pages: readonly number[]
}
export type PdfJobAnswer = { total: number; lines: [page: number, lines: string[]][] } | null

/** A file gets this long (a scanned book on a slow disk), and the thread is gone soon after the last. */
const LIMITS = { limitMs: 30_000, startMs: 10_000, idleMs: 5_000 }

/**
 * Reads the lines of single pages of a PDF in a thread of its own, one file at a time and under a
 * time limit. `workerFile` is the built `pdfPagesWorker.js`.
 */
export function createPdfPages(workerFile: string, limits = LIMITS): PdfPages & { stop(): void } {
  const runner = limitedRunner<PdfJob, PdfJobAnswer>(
    (onAnswer, onFail) => {
      const worker = new Worker(workerFile, { resourceLimits: { maxOldGenerationSizeMb: 512 } })
      let stopped = false
      // The thread never keeps the app from quitting.
      worker.unref()
      worker.on('message', (answer: PdfJobAnswer) => {
        if (!stopped) onAnswer(answer)
      })
      worker.on('error', (cause) => {
        if (!stopped) onFail(cause)
      })
      return {
        post: (job) => worker.postMessage(job),
        stop: () => {
          stopped = true
          void worker.terminate()
        },
      }
    },
    {
      after(ms, run) {
        const timer = setTimeout(run, ms)
        timer.unref()
        return () => clearTimeout(timer)
      },
    },
    limits,
  )
  return {
    async lines(path, pages) {
      const answer = await runner.run({ path, pages }).catch(() => null)
      return answer === SLOW || answer === SUPERSEDED || answer === null
        ? null
        : { total: answer.total, lines: new Map(answer.lines) }
    },
    stop: () => runner.stop(),
  }
}
