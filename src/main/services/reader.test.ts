import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { dirname } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReader } from './reader'
import type { ReaderDeps } from './reader'

/** Socket files are a matter of macOS and Linux here. */
const describeUnix = process.platform === 'win32' ? describe.skip : describe

const PROMPT = { system: 's', user: 'u', schema: { type: 'object' }, maxTokens: 9 }
const never = (): AbortSignal => new AbortController().signal

describeUnix('the program with the model that reads', () => {
  let servers: Server[] = []
  afterEach(() => {
    for (const server of servers) server.close()
    servers = []
  })

  /** A stand-in that listens where the real one would. */
  function standIn(answer: (body: string) => string | null, options: { ready?: boolean } = {}) {
    const starts: string[] = []
    let ended = 0
    const kills: (() => void)[] = []
    const launch: ReaderDeps['launch'] = (_installation, socket) => {
      starts.push(socket)
      // The real one takes the address for a computer's name without this ending.
      expect(socket).toMatch(/\.sock$/)
      let exit = (): void => {}
      const exited = new Promise<void>((resolve) => (exit = resolve))
      const server = createServer((request, response) => {
        if (request.url === '/health')
          return void response.writeHead(options.ready === false ? 503 : 200).end('{}')
        let body = ''
        request.on('data', (part) => (body += String(part)))
        request.on('end', () => {
          const content = answer(body)
          if (content !== null)
            response.end(JSON.stringify({ choices: [{ message: { content } }] }))
        })
      }).listen(socket)
      servers.push(server)
      const kill = (): void => {
        ended += 1
        server.closeAllConnections()
        server.close()
        exit()
      }
      kills.push(kill)
      return { exited, kill }
    }
    const reader = createReader({
      find: () => ({ program: 'p', model: 'm' }),
      launch,
      log: () => {},
      startMs: 400,
    })
    return { reader, starts, kills, ended: () => ended }
  }

  it('starts with the first question, and once', async () => {
    const asked: string[] = []
    const { reader, starts } = standIn((body) => {
      asked.push(body)
      return '{"a":1}'
    })
    expect(starts).toHaveLength(0)
    const both = await Promise.all([reader.ask(PROMPT, never()), reader.ask(PROMPT, never())])
    expect(both).toEqual([{ a: 1 }, { a: 1 }])
    expect(starts).toHaveLength(1)
    expect(JSON.parse(asked[0]!)).toMatchObject({ temperature: 0, max_tokens: 9 })
    reader.stop()
    expect(existsSync(dirname(starts[0]!))).toBe(false)
  })

  it('is started anew after it ended', async () => {
    const { reader, starts, kills } = standIn(() => '{}')
    await reader.ask(PROMPT, never())
    kills[0]!()
    await vi.waitFor(() => expect(existsSync(dirname(starts[0]!))).toBe(false))
    await reader.ask(PROMPT, never())
    expect(starts).toHaveLength(2)
    reader.stop()
  })

  it('stops waiting when the question is ended, and goes on with the next', async () => {
    let hold = true
    const { reader } = standIn(() => (hold ? null : '{"b":2}'))
    const job = new AbortController()
    const waiting = reader.ask(PROMPT, job.signal)
    setTimeout(() => job.abort(), 150)
    await expect(waiting).rejects.toThrow()
    hold = false
    expect(await reader.ask(PROMPT, never())).toEqual({ b: 2 })
    reader.stop()
  })

  it('gives up on a model that is not there, does not load, or answers something else', async () => {
    const none = createReader({ find: () => null, log: () => {} })
    await expect(none.ask(PROMPT, never())).rejects.toThrow('not on this computer')
    const slow = standIn(() => '{}', { ready: false })
    await expect(slow.reader.ask(PROMPT, never())).rejects.toThrow('could not be started')
    expect(slow.ended()).toBe(1)
    const other = standIn(() => 'no json')
    await expect(other.reader.ask(PROMPT, never())).rejects.toThrow()
    other.reader.stop()
  })
})
