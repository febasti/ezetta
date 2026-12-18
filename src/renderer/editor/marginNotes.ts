import { Compartment } from '@codemirror/state'
import type { Extension, Transaction } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'
import type { PluginValue, ViewUpdate } from '@codemirror/view'
import type { Comment } from '@core/typst/comments'
import { followComments, mountCommentEditor } from './commentEditor'
import {
  activeCommentField,
  closeCommentEffect,
  commentConfig,
  commentField,
  marginRoomEffect,
  marginRoomField,
  openComment,
  openCommentEffect,
} from './commentState'
import { el } from './dom'
import {
  activeNoteField,
  closeNoteEffect,
  footnoteConfig,
  footnoteField,
  openNote,
  openNoteEffect,
} from './footnoteState'
import { activeTableField } from './tableState'
import { noteMarkAt } from './tableWidget'
import type { NoteEditorHandle, NoteView, NotesLayout } from './footnoteState'
import { icon } from './icons'

/** Size of the margin column. The text column gives way for it, down to `MIN_TEXT` wide. Below
 * that there is no room, and the notes panel takes over. */
/** Space kept free at both sides of the text and margin columns. */
const EDGE = 12
const CARD_WIDTH = 240
const GAP = 24
/** The widest the text column gets: the writer's `--measure-writing`, and the room at its sides for
 * the signs of a heading (`theme.ts`). */
const DEFAULT_MAX_TEXT = 760
const HANG = 16
const maxText = (): number =>
  HANG +
  (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--measure-writing')) ||
    DEFAULT_MAX_TEXT)
const MIN_TEXT = 440
const MIN_ROOM = MIN_TEXT + GAP + CARD_WIDTH + 2 * EDGE
/** Once the margin is shown it stays until the room is this much below the minimum, so a scrollbar
 * appearing or disappearing does not flip the layout back and forth. */
const HYSTERESIS = 32
const CARD_GAP = 8
/** The height of a card that has not been drawn yet and has no neighbour to guess from. */
const GUESS_HEIGHT = 56
/** A card cut short because the next one follows close below keeps at least this many lines. */
const MIN_LINES = 2
/** Cards are drawn this many screens above and below the visible part of the sheet. */
const SCREENS_AROUND = 1

/**
 * CodeMirror measures the heights of the lines again when the editor gets wider or narrower, or
 * its content taller or shorter, but not when a plugin narrows the text: the text of a short sheet
 * fills the editor, so its height stays the same. Its line heights would stay those of the old
 * width, and clicks would land on the wrong line. A change of theme makes it measure again, so
 * the plugin switches between two empty ones whenever it changes the width of the text.
 */
const remeasure = new Compartment()
const THEMES = [EditorView.theme({}), EditorView.theme({})] as const

/** What a card measures when drawn, so it can be placed whole or cut short without being drawn. */
interface CardSize {
  /** The card with all its words. */
  full: number
  /** The card without its words: padding, and a line for an empty or open card. */
  frame: number
  /** One line of its words; 0 where it has none to cut (an open card). */
  line: number
  /** The lines it was cut to when measured (null: whole), and its height then. */
  lines: number | null
  height: number
}

/** Measures a drawn card. A cut text still has all its lines, hidden: its `scrollHeight`. */
function measureCard(card: HTMLElement): CardSize {
  const height = card.offsetHeight
  const text = card.querySelector<HTMLElement>(':scope > .cm-note-text')
  if (!text || text.offsetHeight === 0)
    return { full: height, frame: height, line: 0, lines: null, height }
  const style = getComputedStyle(text)
  const size = parseFloat(style.fontSize)
  const line = style.lineHeight.endsWith('px')
    ? parseFloat(style.lineHeight)
    : style.lineHeight === 'normal'
      ? 1.2 * size
      : parseFloat(style.lineHeight) * size
  const frame = height - text.offsetHeight
  const cut = parseInt(text.style.getPropertyValue('-webkit-line-clamp'), 10)
  return {
    full: frame + text.scrollHeight,
    frame,
    line: Number.isFinite(line) ? line : 0,
    lines: Number.isFinite(cut) ? cut : null,
    height,
  }
}

