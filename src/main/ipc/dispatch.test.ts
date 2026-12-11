import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ProjectSession } from '@core/project/session'
import { MemoryFs } from '@core/testing/memoryFs'
import { buildApi, defineInvoke, ipc } from '@shared/ipc'
import { dispatch, ioFailure } from './dispatch'

const def = defineInvoke(
  'test:echo',
  z.object({ n: z.number() }).strict(),
  z.object({ n: z.number() }),
)
const trustedOrigins = ['app://renderer']
const trusted = { senderUrl: 'app://renderer/index.html', trustedOrigins }
const log = vi.fn()

describe('dispatch', () => {
  it('runs the handler for a valid request from a trusted sender', async () => {
    const result = await dispatch(
      def,
      ({ n }: { n: number }) => ({ n: n + 1 }),
      { ...trusted, payload: { n: 1 } },
      log,
    )
    expect(result).toEqual({ ok: true, value: { n: 2 } })
  })
  it('rejects untrusted senders without running the handler', async () => {
    const handler = vi.fn()
    const result = await dispatch(
      def,
      handler,
      { senderUrl: 'https://evil.example/', trustedOrigins, payload: { n: 1 } },
      log,
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(handler).not.toHaveBeenCalled()
  })
  it('rejects a missing sender frame', async () => {
    const result = await dispatch(
      def,
      vi.fn(),
      { senderUrl: null, trustedOrigins, payload: { n: 1 } },
      log,
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  })
  it('rejects invalid and extra fields', async () => {
    const handler = vi.fn()
    expect(await dispatch(def, handler, { ...trusted, payload: { n: 'x' } }, log)).toMatchObject({
      ok: false,
      error: { code: 'invalid_request' },
    })
    expect(
      await dispatch(def, handler, { ...trusted, payload: { n: 1, extra: true } }, log),
    ).toMatchObject({ ok: false, error: { code: 'invalid_request' } })
    expect(handler).not.toHaveBeenCalled()
  })
  it('turns a thrown error into a typed result without leaking its message', async () => {
    const result = await dispatch(
      def,
      () => {
        throw new Error('secret path /Users/x')
      },
      { ...trusted, payload: { n: 1 } },
      log,
    )
    expect(result).toEqual({ ok: false, error: { code: 'internal', message: 'Internal error' } })
  })
  it('passes a file error of the system on with its reason, and without its path', async () => {
    const result = await dispatch(
      def,
      () => {
        throw Object.assign(new Error("EACCES: permission denied, open '/Users/x/main.typ'"), {
          code: 'EACCES',
          syscall: 'open',
          path: '/Users/x/main.typ',
        })
      },
      { ...trusted, payload: { n: 1 } },
      log,
    )
    expect(result).toEqual({ ok: false, error: { code: 'io', message: 'EACCES (open)' } })
  })
  it('tells the page the reason of a file error a handler names, and the log the whole of it', async () => {
    const logged = vi.fn()
    const cause = Object.assign(new Error("EEXIST: file already exists, mkdir '/Users/x/_build'"), {
      code: 'EEXIST',
      syscall: 'mkdir',
    })
    const result = await dispatch(
      def,
      () => {
        throw ioFailure(cause)
      },
      { ...trusted, payload: { n: 1 } },
      logged,
    )
    expect(result).toEqual({ ok: false, error: { code: 'io', message: 'EEXIST (mkdir)' } })
    expect(logged).toHaveBeenCalledWith('test:echo failed', cause)
    // What is no file error of the system says nothing of itself.
    expect(ioFailure(new Error('git: object missing in /Users/x')).message).toBe('unknown')
  })
  it('rejects a handler response that breaks the contract', async () => {
    const result = await dispatch(
      def,
      () => ({ n: 'nope' }),
      { ...trusted, payload: { n: 1 } },
      log,
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'internal' } })
  })
})

describe('a project whose title page holds a longer field than the form takes', () => {
  it('is sent to the page', async () => {
    const fs = new MemoryFs()
    const created = await ProjectSession.create(fs, 'P', 'de')
    if (!created.ok) throw new Error('no project')
    const long = 'Institut für '.padEnd(400, 'x')
    fs.files.set(
      'project.toml',
      `${fs.files.get('project.toml')!}\n[titelei]\n[[titelei.authors]]\nname = "${long}"\naffiliation = "${long}"\n`,
    )
    const opened = await ProjectSession.open(fs)
    if (!opened.ok) throw new Error('not opened')
    const snapshot = opened.value.snapshot()
    const answered = await dispatch(
      ipc.project.current,
      () => ({ snapshot }),
      {
        ...trusted,
        payload: {},
      },
      log,
    )
    expect(answered).toMatchObject({ ok: true })
  })
})

describe('buildApi', () => {
  it('says so in the log when an event is refused, and passes the others on', () => {
    let send: (raw: unknown) => void = () => undefined
    const api = buildApi(
      () => Promise.resolve(null),
      (_event, listener) => {
        send = listener
        return () => undefined
      },
    )
    const seen: unknown[] = []
    api.on.backup.changed((payload) => seen.push(payload))
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      send({ not: 'a status' })
      expect(seen).toEqual([])
      expect(error).toHaveBeenCalledWith(expect.stringContaining('[ipc] the event backup:changed'))
    } finally {
      error.mockRestore()
    }
  })
})
