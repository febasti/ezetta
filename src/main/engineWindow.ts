import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { BrowserWindow, net, session } from 'electron'
import type { Session } from 'electron'
import { ENGINE_SCHEME } from './protocols'
import { isInside } from './security/paths'
import type { EngineDesk, EnginePage } from './services/embedder'

/**
 * The page that runs the model: a window that is never shown, with a session and an address of its
 * own. It may do one thing the writer's page may not, run WebAssembly, and nothing else: it has no
 * preload script and so nothing of the app's, no network, and only the files named here.
 */

const ORIGIN = `${ENGINE_SCHEME}://engine`
const POLICY = [
  `default-src 'none'`,
  `script-src 'self' 'wasm-unsafe-eval'`,
  `connect-src 'self'`,
  `worker-src 'self'`,
  `base-uri 'none'`,
  `form-action 'none'`,
  `frame-ancestors 'none'`,
].join('; ')
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
}
/** The files of the model the page may read. */
const MODEL_FILES = ['model.onnx', 'tokenizer.json']

const answer = (
  body: ConstructorParameters<typeof Response>[0],
  type: string,
  more: Record<string, string> = {},
): Response =>
  new Response(body, {
    headers: {
      'content-type': type,
      'content-security-policy': POLICY,
      // Threads of the processor share their memory, which a page may only when nothing else is in it.
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      ...more,
    },
  })
const nothing = (status: number): Response => new Response(null, { status })

export interface EngineFiles {
  /** The built renderer, which has the page among its files. */
  rendererRoot: string
  /** The address of the development server, which has them there. */
  devUrl: string | undefined
  modelDir: string
}

let engineSession: Session | null = null
let desk: EngineDesk | null = null

async function serve(request: Request, files: EngineFiles): Promise<Response> {
  const { pathname } = new URL(request.url)
  if (pathname === '/work' && request.method === 'GET') {
    const work = (await desk?.work()) ?? null
    return work ? answer(JSON.stringify(work), 'application/json') : nothing(204)
  }
  if (request.method === 'POST') {
    const done = /^\/done\/(\d{1,15})$/.exec(pathname)
    if (done) desk?.done(Number(done[1]), new Float32Array(await request.arrayBuffer()))
    else if (pathname === '/failed') desk?.failed((await request.text()).slice(0, 500))
    else return nothing(404)
    return nothing(204)
  }
  const model = MODEL_FILES.find((name) => pathname === `/model/${name}`)
  if (model) {
    const path = join(files.modelDir, model)
    return answer(
      Readable.toWeb(createReadStream(path)) as unknown as ReadableStream,
      'application/octet-stream',
      { 'content-length': String((await stat(path)).size) },
    )
  }
  if (files.devUrl) {
    const from = await net.fetch(new URL(request.url.slice(ORIGIN.length), files.devUrl).href)
    return from.ok
      ? answer(await from.arrayBuffer(), from.headers.get('content-type') ?? 'text/plain')
      : nothing(from.status)
  }
  const root = resolve(files.rendererRoot)
  const path = resolve(join(root, decodeURIComponent(pathname)))
  const type = TYPES[extname(path)]
  if (!isInside(root, path) || !type) return nothing(404)
  return answer(new Uint8Array(await readFile(path)), type)
}

function sessionOf(files: EngineFiles): Session {
  if (engineSession) return engineSession
  // Without `persist:` nothing of it is kept on the disk.
  const ses = session.fromPartition('engine')
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  ses.setDevicePermissionHandler(() => false)
  ses.setSpellCheckerEnabled(false)
  ses.webRequest.onBeforeRequest(({ url }, callback) =>
    callback({ cancel: !url.startsWith(`${ORIGIN}/`) }),
  )
  ses.protocol.handle(ENGINE_SCHEME, (request) => serve(request, files).catch(() => nothing(404)))
  return (engineSession = ses)
}

/** The windows that run the model: they are none of the writer's. */
const engines = new WeakSet<Electron.WebContents>()
export const isEngine = (contents: Electron.WebContents): boolean => engines.has(contents)

export function openEngine(
  next: EngineDesk,
  { graphics }: { graphics: boolean },
  files: EngineFiles,
): EnginePage {
  desk = next
  const window = new BrowserWindow({
    show: false,
    // Not among the windows a system shows in its bar or its overview.
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      session: sessionOf(files),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      // It is never seen, and shall work all the same.
      backgroundThrottling: false,
    },
  })
  const { webContents } = window
  engines.add(webContents)
  webContents.on('render-process-gone', (_event, { reason }) => {
    if (reason !== 'clean-exit') next.failed(`its page ended: ${reason}`)
  })
  webContents.on('will-navigate', (event) => event.preventDefault())
  window
    .loadURL(`${ORIGIN}/engine.html${graphics ? '' : '?processor'}`)
    .catch((cause: unknown) => next.failed(`its page did not load: ${String(cause)}`))
  return {
    close() {
      if (desk === next) desk = null
      if (!window.isDestroyed()) window.destroy()
    },
  }
}
