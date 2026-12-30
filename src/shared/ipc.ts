/**
 * The IPC contract. Every call between renderer and main is declared exactly once, here:
 * channel, request schema, response schema. From this single declaration
 *   - the preload API is generated (`buildApi`),
 *   - the main process registers and validates its handlers (`src/main/ipc`),
 *   - the renderer gets typed methods such as `window.api.project.open(...)`.
 *
 * `shared` imports nothing from the other layers. The preload bundles it, so keep it free of
 * Node and Electron APIs.
 */
import { z } from 'zod'
import {
  askPassagesSchema,
  chosenCollectionsSchema,
  collectionChoicesSchema,
  foundWorksSchema,
  passagesStatusSchema,
} from './passages'
import { modelIdSchema, modelsStatusSchema } from './models'
import {
  lookQuestionsSchema,
  oneQuestionSchema,
  questionEntriesSchema,
  questionEntrySchema,
  questionsStatusSchema,
} from './questions'
import {
  exportInfoSchema,
  headingNumberingSchema,
  exportPreviewSchema,
  exportRequestSchema,
  exportSelectionSchema,
  exportResultSchema,
  marksSchema,
  pandocCheckSchema,
  pandocChoiceSchema,
  pandocFormatSchema,
  pandocInfoSchema,
  pandocRequestSchema,
  pandocResultSchema,
  profileSchema,
  thumbnailSchema,
  typstFolderRequestSchema,
  typstFolderResultSchema,
} from './export'
import {
  mainFileSchema,
  optionDetailSchema,
  setsSchema,
  templateDetailSchema,
  templateEntrySchema,
  templateFileSchema,
} from './templates'
import { synonymRequestSchema, synonymResultSchema } from './thesaurus'
import { importRequestSchema, importResultSchema } from './import'
import { backupFileSchema, backupResultSchema, backupStatusSchema } from './backup'
import { versionChangesSchema, versionFileSchema, versionSchema } from './history'
import { conflictChoiceSchema, conflictComparisonSchema, conflictCopySchema } from './conflicts'
import {
  appMenuSchema,
  menuCommandSchema,
  popupMenuRequestSchema,
  popupMenuResultSchema,
} from './menu'
import {
  authorSchema,
  projectChangedSchema,
  recentSchema,
  snapshotSchema,
  statusSchema,
  titeleiSlotSchema,
  workListSchema,
} from './project'
import {
  proofCheckRequestSchema,
  proofCheckResultSchema,
  proofStateSchema,
  proofWordsSchema,
} from './proof'
import { viewValuesSchema } from './settings'
import {
  markedLibrarySchema,
  zoteroAddedPictureSchema,
  zoteroAddPictureSchema,
  zoteroFoundSchema,
  zoteroPagePictureRequestSchema,
  zoteroPagePictureSchema,
  zoteroCitedPageRequestSchema,
  zoteroCitedPageSchema,
  zoteroHasPdfSchema,
  zoteroPageRequestSchema,
  zoteroPassagesRequestSchema,
  zoteroPassagesSchema,
  zoteroWorkRequestSchema,
  zoteroWorkSchema,
  zoteroPictureRequestSchema,
  zoteroPictureSchema,
  zoteroPrintedPictureSchema,
  zoteroPrintPictureSchema,
  zoteroShowSchema,
  zoteroStatusSchema,
} from './zotero'

export const IPC_API_VERSION = 1

// ---------------------------------------------------------------------------------------------
// Results: errors cross the boundary as typed objects, never as thrown exceptions or stack traces.
// ---------------------------------------------------------------------------------------------

export type IpcErrorCode =
  | 'invalid_request'
  | 'forbidden'
  | 'internal'
  // Domain errors, thrown by handlers as `IpcFailure`:
  | 'no_project'
  | 'not_a_project'
  | 'already_a_project'
  | 'manifest_invalid'
  | 'manifest_version'
  | 'invalid_name'
  | 'invalid_path'
  | 'invalid_move'
  | 'exists'
  | 'not_found'
  | 'not_an_image'
  | 'too_large'
  | 'not_a_bibliography'
  | 'not_a_citation_style'
  | 'dependent_citation_style'
  | 'conflict'
  | 'not_a_template'
  | 'unknown_base'
  | 'not_a_backup'
  | 'version_failed'
  | 'zotero_closed'
  | 'linked_build'
  | 'link_outside'
  | 'io'

export interface IpcError {
  code: IpcErrorCode
  message: string
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: IpcError }

/** Thrown by a handler for an expected failure. Its code and message reach the renderer as a typed
 * result; any other thrown error becomes a generic 'internal' result. */
export class IpcFailure extends Error {
  /** `cause` is for the log of the main process: only the code and the message reach the page. */
  constructor(
    readonly code: IpcErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options)
  }
}

export const ok = <T>(value: T): Result<T> => ({ ok: true, value })
export const err = (code: IpcErrorCode, message: string): Result<never> => ({
  ok: false,
  error: { code, message },
})

// ---------------------------------------------------------------------------------------------
// Declaration helpers
// ---------------------------------------------------------------------------------------------

export interface InvokeDef<Req extends z.ZodType = z.ZodType, Res extends z.ZodType = z.ZodType> {
  readonly channel: string
  readonly request: Req
  readonly response: Res
}

export const defineInvoke = <Req extends z.ZodType, Res extends z.ZodType>(
  channel: string,
  request: Req,
  response: Res,
): InvokeDef<Req, Res> => ({ channel, request, response })

/** A message pushed from the main process to the renderer. */
export interface EventDef<Payload extends z.ZodType = z.ZodType> {
  readonly event: string
  readonly payload: Payload
}

export const defineEvent = <Payload extends z.ZodType>(
  event: string,
  payload: Payload,
): EventDef<Payload> => ({ event, payload })

interface InvokeTree {
  readonly [key: string]: InvokeDef | InvokeTree
}
interface EventTree {
  readonly [key: string]: EventDef | EventTree
}

const isInvokeDef = (node: InvokeDef | InvokeTree): node is InvokeDef =>
  typeof node.channel === 'string'
const isEventDef = (node: EventDef | EventTree): node is EventDef => typeof node.event === 'string'

// ---------------------------------------------------------------------------------------------
// The contract. Add new methods here and nowhere else.
// ---------------------------------------------------------------------------------------------

const relPath = z.string().max(1000)
const name = z.string().max(200)
const empty = z.object({}).strict()

/** The app's theme; `system` follows the system's light or dark appearance. */
const appTheme = z.enum(['light', 'dark', 'sepia', 'system'])
/** A project snapshot, or null when the writer cancelled a dialog. */
const maybeSnapshot = z.object({ snapshot: snapshotSchema.nullable() }).strict()
/** A place in a project: a group, maybe a sheet, maybe the caret in it. */
const placeSchema = z
  .object({
    group: relPath,
    sheet: relPath.nullable(),
    caret: z.number().int().min(0).nullable(),
  })
  .strict()
const withSnapshot = z.object({ snapshot: snapshotSchema }).strict()
/** A query of find and replace (`SearchOptions` of the core). */
const searchOptionsSchema = z
  .object({
    query: z.string().max(2000),
    caseSensitive: z.boolean(),
    wholeWord: z.boolean(),
    regexp: z.boolean(),
    asRead: z.boolean().optional(),
  })
  .strict()