/** The lines a card is cut to so that it ends within `room`, or null when it may run to its end. */
function fitLines(size: CardSize, room: number): number | null {
  if (size.full <= room || size.line <= 0) return null
  const all = Math.round((size.full - size.frame) / size.line)
  const lines = Math.max(MIN_LINES, Math.floor((room - size.frame) / size.line))
  return lines >= all ? null : lines
}

/** The height of a card cut to `lines` (null: whole): as measured when it was cut so, else reckoned. */
function shownHeight(size: CardSize, lines: number | null): number {
  if (lines === size.lines) return lines === null ? size.full : size.height
  return lines === null ? size.full : size.frame + lines * size.line
}

/** What has a card: a footnote or a comment, by its order among its kind in the document. */
type Entry =
  | { kind: 'note'; key: string; index: number; from: number; note: NoteView }
  | { kind: 'comment'; key: string; index: number; from: number; comment: Comment }

interface Measure {
  layout: NotesLayout
  /** Whether the pane is wide enough for the column, with cards to show or without. */
  room: boolean
  textWidth: number
  left: number
  /** Every card of the sheet, drawn or not: where a card stands depends on all the ones before it. */
  items: { entry: Entry; wanted: number; size: CardSize }[]
  activeNote: number | null
  activeComment: number | null
  /** The visible part of the scrolled content. */
  scrollTop: number
  clientHeight: number
}

/**
 * The margin column: one card per footnote to the right of the text, level with its
 * marker, and one per comment while comments are shown beside the text, level with its symbol.
 * Positions come from the marker's coordinates and are recalculated in CodeMirror's
 * measure cycle. Cards that would overlap are pushed down, and every note takes part in that, not
 * only those CodeMirror has drawn: a card must not jump when the notes above it scroll out of
 * sight. Only the cards near the visible part are made, but the column is as tall as all of them. When there are cards, the text column
 * moves left and narrows to make room; when there is not enough room, nothing is drawn: the
 * layout is reported as `panel`, so the notes panel can show the footnotes instead, and the
 * comments are drawn in the text (`marginRoomField`).
 */
class MarginPlugin implements PluginValue {
  private readonly container = document.createElement('div')
  /** Cards by the kind and its order in the document, so typing above one does not remake them. */
  private readonly cards = new Map<string, HTMLElement>()
  /**
   * The editors in cards: the open note or comment is written in its card. Each knows the opening
   * it was made for (`openings`).
   */
  private readonly editors = new Map<
    string,
    { host: HTMLElement; handle: NoteEditorHandle; kind: Entry['kind']; opening: number }
  >()
  /** How often a note's and a comment's card was opened (`countOpenings`). */
  private readonly openings = { note: 0, comment: 0 }
  /** The drawn words of the notes, by the same order. */
  private readonly texts = new Map<string, { destroy(): void; update(source: string): boolean }>()
  private layout: NotesLayout = 'none'
  private left = 0
  private textWidth = 0
  /** What the cards measured when they were drawn, by the same order. */
  private readonly sizes = new Map<string, CardSize>()
  /** How far below the top of its line each marker was when last seen, by the same order. */
  private readonly offsets = new Map<string, number>()
  private needsHeights = false
  private otherTheme = false
  private destroyed = false

  private readonly onScroll = (): void => this.view.requestMeasure(this.request)
  /** The window changed size, or the writer changed the writing face (the text width among it),
   * which announces itself the same way: the text column is worked out again. CodeMirror's own
   * measuring would not tell this plugin, since the inline width it set keeps the editor as it was. */
  private readonly onResize = (): void => this.view.requestMeasure(this.request)

  private readonly request = {
    read: (view: EditorView): Measure => this.read(view),
    write: (measure: Measure, view: EditorView): void => this.write(measure, view),
  }

