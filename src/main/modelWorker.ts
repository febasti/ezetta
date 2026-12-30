/**
 * The thread that makes the model for the passages ready (`services/models.ts` starts it): half a
 * second of work and 600 MB of memory, which the process that holds the writer's text is spared.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { workerData } from 'node:worker_threads'
import { halveModel } from '@core/models/halve'

const { from, to } = workerData as { from: string; to: string }
readFile(from)
  .then((file) => writeFile(to, halveModel(file)))
  .catch((cause: unknown) => {
    // Thrown out of the promise, so that it ends the thread and whoever waits for it hears of it.
    setImmediate(() => {
      throw cause
    })
  })
