import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { partAfter } from '@core/export/pandoc/progress'

/**
 * Pandoc, as the app ships it: its own WebAssembly build, one file for every system. It runs in a
 * thread of its own, with a tree of files made for the call (`@core/wasi/tree`): it reads the
 * folders it is given and nothing else, writes only to memory, and has no network. What it wrote
 * comes back with the answer, and the app puts it where it belongs.
 *
 * The thread loads Pandoc itself, for every call anew (0.2 s on a fast computer), and all its memory
 * is free when it ends. Kept ready in the main process it held 200 MB for as long as nothing
 * else made that process tidy up.
 */

export interface PandocJob {
  wasmFile: string
  args: readonly string[]
  /** The folder of its tree it works in. */
  cwd: string
  /** What the app gives it, by its path in the tree. */
  files: Record<string, Uint8Array>
  /** Folders and single files of the computer, by the place they have in the tree. */
  folders: Record<string, string>
}

export interface PandocAnswer {
  code: number
  stdout: string
  stderr: string
  /** The files it wrote, by their path in the tree. */
  written: Map<string, Uint8Array>
  /** The paths it looked for that were not there, or were not to be read. */
  missed: string[]
}

export type PandocOutcome =
  | ({ kind: 'done' } & PandocAnswer)
  /** It took too long, or it was stopped by the writer or with the app. */
  | { kind: 'slow' }
  | { kind: 'stopped' }
  /** It could not be started, or broke off in the middle. */
  | { kind: 'broken'; reason: string }

export interface PandocCall {
  args: readonly string[]
  cwd?: string
  files?: Record<string, Uint8Array | string>
  folders?: Record<string, string>
  timeoutMs?: number
  signal?: AbortSignal
}

export interface PandocProgram {
  /** One call after the other: a second one waits for the first. */
  run(call: PandocCall): Promise<PandocOutcome>
  stop(): void
}

const TIMEOUT_MS = 10 * 60_000

/** Pandoc gave no answer: it was stopped, took too long, or broke off. The work ends there. */
export class NoAnswer extends Error {
  constructor(readonly outcome: Exclude<PandocOutcome, { kind: 'done' }>) {
    super(outcome.kind)
  }

  /** Why the export or the import came to nothing. */
  said(): { reason: 'cancelled' | 'slow' | 'failed'; message: string } {
    const { outcome } = this
    if (outcome.kind === 'broken')
      return { reason: 'failed', message: outcome.reason.slice(0, 2000) }
    return { reason: outcome.kind === 'slow' ? 'slow' : 'cancelled', message: '' }
  }
}

/** What Pandoc answers, whatever its exit code; anything else is thrown as `NoAnswer`. */
export async function askPandoc(pandoc: PandocProgram, call: PandocCall): Promise<PandocAnswer> {
  const outcome = await pandoc.run(call)
  if (outcome.kind !== 'done') throw new NoAnswer(outcome)
  return outcome
}

/** How often the bar moves while Pandoc works. */
const TICK_MS = 200

/** Tells how much of a call is likely to be done, for as long as it takes. */
export async function whileItWorks<T>(
  likelyMs: number,
  tell: (part: number) => void,
  work: () => Promise<T>,
): Promise<T> {
  const began = performance.now()
  const ticking = setInterval(() => tell(partAfter(performance.now() - began, likelyMs)), TICK_MS)
  try {
    return await work()
  } finally {
    clearInterval(ticking)
  }
}

/** Where the module is: in the app's resources, or in a checkout where `fetch:dev-data` puts it. */
export function pandocFile(options: { resourcesPath?: string; appPath?: string }): string {
  return options.resourcesPath
    ? join(options.resourcesPath, 'pandoc', 'pandoc.wasm')
    : join(options.appPath ?? '', '.dev', 'pandoc', 'pandoc.wasm')
}

export function createPandocProgram(deps: {
  /** The built `pandocWorker.js`. */
  workerFile: string
  wasmFile: string
  log: (message: string) => void
}): PandocProgram {
  let turn: Promise<unknown> = Promise.resolve()
  const quit = new AbortController()

  async function start(call: PandocCall, signal: AbortSignal): Promise<PandocOutcome> {
    const files = Object.entries(call.files ?? {}).map(([path, content]) => [
      path,
      typeof content === 'string' ? new TextEncoder().encode(content) : content,
    ])
    const workerData: PandocJob = {
      wasmFile: deps.wasmFile,
      args: call.args,
      cwd: call.cwd ?? '/',
      files: Object.fromEntries(files) as PandocJob['files'],
      folders: call.folders ?? {},
    }
    const worker = new Worker(deps.workerFile, { workerData })
    // The thread never keeps the app from quitting.
    worker.unref()
    let timer: NodeJS.Timeout | undefined
    let stop: (() => void) | undefined
    try {
      return await new Promise<PandocOutcome>((settle) => {
        worker.once('message', (answer: PandocAnswer | { broken: string }) =>
          settle(
            'broken' in answer
              ? { kind: 'broken', reason: answer.broken }
              : { kind: 'done', ...answer },
          ),
        )
        worker.once('error', (cause) => settle({ kind: 'broken', reason: cause.message }))
        worker.once('exit', (code) =>
          settle({ kind: 'broken', reason: `the thread ended (${code})` }),
        )
        timer = setTimeout(() => settle({ kind: 'slow' }), call.timeoutMs ?? TIMEOUT_MS)
        stop = () => settle({ kind: 'stopped' })
        signal.addEventListener('abort', stop, { once: true })
      })
    } finally {
      clearTimeout(timer)
      if (stop) signal.removeEventListener('abort', stop)
      // Its memory is free again before the next call begins.
      await worker.terminate()
    }
  }

  return {
    async run(call) {
      const signal = call.signal ? AbortSignal.any([call.signal, quit.signal]) : quit.signal
      const mine = turn.then(async (): Promise<PandocOutcome> => {
        if (signal.aborted) return { kind: 'stopped' }
        try {
          return await start(call, signal)
        } catch (cause) {
          return { kind: 'broken', reason: cause instanceof Error ? cause.message : String(cause) }
        }
      })
      // Only that it is over, not its answer: that would keep a whole book in memory.
      turn = mine.then(() => undefined)
      const outcome = await mine
      if (outcome.kind === 'broken') deps.log(`Pandoc broke off: ${outcome.reason}`)
      if (outcome.kind === 'slow') deps.log('Pandoc took too long')
      return outcome
    },
    stop: () => quit.abort(),
  }
}
