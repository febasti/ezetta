import type { ItemSettings } from '@core/project/manifest'
import { whereabouts } from '@core/project/whereabouts'
import type { ComputerFolders } from '@core/project/whereabouts'
import type { Handlers } from '@shared/ipc'
import type { AppMenu, MenuSpecItem } from '@shared/menu'
import type { LookupRequest, LookupResult } from '@core/thesaurus/lookup'
import type { ModelsStatus } from '@shared/models'
import { IpcFailure } from '@shared/ipc'
import { readableViewValues } from '@shared/settings'
import type { UnsavedQuestion } from '../flush'
import { isAllowedExternalUrl } from '../security/external'
import { unwrap } from '../services/projectHost'
import type { ProjectHost } from '../services/projectHost'
import { parseDictionary } from '@core/proof/issues'
import type { MathRenderer } from '../services/mathRenderer'
import type { ProofService } from '../services/proofProgram'
import type { SettingsStore } from '../services/settings'
import type { createExporter } from '../services/exporter'
import type { createPandocExporter } from '../services/pandocExporter'
import type { createImporter } from '../services/importer'
import type { createTemplateStore } from '../services/templateStore'
import { textInDocument } from '@core/excerpts/sheet'
import { basename, isExcerptPicture } from '@core/project/paths'
import { pictureKey, pictureName } from '@core/zotero/picture'
import type { PassagesService } from '../services/passageIndex'
import type { PassageSearch } from '../services/passageSearch'
import type { ModelsService } from '../services/models'
import type { QuestionsService } from '../services/questions'
import { isReader } from '../services/reader'
import type { SavePicture, ZoteroService } from '../services/zotero'

export interface HandlerDeps {
  host: ProjectHost
  settings: SettingsStore
  math: MathRenderer
  proof: ProofService
  exporter: ReturnType<typeof createExporter>
  pandoc: ReturnType<typeof createPandocExporter>
  importer: ReturnType<typeof createImporter>
  templates: ReturnType<typeof createTemplateStore>
  zotero: ZoteroService
  passages: PassagesService
  passageSearch: PassageSearch
  questions: QuestionsService
  models: ModelsService
  /** How the models stand, and what the computer has. */
  modelsStatus: () => Promise<ModelsStatus>
  pickProgram: (title: string) => Promise<string | null>
  /** Has Zotero show itself, or one of its marks; false when the system knows no Zotero. */
  /** Brings Zotero to the front: with a mark in its file, or a work chosen, or as it is. */
  showZotero: (what: {
    mark: { file: string; key: string } | null
    work?: string | undefined
    page?: { file: string; index: number } | undefined
  }) => Promise<boolean>
  synonyms: (request: LookupRequest) => Promise<LookupResult>
  /** Called when the renderer says it has begun to write unsaved text (`pending`: what to ask if it does not finish). */
  flushStarted: (pending: UnsavedQuestion | null) => void
  /** Called when the renderer reports that unsaved text was written, or could not be (`unsaved`). */
  flushDone: (unsaved: UnsavedQuestion | null) => void
  openExternal: (url: string) => Promise<void>
  /** Puts a text on the system's clipboard. */
  copyText: (text: string) => Promise<void>
  /** The folders of this computer by which the place of a project is told. */
  computerFolders: () => ComputerFolders
  /** Shows a file in the system's file manager. */
  reveal: (absPath: string) => void
  /** Opens a file with the program the system has for it; false when it could not. */
  openFile: (absPath: string) => Promise<boolean>
  /** How the window is framed (macOS: the title bar merged with the toolbar). */
  windowChrome: () => { inset: boolean; fullscreen: boolean }
  /** Shows a native menu at a place in the window; null when the app draws its own menus. */
  popupMenu: (
    items: readonly MenuSpecItem[],
    at: { x: number; y: number },
  ) => Promise<{ native: boolean; id: string | null }>
  /** Sets the menu bar from the renderer's description (macOS only). */
  setMenu: (menu: AppMenu) => void
  /** The app's version and the text of its third-party notices. */
  about: () => Promise<{ version: string; notices: string }>
  /** Shows the app's log file in the system's file manager. */
  revealLog: () => void
  /** The app's theme changed (or is told at the start). */
  setAppearance: (theme: 'light' | 'dark' | 'sepia' | 'system') => void
  /** The window is the launcher (no project open; larger while `roomy`) or a project's window. */
  setWindowMode: (launcher: boolean, roomy: boolean) => void
}

