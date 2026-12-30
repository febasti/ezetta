/**
 * What the main process uses of Electron, made of Node, a local server (`server.ts`) and the
 * Haiku window (`nativeWindow.ts`, `native/`). The Haiku build puts this module in the place of
 * `electron` (`vite.haiku.config.ts`), so `src/main` is the same code on every system. It has only
 * what `src/main` calls: a part of Electron that is used there for the first time is added here,
 * and `electron.test.ts` finds one that is missing.
 */
import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Frame } from './nativeWindow'
import { NativeWindow } from './nativeWindow'
import { askSavePath } from './savePath'
import { PageServer } from './server'
import controls from './controls.css?raw'
import widgets from './widgets.css?raw'
import look from './haiku.css?raw'
import marks from './marks.css?raw'

/** The page's address as `src/main` knows it; only the server knows the real one. */
const PAGE_URL = 'app://renderer/index.html'

// libuv has no file events on Haiku, so chokidar looks at the files itself, once a second.
if (process.platform === ('haiku' as NodeJS.Platform)) {
  process.env['CHOKIDAR_USEPOLLING'] ??= '1'
  process.env['CHOKIDAR_INTERVAL'] ??= '1000'
}

const native = new NativeWindow()

/** Runs a program of the system; false when it is missing or fails. */
const run = (program: string, ...args: string[]): Promise<boolean> =>
  new Promise((resolve) => execFile(program, args, (error) => resolve(error === null)))

/** An event whose usual consequence a listener can prevent. */
class Preventable {
  defaultPrevented = false
  preventDefault(): void {
    this.defaultPrevented = true
  }
}

// ---------------------------------------------------------------------------------------------
// The app
// ---------------------------------------------------------------------------------------------

const resources = process.env['EZETTA_RESOURCES']
if (resources) Object.defineProperty(process, 'resourcesPath', { value: resources })

/** The checkout in development; the folder that holds `out/` in a package. */
const appPath = join(__dirname, '../..')

const FOLDERS = { desktop: 'Desktop', documents: 'Documents', downloads: 'Downloads' } as const

class App extends EventEmitter {
  readonly name = 'Ezetta'
  readonly isPackaged = resources !== undefined
  readonly commandLine = { appendSwitch: (): void => undefined }
  private quitting = false

  enableSandbox(): void {}
  setActivationPolicy(): void {}
  /** The Haiku window's program runs once (`B_SINGLE_LAUNCH`), and starts one host. */
  requestSingleInstanceLock(): boolean {
    return true
  }
  getAppPath(): string {
    return appPath
  }
  getVersion(): string {
    const about = JSON.parse(readFileSync(join(appPath, 'package.json'), 'utf8')) as {
      version: string
    }
    return about.version
  }
  getLocale(): string {
    return process.env['LANG'] ?? 'en'
  }
  /** Haiku has no folders of its own for these but the desktop; the names are the usual ones. */
  getPath(name: string): string {
    if (name === 'home') return homedir()
    if (name in FOLDERS) return join(homedir(), FOLDERS[name as keyof typeof FOLDERS])
    // As in Electron: a folder nobody knows is a mistake, not the folder of the settings.
    if (name !== 'userData') throw new Error(`Failed to get '${name}' path`)
    const settings =
      process.platform === ('haiku' as NodeJS.Platform) ? 'config/settings' : '.config'
    const path = process.env['EZETTA_USER_DATA'] ?? join(homedir(), settings, 'Ezetta-haiku')
    mkdirSync(path, { recursive: true })
    return path
  }
  async whenReady(): Promise<void> {
    await native.ready()
    await server.listen(Number(process.env['EZETTA_PORT']) || 0)
  }
  quit(): void {
    if (this.quitting) return
    const event = new Preventable()
    this.emit('before-quit', event)
    if (event.defaultPrevented) return
    this.quitting = true
    for (const window of BrowserWindow.getAllWindows()) window.destroy()
    this.emit('will-quit')
    server.close()
    native.tell('quit')
    // The programs that were started are told to end by now; they get a moment to do so.
    setTimeout(() => process.exit(0), 300)
  }
}

