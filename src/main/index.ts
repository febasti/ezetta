import { appendFileSync, existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir, totalmem } from 'node:os'
import { delimiter, join } from 'node:path'
import { app, clipboard, dialog, nativeTheme, net, powerMonitor, shell } from 'electron'
import type { BrowserWindow } from 'electron'
import { MODELS } from '@core/models/catalog'
import type { ModelCatalog } from '@core/models/catalog'
import { flattenSheets } from '@core/project/tree'
import { sameQuestion, scanAsks } from '@core/questions/ask'
import { parseTypst } from '@core/typst/parser'
import { events } from '@shared/ipc'
import type { ModelsStatus } from '@shared/models'
import { sendEvent } from './ipc/events'
import { createLimitedSearch } from './services/limitedSearch'
import { createMathRenderer, findTypst, spawnTypst } from './services/mathRenderer'
import {
  createProofProgram,
  findInstallation as findProofProgram,
  launchProgram,
} from './services/proofProgram'
import { createHandlers } from './ipc/handlers'
import { awaitFlush } from './flush'
import type { FlushWait } from './flush'
import { registerIpc } from './ipc/register'
import { installApplicationMenu, setApplicationMenu } from './menu'
import { popupNativeMenu } from './services/nativeMenu'
import {
  BUNDLED_FONTS_DIR,
  compilerAvailable,
  createExporter,
  listFontVariants,
  spawnCompiler,
  spawnEvaluator,
  spawnInit,
  stopCompilers,
} from './services/exporter'
import { createTemplateStore } from './services/templateStore'
import { createPandocExporter } from './services/pandocExporter'
import { createPandocProgram, pandocFile } from './services/pandocProgram'
import { createImporter } from './services/importer'
import { createEmbedder } from './services/embedder'
import { createPassages } from './services/passageIndex'
import { createPassageSearch, passageThread } from './services/passageSearch'
import { createQuestions } from './services/questions'
import { createModels, halveInThread } from './services/models'
import { createReader, readerPlaces } from './services/reader'
import type { ReaderInstallation } from './services/reader'
import { isEngine, openEngine } from './engineWindow'
import { createPdfPages } from './services/pdfPages'
import { compress } from './services/compress'
import { spawnCutter } from './services/pdfCutter'
import { createZotero } from './services/zotero'
import { createZoteroApi } from './services/zoteroApi'
import { createLogFile } from './services/logFile'
import type { LogFile } from './services/logFile'
import { createThesaurusStore } from './services/thesaurus'
import { lookupSynonyms } from '@core/thesaurus/lookup'
import { APP_ORIGIN, handleAppProtocol, handleAssetProtocol, registerSchemes } from './protocols'
import { installGuards } from './security/guards'
import { originOf } from './security/origin'
import { ProjectHost } from './services/projectHost'
import { SettingsStore } from './services/settings'
import {
  createMainWindow,
  insetTitleBar,
  setLauncherMode,
  setLauncherRoomy,
  themeSource,
} from './window'
import { reloadLimit } from './windowState'
import type { FontFamily } from '@core/export/fonts'

// Chromium sandbox on for every renderer, in every build.
app.enableSandbox()
registerSchemes()
// One process for each data folder: a second start hands over to the first and ends. Two at once
// would both save the same sheets, both take versions of the same project, and overwrite each
// other's settings.
const primary = app.requestSingleInstanceLock()
if (!primary) app.quit()

/** A variable of the environment, read only in development and tests; empty counts as unset. */
const devEnv = (name: string): string | undefined =>
  app.isPackaged ? undefined : process.env[name] || undefined

/** A folder the packaged app ships in its resources, and a checkout has at `dev`. */
const resourceDir = (name: string, dev = name): string =>
  app.isPackaged ? join(process.resourcesPath, name) : join(app.getAppPath(), dev)

const devUrl = devEnv('ELECTRON_RENDERER_URL')
const devOrigin = devUrl ? (originOf(devUrl) ?? undefined) : undefined
const trustedOrigins = devOrigin ? [APP_ORIGIN, devOrigin] : [APP_ORIGIN]