/** A restored backup: the project that was opened and the folder it was unpacked to, or nulls if cancelled. */
const restoredSchema = z
  .object({ snapshot: snapshotSchema.nullable(), path: z.string().nullable() })
  .strict()
const withPathAndSnapshot = z.object({ path: z.string(), snapshot: snapshotSchema }).strict()
const language = z.enum(['de', 'en'])
/** The window's frame: whether the traffic lights sit in the toolbar, and whether it is full screen. */
const windowChromeSchema = z.object({ inset: z.boolean(), fullscreen: z.boolean() }).strict()
const bibName = z.object({ family: z.string(), given: z.string(), literal: z.boolean() }).strict()
/** The works of the bibliography file, and what could not be read in it. */
const bibliographySchema = z
  .object({
    entries: z.array(
      z
        .object({
          key: z.string(),
          type: z.string(),
          authors: z.array(bibName),
          editors: z.array(bibName),
          etAl: z.boolean(),
          year: z.string().nullable(),
          title: z.string().nullable(),
          container: z.string().nullable(),
          details: z
            .object({
              journal: z.string().optional(),
              booktitle: z.string().optional(),
              publisher: z.string().optional(),
              place: z.string().optional(),
              volume: z.string().optional(),
              number: z.string().optional(),
              pages: z.string().optional(),
              edition: z.string().optional(),
              school: z.string().optional(),
              doi: z.string().optional(),
              url: z.string().optional(),
            })
            .strict()
            .optional(),
          shortForm: z.string().optional(),
          noEdition: z.literal(true).optional(),
          list: workListSchema.optional(),
        })
        .strict(),
    ),
    problems: z.array(
      z
        .object({
          kind: z.enum(['unclosed', 'no_key', 'duplicate', 'bad_key', 'unreadable']),
          line: z.number().int(),
          key: z.string().optional(),
          file: z.string().optional(),
        })
        .strict(),
    ),
  })
  .strict()
/** A question the main process asks before a window closes with text that is not on disk, in the writer's language. */
const unsavedQuestion = z
  .object({
    message: z.string().max(300),
    detail: z.string().max(1000),
    cancel: z.string().max(100),
    discard: z.string().max(100),
  })
  .strict()
/**
 * The drawing of one formula, or why there is none. A formula that does not compile is not an IPC
 * failure: it comes back as data, to show next to the text field.
 */
const mathResult = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      svg: z.string().max(2_000_000),
      width: z.number(),
      height: z.number(),
      baseline: z.number().nullable(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      reason: z.enum(['invalid', 'code', 'too_long', 'unavailable', 'busy']),
      message: z.string().max(2000),
      at: z.number().int().nullable().optional(),
    })
    .strict(),
])