export const app = new App()

// ---------------------------------------------------------------------------------------------
// The page: files, calls and events
// ---------------------------------------------------------------------------------------------

type ProtocolHandler = (request: { url: string }) => Promise<Response>
const protocols = new Map<string, ProtocolHandler>()

export const protocol = {
  registerSchemesAsPrivileged: (_schemes: unknown): void => undefined,
  handle: (scheme: string, handler: ProtocolHandler): void => void protocols.set(scheme, handler),
}

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

export const net = {
  /** Only used for files (`src/main/protocols.ts`). */
  fetch: async (url: string): Promise<Response> => {
    const path = fileURLToPath(url)
    const content = await readFile(path)
    return new Response(new Uint8Array(content), {
      headers: { 'content-type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream' },
    })
  },
}

interface Frames {
  url: string
}
type IpcHandler = (event: { senderFrame: Frames; sender: WebContents }, payload: unknown) => unknown
const calls = new Map<string, IpcHandler>()

export const ipcMain = {
  handle: (channel: string, handler: IpcHandler): void => void calls.set(channel, handler),
}

/** Bytes come marked in the page's JSON (`page.ts`). */
export function madeOfBytes(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) return value.map(madeOfBytes)
  const entries = Object.entries(value)
  if (entries.length === 1 && entries[0]![0] === '$bytes' && typeof entries[0]![1] === 'string')
    return new Uint8Array(Buffer.from(entries[0]![1], 'base64'))
  return Object.fromEntries(entries.map(([key, inner]) => [key, madeOfBytes(inner)]))
}

const missing = (): Promise<Response> => Promise.resolve(new Response('Not found', { status: 404 }))

const server = new PageServer({
  page: (path) => protocols.get('app')?.({ url: `app://renderer${path}` }) ?? missing(),
  asset: (path) =>
    protocols.get('project-asset')?.({ url: `project-asset://project${path}` }) ?? missing(),
  call: async (channel, request) => {
    const handler = calls.get(channel)
    const page = BrowserWindow.getAllWindows()[0]?.webContents
    if (!handler || !page) throw new Error(`no answer for ${channel}`)
    return handler({ senderFrame: page.mainFrame, sender: page }, madeOfBytes(request))
  },
  get script() {
    return readFileSync(join(__dirname, '../page/page.js'), 'utf8')
  },
  style: [marks, look, controls, widgets].join('\n'),
})

export class WebContents extends EventEmitter {
  readonly mainFrame: Frames = { url: PAGE_URL }
  destroyed = false

  isDestroyed(): boolean {
    return this.destroyed
  }
  send(channel: string, payload: unknown): void {
    server.send(channel, payload)
  }
  reload(): void {
    native.tell('load', server.address)
  }
  /** The page opens no windows and goes nowhere else: `stay.ts` sees to that in the page. */
  setWindowOpenHandler(): void {}
}

// ---------------------------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------------------------

interface WindowOptions {
  x?: number
  y?: number
  width?: number
  height?: number
  minWidth?: number
  minHeight?: number
  resizable?: boolean
}

export class BrowserWindow extends EventEmitter {
  private static all: BrowserWindow[] = []
  static getAllWindows(): BrowserWindow[] {
    return [...BrowserWindow.all]
  }

  readonly webContents = new WebContents()
  private gone = false
  private maximized = false
  private bounds: Frame
  private normal: Frame

  constructor(options: WindowOptions) {
    super()
    const width = options.width ?? 1200
    const height = options.height ?? 800
    const middle = centred({ width, height })
    this.bounds = { ...middle, x: options.x ?? middle.x, y: options.y ?? middle.y }
    this.normal = this.bounds
    BrowserWindow.all.push(this)
    this.setMinimumSize(options.minWidth ?? 0, options.minHeight ?? 0)
    this.setBounds(this.bounds)
    this.setResizable(options.resizable !== false)
    app.emit('web-contents-created', {}, this.webContents)
  }

