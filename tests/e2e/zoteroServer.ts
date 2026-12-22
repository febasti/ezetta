import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { pathToFileURL } from 'node:url'
import { fakeZotero } from '../../src/core/testing/fakeZotero'
import type { FakeZotero } from '../../src/core/testing/fakeZotero'

export interface ZoteroServer {
  zotero: FakeZotero
  port: number
  /** Everything that was no plain question: there must be nothing. */
  others: string[]
  /** Opens it, at the port it had, or closes it, as the writer does with Zotero. */
  open(): Promise<void>
  close(): Promise<void>
}

/** A stand-in for a Zotero that is open on this computer, with a library made up by the test. */
export async function zoteroServer(): Promise<ZoteroServer> {
  const zotero = fakeZotero()
  const others: string[] = []
  const server = createServer((request, response) => {
    void (async () => {
      const url = request.url ?? ''
      const root = '/api/users/0'
      if (request.method !== 'GET' || !url.startsWith(root)) others.push(`${request.method} ${url}`)
      response.setHeader('x-zotero-version', '10.0.0')
      const file = /\/items\/(\w+)\/file\/view\/url$/.exec(url)?.[1]
      if (file !== undefined) {
        const path = await zotero.locate(file)
        return path === null
          ? response.writeHead(404).end()
          : response.end(pathToFileURL(path).href)
      }
      const answer = await zotero.get(url.slice(root.length))
      if (answer.kind === 'denied') return response.writeHead(403).end('Request not allowed')
      if (answer.kind !== 'ok') return response.writeHead(404).end()
      if (answer.server !== null) response.setHeader('zotero-server-id', answer.server)
      response.setHeader('last-modified-version', String(answer.version))
      return response.end(JSON.stringify(answer.body))
    })()
  })
  const listen = (port: number): Promise<void> =>
    new Promise((done) => server.listen(port, 'localhost', done))
  await listen(0)
  const { port } = server.address() as AddressInfo
  return {
    zotero,
    port,
    others,
    open: () => listen(port),
    close: () =>
      new Promise((done) => {
        server.closeAllConnections()
        server.close(() => done())
      }),
  }
}

/**
 * A PDF with one line at the head of each page. Plain signs only. `drawn`: more that is drawn on a
 * page, by its number from 0, as the PDF's own commands (`F1` is its font). `pages`: what is said of a
 * page besides, such as that it is turned.
 */
export function simplePdf(
  heads: readonly string[],
  drawn: ReadonlyMap<number, string> = new Map(),
  pages: ReadonlyMap<number, string> = new Map(),
): Buffer {
  const kids = heads.map((_, i) => `${4 + i * 2} 0 R`).join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${heads.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...heads.flatMap((head, i) => {
      const content = `BT /F1 10 Tf 60 800 Td (${head}) Tj 0 -60 Td (Text der Seite.) Tj ET ${drawn.get(i) ?? ''}`
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ${pages.get(i) ?? ''} /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ]
    }),
  ]
  let pdf = '%PDF-1.4\n'
  const places = objects.map((object, i) => {
    const at = pdf.length
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    return at
  })
  const table = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += places.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}
