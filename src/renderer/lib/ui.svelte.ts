import { WORK_ORDERS } from '@core/bib/literature'
import type { WorkOrder } from '@core/bib/literature'
import type { ExcerptContext } from '@core/excerpts/read'
import { i18n } from '../i18n/i18n.svelte'
import type { MessageKey } from '../i18n/translate'
import { EDITOR_MIN, fitColumns, SPLIT_PANE_MIN } from './layout'
import type { Column } from './layout'
import { persist as keep, stored as kept } from './settings'

export interface ConfirmRequest {
  title: string
  message: string
  confirmLabel: string
  /** The cancel button's text, where "Cancel" would not say what it does (here it keeps something). */
  cancelLabel?: string
  /**
   * For a question whose "yes" takes something away (a sheet into the trash, words that are not
   * saved): the confirming button is the danger button, and the focus is on the other one, so
   * Enter does not confirm.
   */
  danger?: boolean
  /** Something more that can be chosen with the answer, not chosen to begin with. */
  option?: { label: string; onchange: (checked: boolean) => void }
  resolve: (confirmed: boolean) => void
}

export interface PromptRequest {
  title: string
  label: string
  initial: string
  inputMode?: 'numeric' | 'text'
  /** What the main button does, as its name. */
  confirm: string
  /**
   * What is wrong with an answer, in words, or null for one that can be taken: the dialog then
   * stays open and says it under the field, instead of closing on an answer that means nothing.
   */
  refuse?: (value: string) => string | null
  resolve: (value: string | null) => void
}

export interface Notice {
  kind: 'info' | 'error'
  text: string
}

/** Where footnotes are shown and written: in the margin, in a list below the text, or in a floating card. */
export type FootnoteMode = 'margin' | 'list' | 'cards'

/**
 * The stored choice. Two settings became one: a list below the text that was switched on is the
 * mode "list", and the old mode "in the text" (the note expanded in the flow) is gone, so it is the
 * margin.
 */
function footnoteModeFromStore(): FootnoteMode {
  const mode = storedOf<FootnoteMode>('footnoteMode', ['margin', 'list', 'cards'], 'margin')
  if (mode === 'list' || mode === 'cards') return mode
  return stored('notesPanel', false) ? 'list' : 'margin'
}

/** The tabs of the right sidebar. */
export type RightTab = 'literature' | 'proof' | 'stats' | 'notes'

/** What a list of the right sidebar looks at: the open sheet, the selected group, or the project. */
export type Scope = 'sheet' | 'group' | 'project'
/** The halves of the Literatur tab: what the text cites, and the works of the library. */
export const LITERATURE_VIEWS = ['cited', 'library'] as const
export type LiteratureView = (typeof LITERATURE_VIEWS)[number]
/**
 * The works the Bibliothek lists: all, those not cited yet, those with marks that are still open,
 * and those with pictures. Without Zotero only the first two.
 */
export const LIBRARY_FILTERS = ['all', 'uncited', 'open', 'pictures'] as const
export type LibraryFilter = (typeof LIBRARY_FILTERS)[number]
const SCOPES: readonly Scope[] = ['sheet', 'group', 'project']

/** How much of its passages an excerpt shows (`core/excerpts/read.ts`). */
const CONTEXTS: readonly ExcerptContext[] = ['marks', 'sentence', 'paragraph']

/** What the Notizen tab lists. */
export type AnnotationFilter = 'all' | 'comments' | 'highlights'

/** Where comments are shown and written: in the text at their place, or beside it in the margin. */
export type CommentMode = 'text' | 'margin'

/**
 * How the window was left, and the switches of the editor: kept with the app's settings
 * (`lib/settings.ts`) under `ui.<name>`. A value counts only if it is of the kind it has to be:
 * the settings file can be edited by hand.
 */
function stored(key: string, fallback: boolean): boolean
function stored(key: string, fallback: number): number
function stored(key: string, fallback: boolean | number): boolean | number {
  const value = kept(`ui.${key}`)
  if (typeof fallback === 'boolean') return typeof value === 'boolean' ? value : fallback
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** A stored choice among a few names. */
function storedOf<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const value = kept(`ui.${key}`)
  return allowed.find((candidate) => candidate === value) ?? fallback
}

function persist(key: string, value: unknown): void {
  keep(`ui.${key}`, value)
}

export type PreviewZoom = 'width' | 'page' | number
/** The two halves of the export dialog. */
export type ExportHalf = 'document' | 'design'

function previewZoomFromStore(): PreviewZoom {
  const zoom = kept('ui.previewZoom')
  if (zoom === 'page' || zoom === 'width') return zoom
  return typeof zoom === 'number' && zoom >= 0.25 && zoom <= 4 ? zoom : 'width'
}

