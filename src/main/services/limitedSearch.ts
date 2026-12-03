import { Worker } from 'node:worker_threads'
import { SLOW, SUPERSEDED } from '@core/search/job'
import type { SearchAnswers, SearchEngine, SearchJob } from '@core/search/job'
import { limitedRunner, SEARCH_LIMITS } from '@core/search/limited'
import type { Clock, Limits } from '@core/search/limited'

const clock: Clock = {
  after(ms, run) {
    const timer = setTimeout(run, ms)
    timer.unref()
    return () => clearTimeout(timer)
  },
}

/**
 * Searches in a thread of its own, each under a time limit: a regular expression that runs away
 * there is stopped with its thread, and the main process, which saves the writer's text, never
 * waits for it. `workerFile` is the built `searchWorker.js`.
 */
export function createLimitedSearch(
  workerFile: string,
  limits: Limits = SEARCH_LIMITS,
): SearchEngine & { stop(): void } {
  const runner = limitedRunner<SearchJob, SearchAnswers[keyof SearchAnswers]>(
    (onAnswer, onFail) => {
      const worker = new Worker(workerFile)
      let stopped = false
      // The thread never keeps the app from quitting.
      worker.unref()
      worker.on('message', (answer: SearchAnswers[keyof SearchAnswers]) => {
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
    clock,
    limits,
  )
  return {
    async run(job) {
      // The window asks what the sheets hold again with every letter of a query, and wants only
      // the newest answer: an older question is given up. A replacement is always done.
      const answer = await runner.run(job, job.kind === 'sheets' ? 'sheets' : undefined)
      // The worker answers the job it was given: the answer is of the job's kind.
      return answer === SLOW || answer === SUPERSEDED ? answer : (answer as never)
    },
    stop: () => runner.stop(),
  }
}