export const ipc = {
  app: {
    /** Opens a web address in the system browser. Only https and mailto are allowed. */
    openExternal: defineInvoke(
      'app:open-external',
      z.object({ url: z.string().max(2000) }).strict(),
      empty,
    ),
    /** Puts a text on the system's clipboard (the page itself may not: every permission is refused). */
    copyText: defineInvoke(
      'app:copy-text',
      z.object({ text: z.string().max(200_000) }).strict(),
      empty,
    ),
    /**
     * The renderer's first answer to `app.flushRequested`, sent at once: it has begun to write
     * unsaved text. The main process then waits for the writing as long as a slow disk takes.
     * `pending` is the question it asks if the writing does not end in that time; null when
     * nothing is unsaved.
     */
    flushStarted: defineInvoke(
      'app:flush-started',
      z.object({ pending: unsavedQuestion.nullable() }).strict(),
      empty,
    ),
    /**
     * The renderer answers `app.flushRequested` with this once unsaved text is written. When some
     * could not be written, `unsaved` holds the question the main process asks before the window
     * closes (in the writer's language): go back to the text, or close and lose the changes.
     */
    flushDone: defineInvoke(
      'app:flush-done',
      z.object({ unsaved: unsavedQuestion.nullable().optional() }).strict(),
      empty,
    ),
    /** Shows a context menu as the system's own, and answers with the item chosen (null if none). */
    popupMenu: defineInvoke('app:popup-menu', popupMenuRequestSchema, popupMenuResultSchema),
    /** Sets the menu bar (macOS; elsewhere there is none). */
    setMenu: defineInvoke('app:set-menu', appMenuSchema, empty),
    /** The app's theme, for the window's own parts (traffic lights, native menus) and the next start;
     * `system` follows the system's light or dark appearance. */
    setAppearance: defineInvoke(
      'app:set-appearance',
      z.object({ theme: appTheme }).strict(),
      empty,
    ),
    /**
     * What the window keeps from one start to the next (`shared/settings.ts`), read once when the
     * page loads, before it draws. `theme` is the one the main process knows of itself
     * (`setAppearance`).
     */
    viewSettings: defineInvoke(
      'app:view-settings',
      empty,
      z.object({ theme: appTheme.nullable(), values: viewValuesSchema }).strict(),
    ),
    /** Saves some of these values; null takes one out. */
    setViewSettings: defineInvoke(
      'app:set-view-settings',
      z.object({ values: viewValuesSchema }).strict(),
      empty,
    ),
    /** What the app does at the start: open the project that was open last, or show the welcome screen. */
    launchBehavior: defineInvoke(
      'app:launch-behavior',
      empty,
      z.object({ reopenLast: z.boolean() }).strict(),
    ),
    setLaunchBehavior: defineInvoke(
      'app:set-launch-behavior',
      z.object({ reopenLast: z.boolean() }).strict(),
      empty,
    ),
    /** What the About tab shows: the version, and the notices of the software shipped with the app. */
    about: defineInvoke(
      'app:about',
      empty,
      z.object({ version: z.string().max(100), notices: z.string().max(2_000_000) }).strict(),
    ),
    /** Shows the app's log file in the file manager, to send it along with a report of a problem. */
    revealLog: defineInvoke('app:reveal-log', empty, empty),
    /** The window is the small fixed launcher while no project is open, and the project's window
     * otherwise. The launcher is larger while a dialog needs the room (`roomy`: the settings). */
    setWindowMode: defineInvoke(
      'app:set-window-mode',
      z.object({ launcher: z.boolean(), roomy: z.boolean() }).strict(),
      empty,
    ),
    /** How the window is framed: on macOS the title bar is merged with the toolbar (`inset`). */
    windowChrome: defineInvoke('app:window-chrome', empty, windowChromeSchema),
  },
  project: {
    /** The open project, if any. Used when the renderer starts, because a project may already be
     * open (reopened at launch). */
    current: defineInvoke('project:current', empty, maybeSnapshot),
    /**
     * Where the writer was in the open project when it was last left on this computer (the group
     * listed, the sheet in the editor, the caret as the editor counts), or null: not known.
     */
    place: defineInvoke(
      'project:place',
      empty,
      z.object({ place: placeSchema.nullable() }).strict(),
    ),
    /** Keeps where the writer is in the open project, for the next time it is opened here. */
    setPlace: defineInvoke('project:set-place', placeSchema, empty),
    /** Shows the system dialog for a new project folder. `dialogTitle` comes from the i18n layer. */
    create: defineInvoke(
      'project:create',
      z.object({ language, dialogTitle: z.string().max(200) }).strict(),
      maybeSnapshot,
    ),
    /** Shows the system dialog to pick an existing project folder. */
    open: defineInvoke(
      'project:open',
      z.object({ dialogTitle: z.string().max(200) }).strict(),
      maybeSnapshot,
    ),
    openRecent: defineInvoke(
      'project:open-recent',
      z.object({ path: z.string().max(4000) }).strict(),
      withSnapshot,
    ),
    /** Opens a copy of the example project that comes with the app. */
    openExample: defineInvoke(
      'project:open-example',
      z
        .object({
          language: z.enum(['de', 'en']),
          /** The answer to "you changed the example": go on with the copy, or make a new one. */
          choice: z.enum(['continue', 'fresh']).optional(),
        })
        .strict(),
      z.union([
        z.object({ status: z.literal('opened'), snapshot: snapshotSchema }).strict(),
        z.object({ status: z.literal('modified') }).strict(),
      ]),
    ),
    close: defineInvoke('project:close', empty, empty),
    recent: defineInvoke(
      'project:recent',
      empty,
      z
        .object({
          projects: z.array(recentSchema),
        })
        .strict(),
    ),
    createSheet: defineInvoke(
      'project:create-sheet',
      // Without a name the sheet gets a generated file name. `after` is an item of the same
      // folder the sheet goes right behind; without it the sheet is the folder's last.
      z.object({ parent: relPath, name: name.optional(), after: relPath.optional() }).strict(),
      withPathAndSnapshot,
    ),
    createGroup: defineInvoke(
      'project:create-group',
      z.object({ parent: relPath, name }).strict(),
      withPathAndSnapshot,
    ),
    rename: defineInvoke(
      'project:rename',
      z.object({ path: relPath, name }).strict(),
      withPathAndSnapshot,
    ),
    move: defineInvoke(
      'project:move',
      z
        .object({ path: relPath, toParent: relPath, index: z.number().int().min(0).optional() })
        .strict(),
      withPathAndSnapshot,
    ),
    /** Moves to the system trash. */
    remove: defineInvoke('project:remove', z.object({ path: relPath }).strict(), withSnapshot),
    /** Shows a sheet's file or a group's folder in the system's file manager. */
    reveal: defineInvoke('project:reveal', z.object({ path: relPath }).strict(), empty),
    /** `null` resets a value to its default. */
    setItem: defineInvoke(
      'project:set-item',
      z
        .object({
          path: relPath,
          status: statusSchema.nullable().optional(),
          goal: z.number().int().min(1).nullable().optional(),
          export: z.boolean().nullable().optional(),
          icon: z
            .string()
            .regex(/^[a-z0-9-]{1,32}$/)
            .nullable()
            .optional(),
          color: z
            .string()
            .regex(/^[a-z]{1,16}$/)
            .nullable()
            .optional(),
          /** What the row of all sheets (the empty path) says; null for the app's own name. */
          label: z.string().trim().min(1).max(100).nullable().optional(),
        })
        .strict(),
      withSnapshot,
    ),
    /** Makes the sheet of a slot of the Titelei (abstract, dedication, preface, acknowledgements). */
    createSlot: defineInvoke(
      'project:create-slot',
      z.object({ slot: titeleiSlotSchema }).strict(),
      withPathAndSnapshot,
    ),
    /**
     * Makes the excerpt of a work of the literature, from its marks in Zotero if it has any, or
     * names the one it has. `empty`: it has nothing in it yet. `pictures` counts the pictures that could not be taken.
     */
    createExcerpt: defineInvoke(
      'project:create-excerpt',
      z.object({ work: z.string().min(1).max(300) }).strict(),
      withPathAndSnapshot.extend({ made: z.boolean(), empty: z.boolean(), pictures: z.number() }),
    ),
    /** Makes a scrapsheet with a heading to sort passages into. */
    createScrapsheet: defineInvoke(
      'project:create-scrapsheet',
      z.object({ parent: relPath, title: z.string().trim().min(1).max(200) }).strict(),
      withPathAndSnapshot,
    ),
    /**
     * Sorts a passage (`source`, as its excerpt has it) into a sheet, at the end of a section: one
     * the sheet has, a new one with the words of `heading`, or none. `at`: where it stands then.
     */
    sortPassage: defineInvoke(
      'project:sort-passage',
      z
        .object({
          path: relPath,
          source: z.string().min(1).max(500_000),
          section: z
            .union([
              z.object({ title: z.string().max(400), at: z.number().int().min(0) }).strict(),
              z.object({ heading: z.string().trim().min(1).max(200) }).strict(),
            ])
            .nullable(),
        })
        .strict(),
      withSnapshot.extend({ at: z.number() }),
    ),
    /** Changes the title page fields; what is not given stays. */
    setTitelei: defineInvoke(
      'project:set-titelei',
      z
        .object({
          subtitle: z.string().max(300).optional(),
          authors: z.array(authorSchema).max(30).optional(),
          date: z.string().max(10).optional(),
          version: z.string().max(300).optional(),
          head: z.string().max(4000).optional(),
          foot: z.string().max(4000).optional(),
          image: z.string().max(300).optional(),
        })
        .strict(),
      withSnapshot,
    ),
    /** Renames the project (its title in project.toml), not its folder. */
    setTitle: defineInvoke(
      'project:set-title',
      z.object({ title: z.string().max(200) }).strict(),
      withSnapshot,
    ),
    /** The project's word goal; null takes it away. A group's or sheet's goal is `setItem`. */
    setGoal: defineInvoke(
      'project:set-goal',
      z.object({ words: z.number().int().min(1).max(10_000_000).nullable() }).strict(),
      withSnapshot,
    ),
    /** How footnotes are numbered: continuous, or restarting at each level-1 heading. */
    setFootnoteRestart: defineInvoke(
      'project:set-footnote-restart',
      z.object({ restart: z.enum(['continuous', 'chapter']) }).strict(),
      withSnapshot,
    ),
    /** The language of the text, one the app has its own words for. */
    setLanguage: defineInvoke(
      'project:set-language',
      z.object({ language: z.enum(['de', 'en']) }).strict(),
      withSnapshot,
    ),
    /** Whether block quotes get quotation marks (the marks come from the project language). */
    setQuoteBlockMarks: defineInvoke(
      'project:set-quote-block-marks',
      z.object({ blockMarks: z.boolean() }).strict(),
      withSnapshot,
    ),
    /** The kind of quotation marks (`auto`: those of the project language). */
    setQuoteStyle: defineInvoke(
      'project:set-quote-style',
      z
        .object({
          style: z.enum([
            'auto',
            'de',
            'de-guillemets',
            'ch',
            'fr',
            'en',
            'en-single',
            'sv',
            'pl',
            'ja',
          ]),
        })
        .strict(),
      withSnapshot,
    ),
    /** Spelling and grammar settings of the project. A missing field stays as it is. */
    setProofing: defineInvoke(
      'project:set-proofing',
      z
        .object({
          language: z.string().max(20).nullable().optional(),
          level: z.enum(['default', 'picky']).optional(),
          disabledRules: z.array(z.string().max(200)).max(1000).optional(),
          disabledCategories: z.array(z.string().max(100)).max(100).optional(),
        })
        .strict(),
      withSnapshot,
    ),
    removeMissing: defineInvoke(
      'project:remove-missing',
      z.object({ path: relPath }).strict(),
      withSnapshot,
    ),
    relink: defineInvoke(
      'project:relink',
      z.object({ missingPath: relPath, targetPath: relPath }).strict(),
      withSnapshot,
    ),
    readSheet: defineInvoke(
      'project:read-sheet',
      z.object({ path: relPath }).strict(),
      z.object({ content: z.string() }).strict(),
    ),
    /** Several sheets at once, in the order asked, for the continuous view. */
    readSheets: defineInvoke(
      'project:read-sheets',
      z.object({ paths: z.array(relPath).max(5000) }).strict(),
      z
        .object({ sheets: z.array(z.object({ path: z.string(), content: z.string() }).strict()) })
        .strict(),
    ),
    /** Shows the system dialog to pick an image and adds it to `assets/`. `path` is null if cancelled. */
    chooseImage: defineInvoke(
      'project:choose-image',
      z.object({ dialogTitle: z.string().max(200), filterName: z.string().max(100) }).strict(),
      z.object({ path: z.string().nullable() }).strict(),
    ),
    /** Adds an image the renderer has the bytes of (pasted or dropped) to `assets/`. */
    addImage: defineInvoke(
      'project:add-image',
      z
        .object({
          name: z.string().max(300),
          data: z.instanceof(Uint8Array).refine((bytes) => bytes.byteLength <= 30 * 1024 * 1024),
        })
        .strict(),
      z.object({ path: z.string() }).strict(),
    ),
    /**
     * Shows the system dialog to pick a .bib file and adds it to the project's literature files. A
     * file outside the project folder is read where it is, never copied. The snapshot is null if
     * cancelled.
     */
    addBibliography: defineInvoke(
      'project:add-bibliography',
      z.object({ dialogTitle: z.string().max(200), filterName: z.string().max(100) }).strict(),
      maybeSnapshot,
    ),
    /** Takes a literature file out of the project's list. The file itself is not touched. */
    removeBibliography: defineInvoke(
      'project:remove-bibliography',
      z.object({ path: z.string().min(1).max(4096) }).strict(),
      withSnapshot,
    ),
    /**
     * Sets the list a literature file's works are printed in: a list of sources, or the literature
     * (null), where every work goes that is in no other list.
     */
    setBibliographyList: defineInvoke(
      'project:set-bibliography-list',
      z.object({ path: z.string().min(1).max(4096), list: workListSchema.nullable() }).strict(),
      withSnapshot,
    ),
    /**
     * Shows the system dialog to pick the .bib file that takes the place of one of the project's
     * (one that moved or was renamed). The snapshot is null if cancelled.
     */
    relinkBibliography: defineInvoke(
      'project:relink-bibliography',
      z
        .object({
          path: z.string().min(1).max(4096),
          dialogTitle: z.string().max(200),
          filterName: z.string().max(100),
        })
        .strict(),
      maybeSnapshot,
    ),
    /** Shows one of the project's literature files in the system's file manager. */
    revealBibliography: defineInvoke(
      'project:reveal-bibliography',
      z.object({ path: z.string().min(1).max(4096) }).strict(),
      empty,
    ),
    /** The works of the project's bibliography file, for citations. */
    readBibliography: defineInvoke('project:read-bibliography', empty, bibliographySchema),
    /** Draws a formula with the Typst compiler, at a fixed size; the editor scales it. */
    renderMath: defineInvoke(
      'project:render-math',
      z
        .object({
          source: z.string().max(20_000),
          display: z.boolean(),
          font: z.enum(['new_computer_modern', 'libertinus']).optional(),
        })
        .strict(),
      mathResult,
    ),
    /**
     * Writes a sheet. `base` is the `contentHash` of the text the content was made from: when the
     * file changed on disk since, the save fails with `conflict`, unless `overwrite`, which first
     * puts the text on disk into the trash as a copy (`kept`).
     */
    writeSheet: defineInvoke(
      'project:write-sheet',
      z
        .object({
          path: relPath,
          content: z.string().max(50_000_000),
          base: z.number().int().nonnegative().optional(),
          overwrite: z.boolean().optional(),
        })
        .strict(),
      z
        .object({
          words: z.number(),
          footnoteWords: z.number(),
          kept: z
            .object({ name: z.string().max(400), trashed: z.boolean() })
            .strict()
            .nullable(),
        })
        .strict(),
    ),
  },
  pandoc: {
    /** How this project is exported through Pandoc on this computer. */
    info: defineInvoke('pandoc:info', empty, pandocInfoSchema),
    /** Remembers the format and what was chosen for it. */
    keep: defineInvoke(
      'pandoc:keep',
      pandocChoiceSchema.extend({ format: pandocFormatSchema }).strict(),
      empty,
    ),
    /** What an export in the format would find in the text, and the citation of the sample. */
    check: defineInvoke(
      'pandoc:check',
      z
        .object({
          format: pandocFormatSchema,
          /** What is left out is not looked at. */
          marks: marksSchema,
          numberHeadings: z.boolean(),
          selection: exportSelectionSchema.optional(),
          /** The language of the sample. */
          language: z.enum(['de', 'en']),
        })
        .strict(),
      pandocCheckSchema,
    ),
    /** Asks for the file that sets a format's look (`choose`), or goes back to Pandoc's own. */
    look: defineInvoke(
      'pandoc:look',
      z
        .object({
          format: pandocFormatSchema,
          choose: z.boolean(),
          dialogTitle: z.string().max(200),
          filterName: z.string().max(100),
        })
        .strict(),
      z.object({ look: z.string().max(300).nullable() }).strict(),
    ),
    /**
     * Asks where, saves Pandoc's own file for a format's look there for the writer to change, and
     * takes it as the format's look. `look` is null when they cancel.
     */
    pattern: defineInvoke(
      'pandoc:pattern',
      z
        .object({
          format: pandocFormatSchema,
          dialogTitle: z.string().max(200),
          filterName: z.string().max(100),
          fileName: z.string().max(200),
        })
        .strict(),
      z.object({ look: z.string().max(300).nullable() }).strict(),
    ),
    /** Asks where to save, then exports the project through Pandoc. */
    run: defineInvoke('pandoc:run', pandocRequestSchema, pandocResultSchema),
    /** Ends the export that runs; nothing is written then. */
    cancel: defineInvoke('pandoc:cancel', empty, empty),
    /**
     * Opens the file the last export wrote, or shows it in the system's file manager; `look` shows
     * the file that sets a format's look. The page names no path.
     */
    show: defineInvoke(
      'pandoc:show',
      z
        .object({
          how: z.enum(['open', 'reveal']),
          look: pandocFormatSchema.optional(),
        })
        .strict(),
      z.object({ shown: z.boolean() }).strict(),
    ),
  },
  importing: {
    /**
     * Asks for a Markdown, LaTeX or Word file and brings it into the open project as a new group,
     * through Pandoc. A version of the project is taken first. A LaTeX document that names files
     * outside its folder is not imported yet: the answer lists them.
     */
    run: defineInvoke('import:run', importRequestSchema, importResultSchema),
    /** The writer's answer: the import goes on with the files it listed, or without them. */
    goOn: defineInvoke(
      'import:go-on',
      z.object({ read: z.boolean() }).strict(),
      importResultSchema,
    ),
    /** Ends the import that runs or waits for an answer; nothing is written then. */
    cancel: defineInvoke('import:cancel', empty, empty),
  },
  export: {
    /** What the export dialog shows: the templates, the styles, the profile in use, and what is open in the sheets (with `selection`, in those). */
    info: defineInvoke(
      'export:info',
      z
        .object({
          selection: exportSelectionSchema.optional(),
          /** What becomes of highlights: what is left out has nothing open. Absent: as in the profile. */
          marks: marksSchema.optional(),
        })
        .strict(),
      exportInfoSchema,
    ),
    /**
     * Shows the system dialog to pick a citation style (a CSL file) and copies it into the project's
     * folder `styles/`. `style` is null if cancelled, else what the profile names it by, and its title.
     */
    addStyle: defineInvoke(
      'export:add-style',
      z.object({ dialogTitle: z.string().max(200), filterName: z.string().max(100) }).strict(),
      z
        .object({
          style: z
            .object({ id: z.string().max(200), label: z.string() })
            .strict()
            .nullable(),
        })
        .strict(),
    ),
    /** Asks where to save, then exports the project as a PDF with the profile. */
    run: defineInvoke('export:run', exportRequestSchema, exportResultSchema),
    /**
     * Opens the PDF the last export wrote with the system's program for it, or shows it in the
     * file manager. `shown` is false when there is no such file or it could not be opened.
     */
    show: defineInvoke(
      'export:show',
      z.object({ how: z.enum(['open', 'reveal']) }).strict(),
      z.object({ shown: z.boolean() }).strict(),
    ),
    /** Compiles the project with the saved profile into page images for the preview pane. A newer call supersedes one that is still running. */
    /** How the template of the saved profile numbers headings, for the cross-reference chips in the text. */
    numbering: defineInvoke('export:numbering', empty, headingNumberingSchema),
    /**
     * `profile` previews with the profile as it is being edited, not the saved one; `selection`
     * only those sheets; `sample` the sample with every element in place of the project, its title
     * on a page of its own or above the text.
     */
    preview: defineInvoke(
      'export:preview',
      z
        .object({
          profile: profileSchema.optional(),
          selection: exportSelectionSchema.optional(),
          sample: z.enum(['page', 'head']).optional(),
        })
        .strict(),
      exportPreviewSchema,
    ),
    /** Remembers the profile (template, options, citation style) as the project's, without exporting. */
    saveProfile: defineInvoke(
      'export:save-profile',
      z.object({ profile: profileSchema }).strict(),
      empty,
    ),
    /**
     * Asks where to save, then writes the project as a plain Typst project with the Typst template
     * of the profile: a folder that compiles with `typst compile main.typ`, without the app.
     */
    saveTypstFolder: defineInvoke(
      'export:save-typst-folder',
      typstFolderRequestSchema,
      typstFolderResultSchema,
    ),
    /** The first page of a template made from a sample text, as a small picture for the template list. */
    thumbnail: defineInvoke(
      'export:thumbnail',
      z.object({ template: z.string().max(60), language: language }).strict(),
      thumbnailSchema,
    ),
  },
  templates: {
    /** The bundled templates and the writer's own. */
    list: defineInvoke('templates:list', empty, z.array(templateEntrySchema)),
    /** What a template sets, and for the writer's own what they changed on top of the base. */
    get: defineInvoke(
      'templates:get',
      z.object({ id: z.string().max(60) }).strict(),
      templateDetailSchema,
    ),
    /** Makes a template of the writer's own from a copy of another, and returns its id. */
    create: defineInvoke(
      'templates:create',
      z.object({ baseId: z.string().max(60), name: z.string().max(200) }).strict(),
      z.object({ id: z.string() }).strict(),
    ),
    rename: defineInvoke(
      'templates:rename',
      z.object({ id: z.string().max(60), name: z.string().max(200) }).strict(),
      empty,
    ),
    /** Moves the template's folder to the trash. */
    remove: defineInvoke('templates:remove', z.object({ id: z.string().max(60) }).strict(), empty),
    /** Asks where to save the template (the writer's own) as one file, and writes it. `path` is null when they cancel. */
    exportFile: defineInvoke(
      'templates:export-file',
      templateFileSchema.extend({ id: z.string().max(60), fileName: z.string().max(200) }).strict(),
      z.object({ path: z.string().nullable() }).strict(),
    ),
    /** Asks for a template file and adds it as a template of the writer's own. `id` is null when they cancel. */
    importFile: defineInvoke(
      'templates:import-file',
      templateFileSchema,
      z.object({ id: z.string().nullable() }).strict(),
    ),
    /** Changes the default of an option of a template, or whether the export dialog offers it; null takes a field back to the base's. */
    setOption: defineInvoke(
      'templates:set-option',
      z
        .object({
          id: z.string().max(60),
          option: z.string().max(60),
          default: z.union([z.string().max(500), z.boolean(), z.null()]).optional(),
          hidden: z.union([z.boolean(), z.null()]).optional(),
        })
        .strict(),
      z.object({ options: z.array(optionDetailSchema) }).strict(),
    ),
    /**
     * Adds a template of Typst Universe (`classicthesis`, `@preview/classicthesis:0.1.0`) as a Typst
     * template: the compiler fetches the package and makes its starter. `problem` is what it said
     * when it could not.
     */
    addTypst: defineInvoke(
      'templates:add-typst',
      z.object({ source: z.string().max(300), name: z.string().max(200) }).strict(),
      z.object({ id: z.string().nullable(), problem: z.string().max(600).nullable() }).strict(),
    ),
    /** Asks for the folder of a Typst template and adds it. `id` is null when they cancel. */
    addTypstFolder: defineInvoke(
      'templates:add-typst-folder',
      z.object({ dialogTitle: z.string().max(200), name: z.string().max(200) }).strict(),
      z.object({ id: z.string().nullable() }).strict(),
    ),
    /** Writes the main file of a Typst template. */
    setMain: defineInvoke(
      'templates:set-main',
      z.object({ id: z.string().max(60), text: mainFileSchema }).strict(),
      empty,
    ),
    /** Puts the main file of a Typst template back to what the app proposes from its starter. */
    resetMain: defineInvoke(
      'templates:reset-main',
      z.object({ id: z.string().max(60) }).strict(),
      z.object({ main: mainFileSchema }).strict(),
    ),
    /** Sets one value of an element, or with `null` takes it back to what the base says. */
    set: defineInvoke(
      'templates:set',
      z
        .object({
          id: z.string().max(60),
          element: z.string().max(60),
          prop: z.string().max(60),
          value: z.union([z.string().max(200), z.boolean(), z.null()]),
        })
        .strict(),
      z.object({ overrides: setsSchema }).strict(),
    ),
    /** Sets several values in one write (a layout of the title page); `null` takes one back. */
    setMany: defineInvoke(
      'templates:set-many',
      z
        .object({
          id: z.string().max(60),
          changes: z
            .array(
              z
                .object({
                  element: z.string().max(60),
                  prop: z.string().max(60),
                  value: z.union([z.string().max(200), z.boolean(), z.null()]),
                })
                .strict(),
            )
            .max(400),
        })
        .strict(),
      z.object({ overrides: setsSchema }).strict(),
    ),
  },
  history: {
    /** The newest versions of the project first, and whether they are being taken. */
    list: defineInvoke(
      'history:list',
      z.object({ limit: z.number().int().min(1).max(1000).optional() }).strict(),
      z.object({ enabled: z.boolean(), versions: z.array(versionSchema) }).strict(),
    ),
    /** What versions changed, each against the one before it in the list (null for the oldest). One that cannot be read yet is left out. */
    changes: defineInvoke(
      'history:changes',
      z
        .object({
          versions: z
            .array(
              z.object({ id: z.string().max(80), before: z.string().max(80).nullable() }).strict(),
            )
            .max(200),
        })
        .strict(),
      z.object({ changes: z.array(versionChangesSchema) }).strict(),
    ),
    /** Those of some versions (they follow each other in the list; `before` is the one after the last) in which one file is not what it was in the version before. */
    of: defineInvoke(
      'history:of',
      z
        .object({
          path: relPath,
          ids: z.array(z.string().max(80)).max(1000),
          before: z.string().max(80).nullable(),
        })
        .strict(),
      z
        .object({ versions: z.array(z.object({ id: z.string(), words: z.number() }).strict()) })
        .strict(),
    ),
    /** The sheets that are not the same now as in a version, or are gone: what a restore could bring back. */
    files: defineInvoke(
      'history:files',
      z.object({ id: z.string().max(80) }).strict(),
      z
        .object({
          files: z.array(versionFileSchema),
          newSince: z.number(),
          /** Folders and files of the project that cannot be read now: left out of the comparison. */
          unread: z.array(z.string()),
        })
        .strict(),
    ),
    /** A file as it was in a version, and as it is now: for showing what a restore changes. Null where there is none; a file that is not text comes with its sizes only. */
    compare: defineInvoke(
      'history:compare',
      z.object({ id: z.string().max(80), path: relPath }).strict(),
      z
        .object({
          version: z.string().nullable(),
          current: z.string().nullable(),
          binary: z.boolean(),
          versionSize: z.number().nullable(),
          currentSize: z.number().nullable(),
        })
        .strict(),
    ),
    /** Saves the project as it is now as a named version. `version` is null when nothing changed since the last one. */
    save: defineInvoke(
      'history:save',
      z.object({ name: z.string().max(200) }).strict(),
      z.object({ version: versionSchema.nullable() }).strict(),
    ),
    /** Brings a sheet back as it was in a version (after saving the present state, so this can be undone). */
    restore: defineInvoke(
      'history:restore',
      z.object({ id: z.string().max(80), path: relPath }).strict(),
      withSnapshot,
    ),
    /**
     * Brings every file back that is not the same now as in a version; with `removeNew`, files that
     * did not exist then go to the trash. A restore that stops partway (a file cannot be written or
     * moved to the trash) answers all the same, since files are back by then: `notRestored` and
     * `notRemoved` count what it did not get to, and `reason` is the system's message for the file
     * it stopped at. Both counts are zero when it ran through.
     */
    restoreAll: defineInvoke(
      'history:restore-all',
      z.object({ id: z.string().max(80), removeNew: z.boolean() }).strict(),
      z
        .object({
          snapshot: snapshotSchema,
          restored: z.number(),
          removed: z.number(),
          notRestored: z.number(),
          notRemoved: z.number(),
          reason: z.string().nullable(),
        })
        .strict(),
    ),
    /** Turns the automatic versions on or off. */
    setEnabled: defineInvoke(
      'history:set-enabled',
      z.object({ enabled: z.boolean() }).strict(),
      withSnapshot,
    ),
  },
  conflicts: {
    /** The conflict copies in the project folder: files a sync service kept in two texts. */
    list: defineInvoke(
      'conflicts:list',
      empty,
      z.object({ conflicts: z.array(conflictCopySchema) }).strict(),
    ),
    /** A file and its conflict copy, for showing how they differ. */
    compare: defineInvoke(
      'conflicts:compare',
      z.object({ path: relPath }).strict(),
      conflictComparisonSchema,
    ),
    /** Decides a conflict: one text stays (the other goes to the trash, after a version is taken), or both do. */
    resolve: defineInvoke(
      'conflicts:resolve',
      z.object({ path: relPath, keep: conflictChoiceSchema }).strict(),
      z.object({ snapshot: snapshotSchema, conflicts: z.array(conflictCopySchema) }).strict(),
    ),
  },
  backup: {
    /** Where the project is backed up, and when it last was. */
    status: defineInvoke('backup:status', empty, backupStatusSchema),
    /**
     * Shows the system dialog to pick the backup folder and makes the first backup there. `chosen` is
     * false if the dialog was cancelled or the folder cannot be used (`problem` says why).
     */
    chooseFolder: defineInvoke(
      'backup:choose-folder',
      z.object({ dialogTitle: z.string().max(200) }).strict(),
      z
        .object({
          chosen: z.boolean(),
          problem: z.enum(['missing', 'inside', 'unwritable']).nullable(),
          status: backupStatusSchema,
        })
        .strict(),
    ),
    /** Stops backing up. The backups already in the folder stay. */
    disable: defineInvoke('backup:disable', empty, backupStatusSchema),
    /** Makes a backup now, even if nothing changed. */
    run: defineInvoke(
      'backup:run',
      empty,
      z.object({ result: backupResultSchema, status: backupStatusSchema }).strict(),
    ),
    /** The backups of this project in the folder, newest first. */
    list: defineInvoke(
      'backup:list',
      empty,
      z.object({ files: z.array(backupFileSchema) }).strict(),
    ),
    /** Unpacks one of this project's backups into a new folder (the system dialog asks where) and opens it. The snapshot is null if cancelled. */
    restore: defineInvoke(
      'backup:restore',
      z.object({ name: z.string().max(300), dialogTitle: z.string().max(200) }).strict(),
      restoredSchema,
    ),
    /** The same for a backup file the writer picks, with no project open: the way back on a new computer. */
    restoreFile: defineInvoke(
      'backup:restore-file',
      z
        .object({
          fileDialogTitle: z.string().max(200),
          filterName: z.string().max(100),
          folderDialogTitle: z.string().max(200),
        })
        .strict(),
      restoredSchema,
    ),
    /** Shows a backup in the system's file manager. */
    reveal: defineInvoke('backup:reveal', z.object({ name: z.string().max(300) }).strict(), empty),
  },
  search: {
    /**
     * What the sheets hold of a query, as they are on disk: the sheets with a match in the order
     * asked, each with its count and a line of text around its first matches.
     */
    find: defineInvoke(
      'search:find',
      z.object({ options: searchOptionsSchema, paths: z.array(relPath).max(5000) }).strict(),
      z
        .object({
          sheets: z.array(
            z
              .object({
                path: z.string(),
                count: z.number(),
                truncated: z.boolean(),
                hits: z.array(
                  z
                    .object({
                      from: z.number(),
                      to: z.number(),
                      before: z.string(),
                      match: z.string(),
                      after: z.string(),
                    })
                    .strict(),
                ),
              })
              .strict(),
          ),
          /** The query is not a valid regular expression. */
          invalid: z.boolean(),
          /** The search was stopped at its time limit: what the sheets hold is not known. */
          slow: z.boolean(),
        })
        .strict(),
    ),
    /**
     * Replaces every match in the sheets, which are not open in the editor. The project as it is
     * goes into a version named `versionName` first (`versioned`; false while versions are off).
     * When versions are on and none can be taken, nothing is replaced. `failed` are sheets that
     * could not be written.
     */
    replace: defineInvoke(
      'search:replace',
      z
        .object({
          options: searchOptionsSchema,
          replacement: z.string().max(100_000),
          paths: z.array(relPath).max(5000),
          versionName: z.string().max(200),
          /**
           * Leave the matches in what is not a sheet's words (a function's name, a label, a key,
           * an address): the writer does not see them while the source is not shown.
           */
          wordsOnly: z.boolean().optional(),
        })
        .strict(),
      z
        .object({
          snapshot: snapshotSchema,
          replaced: z.number(),
          sheets: z.number(),
          failed: z.array(z.string()),
          versioned: z.boolean(),
          /** The search was stopped at its time limit: nothing was replaced. */
          slow: z.boolean(),
          /** Matches left as they are, with `wordsOnly`. */
          skipped: z.number(),
        })
        .strict(),
    ),
  },
  thesaurus: {
    /** Synonyms for a word in its sentence, inflected like the word. */
    synonyms: defineInvoke('thesaurus:synonyms', synonymRequestSchema, synonymResultSchema),
  },
  proof: {
    /** Starts the checker if it is not running, and says how it is. */
    start: defineInvoke('proof:start', empty, z.object({ state: proofStateSchema }).strict()),
    /** Checks units of text. While the checker starts, the answer is `ok: false` with its state. */
    check: defineInvoke('proof:check', proofCheckRequestSchema, proofCheckResultSchema),
    /** The words of the personal and the project dictionary. */
    words: defineInvoke('proof:words', empty, proofWordsSchema),
    /** Adds a word to the personal dictionary or to the project's. */
    addWord: defineInvoke(
      'proof:add-word',
      z.object({ scope: z.enum(['personal', 'project']), word: z.string().max(200) }).strict(),
      proofWordsSchema,
    ),
  },
  zotero: {
    /** How it stands with the writer's Zotero, and how much of it the app has. */
    status: defineInvoke('zotero:status', empty, zoteroStatusSchema),
    /** Shows the marks from Zotero, or not. A setting of the app, off until the writer turns it on. */
    setOn: defineInvoke(
      'zotero:set-on',
      z.object({ on: z.boolean() }).strict(),
      zoteroStatusSchema,
    ),
    /** Asks Zotero now whether it answers and what changed. */
    look: defineInvoke('zotero:look', empty, zoteroStatusSchema),
    /** The marks in the works of the open project's literature. */
    library: defineInvoke('zotero:library', empty, markedLibrarySchema),
    /** One of these works. */
    work: defineInvoke('zotero:work', zoteroWorkRequestSchema, zoteroWorkSchema),
    /** Marks of a work as passages for its excerpt; their pictures become small files beside the excerpts. */
    passages: defineInvoke('zotero:passages', zoteroPassagesRequestSchema, zoteroPassagesSchema),
    /** The page of a mark as it is printed, to be compared with the words that were read from it. */
    page: defineInvoke('zotero:page', zoteroPagePictureRequestSchema, zoteroPagePictureSchema),
    /** Whether Zotero has a PDF of a work, and the page of it a citation names. */
    hasPdf: defineInvoke('zotero:has-pdf', zoteroWorkRequestSchema, zoteroHasPdfSchema),
    citedPage: defineInvoke(
      'zotero:cited-page',
      zoteroCitedPageRequestSchema,
      zoteroCitedPageSchema,
    ),
    /** Which marks are used in these sheets, as they are on disk; `wording`: what was put right of their words. */
    used: defineInvoke(
      'zotero:used',
      z
        .object({
          paths: z.array(z.string().max(1000)).max(5000),
          wording: z.array(z.tuple([z.string().max(20), z.string().max(100_000)])).max(20_000),
        })
        .strict(),
      zoteroFoundSchema,
    ),
    /** Brings Zotero to the front, with a mark open in its reader. False when nothing opened. */
    show: defineInvoke('zotero:show', zoteroShowSchema, z.object({ shown: z.boolean() }).strict()),
    /** Keeps what the writer says is printed on a page of a file. */
    setPage: defineInvoke('zotero:set-page', zoteroPageRequestSchema, empty),
    /** The collection each group of the open project shows, by the group's path ('' for all sheets). */
    collections: defineInvoke(
      'zotero:collections',
      empty,
      z.object({ groups: z.record(z.string(), z.string()) }).strict(),
    ),
    /** Has a group show a collection (`none`: the works in none), or all of them (null). */
    setCollection: defineInvoke(
      'zotero:set-collection',
      z
        .object({
          group: relPath,
          collection: z
            .string()
            .regex(/^(?:[A-Z0-9]{8}|none)$/)
            .nullable(),
        })
        .strict(),
      empty,
    ),
    /** A picture the writer marked, cut out of its PDF for a row of the sidebar. */
    picture: defineInvoke('zotero:picture', zoteroPictureRequestSchema, zoteroPictureSchema),
    /** The same, sharp enough for print, as a file in `assets/`. `path` is null when it cannot be made now. */
    addPicture: defineInvoke(
      'zotero:add-picture',
      zoteroAddPictureSchema,
      zoteroAddedPictureSchema,
    ),
    /**
     * The same for a picture of an excerpt. Where it cannot be made now, the excerpt's own small
     * picture is put into `assets/`; `path` is null when that is not there either.
     */
    printPicture: defineInvoke(
      'zotero:print-picture',
      zoteroPrintPictureSchema,
      zoteroPrintedPictureSchema,
    ),
  },
  passages: {
    /** The works of the library that fit a paragraph. */
    find: defineInvoke('passages:find', askPassagesSchema, foundWorksSchema),
    /** How far the index of the passages in the PDFs from Zotero is. */
    status: defineInvoke('passages:status', empty, passagesStatusSchema),
    /** Has an index made, or lets it rest. A setting of the app, off until the writer turns it on. */
    setOn: defineInvoke(
      'passages:set-on',
      z.object({ on: z.boolean() }).strict(),
      passagesStatusSchema,
    ),
    /** The collections that can be chosen. */
    collections: defineInvoke('passages:collections', empty, collectionChoicesSchema),
    /** Has the index hold the PDFs of these collections, with all below them. */
    choose: defineInvoke('passages:choose', chosenCollectionsSchema, passagesStatusSchema),
    /** Stops for now, or goes on (also after a failure, and on the battery). */
    setPaused: defineInvoke(
      'passages:set-paused',
      z.object({ paused: z.boolean() }).strict(),
      passagesStatusSchema,
    ),
  },
  /** The language models for the passages and the answers, which the writer has loaded. */
  models: {
    status: defineInvoke('models:status', empty, modelsStatusSchema),
    /** Loads the model for the passages, and the one for the answers if it is wanted too. */
    load: defineInvoke(
      'models:load',
      z.object({ answers: z.boolean() }).strict(),
      modelsStatusSchema,
    ),
    setPaused: defineInvoke(
      'models:set-paused',
      z.object({ paused: z.boolean() }).strict(),
      modelsStatusSchema,
    ),
    /** Gives one up while it is loaded, or deletes it. */
    remove: defineInvoke(
      'models:remove',
      z.object({ model: modelIdSchema }).strict(),
      modelsStatusSchema,
    ),
    /** Deletes the models, what was read from the PDFs, and the answers. */
    clear: defineInvoke('models:clear', empty, modelsStatusSchema),
    /** Has the writer name the program that runs the model for the answers. */
    pickProgram: defineInvoke(
      'models:pick-program',
      z.object({ title: z.string() }).strict(),
      z.object({ picked: z.enum(['yes', 'no', 'other']), status: modelsStatusSchema }).strict(),
    ),
  },
  questions: {
    /** Whether the questions in the text are answered. */
    status: defineInvoke('questions:status', empty, questionsStatusSchema),
    /** What is known of these questions; one that was never asked is looked for from now on. */
    look: defineInvoke('questions:look', lookQuestionsSchema, questionEntriesSchema),
    /** Looks for the answers to one once more. */
    again: defineInvoke('questions:again', oneQuestionSchema, questionEntriesSchema),
  },
} as const satisfies InvokeTree