  isDestroyed(): boolean {
    return this.gone
  }
  destroy(): void {
    if (this.gone) return
    this.gone = true
    this.webContents.destroyed = true
    BrowserWindow.all = BrowserWindow.all.filter((window) => window !== this)
    native.tell('hide')
    this.emit('closed')
  }
  close(): void {
    if (this.gone) return
    const event = new Preventable()
    this.emit('close', event)
    if (event.defaultPrevented) return
    this.destroy()
    if (BrowserWindow.all.length === 0) app.emit('window-all-closed')
  }

  loadURL(url: string): Promise<void> {
    // The page of the package is the server's; a development server would be asked as it is.
    const address = url.startsWith('app:') ? server.address : url
    if (native.present) native.tell('load', address)
    else console.error(`[haiku] open ${address}`)
    setImmediate(() => this.emit('ready-to-show'))
    return Promise.resolve()
  }

  show(): void {
    native.tell('show')
  }
  hide(): void {
    native.tell('hide')
  }
  focus(): void {
    native.tell('show')
  }
  restore(): void {
    native.tell('show')
  }
  isMinimized(): boolean {
    return false
  }

  // Haiku has no full screen of the system's own for a window.
  isFullScreen(): boolean {
    return false
  }
  setFullScreen(): void {}
  setFullScreenable(): void {}
  setMaximizable(): void {}

  setResizable(resizable: boolean): void {
    native.tell('resizable', resizable ? '1' : '0')
  }
  setMinimumSize(width: number, height: number): void {
    native.tell('least', String(width), String(height))
  }
  isMaximized(): boolean {
    return this.maximized
  }
  maximize(): void {
    this.maximized = true
    this.place(native.screen)
  }
  unmaximize(): void {
    this.maximized = false
    this.place(this.normal)
  }
  getBounds(): Frame {
    return { ...this.bounds }
  }
  getContentBounds(): Frame {
    return this.getBounds()
  }
  getNormalBounds(): Frame {
    return { ...this.normal }
  }
  setBounds(bounds: Partial<Frame>): void {
    this.maximized = false
    this.normal = { ...this.bounds, ...given(bounds) }
    this.place(this.normal)
  }
  setContentBounds(bounds: Frame): void {
    this.setBounds(bounds)
  }
  setContentSize(width: number, height: number): void {
    this.setBounds({ width, height })
  }
  center(): void {
    this.setBounds(centred(this.bounds))
  }

  /** The writer moved the window or changed its size. */
  moved(frame: Frame, maximized: boolean): void {
    this.bounds = frame
    this.maximized = maximized
    if (!maximized) this.normal = frame
    this.emit('resize')
  }
  private place(frame: Frame): void {
    this.bounds = { ...frame }
    native.tell(
      'place',
      ...[frame.x, frame.y, frame.width, frame.height].map((n) => String(Math.round(n))),
    )
  }
}

const given = (bounds: Partial<Frame>): Partial<Frame> =>
  Object.fromEntries(Object.entries(bounds).filter(([, value]) => value !== undefined))

function centred(size: { width: number; height: number }): Frame {
  const area = native.screen
  return {
    x: Math.round(area.x + Math.max(0, area.width - size.width) / 2),
    y: Math.round(area.y + Math.max(0, area.height - size.height) / 2),
    width: size.width,
    height: size.height,
  }
}

/** How long a page may take to catch up before its window closes without it. */
const CATCH_UP_MS = 60_000
let closing = false
/**
 * The writer closes the window or quits the app. The main process gives the page a short while to
 * say that it is saving, and one that is still busy with the last words typed (Haiku's web view is
 * slower, the computers are older) would miss it: so it catches up first.
 */