/**
 * The narrowest each column may be: below this its header and rows no longer fit. The right
 * sidebar's is what its four tabs need side by side, one of them with a count.
 */
const MIN_WIDTH = { groups: 160, sheets: 200, outline: 220, right: 288 } as const
const clampWidth = (value: number, column: keyof typeof MIN_WIDTH): number =>
  Math.min(520, Math.max(MIN_WIDTH[column], value))

/** The window's width, kept up to date: the columns are fitted to it (`lib/layout.ts`). */
const windowWidth = $state({ value: typeof window === 'undefined' ? 1280 : window.innerWidth })
if (typeof window !== 'undefined')
  window.addEventListener('resize', () => (windowWidth.value = window.innerWidth))

export const ui = $state({
  /** Two sheets stand side by side (the editor pane says so): the editor's area needs more room. */
  splitOpen: false,
  groupsVisible: stored('groupsVisible', true),
  sheetsVisible: stored('sheetsVisible', true),
  groupsWidth: clampWidth(stored('groupsWidth', 220), 'groups'),
  sheetsWidth: clampWidth(stored('sheetsWidth', 280), 'sheets'),
  /** The Gliederung: the headings of the project, shown in the sidebar instead of its two columns. */
  outlineVisible: stored('outlineVisible', false),
  outlineWidth: clampWidth(stored('outlineWidth', 300), 'outline'),
  /** The right sidebar: its tabs are the cited works, the proofing issues, and the statistics. */
  rightSidebarVisible: stored('rightSidebarVisible', false),
  rightSidebarWidth: clampWidth(stored('rightWidth', 300), 'right'),
  /** What the Literatur tab covers. */
  literatureScope: storedOf<Scope>('literatureScope', SCOPES, 'sheet'),
  /** The order of the works in it. */
  literatureOrder: storedOf<WorkOrder>('literatureOrder', WORK_ORDERS, 'name'),
  // The view of the finds before is the Bibliothek now.
  literatureView:
    kept('ui.literatureView') === 'finds'
      ? ('library' as LiteratureView)
      : storedOf<LiteratureView>('literatureView', LITERATURE_VIEWS, 'cited'),
  libraryFilter: storedOf<LibraryFilter>('libraryFilter', LIBRARY_FILTERS, 'all'),
  /** The scope of the Notizen tab: the open sheet, the selected group, or the project. */
  annotationScope: storedOf<Scope>('annotationScope', SCOPES, 'sheet'),
  /** What find and replace looks at: the open sheet, the selected group, or the project. */
  searchScope: storedOf<Scope>('searchScope', SCOPES, 'sheet'),
  /** The matches of several sheets are listed under the search fields. */
  searchList: stored('searchList', true),
  /** What the Notizen tab lists: the comments, the highlights, or both. */
  annotationFilter: storedOf<AnnotationFilter>(
    'annotationFilter',
    ['all', 'comments', 'highlights'],
    'all',
  ),
  rightTab: storedOf<RightTab>('rightTab', ['literature', 'proof', 'stats', 'notes'], 'literature'),
  /** The sidebar beside the export preview's pages, and what it shows: the pages small, or the headings. */
  previewSidebarVisible: stored('previewSidebarVisible', false),
  previewSidebarTab: storedOf<'pages' | 'outline'>(
    'previewSidebarTab',
    ['pages', 'outline'],
    'pages',
  ),
  /** The zoom of the export preview: the page's width or the whole page in view, or a factor of its real size. */
  previewZoom: previewZoomFromStore(),
  /**
   * Whether the preview lays the pages of a book side by side, as it lies open: beside the document's
   * settings, where there is room for both, and beside a template's values, where one page is larger.
   */
  previewSpreads: {
    document: stored('previewSpreadsDocument', true),
    design: stored('previewSpreadsDesign', false),
  },
  /** The half of the export dialog that was shown last: the document, or the template's design. */
  exportHalf: storedOf<ExportHalf>('exportHalf', ['document', 'design'], 'document'),
  confirm: null as ConfirmRequest | null,
  prompt: null as PromptRequest | null,
  /**
   * The size picker under a tool of the toolbar (a new table, new pictures side by side): where it
   * opens, how many rows and columns it offers at most and marks at first, its words, and what a
   * click does.
   */
  sizePicker: null as null | {
    x: number
    y: number
    most: { rows: number; columns: number }
    start: { rows: number; columns: number }
    labels: { title: string; grid: string; size: (rows: number, columns: number) => string }
    pick: (rows: number, columns: number) => void
  },
  /** The card of a group's look (name, colour, symbol): which group; '' for all sheets. */
  groupEditor: null as null | { path: string },
  notice: null as Notice | null,
  /** Show raw Typst source everywhere instead of hiding syntax. */
  showSource: stored('showSource', false),
  excerptContext: storedOf<ExcerptContext>('excerptContext', CONTEXTS, 'sentence'),
  /** Typewriter scrolling (`editor/focus.ts`). */
  typewriter: stored('typewriter', false),
  /** The text in quotation marks has a colour of its own (`quotes.css`). */
  colorQuoted: stored('colorQuoted', false),
  /** The welcome page shows the lines written last in the project left last. */
  welcomeLines: stored('welcomeLines', true),
  /** Where footnotes show: in the margin, or in the text. */
  footnoteMode: footnoteModeFromStore(),
  /** Where comments show: in the text, or beside it. */
  commentMode: storedOf<CommentMode>('commentMode', ['text', 'margin'], 'text'),
  /** Where the text column sits while the margin column is shown, for the header to line up with. */
  column: null as { left: number; width: number } | null,
})

