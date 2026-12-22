import type { Facet } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { cellSegments } from '@core/typst/cells'
import { quotedIn } from '@core/typst/quotedText'
import { CAPTION } from './caption'
import { citeConfig } from './citeState'
import { drawSegments } from './drawSegments'
import { footnoteField } from './footnoteState'
import { mathConfig } from './mathState'
import { quoteConfig } from './quoteState'
import { refConfig, refField } from './refState'

/**
 * The words of a caption as they are read: citations and cross-references as chips, formulas drawn,
 * emphasis without its signs. A caption is typed in a plain field, which can only show the source,
 * so the drawing stands in its place while nobody types there, and a press on it gives the field
 * back with the caret at that place. A caption without markup is the field alone, and where nothing
 * can be typed (the continuous view, the pane beside) the drawing alone.
 */

export interface CaptionSource {
  /** The words between the caption's brackets, as written. */
  source: string
  view: EditorView
  /** Where they start in the sheet as this is drawn; null without a caption. */
  from: number | null
  /** Where they start now, asked once the editor is up to date. */
  at: () => number | null
}

interface Drawn {
  caption: CaptionSource
  /** The source that is drawn, and where each piece of the drawing starts in it. */
  source: string | null
  places: WeakMap<Node, number>
}
const captions = new WeakMap<HTMLElement, Drawn>()
/** The fields that have the focus. */
const typing = new WeakSet<HTMLInputElement>()

/** What may be markup: a caption without any of these signs is its own drawing. */
const MARKUP = /[@#$_*`\\:"'~]/

const fieldOf = (row: HTMLElement): HTMLInputElement | null =>
  row.querySelector<HTMLInputElement>(`:scope > .${CAPTION.input}`)

/** Draws the caption of `row`. Called whenever its widget is drawn or painted. */
export function drawCaption(row: HTMLElement, caption: CaptionSource): void {
  const known = captions.get(row)
  if (known) known.caption = caption
  else {
    captions.set(row, { caption, source: null, places: new WeakMap() })
    const field = fieldOf(row)
    if (field) listen(row, field)
  }
  paint(row, caption.from)
}

/** Draws the words into the row, or gives the field back. True when something changed. */
function paint(row: HTMLElement, from: number | null): boolean {
  const drawn = captions.get(row)
  if (!drawn) return false
  const field = fieldOf(row)
  const { view } = drawn.caption
  // What the field holds is what is drawn; a text it holds back stays in sight as it is.
  const source = field ? field.value : drawn.caption.source
  const host = hostOf(row, field)
  const wanted =
    !field ||
    (!typing.has(field) && field.getAttribute('aria-invalid') !== 'true' && MARKUP.test(source))
  let changed = false
  let differs = false
  if (wanted) {
    const next = document.createElement('span')
    const places = new WeakMap<Node, number>()
    drawSegments(
      next,
      cellSegments(source, 0, 0, undefined, true),
      {
        view,
        from,
        marks: [],
        place: (_, offset) => {
          const at = captions.get(row)?.caption.at() ?? null
          return at === null ? null : at + offset
        },
        drawn: (node, at) => places.set(node, at),
      },
      quotedIn(source),
    )
    differs = next.childElementCount > 0 || next.textContent !== source
    if (drawn.source !== source || host.innerHTML !== next.innerHTML) {
      host.replaceChildren(...next.childNodes)
      drawn.source = source
      drawn.places = places
      changed = true
    }
  }
  if (!field) return changed
  const show = wanted && differs
  if (host.hidden === show) changed = true
  host.hidden = !show
  row.toggleAttribute('data-drawn', show)
  return changed
}

/** The element the words are drawn in: the plain text of a read-only row, or one behind the field. */
function hostOf(row: HTMLElement, field: HTMLInputElement | null): HTMLElement {
  const there = row.querySelector<HTMLElement>(`:scope > .${field ? CAPTION.drawn : CAPTION.text}`)
  if (there) return there
  const host = document.createElement('span')
  host.className = field ? CAPTION.drawn : CAPTION.text
  host.hidden = field !== null
  if (field) field.after(host)
  else row.append(host)
  return host
}

function listen(row: HTMLElement, field: HTMLInputElement): void {
  const again = (): void => {
    const caption = captions.get(row)?.caption
    if (caption && row.isConnected && paint(row, caption.at())) caption.view.requestMeasure()
  }
  field.addEventListener('focus', () => {
    typing.add(field)
    again()
  })
  field.addEventListener('blur', () => {
    typing.delete(field)
    again()
  })
  hostOf(row, field).addEventListener('mousedown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const at = pressedPlace(captions.get(row)?.places, event) ?? field.value.length
    field.focus()
    field.setSelectionRange(at, at)
  })
}

/** Where a press on the drawing is in the source. */
function pressedPlace(places: Drawn['places'] | undefined, event: MouseEvent): number | null {
  const caret = document.caretPositionFromPoint(event.clientX, event.clientY)
  if (!places || !caret) return null
  const text = places.get(caret.offsetNode)
  if (text !== undefined && caret.offsetNode.nodeType === Node.TEXT_NODE) return text + caret.offset
  // On a chip or a formula: in front of it.
  for (let node: Node | null = event.target as Node; node; node = node.parentNode) {
    const at = places.get(node)
    if (at !== undefined) return at
  }
  return null
}

const FACETS: readonly Facet<never, unknown>[] = [citeConfig, refConfig, quoteConfig, mathConfig]

/**
 * What a caption draws can change while the caption does not: the bibliography is read, a figure
 * before it takes another number. The captions are then drawn again, once the editor has drawn
 * itself, so that each can be asked where it is.
 */
export const captionRefresh = EditorView.updateListener.of(({ view, state, startState }) => {
  const changed =
    FACETS.some((facet) => state.facet(facet) !== startState.facet(facet)) ||
    state.field(refField, false) !== startState.field(refField, false) ||
    state.field(footnoteField, false) !== startState.field(footnoteField, false)
  if (!changed) return
  queueMicrotask(() => {
    let moved = false
    for (const row of view.contentDOM.querySelectorAll<HTMLElement>(`.${CAPTION.row}`)) {
      const caption = captions.get(row)?.caption
      if (caption?.view === view && paint(row, caption.at())) moved = true
    }
    if (moved) view.requestMeasure()
  })
})
