import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'

/**
 * The page's way to the host. Haiku's web view has no protocols and no preload script of ours, so
 * the page comes from a server that only this computer can reach. Other programs and other pages
 * on it can reach the port as well, so:
 *   - only a browser that opened the address with the secret key (the window) gets a cookie, and
 *     without the cookie nothing is answered;
 *   - the request must name this server as its host, so a foreign address that resolves to this
 *     computer gets nothing;
 *   - a call must come from the page itself (its `Origin`), and in JSON.
 */
export interface ServerParts {
  /** Answers for the page's own files; the path begins with "/". */
  page(path: string): Promise<Response>
  /** Answers for the images of the open project. */
  asset(path: string): Promise<Response>
  call(channel: string, request: unknown): Promise<unknown>
  /** The script that gives the page its API, run before anything else. */
  script: string
  /** The styles that only this system's web view needs. */
  style: string
}

/** The event that asks the page whether it has caught up; it answers at `/caught-up`. */
export const CAUGHT_UP = 'haiku:caught-up'
const COOKIE = 'ezetta'
const PAGE_SCRIPT = '/haiku-page.js'
const PAGE_STYLE = '/haiku.css'
const HEAD = `<head><link rel="stylesheet" href="${PAGE_STYLE}"><script src="${PAGE_SCRIPT}"></script>`
const ASSETS = '/project-asset/'
/** Larger than any sheet or picture that is pasted; a call beyond it is refused. */
const MAX_CALL_BYTES = 128 * 1024 * 1024

/**
 * Haiku's WebKit gives up on a connection that brings next to nothing for a minute, and an answer that
 * comes later is lost. A long document or a file dialog can take longer, and the connection for the
 * events stays open as long as the window. So blanks are sent meanwhile: JSON may have them before its
 * value, and among the events they are a comment. A single one is too few.
 */
const SIGN_OF_LIFE_MS = 15_000
const BLANKS = ' '.repeat(1024)
/** Should the connection for the events break off all the same, the page is back after this. */
const RETRY_MS = 100

const same = (a: string, b: string): boolean => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}

export class PageServer {
  /** The address the window opens; its key works for as long as the host runs. */
  address = ''
  private key = randomBytes(32).toString('hex')
  private host = ''
  private listeners = new Set<ServerResponse>()
  /** Whether a page has listened, and what was sent since it broke off: it gets that when it is back. */
  private opened = false
  private missed: string[] = []
  /** Who waits for the page to have caught up (`caughtUp`). */
  private waiting = new Set<() => void>()
  private server: Server

  constructor(
    private parts: ServerParts,
    private signMs = SIGN_OF_LIFE_MS,
  ) {
    this.server = createServer((request, response) => {
      this.handle(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500)
        response.end()
      })
    })
  }

  listen(port = 0): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(port, '127.0.0.1', () => {
        const bound = this.server.address()
        this.host = `127.0.0.1:${typeof bound === 'object' && bound ? bound.port : port}`
        this.address = `http://${this.host}/?key=${this.key}`
        resolve()
      })
    })
  }

  close(): void {
    for (const listener of this.listeners) listener.end()
    this.server.close()
    this.server.closeAllConnections()
  }

  /** Sends an event to the page. */
  send(event: string, payload: unknown): void {
    const data = `data: ${JSON.stringify([event, payload])}\n\n`
    if (this.opened && this.listeners.size === 0) this.missed.push(data)
    for (const listener of this.listeners) listener.write(data)
  }

  /**
   * Resolves once the page has dealt with everything that was typed and clicked before: it answers
   * in its turn. After `limitMs` it counts as hung, and nothing more is expected of it.
   */
  caughtUp(limitMs: number): Promise<void> {
    if (!this.opened) return Promise.resolve()
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        this.waiting.delete(done)
        resolve()
      }
      const timer = setTimeout(done, limitMs)
      this.waiting.add(done)
      this.send(CAUGHT_UP, {})
    })
  }

  private known(request: IncomingMessage): boolean {
    const cookies = (request.headers.cookie ?? '').split(';').map((part) => part.trim())
    return cookies.some(
      (cookie) =>
        cookie.startsWith(`${COOKIE}=`) && same(cookie.slice(COOKIE.length + 1), this.key),
    )
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const refuse = (status: number): void => void response.writeHead(status).end()
    if (request.headers.host !== this.host) return refuse(403)
    const url = new URL(request.url ?? '/', `http://${this.host}`)
    const key = url.searchParams.get('key')
    if (url.pathname === '/' && key !== null) {
      if (!same(key, this.key)) return refuse(403)
      response.writeHead(303, {
        'set-cookie': `${COOKIE}=${this.key}; HttpOnly; SameSite=Strict; Path=/`,
        'cache-control': 'no-store',
        location: '/',
      })
      return void response.end()
    }
    if (!this.known(request)) return refuse(403)

    if (request.method === 'POST') {
      if (request.headers.origin !== `http://${this.host}`) return refuse(403)
      if (url.pathname === '/caught-up') {
        for (const done of this.waiting) done()
        return refuse(204)
      }
      if (url.pathname !== '/call') return refuse(404)
      if (!request.headers['content-type']?.startsWith('application/json')) return refuse(415)
      const body = await bodyOf(request)
      if (body === null) return refuse(413)
      const { channel, request: asked } = JSON.parse(body) as { channel: string; request: unknown }
      const begin = (): void =>
        void response.writeHead(200, {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        })
      const waiting = setInterval(() => {
        if (!response.headersSent) begin()
        response.write(BLANKS)
      }, this.signMs)
      try {
        const result = await this.parts.call(channel, asked)
        if (!response.headersSent) begin()
        return void response.end(JSON.stringify(result))
      } finally {
        clearInterval(waiting)
      }
    }
    if (request.method !== 'GET') return refuse(405)

    if (url.pathname === '/events') {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
      response.write(`retry: ${RETRY_MS}\n\n${this.missed.join('')}`)
      this.missed = []
      this.opened = true
      this.listeners.add(response)
      const alive = setInterval(() => response.write(`:${BLANKS}\n\n`), this.signMs)
      response.on('close', () => {
        clearInterval(alive)
        this.listeners.delete(response)
      })
      return
    }
    if (url.pathname === PAGE_SCRIPT) {
      response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
      return void response.end(this.parts.script)
    }
    if (url.pathname === PAGE_STYLE) {
      response.writeHead(200, { 'content-type': 'text/css; charset=utf-8' })
      return void response.end(this.parts.style)
    }
    const asset = url.pathname.startsWith(ASSETS)
    const answer = asset
      ? await this.parts.asset(url.pathname.slice(ASSETS.length - 1) + url.search)
      : await this.parts.page(url.pathname)
    const headers = Object.fromEntries(answer.headers)
    headers['x-content-type-options'] = 'nosniff'
    // The page's files have their hash in the name; the page itself and the project's do not.
    headers['cache-control'] =
      !asset && url.pathname.startsWith('/assets/') ? 'max-age=31536000, immutable' : 'no-cache'
    let content = Buffer.from(await answer.arrayBuffer())
    if (headers['content-type']?.startsWith('text/html'))
      content = Buffer.from(content.toString('utf8').replace('<head>', HEAD))
    response.writeHead(answer.status, headers)
    response.end(content)
  }
}

async function bodyOf(request: IncomingMessage): Promise<string | null> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length
    if (size > MAX_CALL_BYTES) return null
    parts.push(part)
  }
  return Buffer.concat(parts).toString('utf8')
}
