import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { WidgetType } from '@codemirror/view'
import { setLayoutBehind } from '@core/typst/figureLayout'
import type { FigureRole } from '@core/typst/figureLayout'
import {
  addGridCaption,
  captionCell,
  gridModel,
  levelShares,
  removeGridCaption,
  rewriteGrid,
  setGridCaption,
  withCellMoved,
  withColumns,
  withoutCell,
} from '@core/typst/figureGrids'
import type { GridModel } from '@core/typst/figureGrids'
import { MAX_GRID_COLUMNS, updateFigure } from '@core/typst/figures'
import { fitsIn } from '@core/typst/fits'
import { partLetter } from '@core/typst/targets'
import { CAPTION, captionLabel, paintCaption } from './caption'
import { el } from './dom'
import { historyKey, typedIn } from './fieldHistory'
import { assetUrl, figureGridField } from './figureState'
import type { FigureConfig, FigureView, GridView } from './figureState'
import { icon } from './icons'
import type { IconName } from './icons'
import { roleButton, showRole } from './roleButton'

/** What the handlers of one drawn grid need, kept up to date when it is redrawn. */
interface Context {
  grid: GridView
  config: FigureConfig
  view: EditorView
  readOnly: boolean
  /** The cell whose picture was pressed last, while the grid is chosen: the tools of a cell act on it. */
  active: number | null
}
const contexts = new WeakMap<HTMLElement, Context>()

/** The grid that is at this element now (the document may have moved since it was drawn). */
function current(root: HTMLElement): GridView | null {
  const ctx = contexts.get(root)
  if (!ctx) return null
  const at = ctx.view.posAtDOM(root)
  return ctx.view.state.field(figureGridField).find((g) => g.from <= at && g.end >= at) ?? ctx.grid
}

/** What a change of the grid needs a new drawing for: its pictures. The rest is painted in place. */
const shapeOf = (grid: GridView): string =>
  grid.cells
    .map(({ figure }) => [figure.path, figure.empty, figure.alt].join('\u0001'))
    .join('\u0000')

/** Selects the whole grid: it is drawn marked, and Delete removes it. */
function select(root: HTMLElement): void {
  const ctx = contexts.get(root)
  const grid = current(root)
  if (!ctx || !grid) return
  ctx.view.dispatch({ selection: EditorSelection.range(grid.from, grid.end) })
  ctx.view.focus()
}

/** Leaves a caption: the caret goes behind the grid, and the editor has the focus. */
function exit(root: HTMLElement): void {
  const ctx = contexts.get(root)
  const grid = current(root)
  if (!ctx || !grid) return
  ctx.view.dispatch({ selection: { anchor: grid.end }, scrollIntoView: true })
  ctx.view.focus()
}

/** Gives the grid that starts at `from` a role: where it stands on the page. */
export function placeGrid(view: EditorView, from: number, role: FigureRole | null): void {
  const grid = view.state.field(figureGridField).find((g) => g.from === from)
  // A role of a later version stays until the writer chooses one: "Standard" is what it shows.
  if (grid && (role !== null || grid.layout)) {
    const edit = setLayoutBehind(
      view.state.doc.toString(),
      grid.to,
      role ? { role, focus: [50, 50] } : null,
    )
    if (edit)
      view.dispatch({
        changes: edit,
        selection: EditorSelection.range(grid.from, edit.from + edit.insert.length),
        userEvent: 'input',
      })
  }
  view.focus()
}

/** Writes the grid as `change` makes its model, and keeps it chosen as far as it is still there. */
function rewrite(root: HTMLElement, change: (model: GridModel, grid: GridView) => GridModel): void {
  const ctx = contexts.get(root)
  const grid = current(root)
  if (!ctx || !grid) return
  const doc = ctx.view.state.doc.toString()
  const edit = rewriteGrid(doc, grid, change(gridModel(doc, grid), grid))
  if (!edit) return
  const grown = edit.insert.length - (edit.to - edit.from)
  ctx.view.dispatch({
    changes: edit,
    selection: EditorSelection.range(grid.from, Math.max(grid.from, grid.end + grown)),
    userEvent: 'input',
  })
}

/**
 * A grid of figures in the editor: the pictures side by side in their columns, each with its
 * caption under it, and under all of them the caption of the whole. Without words there, every
 * picture is a figure with its own number; with words the grid is one figure, and the pictures are
 * its parts, lettered (a), (b). While the grid is chosen its tools stand in its corner: where it
 * stands on the page, fewer or more columns, pictures of a row equally high, another picture; and
 * for the picture pressed last: its place in the order, another image, out of the grid.
 */
