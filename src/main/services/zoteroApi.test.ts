import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ZoteroApi } from '@core/ports'
import { createZoteroApi, pdfPathAllowed } from './zoteroApi'

let server: Server
let respond: (request: IncomingMessage, response: ServerResponse) => void
let api: ZoteroApi
let asked: { method: string | undefined; url: string | undefined }[]

beforeEach(async () => {
  asked = []
  respond = (_, response) => response.end('[]')
  server = createServer((request, response) => {
    asked.push({ method: request.method, url: request.url })
    response.setHeader('x-zotero-version', '10.0.0')
    respond(request, response)
  })
  await new Promise<void>((done) => server.listen(0, 'localhost', done))
  api = createZoteroApi({ fetch, port: (server.address() as AddressInfo).port, timeoutMs: 300 })
})
afterEach(async () => {
  server.closeAllConnections()
  await new Promise((done) => server.close(done))
})

describe('the connection to Zotero', () => {
  it('asks for the writer’s own library, and only reads', async () => {
    respond = (_, response) => {
      response.setHeader('zotero-server-id', 'Server000001')
      response.setHeader('last-modified-version', '42')
      response.end('{"ITEM0001":7}')
    }
    expect(await api.get('/items?format=versions')).toEqual({
      kind: 'ok',
      server: 'Server000001',
      version: 42,
      body: { ITEM0001: 7 },
    })
    expect(asked).toEqual([{ method: 'GET', url: '/api/users/0/items?format=versions' }])
  })

  it('asks nothing but for items and collections', async () => {
    for (const path of [
      '/groups',
      '/collectionsX',
      'http://example.org/',
      '/items/../../../x',
      '//example.org',
    ])
      await expect(api.get(path)).rejects.toThrow()
    expect(asked).toEqual([])
  })

  it('tells why there is no answer', async () => {
    respond = (_, response) => response.writeHead(403).end('no')
    expect(await api.get('/items')).toEqual({ kind: 'denied' })
    respond = (_, response) => response.writeHead(500).end()
    expect(await api.get('/items')).toEqual({ kind: 'failed', status: 500 })
    respond = () => {}
    expect(await api.get('/items')).toEqual({ kind: 'failed', status: 504 })
    // Another program at the port.
    respond = (_, response) => {
      response.removeHeader('x-zotero-version')
      response.end('hello')
    }
    expect(await api.get('/items')).toEqual({ kind: 'closed' })
    const nobody = createZoteroApi({ fetch, port: 1 })
    expect(await nobody.get('/items')).toEqual({ kind: 'closed' })
  })

  it('is not led to another address', async () => {
    respond = (request, response) =>
      request.url?.startsWith('/api')
        ? response.writeHead(302, { location: '/elsewhere' }).end()
        : response.end('[]')
    expect(await api.get('/items')).toEqual({ kind: 'closed' })
    expect(asked).toHaveLength(1)
  })

  it('finds the file of an attachment on this computer', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ezetta-zotero-'))
    const book = join(dir, 'Ein Büch.pdf')
    await writeFile(book, '%PDF')
    let url = pathToFileURL(book).href
    respond = (_, response) => response.end(url)
    expect(await api.locate('FILE0001')).toBe(book)
    for (url of [
      pathToFileURL(join(dir, 'gone.pdf')).href,
      pathToFileURL(dir).href,
      'file://server/share/book.pdf',
      'https://example.org/book.pdf',
      'no address',
    ])
      expect(await api.locate('FILE0001'), url).toBeNull()
    expect(await api.locate('../../x')).toBeNull()
    await rm(dir, { recursive: true })
  })
})

it('reads PDFs only, and on Windows only from a drive', () => {
  expect(pdfPathAllowed('/books/a.PDF', 'darwin')).toBe(true)
  expect(pdfPathAllowed('/etc/passwd', 'linux')).toBe(false)
  expect(pdfPathAllowed('C:\\books\\a.pdf', 'win32')).toBe(true)
  expect(pdfPathAllowed('\\\\server\\share\\a.pdf', 'win32')).toBe(false)
})