/** The log in the app's data folder; set up once the app is ready (the data folder is known then). */
let logFile: LogFile | null = null
const log = (message: string, cause?: unknown): void => {
  console.error(`[main] ${message}`, cause ?? '')
  logFile?.write(message, cause)
}
process.on('unhandledRejection', (cause) => log('unhandled rejection', cause))
// Only noted: what happens after an error nobody caught stays as it is.
process.on('uncaughtExceptionMonitor', (cause) => log('uncaught error', cause))

let mainWindow: BrowserWindow | undefined
const pageReloads = reloadLimit()
/** The window's page, while there is one: a closed window's `webContents` throws when read. */
const contents = (): Electron.WebContents | undefined =>
  mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : undefined
/** The wait for the page that is writing unsaved text, while there is one. */
let flushWait: FlushWait | null = null
/** Set once the quit sequence has written unsaved text, so quitting can go ahead. */
let quitFlushed = false
/** The flush that is running: a quit while a window is closing waits for the same answer. */
let flushing: Promise<boolean> | null = null

/**
 * Asks the renderer to write unsaved text, and waits for it (`flush.ts`: briefly for a page that
 * does not answer, which cannot save anything either; as long as a slow disk takes for one that
 * says it is writing). When some text could not be written, or is still not written at the end of
 * the wait, the writer is asked whether to go back to it or to close and lose it. Resolves true
 * when the window may close.
 */
function requestFlush(window: BrowserWindow): Promise<boolean> {
  if (flushing) return flushing
  const wait = awaitFlush(() => sendEvent(window.webContents, events.app.flushRequested, {}))
  flushWait = wait
  flushing = wait.answer
    .then(async (unsaved) => {
      if (!unsaved || window.isDestroyed()) return true
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning',
        message: unsaved.message,
        detail: unsaved.detail,
        buttons: [unsaved.cancel, unsaved.discard],
        defaultId: 0,
        cancelId: 0,
      })
      return response === 1
    })
    // A dialog that cannot be shown must not keep the window from ever closing.
    .catch((cause) => {
      log('could not ask about unsaved text', cause)
      return true
    })
    .finally(() => {
      flushing = null
      if (flushWait === wait) flushWait = null
    })
  return flushing
}

/**
 * Tests must not open the system's file manager or a program for a file: in development the
 * environment variable `EZETTA_TEST_SHOW` names a file that gets a line for each such wish
 * instead ("open <path>", "reveal <path>"). True when the wish was noted there.
 */
function shownInstead(how: 'open' | 'reveal', absPath: string): boolean {
  const note = devEnv('EZETTA_TEST_SHOW')
  if (!note) return false
  appendFileSync(note, `${how} ${absPath}\n`)
  return true
}

/** The window a dialog belongs to, while there is one. */
const dialogParent = (): BrowserWindow | undefined =>
  mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined

/**
 * The system's open dialog. Tests cannot click a system dialog, so in development the answer can
 * be named by the environment variable `preset` instead (several paths separated as in PATH).
 */
async function openPaths(options: Electron.OpenDialogOptions, preset?: string): Promise<string[]> {
  const named = preset ? devEnv(preset) : undefined
  if (named) return named.split(delimiter).filter((path) => path !== '')
  const parent = dialogParent()
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options)
  return result.canceled ? [] : result.filePaths
}

async function openPath(
  options: Electron.OpenDialogOptions,
  preset?: string,
): Promise<string | null> {
  const named = preset ? devEnv(preset) : undefined
  if (named) return named
  return (await openPaths(options))[0] ?? null
}

/** The system's save dialog, with the same `preset` as `openPaths`. */
async function savePath(
  options: Electron.SaveDialogOptions,
  preset?: string,
): Promise<string | null> {
  const named = preset ? devEnv(preset) : undefined
  if (named) return named
  const parent = dialogParent()
  const result = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options)
  return result.canceled ? null : (result.filePath ?? null)
}

const folder = (title: string): Electron.OpenDialogOptions => ({
  title,
  properties: ['openDirectory', 'createDirectory'],
})
const file = (title: string, name: string, extensions: string[]): Electron.OpenDialogOptions => ({
  title,
  properties: ['openFile'],
  filters: [{ name, extensions }],
})

