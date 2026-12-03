import type { AnswerOf, SearchAnswers, SearchJob, SLOW, SUPERSEDED } from '@core/search/job'
import { limitedRunner } from '@core/search/limited'
import type { Clock } from '@core/search/limited'

const clock: Clock = {
  after(ms, run) {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
}

/**
 * Searches of the open sheet by regular expression, in a worker and each under a time limit: an
 * expression that runs away is stopped with its worker, and the window never waits for it.
 */
const runner = limitedRunner<SearchJob, SearchAnswers[keyof SearchAnswers]>((onAnswer, onFail) => {
  const worker = new Worker(new URL('../editor/searchWorker.ts', import.meta.url), {
    type: 'module',
  })
  let stopped = false
  worker.onmessage = (event: MessageEvent<SearchAnswers[keyof SearchAnswers]>) => {
    if (!stopped) onAnswer(event.data)
  }
  worker.onerror = (event) => {
    if (!stopped) onFail(new Error(event.message))
  }
  return {
    post: (job) => worker.postMessage(job),
    stop: () => {
      stopped = true
      worker.terminate()
    },
  }
}, clock)

/** Does the search; with a `key`, a search of the same key that still waits is given up for it. */
export function limitedSearch<J extends SearchJob>(
  job: J,
  key?: string,
): Promise<AnswerOf<J> | typeof SLOW | typeof SUPERSEDED> {
  // The worker answers the job it was given: the answer is of the job's kind.
  return runner.run(job, key) as Promise<AnswerOf<J> | typeof SLOW | typeof SUPERSEDED>
}