export const events = {
  app: {
    /** The window is closing: call `app.flushStarted`, write unsaved text, then call `app.flushDone`. */
    flushRequested: defineEvent('app:flush-requested', empty),
    /** The application menu's "Settings …" (macOS): the renderer opens its settings window. */
    settingsRequested: defineEvent('app:settings-requested', empty),
    /** An item of the menu bar was chosen: the renderer runs the command with this id. */
    menuCommand: defineEvent('app:menu-command', menuCommandSchema),
    /** The window entered or left full screen, where the traffic lights are hidden. */
    windowChromeChanged: defineEvent('app:window-chrome-changed', windowChromeSchema),
  },
  proof: {
    /** The checker started, became ready, or stopped. */
    statusChanged: defineEvent(
      'proof:status-changed',
      z.object({ state: proofStateSchema }).strict(),
    ),
  },
  backup: {
    /** A backup started, finished, or failed. */
    changed: defineEvent('backup:changed', backupStatusSchema),
  },
  conflicts: {
    /** Conflict copies appeared in the project folder, or went. */
    changed: defineEvent(
      'conflicts:changed',
      z.object({ conflicts: z.array(conflictCopySchema) }).strict(),
    ),
  },
  history: {
    /** The versions could not be read: they were set aside under this name, and new ones begun. */
    setAside: defineEvent('history:set-aside', z.object({ folder: z.string() }).strict()),
  },
  pandoc: {
    /** How far the export through Pandoc is, between 0 and 1. */
    progress: defineEvent('pandoc:progress', z.object({ share: z.number() }).strict()),
  },
  importing: {
    /** How far the import is, between 0 and 1. */
    progress: defineEvent('import:progress', z.object({ share: z.number() }).strict()),
  },
  zotero: {
    /** Zotero was opened or closed, or something in it changed. */
    changed: defineEvent('zotero:changed', zoteroStatusSchema),
  },
  passages: {
    /** Another PDF was gone through, or it stopped, or went on. */
    changed: defineEvent('passages:changed', passagesStatusSchema),
  },
  models: {
    /** More of a model came, or it stopped, or it is there. */
    changed: defineEvent('models:changed', modelsStatusSchema),
  },
  questions: {
    /** A question was answered, or given up. */
    changed: defineEvent('questions:changed', questionEntrySchema),
  },
  project: {
    /** The project changed on disk or in the main process. */
    changed: defineEvent('project:changed', projectChangedSchema),
  },
} as const satisfies EventTree