/** Development only: windows of test runs are never shown (see `createMainWindow`). */
const background = devEnv('EZETTA_BACKGROUND') === '1'
// On macOS the app itself would otherwise come to the front when it starts.
if (background && process.platform === 'darwin') app.setActivationPolicy('accessory')
// A window that is not shown must keep drawing: the tests wait for frames, and Chromium would
// otherwise stop painting a window that is hidden, covered or inactive.
if (background) {
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
}

void app.whenReady().then(async () => {
  if (!primary) return
  logFile = createLogFile(join(app.getPath('userData'), 'logs'))
  logFile.write(
    `start ${app.getVersion()} (${process.platform} ${process.arch}, Electron ${process.versions.electron})`,
  )
  // What the pages report as errors, and processes that end unexpectedly, go to the log too.
  app.on('web-contents-created', (_event, page) => {
    page.on('console-message', (message) => {
      if (message.level === 'error')
        logFile?.write(`[page] ${message.message}`, `(${message.sourceId}:${message.lineNumber})`)
    })
  })
  app.on('render-process-gone', (_event, page, details) => {
    log(`page process gone: ${details.reason} (exit code ${details.exitCode})`)
    // The page that runs the model is opened again by whoever asks for the next vector.
    if (isEngine(page)) return
    // A page that was asked to write before its window closes will not answer any more.
    flushWait?.done(null)
    // The window would stay empty: its page is loaded again. What was typed is on disk up to the
    // last autosave, and the project is still open here.
    if (details.reason === 'clean-exit' || page.isDestroyed()) return
    if (pageReloads.allowed(Date.now())) page.reload()
    else log('the page is not loaded again: it ended too often')
  })
  app.on('child-process-gone', (_event, details) =>
    log(`${details.type} process gone: ${details.reason} (exit code ${details.exitCode})`),
  )

  const settings = new SettingsStore(app.getPath('userData'), log)
  await settings.load()

  const host = new ProjectHost({
    settings,
    search: createLimitedSearch(join(__dirname, 'searchWorker.js')),
    trashItem: (absPath) => shell.trashItem(absPath),
    pickFolderToOpen: (title) => openPath(folder(title)),
    pickNewProjectPath: (title) =>
      savePath(
        { title, properties: ['createDirectory', 'showOverwriteConfirmation'] },
        'EZETTA_TEST_NEW_PROJECT',
      ),
    pickImageFile: (title, filterName) =>
      openPath(
        file(title, filterName, ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']),
        'EZETTA_TEST_IMAGE',
      ),
    pickBackupFolder: (title) => openPath(folder(title), 'EZETTA_TEST_BACKUP'),
    pickBackupFile: (title, filterName) =>
      openPath(file(title, filterName, ['zip']), 'EZETTA_TEST_RESTORE_ZIP'),
    pickRestoreFolder: (title) => openPath(folder(title), 'EZETTA_TEST_RESTORE_TO'),
    pickBibliographyFile: (title, filterName) =>
      openPath(file(title, filterName, ['json', 'bib', 'bibtex']), 'EZETTA_TEST_BIB'),
    examples: {
      examplesDir: resourceDir('examples'),
      copiesDir: join(app.getPath('userData'), 'examples'),
    },
    emitChanged: (payload) => sendEvent(contents(), events.project.changed, payload),
    emitBackup: (status) => sendEvent(contents(), events.backup.changed, status),
    emitVersionsSetAside: (payload) => sendEvent(contents(), events.history.setAside, payload),
    emitConflicts: (payload) => sendEvent(contents(), events.conflicts.changed, payload),
    log,
  })

  installApplicationMenu(process.platform, () =>
    sendEvent(contents(), events.app.settingsRequested, {}),
  )
  installGuards(trustedOrigins, devOrigin)
  handleAppProtocol(join(__dirname, '../renderer'))
  handleAssetProtocol(() => host.root)
  const resourcesPath = app.isPackaged ? process.resourcesPath : undefined
  // Typst draws the formulas in the editor and compiles the export, in the project's folder.
  const typstBinary = findTypst({ resourcesPath, override: devEnv('EZETTA_TYPST') })
  const math = createMathRenderer(spawnTypst(typstBinary), {
    // Libertinus Math is not the compiler's own: it comes with the templates.
    fontsDir: join(resourceDir('templates'), 'fonts'),
  })
  // Spelling, grammar and the forms of words for the synonyms: a program of the app's own, started
  // when the first check or the first synonyms ask for it.
  const proof = createProofProgram({
    find: () =>
      findProofProgram({
        resourcesPath,
        appPath: app.getAppPath(),
        program: devEnv('EZETTA_PROOF'),
        data: devEnv('EZETTA_PROOF_DATA'),
      }),
    launch: launchProgram,
    log,
  })
  const thesaurus = createThesaurusStore({
    dir: devEnv('EZETTA_THESAURUS') ?? resourceDir('thesaurus', '.dev/thesaurus'),
  })
  const bundledTemplates = resourceDir('templates')
  // The writer's own templates belong to the app, not to a project.
  const customTemplates = join(app.getPath('userData'), 'templates')
  // The fonts the compiler finds, with their variants. Asking takes a moment (the system's fonts
  // are read), so the answer is kept for a minute: fonts installed meanwhile show up after that.
  const fontCache = new Map<string, { at: number; families: Promise<FontFamily[]> }>()
  const fontVariants = (fontsDir: string | null): Promise<FontFamily[]> => {
    const key = fontsDir ?? ''
    const known = fontCache.get(key)
    if (known && Date.now() - known.at < 60_000) return known.families
    // The fonts the app brings for its templates are there for every template, the writer's too.
    const families = listFontVariants(
      typstBinary,
      [join(bundledTemplates, BUNDLED_FONTS_DIR), ...(fontsDir ? [fontsDir] : [])],
      { log },
    )
    fontCache.set(key, { at: Date.now(), families })
    return families
  }
  const templates = createTemplateStore({
    bundledDir: bundledTemplates,
    customDir: customTemplates,
    trash: (absPath) => shell.trashItem(absPath),
    pickSavePath: (title, filterName, fileName) =>
      savePath(
        {
          title,
          defaultPath: fileName,
          filters: [{ name: filterName, extensions: ['ezetta-template'] }],
        },
        'EZETTA_TEST_TEMPLATE_EXPORT',
      ),
    pickTemplateFile: (title, filterName) =>
      openPath(file(title, filterName, ['ezetta-template']), 'EZETTA_TEST_TEMPLATE_IMPORT'),
    families: (fontsDir) => fontVariants(fontsDir),
    init: spawnInit(typstBinary),
    pickTemplateFolder: (title) => openPath(folder(title), 'EZETTA_TEST_TYPST_FOLDER'),
  })
  app.on('will-quit', stopCompilers)
  const exporter = createExporter({
    host,
    templatesDir: bundledTemplates,
    customTemplatesDir: customTemplates,
    compiler: spawnCompiler(typstBinary),
    evaluate: spawnEvaluator(typstBinary),
    available: () => compilerAvailable(typstBinary, { log }),
    pickSavePath: (title, filterName, fileName) =>
      savePath(
        { title, defaultPath: fileName, filters: [{ name: filterName, extensions: ['pdf'] }] },
        'EZETTA_TEST_EXPORT',
      ),
    pickStyleFile: (title, filterName) =>
      openPath(file(title, filterName, ['csl']), 'EZETTA_TEST_CSL'),
    pickFolderPath: (title, name) =>
      savePath(
        {
          title,
          defaultPath: name,
          properties: ['createDirectory', 'showOverwriteConfirmation'],
        },
        'EZETTA_TEST_TYPST_SAVE',
      ),
    log,
  })
  // The folders Typst templates were compiled in hold copies of the text: they go with the app.
  app.on('will-quit', () => void exporter.dispose())
  // Pandoc comes with the app; a test can name another file, to have none.
  const pandocProgram = createPandocProgram({
    workerFile: join(__dirname, 'pandocWorker.js'),
    wasmFile:
      devEnv('EZETTA_PANDOC_WASM') ??
      pandocFile({ appPath: app.getAppPath(), ...(resourcesPath ? { resourcesPath } : {}) }),
    log,
  })
  app.on('will-quit', () => pandocProgram.stop())
  const pandoc = createPandocExporter({
    host,
    pandoc: pandocProgram,
    typst: typstBinary,
    templatesDir: bundledTemplates,
    pickSavePath: (title, filterName, extension, fileName) =>
      savePath(
        { title, defaultPath: fileName, filters: [{ name: filterName, extensions: [extension] }] },
        'EZETTA_TEST_PANDOC_EXPORT',
      ),
    pickLook: (title, filterName, extensions) =>
      openPath(file(title, filterName, [...extensions]), 'EZETTA_TEST_PANDOC_LOOK'),
    pickPatternPath: (title, filterName, extension, fileName) =>
      savePath(
        { title, defaultPath: fileName, filters: [{ name: filterName, extensions: [extension] }] },
        'EZETTA_TEST_PANDOC_PATTERN',
      ),
    kept: (root) => settings.pandocKept(root),
    keep: (root, kept) => settings.setPandocKept(root, kept),
    progress: (share) => sendEvent(contents(), events.pandoc.progress, { share }),
    log,
  })
  const importer = createImporter({
    host,
    pandoc: pandocProgram,
    pickFile: (title, filterName, extensions) =>
      openPath(file(title, filterName, extensions), 'EZETTA_TEST_IMPORT_FILE'),
    progress: (share) => sendEvent(contents(), events.importing.progress, { share }),
    log,
  })
  // The writer's Zotero, while they want its marks. Development and tests can name the port of a
  // stand-in, and how often it is asked.
  const pdfPages = createPdfPages(join(__dirname, 'pdfPagesWorker.js'))
  const zoteroApi = createZoteroApi({
    fetch,
    port: Number(devEnv('EZETTA_ZOTERO_PORT')) || undefined,
  })
  const zotero = createZotero({
    dataDir: app.getPath('userData'),
    api: zoteroApi,
    pdf: pdfPages,
    cut: spawnCutter(typstBinary),
    compress,
    emit: (status) => {
      sendEvent(contents(), events.zotero.changed, status)
      void passages.look()
    },
    log,
    lookMs: Number(devEnv('EZETTA_ZOTERO_LOOK_MS')) || undefined,
  })
  // The two language models the writer can have loaded: one for the passages in the PDFs of their
  // library, one that reads them for an answer. Neither is in the app. Tests name a folder that has
  // them, or a list of small files of their own.
  const catalogFile = devEnv('EZETTA_MODEL_LIST')
  const models = await createModels({
    dir: devEnv('EZETTA_MODELS') ?? join(app.getPath('userData'), 'models'),
    catalog: catalogFile
      ? (JSON.parse(await readFile(catalogFile, 'utf8')) as ModelCatalog)
      : MODELS,
    fetch: (url, init) => net.fetch(url, init),
    halve: halveInThread(join(__dirname, 'modelWorker.js')),
    wantsAnswers: () => settings.wantsAnswers(),
    changed: (id) => {
      if (id === 'passages') void passages.look(true)
    },
    emit: () =>
      void modelsStatus().then((now) => sendEvent(contents(), events.models.changed, now)),
    log,
  })
  const modelsStatus = async (): Promise<ModelsStatus> => ({
    ...models.status(),
    program: readerProgram() !== undefined,
    computer: {
      system:
        process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux',
      memory: totalmem(),
      free: await models.free(),
    },
  })
  const embedder = createEmbedder({
    open: (desk, options) =>
      openEngine(desk, options, {
        rendererRoot: join(__dirname, '../renderer'),
        devUrl,
        modelDir: models.folder('passages'),
      }),
    log,
  })
  const passagesDir = join(app.getPath('userData'), 'zotero', 'passages')
  const passages = createPassages({
    dir: passagesDir,
    api: zoteroApi,
    library: () => ({ state: zotero.status().state, copy: zotero.copy() }),
    texts: pdfPages,
    embedder,
    hasModel: () => models.has('passages'),
    // The tests run on a laptop that is not plugged in too.
    onBattery: () => devEnv('EZETTA_IGNORE_BATTERY') !== '1' && powerMonitor.isOnBatteryPower(),
    emit: (status) => sendEvent(contents(), events.passages.changed, status),
    log,
  })
  const passageSearch = createPassageSearch({
    dir: passagesDir,
    embedder,
    indexed: () => passages.indexed(),
    copy: () => zotero.copy(),
    corrections: (file) => zotero.corrections(file),
    thread: passageThread(join(__dirname, 'passageSearchWorker.js')),
  })
  // The questions in the text. The program that runs the model for them is one the writer installs.
  const named = devEnv('EZETTA_READER')
  const readerProgram = (): string | undefined =>
    (named
      ? [named]
      : readerPlaces({
          platform: process.platform,
          env: process.env,
          home: homedir(),
          own: settings.readerProgram(),
        })
    ).find((path) => existsSync(path))
  const reader = (): ReaderInstallation | null => {
    const program = readerProgram()
    return program !== undefined && models.has('questions')
      ? { program, model: join(models.folder('questions'), 'model.gguf') }
      : null
  }
  const questions = createQuestions({
    dir: join(app.getPath('userData'), 'questions'),
    reader: createReader({ find: reader, log }),
    on: () => settings.passagesKept().on,
    hasModel: () => reader() !== null,
    root: () => host.root,
    search: (wordings) => passageSearch.ask(wordings, host.session().library().entries),
    nearest: (question) => passageSearch.nearest(question, host.session().library().entries),
    free: () => exporter.free(),
    stillAsked: async () => {
      const session = host.session()
      const { tree, titelei } = session.snapshot()
      const slots = Object.values(titelei.slots).flatMap((slot) => (slot ? [slot.path] : []))
      const read = await session.readSheets([
        ...flattenSheets(tree).map(({ node }) => node.path),
        ...slots,
      ])
      if (!read.ok) throw new Error('the sheets could not be read')
      return new Set(
        read.value.flatMap(({ content }) =>
          scanAsks(parseTypst(content), content).map((ask) => sameQuestion(ask.question)),
        ),
      )
    },
    emit: (entry) => sendEvent(contents(), events.questions.changed, entry),
    log,
  })
  await passages.choose(settings.passagesKept())
  if (settings.zoteroOn()) void zotero.switch(true)
  // Whoever comes back to the window may come from Zotero, with a new mark there.
  app.on('browser-window-focus', () => void zotero.look())
  app.on('will-quit', () => {
    passages.stop()
    passageSearch.stop()
    questions.stop()
    models.stop()
    zotero.stop()
    pdfPages.stop()
  })
  proof.onState((state) => sendEvent(contents(), events.proof.statusChanged, { state }))
  app.on('will-quit', () => proof.stop())
  registerIpc(
    createHandlers({
      host,
      settings,
      math,
      proof,
      exporter,
      pandoc,
      importer,
      templates,
      zotero,
      passages,
      passageSearch,
      questions,
      models,
      modelsStatus,
      pickProgram: (title) =>
        openPath({ title, properties: ['openFile'] }, 'EZETTA_TEST_PICK_PROGRAM'),
      showZotero: async ({ mark, work, page }) => {
        // Zotero's own addresses; the keys are eight capitals and digits (`shared/zotero.ts`).
        const url = mark
          ? `zotero://open-pdf/library/items/${mark.file}?annotation=${mark.key}`
          : page
            ? `zotero://open-pdf/library/items/${page.file}?page=${page.index + 1}`
            : work
              ? `zotero://select/library/items/${work}`
              : 'zotero://select/library'
        if (shownInstead('open', url)) return true
        return shell.openExternal(url).then(
          () => true,
          () => false,
        )
      },
      synonyms: (request) => lookupSynonyms({ morph: proof, thesaurus }, request),
      flushStarted: (pending) => flushWait?.started(pending),
      flushDone: (unsaved) => flushWait?.done(unsaved),
      openExternal: (url) => shell.openExternal(url),
      copyText: (text) => clipboard.writeText(text),
      computerFolders: () => ({
        home: app.getPath('home'),
        documents: app.getPath('documents'),
        desktop: app.getPath('desktop'),
        downloads: app.getPath('downloads'),
        appData: app.getPath('userData'),
      }),
      reveal: (absPath) => {
        if (!shownInstead('reveal', absPath)) shell.showItemInFolder(absPath)
      },
      openFile: async (absPath) => {
        if (shownInstead('open', absPath)) return true
        if (!existsSync(absPath)) return false
        return (await shell.openPath(absPath)) === ''
      },
      revealLog: () => {
        if (!logFile) return
        // A log that was never written is made, so the file manager has something to show.
        if (!existsSync(logFile.path)) logFile.write('log shown')
        shell.showItemInFolder(logFile.path)
      },
      about: async () => ({
        version: app.getVersion(),
        notices: await readFile(resourceDir('THIRD-PARTY-NOTICES.txt'), 'utf8').catch(() => ''),
      }),
      windowChrome: () => ({
        inset: insetTitleBar(process.platform),
        fullscreen: !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen(),
      }),
      setWindowMode: (launcher, roomy) => {
        if (!mainWindow) return
        setLauncherMode(mainWindow, launcher, settings.windowState())
        if (launcher) setLauncherRoomy(mainWindow, roomy)
      },
      setAppearance: (theme) => {
        // The window's own parts (the traffic lights, the native menus) follow the app's theme.
        nativeTheme.themeSource = themeSource(theme)
        void settings.setAppTheme(theme).catch((cause) => log('could not save the theme', cause))
      },
      popupMenu: async (items, at) => {
        // Tests drive the page, which cannot click a system menu: they ask for the app's own.
        const own = devEnv('EZETTA_HTML_MENUS') === '1'
        if (own || !mainWindow || mainWindow.isDestroyed()) return { native: false, id: null }
        return { native: true, id: await popupNativeMenu(mainWindow, items, at) }
      },
      setMenu: (menu) =>
        setApplicationMenu(process.platform, menu, (id) =>
          sendEvent(contents(), events.app.menuCommand, { id }),
        ),
    }),
    trustedOrigins,
    log,
  )

  // Reopen the last project if the writer asked for that, so the renderer finds it open when it asks;
  // otherwise the welcome screen shows. Tests and development can name a project through the
  // environment. A missing project just leads to the welcome screen.
  const initial =
    devEnv('EZETTA_PROJECT') ??
    (settings.reopensLastProject() ? settings.recentProjects()[0]?.path : undefined)
  if (initial) await host.openPath(initial).catch((cause) => log('could not reopen project', cause))

  // The window's own parts take the theme chosen last time, before the page can say it again.
  const lastTheme = settings.appTheme()
  if (lastTheme) nativeTheme.themeSource = themeSource(lastTheme)

  const open = (): BrowserWindow => {
    mainWindow = createMainWindow(
      devUrl,
      {
        requestFlush,
        shouldFlushOnClose: () => !quitFlushed,
        onFullScreen: (fullscreen) =>
          sendEvent(contents(), events.app.windowChromeChanged, {
            inset: insetTitleBar(process.platform),
            fullscreen,
          }),
        onPlaced: (state) =>
          void settings
            .setWindowState(state)
            .catch((cause) => log('could not save the window', cause)),
      },
      {
        background,
        saved: settings.windowState(),
        theme: settings.appTheme(),
        launcher: host.snapshot() === null,
      },
    )
    // Where closing the window ends the app, the hidden one that runs the model must not keep it.
    if (process.platform !== 'darwin') mainWindow.on('closed', () => passages.stop())
    return mainWindow
  }
  open()
  app.on('activate', () => {
    if (!dialogParent()) open()
  })
  // The app was started a second time: its window comes to the front instead.
  app.on('second-instance', () => {
    const window = dialogParent() ?? open()
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  })

  // Quitting (Cmd+Q, app.quit) must write unsaved text first. A window's own close handler cannot
  // do this: cancelling a close would also cancel the quit. So flush here, then quit again.
  app.on('before-quit', (event) => {
    if (quitFlushed) return
    event.preventDefault()
    const window = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined
    void (window ? requestFlush(window) : Promise.resolve(true)).then((go) => {
      if (!go) return // the writer went back to the text: no quit
      // Closing the project takes a moment (a last version) or seconds (a backup to a slow
      // folder). The window goes first: what was typed into it now would not be written again.
      if (window && !window.isDestroyed()) window.hide()
      void host.close().finally(() => {
        quitFlushed = true
        app.quit()
      })
    })
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
