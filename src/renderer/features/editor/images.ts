import { syntaxTree } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'
import { DEFAULT_FIGURE_WIDTH, insertFigure, insertFigureGrid } from '@core/typst/edit'
import { besideFigure, cellSource, gridModel, rewriteGrid, withCell } from '@core/typst/figureGrids'
import { replaceFigureImage } from '@core/typst/figures'
import { MAX_ASSET_BYTES } from '@core/project/assets'
import { call } from '../../lib/api'
import { notify } from '../../lib/ui.svelte'
import { i18n } from '../../i18n/i18n.svelte'
import { focusFigureCaption } from '../../editor/figureWidget'
import { figureField, figureGridField } from '../../editor/figureState'

export type ImageKind = 'figure' | 'inline'

/**
 * Inserts an image that is already in the project's `assets/` folder, or, with an empty path, a
 * figure without an image yet (a placeholder). A figure puts the focus in its caption field, so the
 * caption can be typed right away; an image in the text just appears.
 */
export function insertImage(view: EditorView, path: string, kind: ImageKind, at?: number): void {
  if (at !== undefined)
    view.dispatch({ selection: { anchor: Math.min(at, view.state.doc.length) } })
  const { from, to } = view.state.selection.main
  const result = insertFigure(
    { doc: view.state.doc.toString(), tree: syntaxTree(view.state), from, to },
    { kind, path },
  )
  if (result.changes.length === 0) return
  view.dispatch({
    changes: result.changes,
    selection: { anchor: result.anchor },
    scrollIntoView: true,
    userEvent: 'input.paste',
  })
  if (kind !== 'figure') return
  const created = view.state.field(figureField).find((figure) => figure.end === result.anchor)
  if (created) focusFigureCaption(view, created.from)
}

/** Inserts a figure without an image: an empty frame with a button to choose the file later. */
export function insertPlaceholder(view: EditorView): void {
  insertImage(view, '', 'figure')
}

/** Asks for an image file with the system dialog, and copies it into the project. */
async function chooseFile(): Promise<string | null> {
  const chosen = await call(
    window.api.project.chooseImage({
      dialogTitle: i18n.t('dialog.chooseImage'),
      filterName: i18n.t('dialog.imageFilter'),
    }),
  )
  return chosen?.path ?? null
}

/** Asks for an image with the system dialog, copies it into the project, and inserts it in the text. */
export async function chooseAndInsert(view: EditorView, kind: ImageKind): Promise<void> {
  const path = await chooseFile()
  view.focus()
  if (path) insertImage(view, path, kind)
}

/**
 * Asks for an image and puts it in the figure that starts at `from`: its first image, or instead of
 * the one it has. Only the path changes, so the figure keeps its id (the label that references
 * point at), its caption, and its other arguments.
 */
export async function chooseAndReplace(view: EditorView, from: number): Promise<void> {
  const path = await chooseFile()
  if (!path) return
  // The sheet may have changed while the dialog was open: find the figure again.
  const figure = view.state.field(figureField).find((f) => f.from === from)
  if (!figure) return
  // In a grid the picture fills its cell: it has no width of its own.
  const width = figure.cell ? undefined : DEFAULT_FIGURE_WIDTH
  view.dispatch({ changes: replaceFigureImage(figure, path, width) })
  view.focus()
}

/**
 * Inserts a grid of figures of `rows` by `columns` empty frames as a paragraph of its own, and
 * chooses it: its tools show, and each frame has its button to choose a picture.
 */
export function insertGridCommand(view: EditorView, rows = 1, columns = 2): void {
  const { from, to } = view.state.selection.main
  const result = insertFigureGrid(
    { doc: view.state.doc.toString(), tree: syntaxTree(view.state), from, to },
    { rows, columns },
  )
  if (result.changes.length === 0) return
  view.dispatch({
    changes: result.changes,
    selection: { anchor: result.anchor },
    scrollIntoView: true,
    userEvent: 'input',
  })
  const created = view.state.field(figureGridField).findLast((grid) => grid.end <= result.anchor)
  if (created) view.dispatch({ selection: { anchor: created.from, head: created.end } })
}

/**
 * Asks for an image and puts it beside what starts at `from`: into the grid of figures there, as its
 * last picture, or beside the figure there, which becomes a grid of two with it. The new picture is
 * a figure with an empty caption and a label of its own.
 */
export async function chooseAndPutBeside(view: EditorView, from: number): Promise<void> {
  const path = await chooseFile()
  if (!path) return
  // The sheet may have changed while the dialog was open: find the grid or the figure again.
  const doc = view.state.doc.toString()
  const cell = cellSource(doc, path)
  const grid = view.state.field(figureGridField).find((g) => g.from === from)
  const figure = view.state
    .field(figureField)
    .find((f) => f.from === from && f.cell === null && f.kind !== 'inline')
  const model = grid ? gridModel(doc, grid) : null
  const edit =
    grid && model
      ? rewriteGrid(doc, grid, withCell(model, model.cells.length, cell))
      : figure
        ? besideFigure(doc, figure, cell)
        : null
  if (!edit) return
  view.dispatch({ changes: edit, userEvent: 'input' })
  // The grid is chosen, so its tools are at hand for the next picture.
  const made = view.state.field(figureGridField).find((g) => g.from === from)
  if (made)
    view.dispatch({ selection: { anchor: made.from, head: made.end }, scrollIntoView: true })
  view.focus()
}

/** The image files in a paste or a drop. */
export function imageFilesOf(data: DataTransfer | null): File[] {
  return data ? [...data.files].filter((file) => file.type.startsWith('image/')) : []
}

/**
 * Whether a paste that holds a picture is text all the same. A spreadsheet or a word processor
 * copies a picture of the cells or lines beside their text, and the writer means the text. A
 * picture copied by itself comes without HTML (a file, a screenshot), or with HTML that holds
 * nothing but the picture (copied in a browser).
 */
export function pictureOfText(data: DataTransfer | null): boolean {
  const html = data?.types.includes('text/html') ? data.getData('text/html') : ''
  if (html.trim() === '') return false
  const body = new DOMParser().parseFromString(html, 'text/html').body
  return (body.textContent ?? '').trim() !== ''
}

/** How many pictures one paste or drop brings in: a folder dropped by mistake stays small. */
export const MOST_IMAGES = 10

/**
 * Adds pasted or dropped image files to the project and inserts each as a figure. What is left
 * out is said: a file too large for the project (seen before it is read), and the pictures beyond
 * the most one paste or drop brings in.
 */
export async function importFiles(view: EditorView, files: File[], at?: number): Promise<void> {
  let position = at
  let tooLarge = false
  for (const file of files.slice(0, MOST_IMAGES)) {
    if (file.size > MAX_ASSET_BYTES) {
      tooLarge = true
      continue
    }
    const data = new Uint8Array(await file.arrayBuffer())
    const added = await call(window.api.project.addImage({ name: file.name || 'bild', data }))
    if (!added) continue
    insertImage(view, added.path, 'figure', position)
    position = undefined // the next one goes after the one just inserted
  }
  if (files.length > MOST_IMAGES)
    notify('error', i18n.t('image.onlyFirst', { count: MOST_IMAGES, total: files.length }))
  else if (tooLarge) notify('error', i18n.t('error.too_large'))
}