export type Ipc = typeof ipc
export type Events = typeof events

// ---------------------------------------------------------------------------------------------
// Types derived from the contract
// ---------------------------------------------------------------------------------------------

export type ApiOf<T> = {
  readonly [K in keyof T]: T[K] extends InvokeDef<infer Req, infer Res>
    ? (request: z.input<Req>) => Promise<Result<z.output<Res>>>
    : ApiOf<T[K]>
}

/** Subscriptions: `window.api.on.project.changed(listener)` returns an unsubscribe function. */
export type OnOf<T> = {
  readonly [K in keyof T]: T[K] extends EventDef<infer P>
    ? (listener: (payload: z.output<P>) => void) => () => void
    : OnOf<T[K]>
}

/** What the renderer sees as `window.api`. */
export type EzettaApi = ApiOf<Ipc> & { readonly version: number; readonly on: OnOf<Events> }

/** What the main process must implement. Handlers receive validated input. */
export type HandlersOf<T> = {
  readonly [K in keyof T]: T[K] extends InvokeDef<infer Req, infer Res>
    ? (request: z.output<Req>) => z.input<Res> | Promise<z.input<Res>>
    : HandlersOf<T[K]>
}
export type Handlers = HandlersOf<Ipc>

// ---------------------------------------------------------------------------------------------
// Runtime walkers
// ---------------------------------------------------------------------------------------------