export class FigureGridWidget extends WidgetType {
  private readonly key: string

  constructor(
    private readonly grid: GridView,
    private readonly config: FigureConfig,
    private readonly selected: boolean,
  ) {
    super()
    this.key = [
      shapeOf(grid),
      grid.shares.join(' '),
      grid.number,
      grid.group
        ? `${grid.group.caption.text}\u0001${grid.group.caption.to - grid.group.caption.from}`
        : '',
      grid.layout?.role,
      ...grid.cells.map(({ figure: f }) =>
        [
          f.kind,
          f.number,
          f.part,
          f.caption?.text,
          f.caption ? f.caption.to - f.caption.from : '',
        ].join('\u0001'),
      ),
      selected,
      config.supplement,
      config.separator,
      Boolean(config.onOpen),
    ].join('\u0000')
  }

  override eq(other: FigureGridWidget): boolean {
    return other.key === this.key && other.config.labels === this.config.labels
  }

  override get estimatedHeight(): number {
    return 300
  }

  private get readOnly(): boolean {
    return Boolean(this.config.onOpen)
  }

  /** The label before a cell's caption: its letter as a part, its number as a figure, or the word alone. */
  private cellLabel(figure: FigureView): string {
    const { supplement, separator } = this.config
    if (figure.part !== null) return `(${partLetter(figure.part + 1)})`
    return captionLabel(supplement, figure.number, separator)
  }

  /** The state that follows the document without a new drawing. */
  private paint(root: HTMLElement, view: EditorView): void {
    const { grid, config } = this
    const ctx = contexts.get(root)
    const active = this.selected ? (ctx?.active ?? null) : null
    if (ctx) ctx.active = active
    root.classList.toggle('selected', this.selected)
    root.setAttribute('aria-label', config.labels.grid.aria(grid.cells.length))
    const cells = root.querySelector<HTMLElement>('.cm-grid-cells')
    // Each column has its share of the width and no smallest width of its own: a caption's field
    // gives way, so eight columns still fit the text.
    if (cells)
      cells.style.gridTemplateColumns = grid.shares
        .map((share) => `minmax(0, ${share}fr)`)
        .join(' ')

    root.querySelectorAll<HTMLElement>('.cm-grid-cell').forEach((cell, index) => {
      const figure = grid.cells[index]?.figure
      if (!figure) return
      cell.classList.toggle('active', active === index)
      cell.title = figure.path
      const source = figure.caption
        ? view.state.sliceDoc(figure.caption.from, figure.caption.to)
        : ''
      const row = cell.querySelector<HTMLElement>(`.${CAPTION.row}`)
      if (row) paintCaption(row, this.cellLabel(figure), source.trim() === '')
      const input = cell.querySelector<HTMLInputElement>('input')
      if (input && !typedIn(input) && input.value !== source) {
        input.value = source
        input.removeAttribute('aria-invalid')
      }
      const text = cell.querySelector<HTMLElement>(`.${CAPTION.text}`)
      if (text) text.textContent = figure.caption?.text ?? ''
    })

    // The caption of the whole: "Abbildung 3:" once it has words, the word alone before.
    const whole = root.querySelector<HTMLElement>('.cm-grid-caption')
    const words = grid.group
      ? view.state.sliceDoc(grid.group.caption.from, grid.group.caption.to)
      : ''
    if (whole) {
      paintCaption(
        whole,
        captionLabel(config.supplement, grid.number, config.separator),
        words.trim() === '',
      )
      const input = whole.querySelector<HTMLInputElement>('input')
      if (input && !typedIn(input) && input.value !== words) {
        input.value = words
        input.removeAttribute('aria-invalid')
      }
      const text = whole.querySelector<HTMLElement>(`.${CAPTION.text}`)
      if (text) text.textContent = grid.group?.caption.text ?? ''
    }

    const role = grid.layout?.role ?? null
    const tag = root.querySelector<HTMLElement>('.cm-figure-role')
    if (tag) {
      tag.textContent = role ? config.labels.roleName(role) : ''
      tag.hidden = role === null
    }
    const place = root.querySelector<HTMLElement>('.cm-grid-place')
    if (place) showRole(place, config.labels.role, config.labels.roleName(role))
    const columns = grid.shares.length
    const set = (name: string, change: (button: HTMLButtonElement) => void): void => {
      const button = root.querySelector<HTMLButtonElement>(`.cm-grid-tool[data-tool="${name}"]`)
      if (button) change(button)
    }
    set('fewer', (b) => (b.disabled = columns <= 1))
    set('more', (b) => (b.disabled = columns >= Math.min(MAX_GRID_COLUMNS, grid.cells.length)))
    set('level', (b) => {
      b.setAttribute('aria-pressed', String(grid.shares.some((share) => share !== grid.shares[0])))
      b.disabled = columns < 2
    })
    set('back', (b) => (b.disabled = active === null || active === 0))
    set('on', (b) => (b.disabled = active === null || active === grid.cells.length - 1))
    set('replace', (b) => (b.disabled = active === null))
    set('remove', (b) => (b.disabled = active === null))
    const ofCell = root.querySelector<HTMLElement>('.cm-grid-cell-tools')
    if (ofCell) ofCell.hidden = active === null
  }

