import { EditorSelection } from '@codemirror/state'
import { WidgetType } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import { openComment } from '../commentState'
import { icon } from '../icons'
import { openNote } from '../footnoteState'
import type { NoteView } from '../footnoteState'

/** The small widgets of the simple markup. The widgets of citations, quotes, images and the like have files of their own. */

// --- widgets -----------------------------------------------------------------------------------------

/** A comment, shown as a small dashed pill. A click puts the caret next to it, which reveals the source. */
export class CommentPill extends WidgetType {
  constructor(
    private readonly text: string,
    private readonly label: string,
  ) {
    super()
  }

  override eq(other: CommentPill): boolean {
    return other.text === this.text && other.label === this.label
  }

  override toDOM(): HTMLElement {
    const pill = document.createElement('span')
    pill.className = 'cm-comment-pill'
    pill.setAttribute('role', 'note')
    pill.setAttribute('aria-label', this.label)
    pill.title = this.text
    const text = document.createElement('span')
    text.className = 'cm-comment-pill-text'
    text.textContent = this.text.length > 40 ? `${this.text.slice(0, 40)}…` : this.text
    pill.append(icon('message', 12), text)
    return pill
  }

  override ignoreEvent(): boolean {
    return false
  }
}

/**
 * The place of a comment whose words stand beside the text: the comment symbol. A click opens the
 * comment in its card.
 */
export class CommentMarker extends WidgetType {
  constructor(
    private readonly text: string,
    private readonly label: string,
    private readonly active: boolean,
    private readonly selected: boolean,
  ) {
    super()
  }

  override eq(other: CommentMarker): boolean {
    return (
      other.text === this.text &&
      other.label === this.label &&
      other.active === this.active &&
      other.selected === this.selected
    )
  }

  override toDOM(view: EditorView): HTMLElement {
    const marker = document.createElement('span')
    marker.className =
      'cm-comment-marker' + (this.active ? ' active' : '') + (this.selected ? ' selected' : '')
    marker.setAttribute('role', 'button')
    marker.setAttribute('aria-label', this.label)
    marker.title = this.text
    marker.append(icon('message', 14))
    // Keep the selection where it is: the comment is written in its card.
    marker.addEventListener('mousedown', (event) => event.preventDefault())
    // The comment may have moved since this element was made, so ask where the symbol is now.
    marker.addEventListener('click', () => openComment(view, view.posAtDOM(marker)))
    return marker
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/**
 * A divider (`#divider()` on a line of its own): three asterisks in the middle of the column, as the
 * break between two passages looks in most books (how it prints is the template's). A click chooses
 * it, as Backspace next to it does: it is drawn marked, and Backspace or Delete removes it.
 */
export class DividerWidget extends WidgetType {
  constructor(
    private readonly label: string,
    private readonly selected: boolean,
    private readonly readOnly: boolean,
  ) {
    super()
  }

  override eq(other: DividerWidget): boolean {
    return (
      other.label === this.label &&
      other.selected === this.selected &&
      other.readOnly === this.readOnly
    )
  }

  override toDOM(view: EditorView): HTMLElement {
    const root = document.createElement('div')
    root.className = 'cm-divider' + (this.selected ? ' selected' : '')
    root.setAttribute('role', 'separator')
    root.setAttribute('aria-label', this.label)
    const mark = document.createElement('span')
    mark.className = 'cm-divider-mark'
    mark.textContent = '*\u2003*\u2003*'
    root.append(mark)
    if (!this.readOnly)
      root.addEventListener('mousedown', (event) => {
        event.preventDefault()
        // The divider may have moved since this element was made, so ask where it is now.
        const from = view.posAtDOM(root)
        const line = view.state.doc.lineAt(from)
        view.dispatch({ selection: EditorSelection.range(line.from, line.to) })
        view.focus()
      })
    return root
  }

  override get estimatedHeight(): number {
    return 48
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/** Three dots in the words, drawn as the single character the PDF prints. */
export class Ellipsis extends WidgetType {
  override eq(): boolean {
    return true
  }

  override toDOM(): HTMLElement {
    const ellipsis = document.createElement('span')
    ellipsis.textContent = '…'
    return ellipsis
  }
}

/** A footnote's marker: a small superscript number. A click opens the note. */
export class FootnoteMarker extends WidgetType {
  constructor(
    private readonly note: NoteView,
    private readonly label: string,
    private readonly active: boolean,
    private readonly selected: boolean,
  ) {
    super()
  }

  override eq(other: FootnoteMarker): boolean {
    return (
      other.note.number === this.note.number &&
      other.label === this.label &&
      other.active === this.active &&
      other.selected === this.selected
    )
  }

  override toDOM(view: EditorView): HTMLElement {
    const marker = document.createElement('sup')
    marker.className =
      'cm-footnote-marker' + (this.active ? ' active' : '') + (this.selected ? ' selected' : '')
    marker.textContent = String(this.note.number)
    marker.setAttribute('role', 'button')
    marker.setAttribute('aria-label', this.label)
    marker.title = this.note.text
    // Keep the selection where it is: the note opens in its own editor.
    marker.addEventListener('mousedown', (event) => event.preventDefault())
    // The note may have moved since this element was made, so ask where the marker is now.
    marker.addEventListener('click', () => openNote(view, view.posAtDOM(marker)))
    return marker
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/** The space between a term and its description, drawn in place of the colon. */
export class TermGap extends WidgetType {
  /** A space: the line may break behind it (`keepTogether`). */
  readonly space = true

  override eq(): boolean {
    return true
  }

  override toDOM(): HTMLElement {
    const gap = document.createElement('span')
    gap.className = 'cm-term-gap'
    gap.setAttribute('aria-hidden', 'true')
    return gap
  }

  override ignoreEvent(): boolean {
    return false
  }
}

/** What stands in an empty term or an empty description: a word that says what goes there. */
export class TermPlaceholder extends WidgetType {
  constructor(
    private readonly label: string,
    private readonly name: boolean,
  ) {
    super()
  }

  override eq(other: TermPlaceholder): boolean {
    return other.label === this.label && other.name === this.name
  }

  override toDOM(): HTMLElement {
    const placeholder = document.createElement('span')
    placeholder.className = this.name ? 'cm-term-placeholder cm-term-name' : 'cm-term-placeholder'
    placeholder.setAttribute('aria-hidden', 'true')
    placeholder.textContent = this.label
    return placeholder
  }

  override ignoreEvent(): boolean {
    return false
  }
}

/** A list item's bullet or number, drawn in place of its `-` or `+`. */
export class ListMarker extends WidgetType {
  constructor(private readonly label: string) {
    super()
  }

  override eq(other: ListMarker): boolean {
    return other.label === this.label
  }

  override toDOM(): HTMLElement {
    const marker = document.createElement('span')
    marker.className = 'cm-list-marker'
    marker.textContent = this.label
    return marker
  }

  override ignoreEvent(): boolean {
    return false
  }
}
