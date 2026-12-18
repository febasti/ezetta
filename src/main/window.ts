import { join } from 'node:path'
import { BrowserWindow, nativeTheme, screen } from 'electron'
import { APP_INDEX_URL } from './protocols'
import type { AppTheme, WindowState } from './services/settings'
import {
  LAUNCHER_SIZE,
  MIN_SIZE,
  placeWindow,
  resizedInPlace,
  ROOMY_LAUNCHER_SIZE,
} from './windowState'
import type { Area } from './windowState'

/** Whether a window is the small launcher (no project open), by window. */
const launchers = new WeakMap<BrowserWindow, boolean>()

/**
 * Makes the window the small fixed launcher of the welcome page, or the window of a project again:
 * its saved size and place, resizable, maximizable. While it is the launcher its size and place are
 * not kept, so the project window opens as it was.
 */
export function setLauncherMode(
  window: BrowserWindow,
  launcher: boolean,
  saved: WindowState | null,
): void {
  if (window.isDestroyed() || launchers.get(window) === launcher) return
  launchers.set(window, launcher)
  roomier.delete(window)
  if (launcher) {
    if (window.isFullScreen()) window.setFullScreen(false)
    if (window.isMaximized()) window.unmaximize()
    window.setResizable(true)
    window.setMinimumSize(LAUNCHER_SIZE.width, LAUNCHER_SIZE.height)
    window.setContentSize(LAUNCHER_SIZE.width, LAUNCHER_SIZE.height)
    window.setResizable(false)
    window.setMaximizable(false)
    window.setFullScreenable(false)
    window.center()
  } else {
    window.setFullScreenable(true)
    window.setMaximizable(true)
    window.setResizable(true)
    window.setMinimumSize(MIN_SIZE.width, MIN_SIZE.height)
    const place = placeWindow(
      saved,
      screen.getAllDisplays().map((display) => display.workArea),
    )
    window.setBounds(place.bounds)
    if (place.bounds.x === undefined) window.center()
    if (place.maximized) window.maximize()
  }
}

/** Where a launcher that was made larger stood before, and where it was put. */
const roomier = new WeakMap<BrowserWindow, { before: Area; after: Area }>()

/**
 * Makes the launcher larger while a dialog needs the room (the settings), around the same middle, and
 * small again afterwards: where it was, unless the writer moved it meanwhile.
 */
export function setLauncherRoomy(window: BrowserWindow, roomy: boolean): void {
  const grown = roomier.get(window)
  if (window.isDestroyed() || !launchers.get(window) || (grown !== undefined) === roomy) return
  const now = window.getContentBounds()
  const unmoved = grown && now.x === grown.after.x && now.y === grown.after.y
  const to = unmoved
    ? grown.before
    : resizedInPlace(
        now,
        roomy ? ROOMY_LAUNCHER_SIZE : LAUNCHER_SIZE,
        screen.getDisplayMatching(window.getBounds()).workArea,
      )
  window.setResizable(true)
  window.setMinimumSize(LAUNCHER_SIZE.width, LAUNCHER_SIZE.height)
  window.setContentBounds(to)
  window.setResizable(false)
  if (roomy) roomier.set(window, { before: now, after: window.getContentBounds() })
  else roomier.delete(window)
}

export interface WindowHooks {
  /**
   * Asks the renderer to write unsaved text before the window closes. Resolves true when the window
   * may close: everything was written, or the writer chose to let go of what could not be.
   */
  requestFlush: (window: BrowserWindow) => Promise<boolean>
  /** False while the app is quitting: the quit sequence has already flushed. */
  shouldFlushOnClose: () => boolean
  /** The window entered or left full screen. */
  onFullScreen?: (fullscreen: boolean) => void
  /** Where the window is, after it moved or changed size and as it closes, to open it there next time. */
  onPlaced?: (state: WindowState) => void
}

/**
 * On macOS the title bar is merged with the toolbar: the window has no title bar of its own, and the
 * traffic lights sit at the left of the toolbar, centred in its height (48 px; the page leaves them
 * room). Windows and Linux keep the native title bar.
 */
export const insetTitleBar = (platform: NodeJS.Platform): boolean => platform === 'darwin'
// The lights are 14 pt circles on current macOS (12 pt before macOS 26): 17 pt down puts their
// middle at 24 pt, the middle of the toolbar's 48 pt, where the toolbar's buttons are centred.
const TRAFFIC_LIGHTS = { x: 18, y: 17 }

