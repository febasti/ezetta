import { afterEach, describe, expect, it } from 'vitest'
import { PageServer } from './server'

const servers: PageServer[] = []
afterEach(() => {
  for (const server of servers.splice(0)) server.close()
})

async function started(
  call = (channel: string, request: unknown): Promise<unknown> =>
    Promise.resolve({ channel, request }),
  signMs?: number,
): Promise<{ server: PageServer; at: string; cookie: string }> {
  const server = new PageServer(
    {
      page: () =>
        Promise.resolve(
          new Response('<head></head>', { headers: { 'content-type': 'text/html' } }),
        ),
      asset: (path) => Promise.resolve(new Response(path)),
      call,
      script: 'script',
      style: 'style',
    },
    signMs,
  )
  servers.push(server)
  await server.listen()
  const opened = await fetch(server.address, { redirect: 'manual' })
  const cookie = opened.headers.get('set-cookie')!.split(';')[0]!
  return { server, at: new URL(server.address).origin, cookie }
}

describe('the server the page comes from', () => {
  it('answers only who has opened the address with the key', async () => {
    const { at, cookie } = await started()
    expect((await fetch(`${at}/`)).status).toBe(403)
    expect((await fetch(`${at}/?key=guess`)).status).toBe(403)
    expect((await fetch(`${at}/project-asset/a.png`)).status).toBe(403)
    expect((await fetch(`${at}/`, { headers: { cookie: 'ezetta=guess' } })).status).toBe(403)
    const page = await fetch(`${at}/`, { headers: { cookie } })
    expect(await page.text()).toContain('/haiku-page.js')
  })

  it('takes calls only from its own page', async () => {
    const { at, cookie } = await started()
    const call = (origin: string): Promise<Response> =>
      fetch(`${at}/call`, {
        method: 'POST',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify({ channel: 'a:b', request: { x: 'ß' } }),
      })
    expect((await call('http://localhost:1234')).status).toBe(403)
    expect(await (await call(at)).json()).toEqual({ channel: 'a:b', request: { x: 'ß' } })
  })

  it('sends a sign of life until a slow answer is there', async () => {
    let answer = (_: unknown): void => undefined
    const { at, cookie } = await started(() => new Promise((resolve) => (answer = resolve)), 20)
    const slow = await fetch(`${at}/call`, {
      method: 'POST',
      headers: { cookie, origin: at, 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'a:b' }),
    }) // the head is here before the answer
    answer({ x: 'ß' })
    const text = await slow.text()
    expect(text).toMatch(/^ +\{/)
    expect(JSON.parse(text)).toEqual({ x: 'ß' })
  })

  it('waits until the page has caught up, and not for ever', async () => {
    const { server, at, cookie } = await started()
    const events = await fetch(`${at}/events`, { headers: { cookie } })
    const reader = events.body!.getReader()
    await reader.read()

    let waited = false
    const wait = server.caughtUp(5000).then(() => (waited = true))
    const asked = new TextDecoder().decode((await reader.read()).value)
    expect(asked).toContain('haiku:caught-up')
    expect(waited).toBe(false)
    await fetch(`${at}/caught-up`, { method: 'POST', headers: { cookie, origin: at } })
    await wait

    await server.caughtUp(20) // a page that never answers
    await reader.cancel()
  })

  it('keeps what is sent while the page has broken off', async () => {
    const { server, at, cookie } = await started()
    const listen = async (): Promise<ReadableStreamDefaultReader<Uint8Array>> =>
      (await fetch(`${at}/events`, { headers: { cookie } })).body!.getReader()
    const next = async (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> =>
      new TextDecoder().decode((await reader.read()).value)

    const first = await listen()
    expect(await next(first)).toContain('retry:')
    await first.cancel()
    await expect.poll(() => server['listeners'].size).toBe(0)
    server.send('menu:command', 'save')
    const second = await listen()
    expect(await next(second)).toContain('["menu:command","save"]')
    server.send('menu:command', 'undo')
    const later = await next(second)
    expect(later).toContain('undo')
    expect(later).not.toContain('save')
    await second.cancel()
  })

  it('does not wait where no page is open', async () => {
    const { server } = await started()
    await server.caughtUp(60_000)
  })
})