/** Showing a column of the sidebar leaves the Gliederung, which stands in their place. */
export function setGroupsVisible(visible: boolean): void {
  if (visible) setOutlineVisible(false)
  ui.groupsVisible = visible
  persist('groupsVisible', visible)
  if (visible) rightGivesWay()
}

export function setSheetsVisible(visible: boolean): void {
  if (visible) setOutlineVisible(false)
  ui.sheetsVisible = visible
  persist('sheetsVisible', visible)
  if (visible) rightGivesWay()
}

export function setOutlineVisible(visible: boolean): void {
  ui.outlineVisible = visible
  persist('outlineVisible', visible)
  if (visible) rightGivesWay()
}

/**
 * A column of the left was asked for: where the window then has no room left for the right
 * sidebar, that one is closed, so that its button says what is on screen. What is asked for last
 * is shown.
 */
function rightGivesWay(): void {
  if (ui.rightSidebarVisible && fittedWidths().right === null) setRightSidebarVisible(false)
}

/** Whether the right sidebar is on screen: asked for, and the window has room for it. */
export const rightSidebarShown = (): boolean =>
  ui.rightSidebarVisible && fittedWidths().right !== null

/**
 * The right sidebar was asked for: where the window is too narrow for it beside the columns of the
 * left, those give way, the groups first, then the sheets, then the outline. The toolbar shows
 * which went, and brings them back. Where even the text alone leaves no room (two sheets side by
 * side in a narrow window), the writer is told.
 */
function leftGivesWay(): void {
  const fits = (): boolean => fittedWidths().right !== null
  if (fits()) return
  const hide = (key: 'groupsVisible' | 'sheetsVisible' | 'outlineVisible'): boolean => {
    if (!ui[key]) return false
    ui[key] = false
    persist(key, false)
    return fits()
  }
  if (!ui.outlineVisible && (hide('groupsVisible') || hide('sheetsVisible'))) return
  if (ui.outlineVisible) {
    // The columns behind the outline stay away too, or they would take its place.
    hide('groupsVisible')
    hide('sheetsVisible')
    if (hide('outlineVisible')) return
  }
  if (!fits()) notify('info', i18n.t('sidebar.noRoom'))
}

export function setTypewriter(on: boolean): void {
  ui.typewriter = on
  persist('typewriter', on)
}

export function setColorQuoted(on: boolean): void {
  ui.colorQuoted = on
  persist('colorQuoted', on)
}

export function setWelcomeLines(on: boolean): void {
  ui.welcomeLines = on
  persist('welcomeLines', on)
}

export function setShowSource(show: boolean): void {
  ui.showSource = show
  persist('showSource', show)
}

export function setExcerptContext(context: ExcerptContext): void {
  ui.excerptContext = context
  persist('excerptContext', context)
}

export function setFootnoteMode(mode: FootnoteMode): void {
  ui.footnoteMode = mode
  persist('footnoteMode', mode)
}

export function setCommentMode(mode: CommentMode): void {
  ui.commentMode = mode
  persist('commentMode', mode)
}

export function setRightSidebarVisible(visible: boolean): void {
  ui.rightSidebarVisible = visible
  persist('rightSidebarVisible', visible)
  if (visible) leftGivesWay()
}

/**
 * The sidebar button: shows or hides the sidebar, on the tab it showed last. A sidebar that was
 * asked for and has no room (the window became narrower) is shown by it, not switched off.
 */
export function toggleRightSidebar(): void {
  setRightSidebarVisible(!rightSidebarShown())
}

export function setRightTab(tab: RightTab): void {
  ui.rightTab = tab
  persist('rightTab', tab)
}

/** Opens the right sidebar on a tab. */
export function showRightTab(tab: RightTab): void {
  setRightTab(tab)
  setRightSidebarVisible(true)
}