  override toDOM(view: EditorView): HTMLElement {
    const root = el('figure', 'cm-figure-grid')
    root.setAttribute('role', 'group')
    contexts.set(root, {
      grid: this.grid,
      config: this.config,
      view,
      readOnly: this.readOnly,
      active: null,
    })
    this.draw(root, view)
    if (this.readOnly) {
      root.addEventListener('click', () => {
        const grid = current(root)
        if (grid) this.config.onOpen?.(view, grid.from)
      })
    } else {
      root.addEventListener('mousedown', (event) => {
        const target = event.target as HTMLElement
        if (target.closest('input, button')) return // typing and the tools take their own events
        event.preventDefault()
        const ctx = contexts.get(root)
        const cell = target.closest<HTMLElement>('.cm-grid-cell')
        if (ctx) ctx.active = cell ? Number(cell.dataset['index']) : null
        select(root)
        // The grid may have been chosen already: then nothing is drawn again, and the mark moves here.
        const shown = widgets.get(root) ?? this
        shown.paint(root, contexts.get(root)?.view ?? view)
      })
    }
    widgets.set(root, this)
    this.paint(root, view)
    return root
  }

  override updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const ctx = contexts.get(dom)
    if (!ctx) return false
    if (ctx.readOnly !== this.readOnly || ctx.config.labels !== this.config.labels) return false
    const redraw = shapeOf(ctx.grid) !== shapeOf(this.grid)
    ctx.grid = this.grid
    ctx.config = this.config
    ctx.view = view
    widgets.set(dom, this)
    // Other pictures: the cells are made anew in the element that is there, which keeps its place.
    if (redraw) {
      if (ctx.active !== null && ctx.active >= this.grid.cells.length) ctx.active = null
      this.draw(dom, view)
    }
    this.paint(dom, view)
    view.requestMeasure()
    return true
  }

  /** The pictures in their cells, the tools, and the caption of the whole. */
  private draw(root: HTMLElement, view: EditorView): void {
    const { grid } = this
    const readOnly = this.readOnly
    const box = el('div', 'cm-grid-box')
    const cells = el('div', 'cm-grid-cells')
    grid.cells.forEach(({ figure }, index) => cells.append(this.cell(root, view, figure, index)))
    const tag = el('span', 'cm-role-tag cm-figure-role')
    tag.hidden = true
    box.append(cells)
    if (!readOnly) box.append(this.tools(root))
    box.append(tag)
    const caption = el('figcaption', `${CAPTION.row} cm-grid-caption`)
    caption.append(el('span', CAPTION.label))
    if (readOnly) caption.append(el('span', CAPTION.text))
    else caption.append(this.wholeCaption(root))
    root.replaceChildren(box, caption)
  }

  /** One cell: the picture, or a frame where there is none, and its caption. */
  private cell(
    root: HTMLElement,
    view: EditorView,
    figure: FigureView,
    index: number,
  ): HTMLElement {
    const { labels } = this.config
    const cell = el('div', 'cm-grid-cell')
    cell.dataset['index'] = String(index)
    const picture = el('div', 'cm-grid-picture')
    // A cell without a picture is a frame with the way to choose one. In a narrow cell only the
    // button's symbol is left of it (`ui/figures.css`).
    const frame = (text: string, button: string): HTMLElement => {
      const box = el('div', 'cm-grid-empty')
      box.setAttribute('role', 'img')
      box.setAttribute('aria-label', text)
      box.append(el('span', 'cm-grid-empty-text', text))
      if (!this.readOnly) {
        const choose = el('button', 'k-button k-button-sm cm-grid-choose')
        choose.type = 'button'
        choose.title = button
        choose.setAttribute('aria-label', button)
        choose.append(icon('photo', 16), el('span', 'cm-grid-choose-name', button))
        choose.addEventListener('click', () => {
          const ctx = contexts.get(root)
          const now = current(root)?.cells[index]?.figure
          if (ctx && now) ctx.config.pick(ctx.view, now.from)
        })
        box.append(choose)
      }
      return box
    }
    const url = figure.empty ? null : assetUrl(figure.path)
    if (figure.empty) picture.append(frame(labels.empty, labels.chooseImage))
    else if (!url) picture.append(frame(labels.invalid(figure.path), labels.replaceImage))
    else {
      const img = document.createElement('img')
      img.className = 'cm-figure-image'
      img.src = url
      img.alt = figure.alt ?? (figure.caption?.text || figure.path)
      img.draggable = false
      img.addEventListener('load', () => view.requestMeasure())
      img.addEventListener('error', () => {
        picture.replaceChildren(frame(labels.missing(figure.path), labels.replaceImage))
        view.requestMeasure()
      })
      picture.append(img)
    }
    const row = el('div', `${CAPTION.row} cm-grid-cell-caption`)
    row.append(el('span', CAPTION.label))
    if (this.readOnly) row.append(el('span', CAPTION.text))
    else row.append(this.cellCaption(root, index))
    cell.append(picture, row)
    return cell
  }

  /** The field of a cell's caption. A picture by itself becomes a figure with the first word. */
  private cellCaption(root: HTMLElement, index: number): HTMLInputElement {
    const { labels } = this.config
    const input = el('input', `${CAPTION.input} cm-grid-cell-input`)
    input.type = 'text'
    input.placeholder = labels.captionPlaceholder
    input.setAttribute('autocomplete', 'off')
    input.setAttribute('aria-label', labels.captionPlaceholder)
    input.addEventListener('input', () => {
      const ctx = contexts.get(root)
      const figure = current(root)?.cells[index]?.figure
      if (!ctx || !figure) return
      if (!fitsIn('content', input.value)) {
        input.setAttribute('aria-invalid', 'true')
        input.title = labels.captionInvalid
        return
      }
      input.removeAttribute('aria-invalid')
      input.removeAttribute('title')
      const doc = ctx.view.state.doc.toString()
      const edit =
        figure.kind === 'figure'
          ? updateFigure(doc, figure, { caption: input.value })
          : input.value.trim() === ''
            ? null
            : captionCell(doc, figure, input.value)
      if (edit) ctx.view.dispatch({ changes: edit, userEvent: 'input.type' })
    })
    this.fieldKeys(root, input)
    return input
  }

  /**
   * The field of the caption of the whole. Its first word puts the figure around the grid, and a
   * caption emptied and left takes it away again.
   */
  private wholeCaption(root: HTMLElement): HTMLInputElement {
    const { labels } = this.config
    const input = el('input', `${CAPTION.input} cm-grid-caption-input`)
    input.type = 'text'
    input.placeholder = labels.grid.captionPlaceholder
    input.setAttribute('autocomplete', 'off')
    input.setAttribute('aria-label', labels.grid.captionPlaceholder)
    input.addEventListener('input', () => {
      const ctx = contexts.get(root)
      const grid = current(root)
      if (!ctx || !grid) return
      if (!fitsIn('content', input.value)) {
        input.setAttribute('aria-invalid', 'true')
        input.title = labels.captionInvalid
        return
      }
      input.removeAttribute('aria-invalid')
      input.removeAttribute('title')
      const doc = ctx.view.state.doc.toString()
      const changes = grid.group
        ? setGridCaption(doc, grid, input.value)
        : input.value.trim() === ''
          ? null
          : addGridCaption(doc, grid, input.value)
      if (changes) ctx.view.dispatch({ changes, userEvent: 'input.type' })
    })
    // Not within the event: the field may lose the focus to a press in the text, whose place the
    // editor has worked out already, and the sheet must not change under it.
    input.addEventListener('blur', () =>
      setTimeout(() => {
        const ctx = contexts.get(root)
        const grid = root.isConnected ? current(root) : null
        if (!ctx || !grid?.group || grid.group.numbered || document.activeElement === input) return
        const changes = removeGridCaption(ctx.view.state.doc.toString(), grid)
        if (changes) ctx.view.dispatch({ changes, userEvent: 'input' })
      }),
    )
    this.fieldKeys(root, input)
    return input
  }

  /** Undo and redo are the sheet's, and Enter or Escape leave the field. */
  private fieldKeys(root: HTMLElement, input: HTMLInputElement): void {
    input.addEventListener('keydown', (event) => {
      const ctx = contexts.get(root)
      if (!ctx) return
      if (historyKey(event, ctx.view, input)) return
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        exit(root)
      }
    })
  }

  /** The tools in the grid's corner: those of the grid, and those of the picture pressed last. */
  private tools(root: HTMLElement): HTMLElement {
    const { labels } = this.config
    const bar = el('div', 'cm-grid-tools k-popover k-bar')
    bar.setAttribute('role', 'toolbar')
    bar.setAttribute('aria-label', labels.grid.tools)
    // Pressing a tool does not take the focus or the selection from the text.
    bar.addEventListener('mousedown', (event) => event.preventDefault())
    const tool = (name: string, symbol: IconName, text: string, run: () => void) => {
      const button = el('button', 'k-icon-button k-icon-button-sm cm-grid-tool')
      button.type = 'button'
      button.dataset['tool'] = name
      button.title = text
      button.setAttribute('aria-label', text)
      button.append(icon(symbol, 16))
      button.addEventListener('click', run)
      return button
    }
    const activeOf = (): number | null => contexts.get(root)?.active ?? null
    const move = (by: 1 | -1): void => {
      const ctx = contexts.get(root)
      const from = activeOf()
      if (!ctx || from === null) return
      ctx.active = from + by
      rewrite(root, (model) => withCellMoved(model, from, from + by))
    }

    const place = roleButton('cm-grid-place', true)
    place.addEventListener('click', () => {
      const ctx = contexts.get(root)
      const grid = current(root)
      if (ctx && grid)
        ctx.config.pickGridRole(ctx.view, grid.from, grid.layout?.role ?? null, place)
    })
    const ofGrid = el('div', 'k-bar-group')
    ofGrid.append(
      place,
      tool('fewer', 'column-remove', labels.grid.fewerColumns, () =>
        rewrite(root, (model) => withColumns(model, model.shares.length - 1)),
      ),
      tool('more', 'column-insert-right', labels.grid.moreColumns, () =>
        rewrite(root, (model) => withColumns(model, model.shares.length + 1)),
      ),
      tool('level', 'layout-distribute-horizontal', labels.grid.level, () =>
        rewrite(root, (model) => {
          if (model.shares.some((share) => share !== model.shares[0]))
            return withColumns(model, model.shares.length)
          // The shapes of the first row's pictures, as they were loaded.
          const shapes = model.shares.map((_, column) => {
            const img = root
              .querySelectorAll<HTMLElement>('.cm-grid-cell')
              [column]?.querySelector('img')
            return img && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1
          })
          return { ...model, shares: levelShares(shapes) }
        }),
      ),
      tool('add', 'photo-plus', labels.grid.add, () => {
        const ctx = contexts.get(root)
        const grid = current(root)
        if (ctx && grid) ctx.config.pickBeside(ctx.view, grid.from)
      }),
    )
    const ofCell = el('div', 'k-bar-group cm-grid-cell-tools')
    ofCell.append(
      tool('back', 'arrow-left', labels.grid.moveBack, () => move(-1)),
      tool('on', 'arrow-right', labels.grid.moveOn, () => move(1)),
      tool('replace', 'replace', labels.replaceImage, () => {
        const ctx = contexts.get(root)
        const figure = current(root)?.cells[activeOf() ?? -1]?.figure
        if (ctx && figure) ctx.config.pick(ctx.view, figure.from)
      }),
      tool('remove', 'x', labels.grid.remove, () => {
        const ctx = contexts.get(root)
        const index = activeOf()
        if (!ctx || index === null) return
        ctx.active = null
        rewrite(root, (model) => withoutCell(model, index))
      }),
    )
    bar.append(ofGrid, ofCell)
    return bar
  }

  override ignoreEvent(): boolean {
    return true
  }

  override destroy(dom: HTMLElement): void {
    contexts.delete(dom)
    widgets.delete(dom)
  }
}

/** The widget that drew each element last: a press paints with what the document has now. */
const widgets = new WeakMap<HTMLElement, FigureGridWidget>()
