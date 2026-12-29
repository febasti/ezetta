import { Worker } from 'node:worker_threads'
import type { PdfPages, PdfPlace } from '@core/ports'
import { SLOW, SUPERSEDED } from '@core/search/job'
import { limitedRunner } from '@core/search/limited'
import type { PrintedNumber, WidePage } from '@core/zotero/numbers'
import type { PictureArea } from '@core/zotero/picture'

export interface PdfJob {
  path: string
  /** Counted from 0. */
  pages: readonly number[]
  places: readonly PdfPlace[]
}
export type PdfJobAnswer = {
  total: number
  numbers: [page: number, numbers: PrintedNumber[]][]
  wide: [page: number, open: WidePage][]
  areas: [key: string, area: PictureArea][]
} | null

/** A file gets this long (a scanned book on a slow disk), and the thread is gone soon after the last. */
const LIMITS = { limitMs: 30_000, startMs: 10_000, idleMs: 5_000 }

/**
 * Reads single pages of a PDF, and what is at single places on them, in a thread of its own, one file at a time and under a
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
    async read(path, { pages, places }) {
      const answer = await runner.run({ path, pages, places }).catch(() => null)
      return answer === SLOW || answer === SUPERSEDED || answer === null
        ? null
        : {
            survey: {
              total: answer.total,
              numbers: new Map(answer.numbers),
              wide: new Map(answer.wide),
            },
            areas: new Map(answer.areas),
          }
    },
    stop: () => runner.stop(),
  }
}