native.on('close', () => {
  if (closing) return
  closing = true
  void server.caughtUp(CATCH_UP_MS).then(() => {
    closing = false
    BrowserWindow.getAllWindows()[0]?.close()
  })
})
native.on('chosen', (id: string) => Menu.chosen(id))
native.on('focus', () => app.emit('browser-window-focus'))
native.on('frame', (frame: Frame, maximized: boolean) =>
  BrowserWindow.getAllWindows()[0]?.moved(frame, maximized),
)
// Its program ended without asking: what was typed is on disk up to the last autosave.
native.on('gone', () => {
  for (const window of BrowserWindow.getAllWindows()) window.destroy()
  app.quit()
})

export const screen = {
  getAllDisplays: (): { workArea: Frame }[] => [{ workArea: { ...native.screen } }],
  getDisplayMatching: (_frame: Frame): { workArea: Frame } => ({ workArea: { ...native.screen } }),
}

export const nativeTheme = { themeSource: 'system', shouldUseDarkColors: false }

/** Asked before a library is read, which needs the models and so does not happen here. */
export const powerMonitor = { onBatteryPower: false, isOnBatteryPower: (): boolean => false }

export const session = {
  defaultSession: {
    setPermissionRequestHandler: (): void => undefined,
    setPermissionCheckHandler: (): void => undefined,
    setDevicePermissionHandler: (): void => undefined,
    setSpellCheckerEnabled: (): void => undefined,
    webRequest: { onHeadersReceived: (): void => undefined },
  },
}

// ---------------------------------------------------------------------------------------------
// Dialogs, menus, clipboard, files
// ---------------------------------------------------------------------------------------------

interface DialogOptions {
  title?: string
  defaultPath?: string
  properties?: readonly string[]
  filters?: readonly { name: string; extensions: readonly string[] }[]
}

/** The options are the last argument; a window can stand before them. */
const optionsOf = <T>(args: readonly unknown[]): T => args[args.length - 1] as T
const extensionsOf = (options: DialogOptions): string =>
  (options.filters ?? []).flatMap((filter) => filter.extensions).join(',')

export const dialog = {
  async showOpenDialog(...args: unknown[]): Promise<{ canceled: boolean; filePaths: string[] }> {
    const options = optionsOf<DialogOptions>(args)
    const folders = options.properties?.includes('openDirectory') ?? false
    const filePaths = await native.ask(
      'open',
      options.title ?? '',
      folders ? 'folder' : 'file',
      extensionsOf(options),
    )
    return { canceled: filePaths.length === 0, filePaths }
  },
  async showSaveDialog(...args: unknown[]): Promise<{ canceled: boolean; filePath?: string }> {
    const options = optionsOf<DialogOptions>(args)
    const filePath = await askSavePath(
      async (start) => (await native.ask('save', options.title ?? '', start))[0],
      existsSync,
      options.defaultPath ?? '',
      options.filters?.[0]?.extensions[0],
    )
    return filePath ? { canceled: false, filePath } : { canceled: true }
  },
  async showMessageBox(...args: unknown[]): Promise<{ response: number }> {
    const options = optionsOf<{
      message: string
      detail?: string
      buttons?: readonly string[]
      cancelId?: number
    }>(args)
    const text = [options.message, options.detail].filter(Boolean).join('\n\n')
    const [button] = await native.ask('alert', text, ...(options.buttons ?? ['OK']))
    return { response: button === undefined ? (options.cancelId ?? 0) : Number(button) }
  },
}

export interface MenuItemConstructorOptions {
  id?: string
  type?: string
  label?: string
  role?: string
  enabled?: boolean
  checked?: boolean
  accelerator?: string
  registerAccelerator?: boolean
  submenu?: MenuItemConstructorOptions[]
  click?: () => void
}

/** The page's own commands that the window's program gives it, as the system names them. */
const ROLES = new Set(['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll'])

