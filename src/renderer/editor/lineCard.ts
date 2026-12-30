import { StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Extension, Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, PluginValue, ViewUpdate } from '@codemirror/view'
import { el } from './dom'

/**
 * A card under a line of the text, where something in that line is composed or chosen (a citation,
 * a cross-reference). The lines under it make room: a strut with no width in the line is as high as
 * the line and the card, so no word moves sideways. The card itself lies in the scroller, not in the
 * text, and is put under the line after every measure. While it opens and closes the lines move,
 * and the editor is made to measure them with every frame.
 */

/** What a card is to the room it lies in. */
export interface LineCard {
  dom: HTMLElement
  focus(): void
  update(update: ViewUpdate): void
  destroy(): void
  /**
   * Where in the card a row under its line points at (the chosen work of a citation), as a box on
   * the screen, or null; the card is told the place to point at with `setTip`.
   */
  pointsAt?(): DOMRect | null
  setTip?(x: number | null): void
  /** True while something in the card is being read: it may grow, but the text stays where it is. */
  steady?(): boolean
}

export interface LineCardSpec {
  /**
   * The card that is open: an object for each opening (a new one is a new card), where in the text
   * the room goes, and whether a mark stands there for what is not in the text yet. Null for none.
   */
  open(state: EditorState): { of: object; at: number; slot: boolean } | null
  create(view: EditorView, resized: () => void): LineCard
  /** What in the text the card's tip points at, as a selector; the room's line without one. */
  anchor: string
}

// --- a press that is not done yet -----------------------------------------------------------------

let pressed = false
const waiting: (() => void)[] = []
/** True while the pointer is down. */
export const pointerPressed = (): boolean => pressed
/** Does `action` once the pointer is released (after the click that belongs to the press). */
export function onRelease(action: () => void): void {
  waiting.push(action)
}
if (typeof window !== 'undefined') {
  const released = (): void => {
    pressed = false
    if (waiting.length > 0) setTimeout(() => waiting.splice(0).forEach((action) => action()))
  }
  window.addEventListener('pointerdown', () => (pressed = true), true)
  window.addEventListener('pointerup', released, true)
  window.addEventListener('pointercancel', released, true)
  window.addEventListener('blur', released)
}

/** The mark where something is being put in: a short bar, as a caret that stays. */
export class SlotWidget extends WidgetType {
  override eq(): boolean {
    return true
  }
  override toDOM(): HTMLElement {
    return el('span', 'cm-card-slot')
  }
  override ignoreEvent(): boolean {
    return true
  }
}

/** A strut in the line, as high as the line and the card under it: it moves no word sideways. */
class StrutWidget extends SlotWidget {
  override toDOM(): HTMLElement {
    return el('span', 'cm-card-room')
  }
}
const slot = new SlotWidget()
const strut = new StrutWidget()

/** The space over the card and under it. */
export const CARD_ABOVE = 8
const BELOW = 12
/** The card reaches this much over the text at both sides, where there is room. */
const BLEED = 12
const HAIRLINE = 1
const CLOSING_MS = 150

interface Room {
  at: number
  open: boolean
  /** The place of what is not in the text yet. */
  slot: boolean
}

interface Placed {
  top: number
  left: number
  width: number
  height: number
  tip: number
  points: number | null
}