/** Thin adapters: map validated requests onto core and services. No business rules here. */
const dataUrl = (png: Uint8Array): string =>
  `data:image/png;base64,${Buffer.from(png).toString('base64')}`

export function createHandlers({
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
  pickProgram,
  showZotero,
  synonyms,
  flushStarted,
  flushDone,
  openExternal,
  copyText,
  computerFolders,
  reveal,
  openFile,
  popupMenu,
  setMenu,
  about,
  revealLog,
  setAppearance,
  setWindowMode,
  windowChrome,
}: HandlerDeps): Handlers {
  /** The PDF the last export of this run wrote, which the page may ask to see. */
  let exported: string | null = null
  /** The same of the export through Pandoc. */
  let written: string | null = null
  const snapshotOrThrow = () => {
    const snapshot = host.snapshot()
    if (!snapshot) throw new IpcFailure('no_project', 'No project is open')
    return snapshot
  }

  const dictionaryWords = async () => ({
    personal: [...settings.personalWords()],
    project: host.root ? parseDictionary(await host.session().readDictionary()) : [],
  })

  const choosePassages = async (
    change: Partial<{ on: boolean; collections: string[]; paused: boolean }>,
  ) => {
    const kept = { ...settings.passagesKept(), ...change }
    await settings.setPassages(kept)
    await passages.choose(kept)
    if (change.on === false) {
      questions.stop()
      models.pause()
    } else if (change.on) models.goOn()
    return passages.status()
  }

  /** Puts a picture from Zotero beside the excerpts; the project it belongs to has to be open still. */
  const savePicture =
    (session: ReturnType<typeof host.session>, work: string): SavePicture =>
    async (mark, bytes) => {
      const page = mark.page.state === 'unknown' ? null : mark.page.page
      if (host.session() !== session) return null
      const name = pictureName(work, page, mark.key)
      const added = await session.addPicture('excerpt', name, bytes)
      return added.ok ? added.value.path : null
    }

  return {
    passages: {
      find: (asked) => passageSearch.find(asked, host.session().library().entries),
      status: () => passages.status(),
      setOn: ({ on }) => choosePassages({ on, paused: false }),
      collections: () => passages.collections(),
      choose: ({ collections }) => choosePassages({ collections }),
      setPaused: async ({ paused }) => {
        await choosePassages({ paused })
        if (!paused) passages.goOn()
        return passages.status()
      },
    },
    questions: {
      status: () => questions.status(),
      look: ({ questions: asked }) => questions.look(asked),
      again: ({ question }) => questions.again(question),
    },
    models: {
      status: () => modelsStatus(),
      load: async ({ answers }) => {
        if (answers) await settings.setWantsAnswers(true)
        models.load(answers ? ['passages', 'questions'] : ['passages'])
        return modelsStatus()
      },
      setPaused: ({ paused }) => {
        if (paused) models.pause()
        else models.goOn()
        return modelsStatus()
      },
      remove: async ({ model }) => {
        // The model for the answers is of no use alone; one that is there already stays all the same.
        if (model === 'questions' || !models.has('questions')) {
          await settings.setWantsAnswers(false)
          questions.stop()
          await models.remove('questions')
        }
        if (model === 'passages') await models.remove('passages')
        return modelsStatus()
      },
      clear: async () => {
        await settings.setWantsAnswers(false)
        await settings.setPassages({ on: false, collections: [], paused: false })
        await passages.choose(settings.passagesKept())
        await questions.clear()
        await passages.clear()
        await models.remove('questions')
        await models.remove('passages')
        return modelsStatus()
      },
      pickProgram: async ({ title }) => {
        const path = await pickProgram(title)
        const right = path !== null && isReader(path)
        if (right) await settings.setReaderProgram(path)
        return {
          picked: path === null ? 'no' : right ? 'yes' : 'other',
          status: await modelsStatus(),
        }
      },
    },
    zotero: {
      status: () => zotero.status(),
      setOn: async ({ on }) => {
        await settings.setZoteroOn(on)
        await zotero.switch(on)
        return zotero.status()
      },
      look: async () => {
        await zotero.look()
        return zotero.status()
      },
      library: () => zotero.library(host.session().library().entries),
      used: async ({ paths, wording }) => {
        const read = unwrap(await host.session().readSheets(paths))
        const sheets = read.map((one) => ({ ...one, content: textInDocument(one.content) }))
        return zotero.used(host.session().library().entries, sheets, new Map(wording))
      },
      show: async (what) => ({ shown: await showZotero(what) }),
      setPage: async ({ file, page, mark }) => {
        await zotero.setPage(file, page, mark)
        return {}
      },
      collections: () => ({
        groups: host.root === null ? {} : settings.zoteroCollections(host.root),
      }),
      setCollection: async ({ group, collection }) => {
        if (host.root !== null) await settings.setZoteroCollection(host.root, group, collection)
        return {}
      },
      picture: async ({ key }) => {
        const bytes = await zotero.picture(key, 'row')
        return { url: bytes && dataUrl(bytes) }
      },
      addPicture: async ({ key, work, page }) => {
        const bytes = await zotero.picture(key, 'print')
        if (!bytes) return { path: null }
        return unwrap(await host.session().addPicture('text', pictureName(work, page, key), bytes))
      },
      printPicture: async ({ path }) => {
        const session = host.session()
        const own = await session.excerptPicture(path)
        const key = pictureKey(path)
        const printed = key && isExcerptPicture(path) ? await zotero.picture(key, 'print') : null
        const bytes = printed ?? own
        if (!bytes || host.session() !== session) return { path: null, small: false }
        const added = unwrap(await session.addPicture('text', basename(path), bytes))
        return { ...added, small: !printed }
      },
      work: ({ work }) => {
        const { works } = zotero.library(host.session().library().entries)
        return { work: works.find((one) => one.key === work) ?? null }
      },
      passages: async ({ work, keys }) => {
        const session = host.session()
        const { entries } = session.library()
        const { language } = snapshotOrThrow()
        return zotero.passages(entries, work, keys, language, savePicture(session, work))
      },
      page: async ({ keys, step }) => {
        const shown = await zotero.page(keys, step)
        if (!shown) return { page: null }
        const { png, ...page } = shown
        return { page: { ...page, url: dataUrl(png) } }
      },
      hasPdf: async ({ work }) => ({
        pdf: await zotero.hasPdf(host.session().library().entries, work),
      }),
      citedPage: async (asked) => {
        const answer = await zotero.citedPage(host.session().library().entries, asked)
        if (answer.state !== 'page') return answer
        const { shown, ...found } = answer
        const { png, ...page } = shown
        return { ...found, page: { ...page, url: dataUrl(png) } }
      },
    },
    app: {
      openExternal: async ({ url }) => {
        if (!isAllowedExternalUrl(url))
          throw new IpcFailure('forbidden', 'This address cannot be opened')
        await openExternal(url)
        return {}
      },
      copyText: async ({ text }) => {
        await copyText(text)
        return {}
      },
      popupMenu: ({ items, x, y }) => popupMenu(items, { x, y }),
      setMenu: (menu) => {
        setMenu(menu)
        return {}
      },
      setAppearance: ({ theme }) => {
        setAppearance(theme)
        return {}
      },
      setWindowMode: ({ launcher, roomy }) => {
        setWindowMode(launcher, roomy)
        return {}
      },
      about: () => about(),
      revealLog: () => {
        revealLog()
        return {}
      },
      viewSettings: () => ({
        theme: settings.appTheme(),
        values: readableViewValues(settings.viewSettings()),
      }),
      setViewSettings: async ({ values }) => {
        if (!(await settings.setViewSettings(values)))
          throw new IpcFailure('invalid_request', 'More settings than the app keeps')
        return {}
      },
      launchBehavior: () => ({ reopenLast: settings.reopensLastProject() }),
      setLaunchBehavior: async ({ reopenLast }) => {
        await settings.setReopenLastProject(reopenLast)
        return {}
      },
      windowChrome: () => windowChrome(),
      flushStarted: ({ pending }) => {
        flushStarted(pending)
        return {}
      },
      flushDone: ({ unsaved }) => {
        flushDone(unsaved ?? null)
        return {}
      },
    },
    project: {
      current: () => ({ snapshot: host.snapshot() }),
      create: async ({ language, dialogTitle }) => ({
        snapshot: await host.pickAndCreate(language, dialogTitle),
      }),
      open: async ({ dialogTitle }) => ({ snapshot: await host.pickAndOpen(dialogTitle) }),
      openRecent: async ({ path }) => ({ snapshot: await host.openPath(path) }),
      close: async () => {
        await host.close()
        return {}
      },
      openExample: ({ language, choice }) => host.openExample(language, choice),
      recent: () => {
        const folders = computerFolders()
        return {
          projects: settings
            .recentProjects()
            .map((recent) => ({ ...recent, place: whereabouts(recent.path, folders) })),
        }
      },
      place: () => ({ place: host.root === null ? null : settings.projectPlace(host.root) }),
      setPlace: async (place) => {
        if (host.root !== null) await settings.setProjectPlace(host.root, place)
        return {}
      },
      createSheet: async ({ parent, name, after }) => {
        const { path } = unwrap(await host.session().createSheet(parent, name, after))
        return { path, snapshot: snapshotOrThrow() }
      },
      createGroup: async ({ parent, name }) => {
        const { path } = unwrap(await host.session().createGroup(parent, name))
        return { path, snapshot: snapshotOrThrow() }
      },
      rename: async ({ path, name }) => {
        const result = unwrap(await host.session().rename(path, name))
        return { path: result.path, snapshot: snapshotOrThrow() }
      },
      move: async ({ path, toParent, index }) => {
        const result = unwrap(await host.session().move(path, toParent, index))
        return { path: result.path, snapshot: snapshotOrThrow() }
      },
      remove: async ({ path }) => {
        unwrap(await host.session().remove(path))
        return { snapshot: snapshotOrThrow() }
      },
      reveal: ({ path }) => {
        reveal(host.itemPath(path))
        return {}
      },
      setItem: async ({ path, ...patch }) => {
        const settingsPatch: Partial<
          Pick<ItemSettings, 'status' | 'goal' | 'export' | 'icon' | 'color' | 'label'>
        > = {}
        if ('status' in patch) settingsPatch.status = patch.status ?? undefined
        if ('goal' in patch) settingsPatch.goal = patch.goal ?? undefined
        if ('export' in patch) settingsPatch.export = patch.export ?? undefined
        if ('icon' in patch) settingsPatch.icon = patch.icon ?? undefined
        if ('color' in patch) settingsPatch.color = patch.color ?? undefined
        if ('label' in patch) settingsPatch.label = patch.label ?? undefined
        unwrap(await host.session().setItem(path, settingsPatch))
        return { snapshot: snapshotOrThrow() }
      },
      createSlot: async ({ slot }) => {
        const { path } = unwrap(await host.session().createSlotSheet(slot))
        return { path, snapshot: snapshotOrThrow() }
      },
      createExcerpt: async ({ work }) => {
        const session = host.session()
        const there = session.excerptOf(work)
        if (there !== null)
          return {
            path: there,
            snapshot: snapshotOrThrow(),
            made: false,
            empty: false,
            pictures: 0,
          }
        const { entries } = session.library()
        const { language } = snapshotOrThrow()
        const save = savePicture(session, work)
        const { text, left, empty } = await zotero.excerpt(entries, work, language, save)
        // Another project may have been opened meanwhile.
        if (host.session() !== session) throw new IpcFailure('no_project', 'The project was closed')
        const { path } = unwrap(await session.createExcerpt(work, text))
        return { path, snapshot: snapshotOrThrow(), made: true, empty, pictures: left }
      },
      createScrapsheet: async ({ parent, title }) => {
        const { path } = unwrap(await host.session().createScrapsheet(parent, title))
        return { path, snapshot: snapshotOrThrow() }
      },
      sortPassage: async ({ path, source, section }) => host.sortPassage(path, source, section),
      setTitelei: async (patch) => {
        unwrap(await host.session().setTitelei(patch))
        return { snapshot: snapshotOrThrow() }
      },
      setTitle: async ({ title }) => {
        unwrap(await host.session().setProjectTitle(title))
        const snapshot = snapshotOrThrow()
        if (host.root) await settings.addRecent({ path: host.root, title: snapshot.title })
        return { snapshot }
      },
      setLanguage: async ({ language }) => {
        unwrap(await host.session().setLanguage(language))
        return { snapshot: snapshotOrThrow() }
      },
      setQuoteBlockMarks: async ({ blockMarks }) => {
        unwrap(await host.session().setQuoteBlockMarks(blockMarks))
        return { snapshot: snapshotOrThrow() }
      },
      setQuoteStyle: async ({ style }) => {
        unwrap(await host.session().setQuoteStyle(style))
        return { snapshot: snapshotOrThrow() }
      },
      setProofing: async (patch) => {
        unwrap(await host.session().setProofing(patch))
        return { snapshot: snapshotOrThrow() }
      },
      setGoal: async ({ words }) => {
        unwrap(await host.session().setProjectGoal(words))
        return { snapshot: snapshotOrThrow() }
      },
      setFootnoteRestart: async ({ restart }) => {
        unwrap(await host.session().setFootnoteRestart(restart))
        return { snapshot: snapshotOrThrow() }
      },
      removeMissing: async ({ path }) => {
        unwrap(await host.session().removeMissing(path))
        return { snapshot: snapshotOrThrow() }
      },
      relink: async ({ missingPath, targetPath }) => {
        unwrap(await host.session().relink(missingPath, targetPath))
        return { snapshot: snapshotOrThrow() }
      },
      readSheet: async ({ path }) => ({ content: unwrap(await host.session().readSheet(path)) }),
      readSheets: async ({ paths }) => ({ sheets: unwrap(await host.session().readSheets(paths)) }),
      chooseImage: async ({ dialogTitle, filterName }) => ({
        path: await host.chooseImage(dialogTitle, filterName),
      }),
      addBibliography: async ({ dialogTitle, filterName }) => ({
        snapshot: await host.addBibliography(dialogTitle, filterName),
      }),
      removeBibliography: async ({ path }) => {
        await host.removeBibliography(path)
        return { snapshot: snapshotOrThrow() }
      },
      setBibliographyList: async ({ path, list }) => {
        unwrap(await host.session().setBibliographyList(path, list))
        return { snapshot: snapshotOrThrow() }
      },
      relinkBibliography: async ({ path, dialogTitle, filterName }) => ({
        snapshot: await host.relinkBibliography(path, dialogTitle, filterName),
      }),
      revealBibliography: ({ path }) => {
        reveal(host.bibliographyPath(path))
        return {}
      },
      readBibliography: () => host.session().library(),
      renderMath: ({ source, display, font }) => math.render(source, display, font),
      addImage: async ({ name, data }) => unwrap(await host.session().addAsset(name, data)),
      writeSheet: async ({ path, content, base, overwrite }) => {
        const written = await host.session().writeSheet(path, content, { base, overwrite })
        if (!written.ok) host.folderMayBeGone()
        const { words, footnoteWords, kept } = unwrap(written)
        return { words, footnoteWords, kept }
      },
    },
    export: {
      info: ({ selection, marks }) => exporter.info(selection, marks),
      numbering: async () => {
        const { numbering, supplements, captionSeparators, page } = await exporter.numbering()
        return {
          formats: [...numbering.formats],
          depth: numbering.depth,
          separator: numbering.separator,
          supplements: { ...supplements },
          captionSeparators: { ...captionSeparators },
          page: { ...page },
        }
      },
      // The project as it is when a PDF is made is kept as a version.
      preview: ({ profile, selection, sample }) => exporter.preview(profile, selection, sample),
      saveProfile: async ({ profile }) => {
        await exporter.saveProfile(profile)
        return {}
      },
      thumbnail: ({ template, language }) => exporter.thumbnail(template, language),
      addStyle: async ({ dialogTitle, filterName }) => ({
        style: await exporter.addStyle(dialogTitle, filterName),
      }),
      saveTypstFolder: (request) => exporter.saveTypstFolder(request),
      run: async (request) => {
        await host.takeVersion('export')
        const result = await exporter.run(request)
        if (result.ok) exported = result.path
        return result
      },
      // Only the file the last export wrote: the page names no path.
      show: async ({ how }) => {
        if (exported === null) return { shown: false }
        if (how === 'open') return { shown: await openFile(exported) }
        reveal(exported)
        return { shown: true }
      },
    },
    pandoc: {
      info: () => pandoc.info(),
      keep: async ({ format, ...choice }) => {
        await pandoc.keep(format, choice)
        return {}
      },
      check: (request) => pandoc.check(request),
      look: (request) => pandoc.look(request),
      pattern: (request) => pandoc.pattern(request),
      // The project as it is when it is exported is kept as a version.
      run: async (request) => {
        await host.takeVersion('export')
        const result = await pandoc.run(request)
        if (result.ok) written = result.path
        return result
      },
      cancel: () => {
        pandoc.cancel()
        return {}
      },
      show: async ({ how, look }) => {
        const file = look ? pandoc.lookPath(look) : written
        if (file === null) return { shown: false }
        if (how === 'open' && !look) return { shown: await openFile(file) }
        reveal(file)
        return { shown: true }
      },
    },
    importing: {
      // The importer takes a version of the project before it writes.
      run: (request) => importer.run(request),
      goOn: ({ read }) => importer.goOn(read),
      cancel: () => {
        importer.cancel()
        return {}
      },
    },
    templates: {
      list: () => templates.list(),
      get: ({ id }) => templates.get(id),
      create: async ({ baseId, name }) => ({ id: await templates.create(baseId, name) }),
      rename: async ({ id, name }) => {
        await templates.rename(id, name)
        return {}
      },
      remove: async ({ id }) => {
        await templates.remove(id)
        return {}
      },
      exportFile: async ({ id, dialogTitle, filterName, fileName }) => ({
        path: await templates.exportFile(id, dialogTitle, filterName, fileName),
      }),
      importFile: async ({ dialogTitle, filterName }) => ({
        id: await templates.importFile(dialogTitle, filterName),
      }),
      setOption: async ({ id, option, default: value, hidden }) => ({
        options: await templates.setOption(id, option, {
          ...(value !== undefined ? { default: value } : {}),
          ...(hidden !== undefined ? { hidden } : {}),
        }),
      }),
      addTypst: ({ source, name }) => templates.addTypst(source, name),
      addTypstFolder: async ({ dialogTitle, name }) => ({
        id: await templates.addTypstFolder(dialogTitle, name),
      }),
      setMain: async ({ id, text }) => {
        await templates.setMain(id, text)
        return {}
      },
      resetMain: async ({ id }) => ({ main: await templates.resetMain(id) }),
      set: async ({ id, element, prop, value }) => ({
        overrides: await templates.set(id, element, prop, value),
      }),
      setMany: async ({ id, changes }) => ({ overrides: await templates.setMany(id, changes) }),
    },
    history: {
      list: ({ limit }) => host.versions(limit),
      changes: async ({ versions }) => ({ changes: await host.versionChanges(versions) }),
      of: async ({ path, ids, before }) => ({ versions: await host.versionsOf(path, ids, before) }),
      files: ({ id }) => host.versionFiles(id),
      compare: ({ id, path }) => host.compareVersion(id, path),
      save: async ({ name }) => ({ version: await host.nameVersion(name) }),
      restore: async ({ id, path }) => ({ snapshot: await host.restoreVersion(id, path) }),
      restoreAll: ({ id, removeNew }) => host.restoreAllFromVersion(id, removeNew),
      setEnabled: async ({ enabled }) => ({ snapshot: await host.setHistoryEnabled(enabled) }),
    },
    conflicts: {
      list: async () => ({ conflicts: await host.conflicts() }),
      compare: ({ path }) => host.compareConflict(path),
      resolve: ({ path, keep }) => host.resolveConflict(path, keep),
    },
    backup: {
      status: () => host.backupStatus(),
      chooseFolder: async ({ dialogTitle }) => ({
        ...(await host.chooseBackupFolder(dialogTitle)),
        status: await host.backupStatus(),
      }),
      disable: async () => {
        await host.disableBackup()
        return host.backupStatus()
      },
      run: async () => {
        const result = await host.runBackup(true)
        return { result, status: await host.backupStatus() }
      },
      list: async () => ({ files: await host.backups() }),
      restore: async ({ name, dialogTitle }) => {
        const snapshot = await host.restoreBackupByName(name, dialogTitle)
        return { snapshot, path: snapshot ? host.root : null }
      },
      restoreFile: async ({ fileDialogTitle, filterName, folderDialogTitle }) => {
        const snapshot = await host.restoreBackupFromFile(
          fileDialogTitle,
          filterName,
          folderDialogTitle,
        )
        return { snapshot, path: snapshot ? host.root : null }
      },
      reveal: async ({ name }) => {
        reveal(await host.backupPath(name))
        return {}
      },
    },
    search: {
      find: async ({ options, paths }) => unwrap(await host.session().searchSheets(paths, options)),
      replace: ({ options, replacement, paths, versionName, wordsOnly }) =>
        host.replaceInSheets(paths, options, replacement, versionName, wordsOnly),
    },
    thesaurus: {
      synonyms: (request) => synonyms(request),
    },
    proof: {
      start: async () => ({ state: await proof.start() }),
      check: (request) => proof.check(request),
      words: () => dictionaryWords(),
      addWord: async ({ scope, word }) => {
        if (scope === 'personal') await settings.addPersonalWord(word)
        else unwrap(await host.session().addDictionaryWord(word))
        return dictionaryWords()
      },
    },
  }
}
