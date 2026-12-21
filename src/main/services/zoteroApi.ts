import { stat } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ZoteroAnswer, ZoteroApi } from '@core/ports'

/** Where Zotero answers other programs: on this computer, at a port that is always the same. */
export const ZOTERO_PORT = 23119

/** Long enough for a Zotero that is syncing; one that is closed says so at once. */
const TIMEOUT_MS = 20_000
/** More than Zotero answers to any question of the app's. */
const MAX_BYTES = 64 * 1024 * 1024

export interface ZoteroApiDeps {
  fetch: typeof fetch
  /** Development and tests can name the port of a stand-in on this computer. */
  port?: number | undefined
  timeoutMs?: number
  platform?: NodeJS.Platform
}

const whole = (value: string | null): number | null =>
  value !== null && /^\d{1,15}$/.test(value) ? Number(value) : null

/**
 * Whether a file Zotero names may be read: a PDF by its name, at a place of this computer. On
 * Windows only one on a drive, since a path to another computer makes Windows call it up.
 */
export const pdfPathAllowed = (absPath: string, platform: NodeJS.Platform): boolean =>
  extname(absPath).toLowerCase() === '.pdf' &&
  (platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(absPath) : isAbsolute(absPath))

/**
 * Zotero's local interface, read only: every request is a GET to this computer, below the writer's
 * own library, and is never led elsewhere. Zotero must allow it in its settings.
 */
export function createZoteroApi(deps: ZoteroApiDeps): ZoteroApi {
  const base = `http://localhost:${deps.port ?? ZOTERO_PORT}/api/users/0`
  const platform = deps.platform ?? process.platform

  /** The answer, or why there is none. Another program at the port is as good as no Zotero. */
  async function ask(
    path: string,
  ): Promise<{ response: Response; text: string } | Exclude<ZoteroAnswer, { kind: 'ok' }>> {
    if (!/^\/(?:items|collections)(?:[/?]|$)/.test(path) || path.includes('..'))
      throw new Error(`No such question: ${path}`)
    let response: Response
    try {
      response = await deps.fetch(base + path, {
        method: 'GET',
        headers: { 'zotero-api-version': '3' },
        redirect: 'error',
        signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
      })
      if (!response.headers.has('x-zotero-version')) return { kind: 'closed' }
      if (response.status === 403) return { kind: 'denied' }
      if (!response.ok) return { kind: 'failed', status: response.status }
      if ((whole(response.headers.get('content-length')) ?? 0) > MAX_BYTES)
        return { kind: 'failed', status: 413 }
      return { response, text: await response.text() }
    } catch (cause) {
      // It is there and does not answer in time, or nothing is there.
      return cause instanceof Error && cause.name === 'TimeoutError'
        ? { kind: 'failed', status: 504 }
        : { kind: 'closed' }
    }
  }

  return {
    async get(path) {
      const answer = await ask(path)
      if ('kind' in answer) return answer
      const { headers } = answer.response
      let body: unknown = null
      try {
        body = JSON.parse(answer.text)
      } catch {
        // A list of keys is no JSON; whoever needs one sees that it is none.
      }
      return {
        kind: 'ok',
        server: headers.get('zotero-server-id'),
        version: whole(headers.get('last-modified-version')),
        body,
      }
    },
    async locate(file) {
      if (!/^[A-Z0-9]{8}$/.test(file)) return null
      const answer = await ask(`/items/${file}/file/view/url`)
      if ('kind' in answer) return null
      try {
        const url = new URL(answer.text.trim())
        // A host in a file URL is another computer.
        if (url.protocol !== 'file:' || url.host !== '') return null
        const path = fileURLToPath(url, { windows: platform === 'win32' })
        return pdfPathAllowed(path, platform) && (await stat(path)).isFile() ? path : null
      } catch {
        return null
      }
    },
  }
}
