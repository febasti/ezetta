/**
 * The thread that searches the passages (`services/passageSearch.ts` starts it, and stops it when
 * nothing was asked for a while). A file of its own in the build.
 */
import { parentPort } from 'node:worker_threads'
import { createLookup } from './services/passageLookup'
import type { ThreadJob } from './services/passageSearch'

const lookup = createLookup()

parentPort?.on('message', (message: ThreadJob) => {
  const answer = message.kind === 'run' ? lookup.run(message.job) : lookup.ask(message.job)
  answer.then(
    (done) => parentPort?.postMessage(done),
    // Told as an error of the thread, which ends it: the next question begins anew.
    (cause: unknown) => {
      setImmediate(() => {
        throw cause
      })
    },
  )
})
