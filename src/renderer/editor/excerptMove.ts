import { ViewPlugin } from '@codemirror/view'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { moveTo, placesIn } from '@core/excerpts/sheet'
import { el } from './dom'
import { chooseInPlace, excerptField } from './excerptState'
import { movePassage } from './excerptTools'
import { fullTree, sourceText } from './source'

/** A passage of a sheet is moved with the pointer, and what its tools need to know of its height. */

/** How far the pointer goes before a press on the grip moves the passage. */
const PULL = 4
/** So near to the edge of the view it scrolls along. */
const EDGE = 48

export function dragPassage(
  view: EditorView,
  block: { from: number; to: number },
  press: MouseEvent,
): void {
  chooseInPlace(view, block)
  view.focus()
  const { doc } = view.state
  const excerpt = view.state.field(excerptField)
  const passage = excerpt?.passages.find((one) => one.from === block.from)
  if (!excerpt || !passage) return
  const text = sourceText(view.state)
  const places = placesIn(fullTree(view.state), text, excerpt).filter((one) => one.free)
  const line = el('div', 'cm-passage-target')
  let at: number | null = null
  let y = press.clientY

  /** Where the line stands for a place: in the middle of the gap over it. */
  const topOf = (place: number): number => {
    if (place < doc.length) {
      const { top } = view.lineBlockAt(place)
      const above = place === 0 ? null : view.lineBlockAt(place - 1)
      return above && doc.sliceString(above.from, above.to).trim() === ''
        ? (above.top + above.bottom) / 2
        : top
    }
    return view.lineBlockAt(text.trimEnd().length).bottom
  }
  const show = (): void => {
    const height = y - view.documentTop
    let best = { place: 0, top: 0, away: Infinity }
    for (const { at: place } of places) {
      const top = topOf(place)
      const away = Math.abs(top - height)
      if (away < best.away) best = { place, top, away }
    }
    // Where it stands already no line is shown.
    at = best.away < Infinity && moveTo(text, passage, best.place) ? best.place : null
    line.style.display = at === null ? 'none' : ''
    const content = view.contentDOM.getBoundingClientRect()
    const style = getComputedStyle(view.contentDOM)
    const scroller = view.scrollDOM.getBoundingClientRect()
    const left = parseFloat(style.paddingLeft)
    line.style.left = `${content.left - scroller.left + view.scrollDOM.scrollLeft + left}px`
    line.style.width = `${content.width - left - parseFloat(style.paddingRight)}px`
    line.style.top = `${best.top + view.documentTop - scroller.top + view.scrollDOM.scrollTop - 1}px`
  }
  let scrolling: number | null = null
  const scroll = (): void => {
    const { top, bottom } = view.scrollDOM.getBoundingClientRect()
    const step = y < top + EDGE ? y - top - EDGE : y > bottom - EDGE ? y - bottom + EDGE : 0
    if (step !== 0) {
      view.scrollDOM.scrollTop += step / 4
      show()
    }
    scrolling = requestAnimationFrame(scroll)
  }
  const move = (event: MouseEvent): void => {
    if (event.buttons === 0) return stop()
    y = event.clientY
    if (scrolling === null) {
      if (Math.abs(y - press.clientY) <= PULL) return
      view.dom.classList.add('cm-moving')
      view.scrollDOM.append(line)
      scroll()
    }
    show()
  }
  const stop = (): void => {
    if (scrolling !== null) cancelAnimationFrame(scrolling)
    line.remove()
    view.dom.classList.remove('cm-moving')
    document.removeEventListener('mousemove', move)
    document.removeEventListener('mouseup', drop)
    document.removeEventListener('keydown', cancel, true)
  }
  const drop = (): void => {
    const to = scrolling === null ? null : at
    stop()
    // The sheet can have changed meanwhile, on another computer.
    if (to !== null && view.dom.isConnected && view.state.doc.eq(doc))
      movePassage(view, moveTo(text, passage, to))
  }
  const cancel = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    stop()
  }
  document.addEventListener('mousemove', move)
  document.addEventListener('mouseup', drop)
  document.addEventListener('keydown', cancel, true)
}

const descriptionKey = {}

/**
 * The tools of a passage stand over its description, which is text of the sheet and no part of the
 * passage's own element: how high that is has to be measured.
 */
export const descriptionHeight = ViewPlugin.define((view) => {
  const measure = {
    key: descriptionKey,
    read: (): { passage: HTMLElement; height: number } | null => {
      const passage = view.contentDOM.querySelector<HTMLElement>('.cm-passage.chosen.described')
      if (!passage) return null
      let first = passage as Element
      while (first.previousElementSibling?.classList.contains('cm-passage-note'))
        first = first.previousElementSibling
      const { top } = passage.getBoundingClientRect()
      return { passage, height: Math.max(0, top - first.getBoundingClientRect().top) }
    },
    write: (found: { passage: HTMLElement; height: number } | null): void =>
      found?.passage.style.setProperty('--over', `${found.height}px`),
  }
  view.requestMeasure(measure)
  return {
    update: (update: ViewUpdate) => {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.geometryChanged ||
        update.viewportChanged
      )
        view.requestMeasure(measure)
    },
  }
})
