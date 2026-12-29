import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { WidgetType } from '@codemirror/view'
import { fitsIn } from '@core/typst/fits'
import { draggedFocus, setLayoutBehind, withRole } from '@core/typst/figureLayout'
import type { FigureLayout, FigureRole } from '@core/typst/figureLayout'
import { updateFigure } from '@core/typst/figures'
import { CAPTION, captionLabel, paintCaption } from './caption'
import { drawCaption } from './captionDrawing'
import { icon } from './icons'
import { assetUrl, figureField } from './figureState'
import type { FigureConfig, FigureView } from './figureState'
import { el } from './dom'
import { roleButton, showRole } from './roleButton'
import { historyKey, typedIn } from './fieldHistory'
import { writeHeldBackOnLeave } from './heldBack'

/** The widths the tools over an image offer. */
export const WIDTHS = ['25%', '50%', '75%', '100%']

const LENGTH = /^\d+(\.\d+)?(%|pt|cm|mm|in|em)$/

/** A Typst length that CSS understands too (percent, points, centimeters, millimeters, inches, em). */
const cssLength = (value: string | null): string | null =>
  value && LENGTH.test(value) ? value : null

/** Where a picture that covers its box stands in it: the part that stays, as CSS says it. */
const positionOf = (focus: readonly [number, number]): string => `${focus[0]}% ${focus[1]}%`

/** What the handlers of one drawn figure need, kept up to date when it is redrawn. */
interface Context {
  figure: FigureView
  config: FigureConfig
  view: EditorView
  readOnly: boolean
}
const contexts = new WeakMap<HTMLElement, Context>()

/** The figure that is at this element now (the document may have moved since it was drawn). */
function current(root: HTMLElement): FigureView | null {
  const ctx = contexts.get(root)
  if (!ctx) return null
  const at = ctx.view.posAtDOM(root)
  return ctx.view.state.field(figureField).find((f) => f.from <= at && f.end >= at) ?? ctx.figure
}

/**
 * A box where no image can be drawn, with the way out: choose an image. What is wrong is said in
 * words; that there is no image yet only where there is no button to say so.
 */
function emptyBox(
  root: HTMLElement,
  text: string,
  button: string | null,
  wrong = false,
): HTMLElement {
  const box = el('div', 'cm-figure-empty' + (wrong ? ' missing' : ''))
  box.setAttribute('role', 'img')
  box.setAttribute('aria-label', text)
  if (wrong || button === null) box.append(el('span', 'cm-figure-empty-text', text))
  if (button !== null) {
    const choose = el('button', 'k-button k-button-plain cm-figure-choose')
    choose.type = 'button'
    choose.append(icon('photo', 16), document.createTextNode(button))
    choose.addEventListener('click', () => pick(root))
    box.append(choose)
  }
  return box
}

/** A box for an image in the text that cannot be drawn. */
function inlineBox(text: string): HTMLElement {
  const box = el('span', 'cm-figure-missing inline')
  box.setAttribute('role', 'img')
  box.setAttribute('aria-label', text)
  box.append(el('span', 'cm-figure-missing-text', text))
  return box
}

function pick(root: HTMLElement): void {
  const ctx = contexts.get(root)
  const figure = current(root)
  if (ctx && figure) ctx.config.pick(ctx.view, figure.from)
}

/** Selects the whole figure, as Backspace next to it does: it is drawn marked, and Delete removes it. */
function select(root: HTMLElement): void {
  const ctx = contexts.get(root)
  const figure = current(root)
  if (!ctx || !figure) return
  ctx.view.dispatch({ selection: EditorSelection.range(figure.from, figure.end) })
  ctx.view.focus()
}

/**
 * Writes where the figure that starts at `from` stands on the page (null for a standard one), and
 * keeps it chosen: the comment behind it is the figure's too.
 */
function writeLayout(view: EditorView, from: number, layout: FigureLayout | null): void {
  const figure = view.state.field(figureField).find((f) => f.from === from)
  if (!figure || figure.kind === 'inline') return
  const edit = setLayoutBehind(view.state.doc.toString(), figure.to, layout)
  if (!edit) return
  view.dispatch({
    changes: edit,
    selection: EditorSelection.range(figure.from, edit.from + edit.insert.length),
    userEvent: 'input',
  })
}

/** Gives the figure that starts at `from` a role: where it stands on the page. */
export function placeFigure(view: EditorView, from: number, role: FigureRole | null): void {
  const figure = view.state.field(figureField).find((f) => f.from === from)
  // A role of a later version stays until the writer chooses one: "Standard" is what it shows.
  if (figure && (role !== null || figure.layout))
    writeLayout(view, from, withRole(figure.layout, role))
  view.focus()
}