/**
 * The items as fields for the window's program: five for each item (kind, answer, label, shortcut,
 * state), and "end" after the last item of a submenu. The answer is the item's place in `chosen`.
 */
export function menuFields(
  items: readonly MenuItemConstructorOptions[],
  chosen: (() => void)[] = [],
): string[] {
  return items.flatMap((item) => {
    if (item.type === 'separator') return ['separator', '', '', '', '']
    const state = `${item.enabled === false ? '' : 'e'}${item.checked ? 'c' : ''}`
    const label = item.label ?? ''
    if (item.submenu)
      return [
        'menu',
        '',
        label,
        '',
        state,
        ...menuFields(item.submenu, chosen),
        'end',
        '',
        '',
        '',
        '',
      ]
    if (item.role && ROLES.has(item.role))
      return ['role', item.role, label, item.accelerator ?? '', state]
    chosen.push(() => item.click?.())
    return ['item', String(chosen.length - 1), label, item.accelerator ?? '', state]
  })
}

/**
 * The same five fields for the menu bar, which stays: an item's answer is its id, so that it means
 * the same after the menu has changed. Haiku writes no space before the three dots.
 */
export const menuBarFields = (items: readonly MenuItemConstructorOptions[]): string[] =>
  items.flatMap((item) => {
    if (item.type === 'separator') return ['separator', '', '', '', '']
    const label = (item.label ?? '').replace(/\s…$/u, '…')
    const state = `${item.enabled === false ? '' : 'e'}${item.checked ? 'c' : ''}`
    if (item.submenu)
      return ['menu', '', label, '', state, ...menuBarFields(item.submenu), 'end', '', '', '', '']
    return item.role
      ? ['role', item.role, label, '', state]
      : ['item', item.id ?? '', label, item.accelerator ?? '', state]
  })

export class Menu {
  private constructor(private items: readonly MenuItemConstructorOptions[]) {}
  static buildFromTemplate(items: readonly MenuItemConstructorOptions[]): Menu {
    return new Menu(items)
  }
  /** The menu bar at the top of the window. What is chosen in it comes back as the item's id. */
  static setApplicationMenu(menu: Menu | null): void {
    Menu.bar = menu
    if (menu) native.tell('menubar', ...menuBarFields(menu.items))
  }

  static chosen(id: string, items: readonly MenuItemConstructorOptions[] = Menu.bar?.items ?? []) {
    for (const item of items) {
      if (item.id === id) item.click?.()
      if (item.submenu) Menu.chosen(id, item.submenu)
    }
  }

  private static bar: Menu | null = null

  popup(options: { x?: number; y?: number; callback?: () => void }): void {
    const chosen: (() => void)[] = []
    const fields = menuFields(this.items, chosen)
    void native
      .ask('menu', String(options.x ?? 0), String(options.y ?? 0), ...fields)
      .then(([answer]) => {
        if (answer !== undefined && answer !== '') chosen[Number(answer)]?.()
        options.callback?.()
      })
  }
}

export const clipboard = {
  writeText: (text: string): void => native.tell('copy', text),
}

/** Haiku's version brings no encoder: an empty picture says so, and the PNG is kept as it is. */
export const nativeImage = {
  createFromBuffer: (_png: Buffer) => ({ toJPEG: (_quality: number): Buffer => Buffer.alloc(0) }),
}

export const shell = {
  openExternal: async (url: string): Promise<void> => {
    if (!(await run('open', url))) throw new Error('The system has no program for this address')
  },
  /** An empty answer means that it was opened, as in Electron. */
  openPath: async (path: string): Promise<string> => ((await run('open', path)) ? '' : 'failed'),
  showItemInFolder: (path: string): void => void run('open', dirname(path)),
  trashItem: async (path: string): Promise<void> => {
    if (!(await run('trash', path))) throw new Error(`Could not move to the Trash: ${path}`)
  },
}