/** The text is proofread only while the Prüfung tab is showing. */
export const proofActive = (): boolean => rightSidebarShown() && ui.rightTab === 'proof'

export function setAnnotationScope(scope: Scope): void {
  ui.annotationScope = scope
  persist('annotationScope', scope)
}

export function setSearchScope(scope: Scope): void {
  ui.searchScope = scope
  persist('searchScope', scope)
}

export function setSearchList(listed: boolean): void {
  ui.searchList = listed
  persist('searchList', listed)
}

export function setAnnotationFilter(filter: AnnotationFilter): void {
  ui.annotationFilter = filter
  persist('annotationFilter', filter)
}

export function setLiteratureOrder(order: WorkOrder): void {
  ui.literatureOrder = order
  persist('literatureOrder', order)
}

/** The Literatur tab shows what is cited, or what is marked in the writer's Zotero and could be. */
export function setLiteratureView(view: LiteratureView): void {
  ui.literatureView = view
  persist('literatureView', view)
}

export function setLibraryFilter(filter: LibraryFilter): void {
  ui.libraryFilter = filter
  persist('libraryFilter', filter)
}

export function setLiteratureScope(scope: 'sheet' | 'group' | 'project'): void {
  ui.literatureScope = scope
  persist('literatureScope', scope)
}

export function setWidth(column: 'groups' | 'sheets' | 'outline' | 'right', width: number): void {
  const clamped = clampWidth(width, column)
  if (column === 'groups') ui.groupsWidth = clamped
  else if (column === 'sheets') ui.sheetsWidth = clamped
  else if (column === 'outline') ui.outlineWidth = clamped
  else ui.rightSidebarWidth = clamped
  persist(`${column}Width`, clamped)
}

let noticeTimer: ReturnType<typeof setTimeout> | null = null

/** `ms` keeps a long notice on screen long enough to be read. */
export function notify(kind: Notice['kind'], text: string, ms?: number): void {
  ui.notice = { kind, text }
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (ui.notice = null), ms ?? (kind === 'error' ? 9000 : 4000))
}

export function dismissNotice(): void {
  ui.notice = null
}

export function confirmDialog(request: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => {
    ui.confirm = { ...request, resolve }
  })
}

export function promptDialog(request: Omit<PromptRequest, 'resolve'>): Promise<string | null> {
  return new Promise((resolve) => {
    ui.prompt = { ...request, resolve }
  })
}

export const text = (key: MessageKey, params?: Record<string, string | number>): string =>
  i18n.t(key, params)

/**
 * The widths the columns have now: those the writer chose, narrowed where the window is too small
 * to leave the editor its width, and `right` null when the right sidebar has no room at all.
 */
export function fittedWidths(): {
  outline: number
  groups: number
  sheets: number
  right: number | null
} {
  const left: { key: 'outline' | 'groups' | 'sheets'; column: Column }[] = []
  if (ui.outlineVisible)
    left.push({ key: 'outline', column: { width: ui.outlineWidth, min: MIN_WIDTH.outline } })
  else {
    if (ui.groupsVisible)
      left.push({ key: 'groups', column: { width: ui.groupsWidth, min: MIN_WIDTH.groups } })
    if (ui.sheetsVisible)
      left.push({ key: 'sheets', column: { width: ui.sheetsWidth, min: MIN_WIDTH.sheets } })
  }
  const right = ui.rightSidebarVisible
    ? { width: ui.rightSidebarWidth, min: MIN_WIDTH.right }
    : null
  const fitted = fitColumns(
    windowWidth.value,
    left.map((l) => l.column),
    right,
    ui.splitOpen ? 2 * SPLIT_PANE_MIN : EDITOR_MIN,
  )
  const widths = { outline: ui.outlineWidth, groups: ui.groupsWidth, sheets: ui.sheetsWidth }
  left.forEach((l, i) => (widths[l.key] = fitted.left[i]!))
  return { ...widths, right: fitted.right }
}

export function setPreviewSidebar(visible: boolean, tab = ui.previewSidebarTab): void {
  ui.previewSidebarVisible = visible
  ui.previewSidebarTab = tab
  persist('previewSidebarVisible', visible)
  persist('previewSidebarTab', tab)
}

export function setPreviewZoom(zoom: PreviewZoom): void {
  ui.previewZoom = zoom
  persist('previewZoom', zoom)
}

export function setPreviewSpreads(half: ExportHalf, on: boolean): void {
  ui.previewSpreads[half] = on
  persist(half === 'document' ? 'previewSpreadsDocument' : 'previewSpreadsDesign', on)
}

export function setExportHalf(half: ExportHalf): void {
  ui.exportHalf = half
  persist('exportHalf', half)
}