/** Leaves the caption: the caret goes behind the figure, and the editor has the focus. */
function exit(root: HTMLElement): void {
  const ctx = contexts.get(root)
  const figure = current(root)
  if (!ctx || !figure) return
  ctx.view.dispatch({ selection: { anchor: figure.end }, scrollIntoView: true })
  ctx.view.focus()
}

/**
 * Puts the focus in the caption of the figure that starts at `from`, to type it right away.
 * `chosen`: so much of its beginning is chosen, to be written over; what follows it stays.
 */
export function focusFigureCaption(view: EditorView, from: number, chosen?: number): void {
  for (const root of view.contentDOM.querySelectorAll<HTMLElement>('.cm-figure')) {
    if (view.posAtDOM(root) !== from) continue
    const input = root.querySelector<HTMLInputElement>('.cm-figure-caption-input')
    input?.focus()
    if (chosen !== undefined) input?.setSelectionRange(0, chosen)
    return
  }
}

/**
 * How a figure is built: what a change of it needs a redraw for. The size is not part of it: a new
 * width is put on the picture where it is, so the tools over it stay under the pointer.
 */
const shapeOf = (f: FigureView): string => [f.kind, f.path, f.empty, f.alt].join('\u0000')

/**
 * An image in the editor. A figure is the picture with its tools over it while it is chosen (width,
 * where it stands on the page, replace; Backspace removes it), and under it "Abbildung N:" and a caption field that is typed in directly, like a table's. A
 * figure without an image yet is an empty frame with a button that asks for the file. A bare image
 * has the tools but no caption, and an image in the text is small and opens its popover. Every
 * change goes into the sheet as a normal transaction (so undo works) and touches only the argument
 * that changed. The widget is atomic: a click on the picture selects it as a whole.
 */
export class FigureWidget extends WidgetType {
  private readonly key: string

  constructor(
    private readonly figure: FigureView,
    private readonly config: FigureConfig,
    private readonly block: boolean,
    private readonly selected: boolean,
  ) {
    super()
    const f = figure
    this.key = [
      shapeOf(f),
      f.width,
      f.height,
      f.caption?.text,
      f.caption ? f.caption.to - f.caption.from : '',
      f.number,
      f.layout?.role,
      f.layout?.focus.join(' '),
      config.page.width,
      config.page.height,
      block,
      selected,
      config.supplement,
      config.separator,
      config.labels,
      Boolean(config.onOpen),
    ]
      .map((part) => (typeof part === 'object' ? 'labels' : String(part)))
      .join('\u0000')
    this.labelsOf = config.labels
  }

  private readonly labelsOf: FigureConfig['labels']

  override eq(other: FigureWidget): boolean {
    return other.key === this.key && other.labelsOf === this.labelsOf
  }

  override get estimatedHeight(): number {
    return this.block ? (this.figure.empty ? 260 : 300) : -1
  }

  private get inline(): boolean {
    return this.figure.kind === 'inline' || !this.block
  }

  private get readOnly(): boolean {
    return Boolean(this.config.onOpen)
  }

  /** The text that names the figure for screen readers. */
  private ariaLabel(): string {
    const { figure, config } = this
    const caption = figure.caption?.text ?? ''
    return figure.number !== null
      ? config.labels.aria(config.supplement, figure.number, caption)
      : config.labels.ariaPlain(caption || figure.alt || figure.path)
  }

