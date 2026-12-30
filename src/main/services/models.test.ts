import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelCatalog } from '@core/models/catalog'
import { createModels } from './models'
import type { ModelsDeps, ModelsService } from './models'

const sha = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')
const SMALL = Buffer.from('{"words":1}')
const RAW = Buffer.alloc(300_000, 'raw ')
const MADE = Buffer.alloc(1000, 'made')
const LARGE = Buffer.alloc(400_000, 'large ')

let dir: string
let server: Server
let base: string
let asked: { url: string; range: string | undefined }[]
/** What the server does in place of sending the file. */
let instead: ((request: IncomingMessage, response: ServerResponse, data: Buffer) => boolean) | null
let running: ModelsService[]

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'models-'))
  asked = []
  instead = null
  running = []
  server = createServer((request, response) => {
    const range = request.headers.range
    asked.push({ url: request.url!, range })
    const data = { '/small': SMALL, '/raw': RAW, '/large': LARGE }[request.url!]!
    if (instead?.(request, response, data)) return
    const from = Number(/^bytes=(\d+)-$/.exec(range ?? '')?.[1] ?? 0)
    response.writeHead(range ? 206 : 200).end(data.subarray(from))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  for (const one of running) one.stop()
  server.closeAllConnections()
  server.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

const catalog = (): ModelCatalog => ({
  passages: [
    { name: 'tokenizer.json', url: `${base}/small`, bytes: SMALL.length, sha256: sha(SMALL) },
    {
      name: 'model.onnx',
      url: `${base}/raw`,
      bytes: RAW.length,
      sha256: sha(RAW),
      halved: { bytes: MADE.length, sha256: sha(MADE) },
    },
  ],
  questions: [
    { name: 'model.gguf', url: `${base}/large`, bytes: LARGE.length, sha256: sha(LARGE) },
  ],
})

async function service(more: Partial<ModelsDeps> = {}) {
  const changed: string[] = []
  const models = await createModels({
    dir,
    catalog: catalog(),
    fetch: (url, init) => fetch(url, init),
    halve: async (from, to) => {
      expect(await readFile(from)).toEqual(RAW)
      await writeFile(to, MADE)
    },
    wantsAnswers: () => false,
    changed: (id) => changed.push(id),
    emit: () => {},
    log: () => {},
    ...more,
  })
  running.push(models)
  const state = (id: 'passages' | 'questions') => models.status()[id].state
  const until = (id: 'passages' | 'questions', wanted: string) =>
    vi.waitFor(() => expect(state(id)).toBe(wanted), { timeout: 15_000 })
  return { models, changed, state, until }
}
/** Sends a part of the file and then nothing more. */
const hold =
  (path: string, bytes: number): NonNullable<typeof instead> =>
  (request, response, data) => {
    if (request.url !== path) return false
    response.writeHead(200).write(data.subarray(0, bytes))
    return true
  }

describe('the models the writer can load', () => {
  it('ask for nothing until the writer says so', async () => {
    const { models, state } = await service()
    expect(state('passages')).toBe('missing')
    expect(models.status().passages).toMatchObject({ done: 0, of: SMALL.length + RAW.length })
    models.goOn()
    await new Promise((done) => setTimeout(done, 50))
    expect(asked).toEqual([])
    expect(await readdir(dir)).toEqual([])
  })

  it('come one after the other, and only what is used stays', async () => {
    const { models, changed, until, state } = await service()
    models.load(['passages', 'questions'])
    expect(state('questions')).toBe('next')
    await until('questions', 'there')
    expect(asked.map(({ url }) => url)).toEqual(['/small', '/raw', '/large'])
    expect(changed).toEqual(['passages', 'questions'])
    expect((await readdir(join(dir, 'passages'))).sort()).toEqual(['model.onnx', 'tokenizer.json'])
    expect(await readFile(join(dir, 'passages', 'model.onnx'))).toEqual(MADE)
    expect(await readFile(join(dir, 'questions', 'model.gguf'))).toEqual(LARGE)
    expect(models.has('passages') && models.has('questions')).toBe(true)
  })

  it('go on where they were stopped, also after a new start', async () => {
    instead = hold('/large', 100_000)
    const first = await service()
    first.models.load(['passages', 'questions'])
    // The one before it is made ready first, which takes seconds on a slow machine.
    await vi.waitFor(() => expect(first.models.status().questions.done).toBe(100_000), 15_000)
    expect(first.state('questions')).toBe('loading')
    first.models.pause()
    await first.until('questions', 'paused')
    instead = null
    const next = await service()
    expect(next.models.status().questions).toMatchObject({ state: 'paused', done: 100_000 })
    next.models.goOn()
    await next.until('questions', 'there')
    expect(asked.at(-1)).toEqual({ url: '/large', range: 'bytes=100000-' })
    expect(await readFile(join(dir, 'questions', 'model.gguf'))).toEqual(LARGE)
  })

  it('begin anew when the server does not know how to go on', async () => {
    await mkdir(join(dir, 'questions'), { recursive: true })
    await writeFile(join(dir, 'questions', 'model.gguf.part'), LARGE.subarray(0, 5000))
    instead = (_request, response, data) => {
      response.writeHead(200).end(data)
      return true
    }
    const { models, until } = await service()
    models.load(['questions'])
    await until('questions', 'there')
    expect(await readFile(join(dir, 'questions', 'model.gguf'))).toEqual(LARGE)
  })

  it('are known to be wanted when the app was closed between the two', async () => {
    const first = await service()
    first.models.load(['passages'])
    await first.until('passages', 'there')
    const next = await service({ wantsAnswers: () => true })
    expect(next.state('questions')).toBe('paused')
  })

  it('are never used when they are something else than was asked for', async () => {
    instead = (request, response, data) => {
      if (request.url !== '/large') return false
      response.writeHead(200).end(Buffer.alloc(data.length, 'x'))
      return true
    }
    const { models, until } = await service()
    models.load(['questions'])
    await until('questions', 'wrong')
    expect(await readdir(join(dir, 'questions'))).toEqual([])
    // More than was announced is not taken either.
    instead = (_request, response) => {
      response.writeHead(200).end(Buffer.alloc(LARGE.length + 1, 'x'))
      return true
    }
    models.goOn()
    await vi.waitFor(() => expect(asked).toHaveLength(2), 15_000)
    await until('questions', 'wrong')
    expect(await readdir(join(dir, 'questions'))).toEqual([])
    instead = null
    models.goOn()
    await until('questions', 'there')
  })

  it('are not used either when they were made ready wrongly', async () => {
    const { models, until } = await service({ halve: (from, to) => copyFile(from, to) })
    models.load(['passages'])
    await until('passages', 'failed')
    expect(await readdir(join(dir, 'passages'))).toEqual(['model.onnx.part', 'tokenizer.json'])
  })

  it('say when the connection breaks off, is silent, or is not there', async () => {
    instead = (_request, response, data) => {
      response.writeHead(200, { 'content-length': data.length }).write(data.subarray(0, 1000))
      setTimeout(() => response.destroy(), 50)
      return true
    }
    const { models, until } = await service({ stallMs: 200 })
    models.load(['questions'])
    await until('questions', 'offline')
    expect(models.status().questions.done).toBe(1000)
    instead = (_request, response) => {
      response.writeHead(206).flushHeaders()
      return true
    }
    models.goOn()
    await until('questions', 'loading')
    await until('questions', 'offline')
    instead = (_request, response) => {
      response.writeHead(503).end('busy')
      return true
    }
    models.goOn()
    await vi.waitFor(() => expect(asked).toHaveLength(3), 15_000)
    await until('questions', 'offline')
    expect(models.status().questions.done).toBe(1000)
  })

  it('are given up, and what came of them goes', async () => {
    instead = hold('/raw', 5000)
    const { models, state, until } = await service()
    models.load(['passages', 'questions'])
    await vi.waitFor(() => expect(models.status().passages.done).toBe(SMALL.length + 5000), 15_000)
    await models.remove('passages')
    expect(state('passages')).toBe('missing')
    expect(await readdir(join(dir, 'passages'))).toEqual([])
    // The one behind it goes on.
    await until('questions', 'there')
    await models.remove('questions')
    expect(models.has('questions')).toBe(false)
    expect(models.status().questions).toMatchObject({ state: 'missing', done: 0 })
  })

  it('are not begun when the disk has no room for them', async () => {
    const huge = catalog()
    const { models, until } = await service({
      catalog: { ...huge, questions: [{ ...huge.questions[0]!, bytes: 1e18 }] },
    })
    expect(await models.free()).toBeGreaterThan(0)
    models.load(['questions'])
    await until('questions', 'noRoom')
    expect(asked).toEqual([])
  })
})
