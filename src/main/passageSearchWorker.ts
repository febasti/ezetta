/**
 * The thread that searches the passages (`services/passageSearch.ts` starts it, and stops it when
 * nothing was asked for a while). A file of its own in the build.
 */
import { parentPort } from 'node:worker_threads'
import { createLookup } from './services/passageLookup'
import type { SearchPassages } from './services/passageSearch'

const lookup = createLookup()

parentPort?.on('message', (job: SearchPassages) => {
  lookup(job).then(
    (answer) => parentPort?.postMessage(answer),
    // Told as an error of the thread, which ends it: the next question begins anew.
    (cause: unknown) => {
      setImmediate(() => {
        throw cause
      })
    },
  )
})
