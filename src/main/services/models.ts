import { createHash } from 'node:crypto'
import type { Hash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, open, rename, rm, stat, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { keptBytes, loadedBytes, MODEL_IDS } from '@core/models/catalog'
import type { ModelCatalog, ModelFile, ModelId } from '@core/models/catalog'
import type { ModelStatus } from '@shared/models'

/**
 * Loads the language models the writer asked for, one after the other, into the app's own data. A
 * file has its name only once all of it is there and its checksum is right, so that whatever has
 * its name can be used; until then it is a `.part`, which is gone on with after a break. Nothing is
 * sent but the question for the file, and nothing is loaded unless the writer said so.
 */

export interface ModelsDeps {
  dir: string
  catalog: ModelCatalog
  /** Whoever fetches: the app's own network, which knows the system's proxy. */
  fetch: (url: string, init: RequestInit & { cache: 'no-store' }) => Promise<Response>
  halve: (from: string, to: string) => Promise<void>
  /** Whether the writer wanted answers too: what of that is missing can be gone on with. */
  wantsAnswers: () => boolean
  /** One of them is there, or it is gone. */
  changed: (id: ModelId) => void
  /** Something moved. */
  emit: () => void
  log: (message: string, cause?: unknown) => void
  /** After so long without a byte the connection counts as broken. */
  stallMs?: number
  now?: () => number
}

export interface ModelsService {
  status(): Record<ModelId, ModelStatus>
  has(id: ModelId): boolean
  /** Where a model is, or will be. */
  folder(id: ModelId): string
  /** The room on the disk the models go to; null when the system does not say. */
  free(): Promise<number | null>
  /** Loads these, or goes on with them. */
  load(ids: readonly ModelId[]): void
  /** Goes on with what was begun. */
  goOn(): void
  pause(): void
  /** Gives a model up, or takes it away again: whatever is there of it is deleted. */
  remove(id: ModelId): Promise<void>
  stop(): void
}

type Stop = Extract<ModelStatus['state'], 'paused' | 'offline' | 'noRoom' | 'wrong' | 'failed'>
/** Why it does not go on, where that is no fault of the app. */
class Stopped extends Error {
  constructor(
    readonly why: Stop,
    options?: ErrorOptions,
  ) {
    super(why, options)
  }
}

const STALL_MS = 60_000
/** What is said of the way it goes is said so often. */
const TELL_MS = 300
/** How long it takes is said after so long. */
const MEASURED_MS = 3000
/** So much stays free on the disk. */
const SPARE = 200_000_000

export function halveInThread(workerFile: string): ModelsDeps['halve'] {
  return (from, to) =>
    new Promise((resolve, reject) => {
      const worker = new Worker(workerFile, { workerData: { from, to } })
      worker.once('error', reject)
      worker.once('exit', (code) =>
        code === 0 ? resolve() : reject(new Error(`the thread ended with ${code}`)),
      )
    })
}

async function addTo(hash: Hash, path: string): Promise<void> {
  for await (const part of createReadStream(path)) hash.update(part as Buffer)
}
const checksum = async (path: string): Promise<string> => {
  const hash = createHash('sha256')
  await addTo(hash, path)
  return hash.digest('hex')
}
const sizeOf = async (path: string): Promise<number> =>
  (await stat(path).catch(() => null))?.size ?? 0

export async function createModels(deps: ModelsDeps): Promise<ModelsService> {
  const now = deps.now ?? Date.now
  const folder = (id: ModelId): string => join(deps.dir, id)
  const pathOf = (id: ModelId, file: ModelFile): string => join(folder(id), file.name)
  const partOf = (id: ModelId, file: ModelFile): string => `${pathOf(id, file)}.part`
  const has = (id: ModelId): boolean =>
    deps.catalog[id].every((file) => existsSync(pathOf(id, file)))

  /** Those that were asked for and are not there, and what is there of each. */
  const wanted = new Set<ModelId>()
  const done: Record<ModelId, number> = { passages: 0, questions: 0 }
  let stop: Stop | null = 'paused'
  let active: ModelId | null = null
  let checking = false
  let left: number | null = null
  let job: { abort: AbortController; ended: Promise<void> } | null = null

  const count = async (id: ModelId): Promise<void> => {
    let sum = 0
    for (const file of deps.catalog[id])
      sum += existsSync(pathOf(id, file)) ? file.bytes : await sizeOf(partOf(id, file))
    done[id] = sum
  }
  for (const id of MODEL_IDS) {
    await count(id)
    if (
      !has(id) &&
      (done[id] > 0 || (id === 'questions' && has('passages') && deps.wantsAnswers()))
    )
      wanted.add(id)
  }

  const next = (): ModelId | undefined => MODEL_IDS.find((id) => wanted.has(id) && !has(id))
  const statusOf = (id: ModelId): ModelStatus => {
    const files = deps.catalog[id]
    const state = (): ModelStatus['state'] => {
      if (has(id) && active !== id) return 'there'
      if (!wanted.has(id)) return 'missing'
      if (active === id) return checking ? 'checking' : 'loading'
      return next() === id && stop ? stop : 'next'
    }
    return {
      state: state(),
      done: done[id],
      of: loadedBytes(files),
      kept: keptBytes(files),
      left: active === id && !checking ? left : null,
    }
  }
  /** `soon`: not at once, so that what comes in a stream is not said at every step. */
  let telling: ReturnType<typeof setTimeout> | undefined
  const tell = (soon = false): void => {
    if (soon) {
      telling ??= setTimeout(() => tell(), TELL_MS)
      return
    }
    clearTimeout(telling)
    telling = undefined
    deps.emit()
  }

  const free = async (): Promise<number | null> => {
    // The folder is there only once something was loaded.
    for (let dir = deps.dir; ; dir = dirname(dir)) {
      const found = await statfs(dir).catch(() => null)
      if (found) return found.bavail * found.bsize
      if (dirname(dir) === dir) return null
    }
  }

  /** What has yet to come of a file is written behind what is there of it. */
  async function fetchPart(id: ModelId, file: ModelFile, signal: AbortSignal): Promise<void> {
    const part = partOf(id, file)
    let size = await sizeOf(part)
    if (size > file.bytes) {
      await rm(part)
      size = 0
    }
    let hash = createHash('sha256')
    if (size > 0) await addTo(hash, part)
    const before = done[id] - size
    if (size < file.bytes) {
      const quiet = new AbortController()
      let timer = setTimeout(() => quiet.abort(), deps.stallMs ?? STALL_MS)
      const both = AbortSignal.any([signal, quiet.signal])
      const response = await deps
        .fetch(file.url, {
          ...(size > 0 ? { headers: { range: `bytes=${size}-` } } : {}),
          signal: both,
          credentials: 'omit',
          cache: 'no-store',
        })
        .catch((cause: unknown) => {
          clearTimeout(timer)
          throw new Stopped(signal.aborted ? 'paused' : 'offline', { cause })
        })
      if (!response.body || (response.status !== 200 && response.status !== 206)) {
        clearTimeout(timer)
        deps.log(`a model could not be loaded: the server answered with ${response.status}`)
        throw new Stopped('offline')
      }
      if (response.status === 200 && size > 0) {
        // It sends the whole file: what was there is of no use.
        hash = createHash('sha256')
        size = 0
      }
      const target = await open(part, size > 0 ? 'a' : 'w')
      const began = { at: now(), size }
      const reader = response.body.getReader()
      try {
        for (;;) {
          const { value, done: ended } = await reader.read().catch((cause: unknown) => {
            throw new Stopped(signal.aborted ? 'paused' : 'offline', { cause })
          })
          clearTimeout(timer)
          if (ended) break
          if (signal.aborted) throw new Stopped('paused')
          timer = setTimeout(() => quiet.abort(), deps.stallMs ?? STALL_MS)
          if (size + value.length > file.bytes) {
            size = 0
            done[id] = before
            throw new Stopped('wrong')
          }
          await target.appendFile(value)
          hash.update(value)
          size += value.length
          done[id] = before + size
          const took = now() - began.at
          if (took > MEASURED_MS)
            left =
              ((loadedBytes(deps.catalog[id]) - done[id]) * took) / Math.max(1, size - began.size)
          tell(true)
        }
        await target.sync()
      } finally {
        clearTimeout(timer)
        void reader.cancel().catch(() => {})
        await target.close()
        if (size === 0) await rm(part, { force: true })
      }
      if (size < file.bytes) throw new Stopped('offline')
    }
    checking = true
    tell()
    if (hash.digest('hex') === file.sha256) return
    await rm(part, { force: true })
    done[id] = before
    deps.log(`a model that was loaded has another checksum than ${file.name} should have`)
    throw new Stopped('wrong')
  }

  async function loadFile(id: ModelId, file: ModelFile, signal: AbortSignal): Promise<void> {
    if (existsSync(pathOf(id, file))) return
    const part = partOf(id, file)
    await fetchPart(id, file, signal)
    if (!file.halved) return rename(part, pathOf(id, file))
    const made = `${pathOf(id, file)}.made`
    try {
      await deps.halve(part, made)
      if ((await checksum(made)) !== file.halved.sha256) throw new Error('it was made wrongly')
      signal.throwIfAborted()
      await rename(made, pathOf(id, file))
    } finally {
      await rm(made, { force: true })
    }
    await rm(part, { force: true })
  }

  async function run(signal: AbortSignal): Promise<void> {
    for (let id = next(); id; id = next()) {
      active = id
      left = null
      checking = false
      tell()
      const files = deps.catalog[id]
      const room = await free()
      const makes = Math.max(0, ...files.map(({ halved }) => halved?.bytes ?? 0))
      if (room !== null && room < loadedBytes(files) - done[id] + makes + SPARE)
        throw new Stopped('noRoom')
      await mkdir(folder(id), { recursive: true })
      for (const file of files) {
        checking = false
        await loadFile(id, file, signal)
      }
      await count(id)
      wanted.delete(id)
      active = null
      deps.changed(id)
      tell()
    }
  }

  function goOn(): void {
    if (job || !next()) return
    const abort = new AbortController()
    stop = null
    const ended = run(abort.signal)
      .catch((cause: unknown) => {
        const full = (cause as { code?: unknown }).code === 'ENOSPC'
        stop = abort.signal.aborted
          ? 'paused'
          : full
            ? 'noRoom'
            : cause instanceof Stopped
              ? cause.why
              : 'failed'
        if (stop === 'failed' || stop === 'offline')
          deps.log('a model could not be loaded', cause instanceof Stopped ? cause.cause : cause)
      })
      .finally(() => {
        job = null
        active = null
        checking = false
        left = null
        // Something was asked for just as the last one was done.
        if (stop === null) goOn()
        tell()
      })
    job = { abort, ended }
  }
  const halt = async (): Promise<void> => {
    job?.abort.abort()
    await job?.ended
  }

  return {
    status: () => ({ passages: statusOf('passages'), questions: statusOf('questions') }),
    has,
    folder,
    free,
    load(ids) {
      for (const id of ids) if (!has(id)) wanted.add(id)
      goOn()
      tell()
    },
    goOn,
    pause: () => job?.abort.abort(),
    async remove(id) {
      const mine = active === id || next() === id
      const ran = job !== null
      if (mine) await halt()
      wanted.delete(id)
      for (const file of deps.catalog[id])
        for (const path of [pathOf(id, file), partOf(id, file), `${pathOf(id, file)}.made`])
          await rm(path, { force: true })
      await count(id)
      deps.changed(id)
      // What was waiting behind it is loaded now.
      if (mine && ran) goOn()
      tell()
    },
    stop: () => job?.abort.abort(),
  }
}
