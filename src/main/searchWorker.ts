/**
 * The thread that searches by regular expression for the main process (`services/limitedSearch.ts`
 * starts it and stops it when a search takes too long). A file of its own in the build.
 */
import { parentPort } from 'node:worker_threads'
import { runSearchJob } from '@core/search/job'
import type { SearchJob } from '@core/search/job'

parentPort?.on('message', (job: SearchJob) => {
  parentPort?.postMessage(runSearchJob(job))
})