  constructor(private readonly view: EditorView) {
    this.container.className = 'cm-notes-margin'
    view.scrollDOM.append(this.container)
    view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true })
    window.addEventListener('resize', this.onResize)
    view.requestMeasure(this.request)
  }

  update(update: ViewUpdate): void {
    const { state, startState } = update
    const before = { ...this.openings }
    for (const tr of update.transactions) this.countOpenings(tr)
    if (this.openings.note !== before.note || this.openings.comment !== before.comment)
      // Once the event that closed the card is done (Enter in its field), not in a microtask: one
      // runs between its listeners, and the card's own would see a key from nowhere and open the
      // card again. A frame that comes sooner takes the editor away itself (`edit`).
      window.setTimeout(() => this.dropStale())
    followComments(update)
    if (
      update.docChanged ||
      update.viewportChanged ||
      update.geometryChanged ||
      state.field(footnoteField) !== startState.field(footnoteField) ||
      state.field(activeNoteField) !== startState.field(activeNoteField) ||
      // A cell of a table takes or leaves the editing: the marks of its notes are other elements.
      state.field(activeTableField, false) !== startState.field(activeTableField, false) ||
      state.facet(footnoteConfig) !== startState.facet(footnoteConfig) ||
      state.field(commentField, false) !== startState.field(commentField, false) ||
      state.field(activeCommentField, false) !== startState.field(activeCommentField, false) ||
      state.field(marginRoomField, false) !== startState.field(marginRoomField, false) ||
      state.facet(commentConfig) !== startState.facet(commentConfig)
    ) {
      update.view.requestMeasure(this.request)
    }
  }

  destroy(): void {
    this.destroyed = true
    this.view.scrollDOM.removeEventListener('scroll', this.onScroll)
    window.removeEventListener('resize', this.onResize)
    for (const key of [...this.editors.keys()]) this.unmount(key)
    for (const text of this.texts.values()) text.destroy()
    this.texts.clear()
    this.container.remove()
    this.restoreText()
  }

  private read(view: EditorView): Measure {
    const config = view.state.facet(footnoteConfig)
    const notes = config.mode === 'margin' ? view.state.field(footnoteField) : []
    // (Empty while comments show in the text.)
    const comments = view.state.field(commentField, false) ?? []
    const entries: Entry[] = [
      ...notes.map((note, index): Entry => ({
        kind: 'note',
        key: `n${index}`,
        index,
        from: note.from,
        note,
      })),
      ...comments.map((comment, index): Entry => ({
        kind: 'comment',
        key: `c${index}`,
        index,
        from: comment.from,
        comment,
      })),
    ]
    const scroller = view.scrollDOM
    const room = scroller.clientWidth
    const needed = this.layout === 'margin' ? MIN_ROOM - HYSTERESIS : MIN_ROOM
    const fits = room >= needed
    let layout: NotesLayout = 'none'
    if (fits && entries.length > 0) layout = 'margin'
    else if (notes.length > 0) layout = 'panel'

    // The text keeps the left edge it has without notes (centered in the pane), so it does not move
    // from one sheet to the next; the cards take their room from its right side. Only when that
    // would leave less than `MIN_TEXT` does the text move left.
    const cards = GAP + CARD_WIDTH + EDGE
    // (The text has padding of its own, so it needs no edge at its left.)
    let left = Math.max(0, (room - maxText()) / 2)
    let textWidth = Math.min(maxText(), room - left - cards)
    if (textWidth < MIN_TEXT) {
      textWidth = MIN_TEXT
      left = Math.max(0, room - cards - MIN_TEXT)
    }

    const items: Measure['items'] = []
    if (layout === 'margin') {
      const origin = scroller.getBoundingClientRect().top - scroller.scrollTop
      const documentTop = view.documentTop - origin
      /** Where CodeMirror puts the line of a note, drawn or only estimated, in the scrolled content. */
      const lineTop = (pos: number): number => documentTop + view.lineBlockAt(pos).top
      // The marker stands a little below the top of its line (the space above it, which not every
      // line has). A note that is not drawn has no marker to measure, so it keeps the offset it had
      // when it was last seen, and one never seen takes the offset of another.
      let offset: number | null = null
      const exact = new Map<string, number>()
      for (const { key, from } of entries) {
        if (from < view.viewport.from || from > view.viewport.to) continue
        // A note in a table stands beside its mark in the cell, which the table draws.
        const coords = noteMarkAt(view, from) ?? view.coordsAtPos(from)
        if (!coords) continue
        exact.set(key, coords.top - origin)
        const below = coords.top - origin - lineTop(from)
        this.offsets.set(key, below)
        offset ??= below
      }
      for (const { key } of entries) {
        const card = this.cards.get(key)
        if (card?.offsetHeight) this.sizes.set(key, measureCard(card))
      }
      // A card never drawn is guessed whole, as tall as the others are on average.
      const known = [...this.sizes.values()]
      const guess = known.length
        ? known.reduce((sum, size) => sum + size.full, 0) / known.length
        : GUESS_HEIGHT
      const fallback: CardSize = { full: guess, frame: guess, line: 0, lines: null, height: guess }
      for (const entry of entries) {
        const { key, from } = entry
        items.push({
          entry,
          wanted: exact.get(key) ?? lineTop(from) + (this.offsets.get(key) ?? offset ?? 0),
          size: this.sizes.get(key) ?? fallback,
        })
      }
    }
    return {
      layout,
      room: fits,
      textWidth,
      left,
      items,
      activeNote: view.state.field(activeNoteField),
      activeComment: view.state.field(activeCommentField, false) ?? null,
      scrollTop: scroller.scrollTop,
      clientHeight: scroller.clientHeight,
    }
  }

  private write(measure: Measure, view: EditorView): void {
    const config = view.state.facet(footnoteConfig)
    const layoutChanged =
      measure.layout !== this.layout ||
      (measure.layout === 'margin' &&
        (measure.left !== this.left || measure.textWidth !== this.textWidth))
    this.layout = measure.layout
    this.left = measure.left
    this.textWidth = measure.textWidth

    // The text column makes room for the cards.
    if (measure.layout === 'margin') {
      const content = view.contentDOM
      content.style.maxWidth = `${measure.textWidth}px`
      content.style.marginLeft = `${measure.left}px`
      content.style.marginRight = '0'
    } else this.restoreText()
    this.container.style.display = measure.layout === 'margin' ? '' : 'none'

    // Comments are drawn in the text while the column has no room, and beside it again when it has.
    if (view.state.field(marginRoomField, false) === !measure.room) {
      queueMicrotask(() => {
        if (this.destroyed || view.state.field(marginRoomField, false) === measure.room) return
        view.dispatch({ effects: marginRoomEffect.of(measure.room) })
      })
    }

    if (layoutChanged) {
      // Not during this update: CodeMirror takes no transaction while it is measuring.
      queueMicrotask(() => {
        if (this.destroyed) return
        this.otherTheme = !this.otherTheme
        view.dispatch({ effects: remeasure.reconfigure(this.otherTheme ? THEMES[1] : THEMES[0]) })
      })
      config.onLayout?.({ layout: measure.layout, left: measure.left, width: measure.textWidth })
      // The text moved, so the markers did too. Place the cards on the next pass.
      if (measure.layout === 'margin') {
        view.requestMeasure(this.request)
        return
      }
    }
    if (measure.layout !== 'margin') {
      this.container.style.height = '0'
      this.prune(new Set())
      return
    }

    const cardLeft = measure.left + measure.textWidth + GAP
    const seen = new Set<string>()
    const from = measure.scrollTop - SCREENS_AROUND * measure.clientHeight
    const to = measure.scrollTop + (1 + SCREENS_AROUND) * measure.clientHeight
    let bottom = -Infinity
    // Cards level with each other stand in the order of their places in the text.
    const inOrder = [...measure.items].sort(
      (a, b) => a.wanted - b.wanted || a.entry.from - b.entry.from,
    )
    inOrder.forEach((item, i) => {
      const { entry } = item
      const top = Math.max(item.wanted, bottom + CARD_GAP)
      const active =
        (entry.kind === 'note' ? measure.activeNote : measure.activeComment) === entry.from
      // A card runs to its end, unless it would reach into the place of the next one: then it is
      // cut to the lines that fit. The open card is always whole.
      const next = inOrder[i + 1]
      const lines = active || !next ? null : fitLines(item.size, next.wanted - CARD_GAP - top)
      bottom = top + shownHeight(item.size, lines)
      if (!active && (bottom < from || top > to)) return
      const card =
        entry.kind === 'note'
          ? this.card(view, entry.note, entry.index, entry.key)
          : this.commentCard(view, entry.comment, entry.index, entry.key)
      seen.add(entry.key)
      card.style.top = `${top}px`
      card.style.left = `${cardLeft}px`
      card.style.width = `${CARD_WIDTH}px`
      card.classList.toggle('active', active)
      this.cut(card, lines)
      this.edit(view, card, entry, active)
    })
    // The column is as tall as all the cards, drawn or not, so the sheet scrolls as far as they go.
    this.container.style.height = `${Math.max(0, bottom)}px`
    this.prune(seen)
    // Cards just made or changed have a new height, so settle once more.
    if (this.needsHeights) {
      this.needsHeights = false
      view.requestMeasure(this.request)
    }
  }

  /** Cuts the words of a card to `lines`, with an ellipsis, or lets them run whole (null). */
  private cut(card: HTMLElement, lines: number | null): void {
    const text = card.querySelector<HTMLElement>(':scope > .cm-note-text')
    if (!text) return
    const value = lines === null ? '' : String(lines)
    if (text.style.getPropertyValue('-webkit-line-clamp') === value) return
    if (value) text.style.setProperty('-webkit-line-clamp', value)
    else text.style.removeProperty('-webkit-line-clamp')
    this.needsHeights = true
  }

  private restoreText(): void {
    const content = this.view.contentDOM
    content.style.removeProperty('max-width')
    content.style.removeProperty('margin-left')
    content.style.removeProperty('margin-right')
  }

  /** The card of a note: made when first needed, and kept up to date. */
  private card(view: EditorView, note: NoteView, index: number, key: string): HTMLElement {
    const config = view.state.facet(footnoteConfig)
    let card = this.cards.get(key)
    if (!card) {
      card = document.createElement('div')
      card.className = 'cm-note-card'
      card.tabIndex = 0
      card.setAttribute('role', 'button')
      const number = document.createElement('span')
      number.className = 'cm-note-number'
      const text = document.createElement('span')
      text.className = 'cm-note-text'
      card.append(number, text)
      // The card opens the note that has its place in the document order right now.
      const open = (): void => {
        const target = view.state.field(footnoteField)[index]
        if (target) openNote(view, target.from)
      }
      card.addEventListener('mousedown', (event) => {
        if (!(event.target as HTMLElement).closest('.cm-note-edit')) event.preventDefault()
      })
      card.addEventListener('click', (event) => {
        // A click inside the editor of the open note is for the editor.
        if ((event.target as HTMLElement).closest('.cm-note-edit')) return
        open()
      })
      card.addEventListener('keydown', (event) => {
        if ((event.target as HTMLElement).closest('.cm-note-edit')) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          open()
        }
      })
      this.container.append(card)
      this.cards.set(key, card)
      this.needsHeights = true
    }
    const numberEl = card.firstElementChild as HTMLElement
    const textEl = card.querySelector('.cm-note-text') as HTMLElement
    if (numberEl.textContent !== String(note.number)) {
      numberEl.textContent = String(note.number)
      this.needsHeights = true
    }
    const text = this.texts.get(key)
    if (note.text === '') {
      // Nothing to draw: the word for an empty note.
      if (text) {
        text.destroy()
        this.texts.delete(key)
      }
      if (textEl.textContent !== config.labels.empty) {
        textEl.textContent = config.labels.empty
        this.needsHeights = true
      }
    } else {
      // The words are drawn with the markup of the text (the factory is the editor's).
      const source = view.state.sliceDoc(note.contentFrom, note.contentTo)
      if (text) {
        if (text.update(source)) this.needsHeights = true
      } else if (config.drawText) {
        textEl.textContent = ''
        this.texts.set(
          key,
          config.drawText(view, textEl, source, true, () => {
            this.needsHeights = true
            view.requestMeasure(this.request)
          }),
        )
        this.needsHeights = true
      } else if (textEl.textContent !== note.text) {
        textEl.textContent = note.text
        this.needsHeights = true
      }
    }
    textEl.classList.toggle('empty', note.text === '')
    card.setAttribute('aria-label', config.labels.edit(note.number))
    return card
  }

  /**
   * The card of a comment: its symbol, as in the text, and its words. A comment is not part of the
   * text, so its card is set in the face of the interface, on the ground of a `//` line.
   */
  private commentCard(view: EditorView, comment: Comment, index: number, key: string): HTMLElement {
    const { labels } = view.state.facet(commentConfig)
    let card = this.cards.get(key)
    if (!card) {
      card = el('div', 'cm-note-card cm-comment-card')
      card.tabIndex = 0
      card.setAttribute('role', 'button')
      const symbol = el('span', 'cm-comment-symbol')
      symbol.append(icon('message', 14))
      card.append(symbol, el('span', 'cm-note-text'))
      // The card opens the comment that has its place in the document order right now.
      const open = (): void => {
        const target = (view.state.field(commentField, false) ?? [])[index]
        if (target) openComment(view, target.from)
      }
      card.addEventListener('mousedown', (event) => {
        if (!(event.target as HTMLElement).closest('.cm-note-edit')) event.preventDefault()
      })
      card.addEventListener('click', (event) => {
        if ((event.target as HTMLElement).closest('.cm-note-edit')) return
        open()
      })
      card.addEventListener('keydown', (event) => {
        if ((event.target as HTMLElement).closest('.cm-note-edit')) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          open()
        }
      })
      this.container.append(card)
      this.cards.set(key, card)
      this.needsHeights = true
    }
    const textEl = card.querySelector('.cm-note-text') as HTMLElement
    const words = comment.text === '' ? labels.empty : comment.text
    if (textEl.textContent !== words) {
      textEl.textContent = words
      this.needsHeights = true
    }
    textEl.classList.toggle('empty', comment.text === '')
    card.setAttribute('aria-label', labels.card(comment.text))
    return card
  }

  /** The open note or comment is written in its card: a small editor takes the place of the text. */
  private edit(view: EditorView, card: HTMLElement, entry: Entry, active: boolean): void {
    const { key } = entry
    const open = this.editors.get(key)
    const mountEditor =
      entry.kind === 'note' ? view.state.facet(footnoteConfig).mountEditor : mountCommentEditor
    if (!active || !mountEditor) {
      if (open) this.unmount(key)
      card.classList.remove('editing')
      return
    }
    // An editor of an earlier opening has lost the focus: a new one takes it.
    const opening = this.openings[entry.kind]
    if (open && open.opening === opening) return
    if (open) this.unmount(key)
    const host = document.createElement('div')
    host.className = entry.kind === 'note' ? 'cm-note-edit' : 'cm-note-edit cm-comment-edit'
    card.append(host)
    card.classList.add('editing')
    this.editors.set(key, { host, handle: mountEditor(host, view), kind: entry.kind, opening })
    this.editors.get(key)!.handle.focus()
    this.needsHeights = true
  }

  /**
   * Takes away at once the editors of a card that was closed, or of another opening. The cards are
   * drawn at the next frame, which can come late (a slow computer, a virtual one): a card closed
   * and opened again meanwhile, as around the window that asks for a link, would still show its
   * old editor, which looks open but has lost the focus, so what is typed goes nowhere.
   */
  private dropStale(): void {
    if (this.destroyed) return
    for (const [key, open] of [...this.editors]) {
      if (open.opening === this.openings[open.kind]) continue
      this.unmount(key)
      this.cards.get(key)?.classList.remove('editing')
    }
  }

  /**
   * Counts the openings of a note's and a comment's card: a card closed, or another one opened.
   * Opening the card that is open already is none, so its editor keeps its caret.
   */
  private countOpenings(tr: Transaction): void {
    for (const effect of tr.effects) {
      if (
        effect.is(closeNoteEffect) ||
        (effect.is(openNoteEffect) && effect.value !== tr.startState.field(activeNoteField))
      )
        this.openings.note += 1
      if (
        effect.is(closeCommentEffect) ||
        (effect.is(openCommentEffect) &&
          effect.value !== (tr.startState.field(activeCommentField, false) ?? null))
      )
        this.openings.comment += 1
    }
  }

  private unmount(key: string): void {
    const open = this.editors.get(key)
    if (!open) return
    this.editors.delete(key)
    open.handle.destroy()
    open.host.remove()
    this.needsHeights = true
  }

  private prune(keep: Set<string>): void {
    for (const [key, card] of this.cards) {
      if (!keep.has(key)) {
        this.unmount(key)
        this.texts.get(key)?.destroy()
        this.texts.delete(key)
        card.remove()
        this.cards.delete(key)
      }
    }
  }
}

export const marginNotes: Extension = [
  commentField,
  activeCommentField,
  marginRoomField,
  ViewPlugin.fromClass(MarginPlugin),
  remeasure.of(THEMES[0]),
]