/** The window's colour before the page paints, by the theme last chosen (the page's `--surface-2`). */
const WINDOW_BACKGROUND: Record<Exclude<AppTheme, 'system'>, string> = {
  light: '#ffffff',
  dark: '#1f1f1e',
  sepia: '#fbf6ea',
}

/** What the window's own parts follow: the theme's light or dark, or the system's. */
export const themeSource = (theme: AppTheme): 'light' | 'dark' | 'system' =>
  theme === 'system' ? 'system' : theme === 'dark' ? 'dark' : 'light'

/** The window's colour for a theme; the system's appearance is asked for when the theme follows it. */
const backgroundOf = (theme: AppTheme): string =>
  WINDOW_BACKGROUND[
    theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : theme
  ]

/**
 * Test runs open many windows; `EZETTA_BACKGROUND=1` (development builds only, set by the
 * end-to-end helpers) never shows them. The tests drive the page through the debugger, so a window
 * on screen would only get in the way: it takes the focus, and a pointer passing over it
 * reaches the page (macOS delivers it even to a window that ignores mouse events) and ends a hover
 * in the middle of a test. The page keeps running (see the switches in `index.ts`).
 */
export function createMainWindow(
  devUrl: string | undefined,
  hooks: WindowHooks,
  options: {
    background?: boolean
    saved?: WindowState | null
    theme?: AppTheme | null
    /** No project is open: the window starts as the small launcher. */
    launcher?: boolean
  } = {},
): BrowserWindow {
  const place = placeWindow(
    options.saved ?? null,
    screen.getAllDisplays().map((display) => display.workArea),
  )
  const launcher = options.launcher === true
  const window = new BrowserWindow({
    ...(launcher ? { ...LAUNCHER_SIZE, useContentSize: true } : place.bounds),
    minWidth: launcher ? LAUNCHER_SIZE.width : MIN_SIZE.width,
    minHeight: launcher ? LAUNCHER_SIZE.height : MIN_SIZE.height,
    ...(launcher ? { resizable: false, maximizable: false, fullscreenable: false } : {}),
    show: false,
    backgroundColor: backgroundOf(options.theme ?? 'system'),
    ...(insetTitleBar(process.platform)
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: TRAFFIC_LIGHTS }
      : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
      // Test runs keep their windows drawing while they are covered (see `background` above).
      backgroundThrottling: !options.background,
    },
  })

  // It is made in its mode already: the page's first report of the mode must not set the size and
  // place again once the window is on screen (it would jump and resize in front of the writer).
  launchers.set(window, launcher)
  if (place.maximized && !launcher) window.maximize()

  // Its place is kept for the next start (the size it has when not maximized or in full screen):
  // a moment after it moved or changed size, so a quit does not have to wait for it, and on close.
  const keepPlace = (): void => {
    if (window.isDestroyed() || window.isFullScreen() || launchers.get(window)) return
    const { x, y, width, height } = window.getNormalBounds()
    hooks.onPlaced?.({ x, y, width, height, maximized: window.isMaximized() })
  }
  let placing: ReturnType<typeof setTimeout> | undefined
  const keepPlaceSoon = (): void => {
    clearTimeout(placing)
    placing = setTimeout(keepPlace, 400)
  }
  window.on('move', keepPlaceSoon)
  window.on('resize', keepPlaceSoon)
  window.on('maximize', keepPlaceSoon)
  window.on('unmaximize', keepPlaceSoon)

  // Never lose typed text: ask the renderer to save before the window really closes.
  let flushed = false
  window.on('close', (event) => {
    clearTimeout(placing)
    keepPlace()
    if (flushed || !hooks.shouldFlushOnClose()) return
    event.preventDefault()
    void hooks.requestFlush(window).then((close) => {
      if (!close) return // the writer went back to the text: the next close asks again
      flushed = true
      if (!window.isDestroyed()) window.close()
    })
  })

  window.on('enter-full-screen', () => hooks.onFullScreen?.(true))
  window.on('leave-full-screen', () => hooks.onFullScreen?.(false))

  if (!options.background) window.once('ready-to-show', () => window.show())
  void window.loadURL(devUrl ?? APP_INDEX_URL)
  return window
}