/** Visit every declared call. `path` is the property path, for example ['project', 'open']. */
export function forEachInvoke(
  tree: InvokeTree,
  visit: (def: InvokeDef, path: readonly string[]) => void,
  path: readonly string[] = [],
): void {
  for (const [key, node] of Object.entries(tree)) {
    if (isInvokeDef(node)) visit(node, [...path, key])
    else forEachInvoke(node, visit, [...path, key])
  }
}

export function forEachEvent(
  tree: EventTree,
  visit: (def: EventDef, path: readonly string[]) => void,
  path: readonly string[] = [],
): void {
  for (const [key, node] of Object.entries(tree)) {
    if (isEventDef(node)) visit(node, [...path, key])
    else forEachEvent(node, visit, [...path, key])
  }
}

export type InvokeFn = (channel: string, request: unknown) => Promise<unknown>
export type SubscribeFn = (event: string, listener: (payload: unknown) => void) => () => void

function setAt(target: Record<string, unknown>, path: readonly string[], value: unknown): void {
  let node = target
  for (const key of path.slice(0, -1)) node = (node[key] ??= {}) as Record<string, unknown>
  node[path[path.length - 1]!] = value
}

/**
 * Generate the API object from the contract. The preload passes closures over `ipcRenderer`; the
 * renderer only ever receives this narrow object, never `ipcRenderer` itself. Event payloads are
 * validated against their schema before a listener sees them.
 */
export function buildApi(invoke: InvokeFn, subscribe: SubscribeFn): EzettaApi {
  const api: Record<string, unknown> = { version: IPC_API_VERSION }
  forEachInvoke(ipc, (def, path) => {
    setAt(api, path, (request: unknown) => invoke(def.channel, request))
  })
  const on: Record<string, unknown> = {}
  forEachEvent(events, (def, path) => {
    setAt(on, path, (listener: (payload: unknown) => void) =>
      subscribe(def.event, (raw) => {
        const parsed = def.payload.safeParse(raw)
        if (parsed.success) listener(parsed.data)
        // Not passed on, but said: the page's errors go to the log, where a lost event is found.
        else console.error(`[ipc] the event ${def.event} was refused: ${parsed.error.message}`)
      }),
    )
  })
  api['on'] = on
  return api as unknown as EzettaApi
}
