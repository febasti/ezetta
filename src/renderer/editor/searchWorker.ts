/**
 * The page's worker for a search by regular expression in the open sheet (`lib/limitedSearch.ts`
 * starts it and stops it when a search takes too long): the window stays free meanwhile.
 */
import { runSearchJob } from '@core/search/job'
import type { SearchJob } from '@core/search/job'

/** What a worker's own scope has of the page's `self`. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<SearchJob>) => void) | null
  postMessage(answer: unknown): void
}

const scope = self as unknown as WorkerScope
scope.onmessage = (event) => scope.postMessage(runSearchJob(event.data))