/** The room in the text and the card in it, for one kind of card. */
export function lineCard(spec: LineCardSpec): Extension {
  /** The lines have come back together. */
  const roomGone = StateEffect.define<null>()

  const roomField = StateField.define<Room | null>({
    create: (state) => {
      const open = spec.open(state)
      return open ? { at: open.at, open: true, slot: open.slot } : null
    },
    update(value, tr) {
      const now = spec.open(tr.state)
      if (now)
        return value && value.at === now.at && value.open && value.slot === now.slot
          ? value
          : { at: now.at, open: true, slot: now.slot }
      if (!value || tr.effects.some((effect) => effect.is(roomGone))) return null
      // A change of the text elsewhere, while the lines come together: no need to go on with it.
      if (tr.docChanged && !value.open) return null
      return { at: tr.changes.mapPos(value.at), open: false, slot: false }
    },
    provide: (field) =>
      EditorView.decorations.from(field, (room): DecorationSet => {
        if (!room) return Decoration.none
        const out: Range<Decoration>[] = []
        // Behind the source of a quote and before what is offered at its end.
        if (room.slot) out.push(Decoration.widget({ widget: slot, side: 1.4 }).range(room.at))
        out.push(Decoration.widget({ widget: strut, side: 1.5 }).range(room.at))
        return Decoration.set(out)
      }),
  })

  class CardPlugin implements PluginValue {
    /**
     * A few pixels under the text while there is a card. At the very end of a sheet the editor holds
     * on to the end when a line above it grows, and would move the line away from under the writer.
     */
    private readonly below = el('div', 'cm-card-below')
    /** How high the card was when it was last put in its place. */
    private height = 0
    private card: { of: object; card: LineCard } | null = null
    private readonly sizes = new ResizeObserver(() => this.place())
    private closing: ReturnType<typeof setTimeout> | undefined
    private gone = false

    constructor(private readonly view: EditorView) {
      this.sync()
    }

    update(update: ViewUpdate): void {
      this.sync()
      this.card?.card.update(update)
      const room = update.state.field(roomField)
      if (room !== update.startState.field(roomField) || update.geometryChanged) this.place()
      if (room && !room.open && this.closing === undefined) {
        this.view.dom.style.setProperty('--card-room', '0px')
        this.follow()
        this.closing = setTimeout(() => {
          this.closing = undefined
          if (this.gone) return
          this.below.remove()
          this.view.dispatch({ effects: roomGone.of(null) })
        }, CLOSING_MS)
      }
    }

    /**
     * The lines are moving: the editor measures with every frame until they are there, so a press
     * or a key meanwhile (End goes by where a line is drawn) finds them where they are.
     *
     * It measures the lines anew only when the text as a whole is of another height, and that of a
     * short sheet is the window's, whatever its lines do. There is no public way to ask for it, so
     * this sets the flag it sets itself; a press in the text under an open card is tested.
     */
    private follow(grown = false): void {
      const until = performance.now() + CLOSING_MS + 50
      const tick = (): void => {
        if (this.gone) return
        const inner = this.view as unknown as { viewState?: { mustMeasureContent?: unknown } }
        if (inner.viewState) inner.viewState.mustMeasureContent ||= true
        this.view.requestMeasure()
        if (performance.now() < until) requestAnimationFrame(tick)
        // Around the editor of a note there was not the room to bring all of the card in sight before.
        else if (grown && !this.card?.card.steady?.())
          this.card?.card.dom.scrollIntoView({ block: 'nearest' })
      }
      tick()
    }

    /** One card for each opening. */
    private sync(): void {
      const { view } = this
      const of = spec.open(view.state)?.of ?? null
      if (this.card?.of === of || (!this.card && !of)) return
      const old = this.card?.card
      this.card = null
      if (old) {
        this.sizes.disconnect()
        // Not during the update: an editor in the card goes with it.
        const held = old.dom.contains(document.activeElement)
        old.dom.remove()
        queueMicrotask(() => old.destroy())
        if (held && !of) view.contentDOM.focus({ preventScroll: true })
      }
      if (!of) return
      clearTimeout(this.closing)
      this.closing = undefined
      const card = spec.create(view, () => this.place())
      this.card = { of, card }
      const { scrollDOM } = view
      if (scrollDOM.scrollHeight > scrollDOM.clientHeight && !this.below.isConnected) {
        this.below.style.top = `${scrollDOM.scrollHeight}px`
        scrollDOM.append(this.below)
      }
      scrollDOM.append(card.dom)
      this.sizes.observe(card.dom)
      queueMicrotask(() => {
        if (this.card?.card !== card) return
        // At its place before it takes the focus, or the sheet would be scrolled to where it is not.
        this.clearTop()
        this.put(this.measure(card), card, false)
        card.focus()
        this.height = 0
        this.place()
      })
    }

    /**
     * Brings a line at the very top of the view down a little. When a line grows, the editor holds
     * on to the first one it takes for visible, and it does not reckon with the space over the text:
     * for a line closer to the top than that it would be the one below, and the line itself would go
     * up.
     */
    private clearTop(): void {
      const { scrollDOM, contentDOM } = this.view
      const line = contentDOM.querySelector('.cm-card-room')
      if (!line || scrollDOM.scrollTop === 0) return
      const least = parseFloat(getComputedStyle(contentDOM).paddingTop) + CARD_ABOVE
      const top = line.getBoundingClientRect().top - scrollDOM.getBoundingClientRect().top
      if (top < least) scrollDOM.scrollTop -= least - top
    }

    /** Puts the card under its line, and makes the room for it. */
    private place(): void {
      if (this.gone || !this.card) return
      const { card } = this.card
      this.view.requestMeasure({
        key: this,
        read: () => this.measure(card),
        write: (placed) => this.put(placed, card),
      })
    }

    private measure(card: LineCard): Placed | null {
      const { view } = this
      const line = view.contentDOM.querySelector<HTMLElement>('.cm-card-room')
      if (!line || !card.dom.isConnected) return null
      const scroller = view.scrollDOM
      const origin = scroller.getBoundingClientRect()
      const content = view.contentDOM.getBoundingClientRect()
      const style = getComputedStyle(view.contentDOM)
      const padding = [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)] as const
      // Its hairline is drawn around it, and the editor of a note cuts off what reaches its edge.
      const bleed = Math.min(BLEED, Math.min(...padding) - HAIRLINE)
      const strutBox = line.getBoundingClientRect()
      const lineHeight = parseFloat(getComputedStyle(line).lineHeight)
      const left = content.left + padding[0] - bleed
      const width = content.width - padding[0] - padding[1] + 2 * bleed
      const anchor = view.contentDOM.querySelector(`${spec.anchor}, .cm-card-slot`)
      const at = anchor ? [...anchor.getClientRects()].at(-1)! : strutBox
      const points = card.pointsAt?.() ?? null
      const box = card.dom.getBoundingClientRect()
      return {
        top: strutBox.top - origin.top + scroller.scrollTop + lineHeight + CARD_ABOVE,
        left: left - origin.left + scroller.scrollLeft,
        width,
        height: box.height,
        tip: (at.left + at.right) / 2 - left,
        points: points ? (points.left + points.right) / 2 - left : null,
      }
    }

    private put(placed: Placed | null, card: LineCard, room = true): void {
      const { view } = this
      if (!placed) return
      const { style } = card.dom
      style.top = `${placed.top}px`
      style.left = `${placed.left}px`
      style.width = `${placed.width}px`
      card.dom.classList.toggle('narrow', placed.width <= 400)
      const edge = 16
      style.setProperty('--tip', `${Math.max(edge, Math.min(placed.width - edge, placed.tip))}px`)
      card.setTip?.(placed.points)
      const height = `${Math.round(placed.height + CARD_ABOVE + BELOW)}px`
      if (room && view.dom.style.getPropertyValue('--card-room') !== height) {
        view.dom.style.setProperty('--card-room', height)
        this.follow(placed.height > this.height)
      }
      card.dom.classList.add('placed')
      // All of it in sight, when it opens and when it grows.
      if (placed.height > this.height && !card.steady?.())
        card.dom.scrollIntoView({ block: 'nearest' })
      this.height = placed.height
    }

    destroy(): void {
      this.gone = true
      clearTimeout(this.closing)
      this.sizes.disconnect()
      this.card?.card.destroy()
      this.card = null
      this.below.remove()
    }
  }

  return [roomField, ViewPlugin.fromClass(CardPlugin)]
}