  /** The state that follows the document without a redraw: marks, number, caption field, widths. */
  private paint(root: HTMLElement, view: EditorView): void {
    const { figure, config } = this
    root.classList.toggle('selected', this.selected)
    root.setAttribute('aria-label', this.ariaLabel())
    const input = root.querySelector<HTMLInputElement>('.cm-figure-caption-input')
    const source = figure.caption ? view.state.sliceDoc(figure.caption.from, figure.caption.to) : ''
    const row = root.querySelector<HTMLElement>('.cm-figure-caption')
    if (row)
      paintCaption(
        row,
        captionLabel(config.supplement, figure.number, config.separator),
        source.trim() === '',
      )
    // What is being typed is not overwritten, unless it is brackets that cannot be in the text yet.
    if (input && !typedIn(input) && input.value !== source) {
      input.value = source
      input.removeAttribute('aria-invalid')
    }
    if (row)
      drawCaption(row, {
        source,
        view,
        from: figure.caption?.from ?? null,
        at: () => current(root)?.caption?.from ?? null,
      })
    // The size belongs to the box around the picture, so the mark of a chosen figure follows the
    // picture and not the width of the text: the picture fills its box.
    const holder = root.querySelector<HTMLElement>('.cm-figure-holder')
    // A picture over a whole page is drawn as the page cuts it: its box is as wide as the text, has
    // the paper's shape, and the picture covers it. The page sets its size, so the widths are not
    // offered.
    const role = figure.layout?.role ?? null
    const cover = role === 'full-page' && Boolean(holder?.querySelector('.cm-figure-image'))
    if (holder) {
      const { width, height } = config.page
      holder.classList.toggle('cover', cover)
      holder.style.aspectRatio = cover ? `${width} / ${height}` : ''
      holder.style.width = cover ? '100%' : (cssLength(figure.width) ?? '')
      if (cover && !this.readOnly) holder.title = config.labels.cut
      else holder.removeAttribute('title')
    }
    for (const img of root.querySelectorAll<HTMLElement>('.cm-figure-image')) {
      img.style.width = cover || cssLength(figure.width) ? '100%' : ''
      img.style.height = cover ? '100%' : (cssLength(figure.height) ?? '')
      img.style.objectPosition = cover ? positionOf(figure.layout!.focus) : ''
    }
    for (const img of root.querySelectorAll<HTMLElement>('.cm-inline-image'))
      img.style.height = cssLength(figure.height) ?? '1em'
    for (const button of root.querySelectorAll<HTMLButtonElement>('.cm-figure-width')) {
      button.setAttribute(
        'aria-checked',
        String(!cover && button.dataset['width'] === figure.width),
      )
      button.disabled = cover
    }
    const sizes = root.querySelector<HTMLElement>('.cm-figure-widths')
    if (sizes) sizes.hidden = cover
    // The role's name stands in the corner of a figure that is not a standard one, where the tools
    // are while the figure is chosen: there the name is the button that opens the roles.
    const tag = root.querySelector<HTMLElement>('.cm-figure-role')
    if (tag) {
      tag.textContent = role ? config.labels.roleName(role) : ''
      tag.hidden = role === null
    }
    const place = root.querySelector<HTMLElement>('.cm-figure-place')
    if (place) {
      place.dataset['role'] = role ?? 'standard'
      showRole(place, config.labels.role, config.labels.roleName(role))
    }
  }

  override toDOM(view: EditorView): HTMLElement {
    const { figure, config } = this
    const readOnly = this.readOnly
    const inline = this.inline
    const root = el(inline ? 'span' : 'figure', 'cm-figure' + (inline ? ' inline' : ''))
    root.setAttribute('role', 'group')
    root.title = figure.path
    contexts.set(root, { figure, config, view, readOnly })

    if (inline) this.drawInline(root, view)
    else this.drawBlock(root, view)

    // The click does not move the caret. The figure may have moved since this element was made, so
    // ask where it is now.
    if (readOnly) {
      root.addEventListener('click', () => {
        const f = current(root)
        if (f) config.onOpen?.(view, f.from)
      })
    } else {
      root.addEventListener('mousedown', (event) => {
        const target = event.target as HTMLElement
        if (target.closest('input, button')) return // typing and the tools take their own events
        event.preventDefault()
        select(root)
      })
    }
    this.paint(root, view)
    return root
  }

  override updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const ctx = contexts.get(dom)
    if (!ctx || shapeOf(ctx.figure) !== shapeOf(this.figure)) return false
    if (ctx.readOnly !== this.readOnly || ctx.config.labels !== this.config.labels) return false
    if (dom.classList.contains('inline') !== this.inline) return false
    ctx.figure = this.figure
    ctx.config = this.config
    ctx.view = view
    this.paint(dom, view)
    view.requestMeasure()
    return true
  }

  // --- an image in the text ---------------------------------------------------------------------

  private drawInline(root: HTMLElement, view: EditorView): void {
    const { figure, config } = this
    const caption = figure.caption?.text ?? ''
    const frame = el('span', 'cm-figure-frame')
    const url = assetUrl(figure.path)
    const show = (node: HTMLElement): void => {
      frame.replaceChildren(node)
      view.requestMeasure()
    }
    if (!url) frame.append(inlineBox(config.labels.invalid(figure.path)))
    else {
      const img = document.createElement('img')
      img.className = 'cm-inline-image'
      img.src = url
      img.alt = figure.alt ?? (caption || figure.path)
      img.draggable = false
      const height = cssLength(figure.height)
      img.style.height = height ?? '1em'
      img.addEventListener('load', () => view.requestMeasure())
      img.addEventListener('error', () => show(inlineBox(config.labels.missing(figure.path))))
      frame.append(img)
    }
    root.append(frame)
  }

  // --- a figure or a bare image -------------------------------------------------------------------

  private drawBlock(root: HTMLElement, view: EditorView): void {
    const { figure, config } = this
    const { labels } = config
    const readOnly = this.readOnly
    const caption = figure.caption?.text ?? ''

    const frame = el('div', 'cm-figure-frame')
    const holder = el('div', 'cm-figure-holder')
    // Where the figure stands on the page, if not as a standard one: a quiet word in its corner.
    const tag = el('span', 'cm-role-tag cm-figure-role')
    tag.hidden = true
    const show = (node: HTMLElement): void => {
      holder.replaceChildren(node, tag)
      holder.classList.remove('cover')
      holder.style.aspectRatio = ''
      holder.style.width = ''
      view.requestMeasure()
    }
    if (figure.empty)
      holder.append(emptyBox(root, labels.empty, readOnly ? null : labels.chooseImage))
    else {
      const url = assetUrl(figure.path)
      if (!url)
        holder.append(
          emptyBox(root, labels.invalid(figure.path), readOnly ? null : labels.replaceImage, true),
        )
      else {
        const img = document.createElement('img')
        img.className = 'cm-figure-image'
        img.src = url
        img.alt = figure.alt ?? (caption || figure.path)
        img.draggable = false
        // Sizes are set through the style object (not an attribute), which the CSP allows. The
        // width is on the box around the picture (see `paint`).
        img.addEventListener('load', () => view.requestMeasure())
        // A file that is not there is an empty frame too, with the way to choose another one.
        img.addEventListener('error', () =>
          show(
            emptyBox(
              root,
              labels.missing(figure.path),
              readOnly ? null : labels.replaceImage,
              true,
            ),
          ),
        )
        holder.append(img)
      }
    }
    // The tools over a picture set the width and replace it, while it is chosen. A frame without
    // one has its own button to choose a file. Removing is Backspace on the chosen figure.
    if (!readOnly && holder.querySelector('img')) {
      const rail = el('div', 'cm-block-rail')
      rail.append(this.tools(root))
      holder.append(rail)
      this.cut(root, holder)
    }
    holder.append(tag)
    frame.append(holder)
    root.append(frame)

    if (figure.kind === 'figure') root.append(this.captionRow(root))
  }

  /**
   * A picture over a whole page is dragged, while it is chosen, to say which part of it stays where
   * the page cuts it. The picture follows the pointer, and the sheet is written once, at the end.
   */
  private cut(root: HTMLElement, holder: HTMLElement): void {
    let drag: {
      x: number
      y: number
      from: readonly [number, number]
      to: [number, number] | null
    } | null = null
    const image = (): HTMLImageElement | null => holder.querySelector('img.cm-figure-image')
    holder.addEventListener('pointerdown', (event) => {
      const figure = current(root)
      if (event.button !== 0 || figure?.layout?.role !== 'full-page') return
      if (!root.classList.contains('selected')) return
      if ((event.target as HTMLElement).closest('.cm-figure-tools')) return
      drag = { x: event.clientX, y: event.clientY, from: figure.layout.focus, to: null }
      holder.setPointerCapture(event.pointerId)
    })
    holder.addEventListener('pointermove', (event) => {
      const img = image()
      if (!drag || !img) return
      const delta = [event.clientX - drag.x, event.clientY - drag.y] as const
      // A press that slips a little is not a drag.
      if (!drag.to && Math.hypot(...delta) < 3) return
      const box = holder.getBoundingClientRect()
      drag.to = draggedFocus(
        drag.from,
        delta,
        [img.naturalWidth, img.naturalHeight],
        [box.width, box.height],
      )
      img.style.objectPosition = positionOf(drag.to)
      holder.classList.add('cutting')
    })
    const end = (event: PointerEvent, write: boolean): void => {
      if (!drag) return
      const { from, to } = drag
      drag = null
      holder.classList.remove('cutting')
      if (holder.hasPointerCapture(event.pointerId)) holder.releasePointerCapture(event.pointerId)
      const ctx = contexts.get(root)
      const figure = current(root)
      const img = image()
      if (!to || !ctx || !figure?.layout) return
      if (write && (to[0] !== from[0] || to[1] !== from[1]))
        writeLayout(ctx.view, figure.from, { ...figure.layout, focus: to })
      else if (img) img.style.objectPosition = positionOf(figure.layout.focus)
    }
    holder.addEventListener('pointerup', (event) => end(event, true))
    holder.addEventListener('pointercancel', (event) => end(event, false))
  }

  /** The tools in the space over the image: its width, where it stands on the page, and another image. */
  private tools(root: HTMLElement): HTMLElement {
    const { labels } = this.config
    const bar = el('div', 'cm-figure-tools k-popover k-bar k-bar-flat')
    bar.setAttribute('role', 'toolbar')
    bar.setAttribute('aria-label', labels.tools)
    // Pressing a tool does not take the focus or the selection from the text.
    bar.addEventListener('mousedown', (event) => event.preventDefault())

    const sizes = el('div', 'cm-figure-widths k-segmented k-segmented-sm')
    sizes.setAttribute('role', 'radiogroup')
    sizes.setAttribute('aria-label', labels.width)
    for (const value of WIDTHS) {
      const button = el('button', 'cm-figure-width', labels.widthValue(value))
      button.type = 'button'
      button.dataset['width'] = value
      button.setAttribute('role', 'radio')
      button.title = labels.widthOf(value)
      button.setAttribute('aria-label', labels.widthOf(value))
      button.addEventListener('click', () => this.patch(root, { width: value }))
      sizes.append(button)
    }
    // Where the figure stands on the page: the role's name, which opens a menu of the roles with
    // the figure's own marked.
    const place = roleButton('cm-figure-tool cm-figure-place', true)
    place.addEventListener('click', () => {
      const ctx = contexts.get(root)
      const figure = current(root)
      if (ctx && figure)
        ctx.config.pickRole(ctx.view, figure.from, figure.layout?.role ?? null, place)
    })
    const replace = el('button', 'k-icon-button k-icon-button-sm cm-figure-tool')
    replace.type = 'button'
    replace.title = labels.replaceImage
    replace.setAttribute('aria-label', labels.replaceImage)
    replace.append(icon('replace', 16))
    replace.addEventListener('click', () => pick(root))
    // Another picture beside this one: the two become a grid of figures.
    const beside = el('button', 'k-icon-button k-icon-button-sm cm-figure-tool cm-figure-beside')
    beside.type = 'button'
    beside.title = labels.beside
    beside.setAttribute('aria-label', labels.beside)
    beside.append(icon('photo-plus', 16))
    beside.addEventListener('click', () => {
      const ctx = contexts.get(root)
      const figure = current(root)
      if (ctx && figure) ctx.config.pickBeside(ctx.view, figure.from)
    })
    bar.append(sizes, place, replace, beside)
    return bar
  }

  private patch(root: HTMLElement, change: { width: string | null }): void {
    const ctx = contexts.get(root)
    const figure = current(root)
    if (!ctx || !figure) return
    const edit = updateFigure(ctx.view.state.doc.toString(), figure, change)
    if (edit) ctx.view.dispatch({ changes: edit, userEvent: 'input.type' })
  }

  /** "Abbildung N:" and the caption: a field to type in, or plain text in the read-only view. */
  private captionRow(root: HTMLElement): HTMLElement {
    const { labels } = this.config
    const bar = el('figcaption', `${CAPTION.row} cm-figure-caption`)
    bar.append(el('span', `${CAPTION.label} cm-figure-number`))
    if (this.readOnly) {
      bar.append(el('span', `${CAPTION.text} cm-figure-text`))
      return bar
    }
    const input = el('input', `${CAPTION.input} cm-figure-caption-input`)
    input.type = 'text'
    input.placeholder = labels.captionPlaceholder
    input.setAttribute('autocomplete', 'off')
    input.setAttribute('aria-label', labels.captionPlaceholder)
    input.addEventListener('input', () => {
      const ctx = contexts.get(root)
      const figure = current(root)
      if (!ctx || !figure) return
      // A caption that does not fit its brackets (a lone bracket, backtick or dollar sign, a
      // backslash at the end) would take the text after the figure with it: it is not written.
      if (!fitsIn('content', input.value)) {
        input.setAttribute('aria-invalid', 'true')
        input.title = labels.captionInvalid
        return
      }
      input.removeAttribute('aria-invalid')
      input.removeAttribute('title')
      const edit = updateFigure(ctx.view.state.doc.toString(), figure, { caption: input.value })
      if (edit) ctx.view.dispatch({ changes: edit, userEvent: 'input.type' })
    })
    input.addEventListener('keydown', (event) => {
      const ctx = contexts.get(root)
      if (!ctx) return
      // One undo history: the sheet's, not the field's own.
      if (historyKey(event, ctx.view, input)) return
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        exit(root)
      }
    })
    writeHeldBackOnLeave(input)
    bar.append(input)
    return bar
  }

  override ignoreEvent(): boolean {
    return true
  }

  override destroy(dom: HTMLElement): void {
    contexts.delete(dom)
  }
}
