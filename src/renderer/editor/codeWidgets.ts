import { WidgetType } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import { fitsIn } from '@core/typst/fits'
import { addCaption, removeCaption, setCaption, setLanguage } from '@core/typst/code'
import type { CodeBlock } from '@core/typst/code'
import { setLayoutBehind, withRole } from '@core/typst/figureLayout'
import type { FigureRole } from '@core/typst/figureLayout'
import { CAPTION, paintCaption } from './caption'
import { drawCaption } from './captionDrawing'
import { blockEndingAt, codeField, codeStartingAt } from './codeState'
import type { CodeConfig } from './codeState'
import { historyKey, typedIn } from './fieldHistory'
import { settlingField, writeHeldBackOnLeave } from './heldBack'

/** Where the caret goes when a caption is left: behind the block, or to the end of its code. */
function leave(view: EditorView, block: CodeBlock | undefined): void {
  if (block) {
    const end = view.state.doc.lineAt(block.outerTo).to
    const anchor = end < view.state.doc.length ? end + 1 : block.contentTo
    view.dispatch({ selection: { anchor }, scrollIntoView: true })
  }
  view.focus()
}

/** Puts the focus in the caption field of the block whose code starts at `contentFrom`, at its end. */
function focusCaption(view: EditorView, contentFrom: number): void {
  const block = view.state.field(codeField).find((b) => b.contentFrom === contentFrom)
  if (!block) return
  const end = view.state.doc.lineAt(block.outerTo).to
  for (const row of view.dom.querySelectorAll<HTMLElement>('.cm-code-caption')) {
    if (view.posAtDOM(row) !== end) continue
    const input = row.querySelector<HTMLInputElement>('input')
    input?.focus()
    input?.setSelectionRange(input.value.length, input.value.length)
  }
}

/**
 * The caption of a code block, under its box: a field that is typed in directly, like the caption
 * of a table (`caption.ts`). A block without a caption has the word "Listing" and the empty field;
 * what is typed in it makes the block a listing (a figure around it, with a label), which has its
 * number: "Listing N:".
 * What is typed goes into the file at once (one undo history). Enter and Escape leave the field. A
 * caption that was emptied is taken away when the field is left, and at once by Backspace in the
 * empty field: the block is a plain one again.
 */
export class CodeCaption extends WidgetType {
  constructor(
    private readonly source: string,
    /** "Listing 3:" for a listing; the word alone for a block without a caption, which has no number. */
    private readonly label: string,
    private readonly config: CodeConfig,
    private readonly readOnly: boolean,
    /** Where the caption's words start in the sheet as this is made; null without a caption. */
    private readonly from: number | null,
  ) {
    super()
  }

  override eq(other: CodeCaption): boolean {
    return (
      other.source === this.source &&
      other.label === this.label &&
      other.config === this.config &&
      other.readOnly === this.readOnly
    )
  }

  override get estimatedHeight(): number {
    return 32
  }

  private get empty(): boolean {
    return this.source.trim() === ''
  }

  /** The caption as it is read, with its citations and the rest of its markup drawn. */
  private draw(row: HTMLElement, view: EditorView): void {
    drawCaption(row, {
      source: this.source,
      view,
      from: this.from,
      at: () =>
        row.isConnected
          ? (blockEndingAt(view.state, view.posAtDOM(row))?.listing?.caption?.from ?? null)
          : null,
    })
  }

  override toDOM(view: EditorView): HTMLElement {
    const row = document.createElement('div')
    row.className = `${CAPTION.row} cm-code-caption`
    const number = document.createElement('span')
    number.className = `${CAPTION.label} cm-code-caption-number`
    row.append(number)
    paintCaption(row, this.label, this.empty)
    if (this.readOnly) {
      const text = document.createElement('span')
      text.className = `${CAPTION.text} cm-code-caption-text`
      row.append(text)
      this.draw(row, view)
      return row
    }
    const { labels } = this.config
    const input = document.createElement('input')
    input.type = 'text'
    input.className = `${CAPTION.input} cm-code-caption-input`
    input.placeholder = labels.captionPlaceholder
    input.setAttribute('aria-label', labels.captionPlaceholder)
    input.setAttribute('autocomplete', 'off')
    input.value = this.source
    const here = (): CodeBlock | undefined =>
      row.isConnected ? blockEndingAt(view.state, view.posAtDOM(row)) : undefined
    /** Takes an empty caption away: the figure around the block goes, the block stays. */
    const clear = (block: CodeBlock, toCode: boolean): void => {
      const changes = removeCaption(block)
      if (!changes) return
      view.dispatch({
        changes,
        ...(toCode
          ? { selection: { anchor: block.contentTo - (block.from - block.outerFrom) } }
          : {}),
        userEvent: 'delete',
      })
    }
    // Whether the caption was changed since the field got the focus: only then is an empty one
    // taken away when the field is left (a listing written with an empty caption stays as it is).
    let edited = false
    input.addEventListener('input', () => {
      const block = here()
      if (!block) return
      // A caption that does not fit its brackets (a lone bracket, backtick or dollar sign, a
      // backslash at the end) would take the text after the listing with it: it is not written.
      if (!fitsIn('content', input.value)) {
        input.setAttribute('aria-invalid', 'true')
        input.title = labels.captionInvalid
        return
      }
      input.removeAttribute('aria-invalid')
      input.removeAttribute('title')
      edited = true
      const doc = view.state.doc.toString()
      if (block.listing) {
        const edit = setCaption(doc, block, input.value)
        if (edit) view.dispatch({ changes: edit, userEvent: 'input.type' })
        return
      }
      // The first words make the block a listing. It is found again by where its code starts,
      // which the figure written around it moves.
      if (input.value.trim() === '') return
      const changes = addCaption(doc, block, input.value)
      if (!changes) return
      view.dispatch({ changes, userEvent: 'input.type' })
      // The first words were typed, so the typing goes on in the listing's field; a caption that
      // was held back and is written now that the field was left takes no focus.
      if (document.activeElement !== input && !settlingField(input))
        focusCaption(view, block.contentFrom + changes[0]!.insert.length)
    })
    input.addEventListener('blur', () => {
      if (!edited) return
      edited = false
      const block = here()
      const caption = block?.listing?.caption
      if (block && caption && view.state.sliceDoc(caption.from, caption.to).trim() === '')
        clear(block, false)
    })
    input.addEventListener('keydown', (event) => {
      // One undo history: the sheet's, not the field's own.
      if (historyKey(event, view, input)) return
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        leave(view, here())
      } else if (event.key === 'Backspace' && input.value === '') {
        // Nothing left of the caption: the block is a plain code block again, and the caret in it.
        event.preventDefault()
        const block = here()
        if (!block) return
        edited = false
        if (block.listing) clear(block, true)
        else view.dispatch({ selection: { anchor: block.contentTo } })
        view.focus()
      }
    })
    writeHeldBackOnLeave(input)
    row.append(input)
    this.draw(row, view)
    return row
  }

  /** What is being typed stays; the field follows the sheet otherwise (undo, an outside change). */
  override updateDOM(dom: HTMLElement, view: EditorView): boolean {
    paintCaption(dom, this.label, this.empty)
    const input = dom.querySelector<HTMLInputElement>('.cm-code-caption-input')
    if (this.readOnly !== (input === null)) return false
    if (input) {
      input.placeholder = this.config.labels.captionPlaceholder
      if (!typedIn(input) && input.value !== this.source) {
        input.value = this.source
        input.removeAttribute('aria-invalid')
      }
    }
    this.draw(dom, view)
    return true
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/** Writes the language of the block whose code starts at `contentFrom`, and keeps the caret in it. */
export function languageBlock(view: EditorView, contentFrom: number, lang: string): void {
  const block = view.state.field(codeField).find((b) => b.contentFrom === contentFrom)
  const change = block && setLanguage(block, lang)
  if (change) view.dispatch({ changes: change, userEvent: 'input' })
  view.focus()
}

/**
 * Writes where the listing whose code starts at `contentFrom` stands on the page (null for a
 * standard one), and keeps the caret in its code.
 */
export function placeListing(view: EditorView, contentFrom: number, role: FigureRole | null): void {
  const listing = view.state.field(codeField).find((b) => b.contentFrom === contentFrom)?.listing
  // A role of a later version stays until the writer chooses one: "Standard" is what it shows.
  if (listing && (role !== null || listing.layout)) {
    const layout = withRole(listing.layout, role)
    const change = setLayoutBehind(view.state.doc.toString(), listing.to, layout)
    if (change) view.dispatch({ changes: change, userEvent: 'input' })
  }
  view.focus()
}

/** What stands in the top corner of a code block's box. */
export interface CodeCornerState {
  lang: string
  /** The language's own name, or the tag the writer typed. */
  name: string
  /** The block has a caption: a listing, which can have a role. */
  listing: boolean
  role: FigureRole | null
  /** The caret is in the block: the corner has its buttons. */
  active: boolean
}

/**
 * The top corner of a code block's box. While the caret is in the block: its language (its name,
 * or "Sprache" for a block without one; a click shows the languages) and, for a listing, where it
 * stands on the page (the role's name, or "Platzierung"; a click shows the roles). Otherwise only
 * the role of a listing that is not a standard one, as a quiet word.
 */
export class CodeCorner extends WidgetType {
  constructor(
    private readonly state: CodeCornerState,
    private readonly config: CodeConfig,
  ) {
    super()
  }

  override eq(other: CodeCorner): boolean {
    const a = this.state
    const b = other.state
    return (
      a.lang === b.lang &&
      a.name === b.name &&
      a.listing === b.listing &&
      a.role === b.role &&
      a.active === b.active &&
      other.config === this.config
    )
  }

  override toDOM(view: EditorView): HTMLElement {
    const { state, config } = this
    const corner = document.createElement('span')
    corner.className = 'cm-code-corner'
    if (!state.active) {
      const tag = document.createElement('span')
      tag.className = 'cm-role-tag cm-code-role-tag'
      tag.textContent = config.labels.roleName(state.role)
      corner.append(tag)
      return corner
    }
    const button = (className: string, text: string, label: string): HTMLButtonElement => {
      const node = document.createElement('button')
      node.type = 'button'
      node.className = className
      node.textContent = text
      node.setAttribute('aria-label', label)
      node.setAttribute('aria-haspopup', 'menu')
      node.addEventListener('mousedown', (event) => event.preventDefault())
      return node
    }
    if (state.listing) {
      const role = button(
        'cm-code-language cm-code-role',
        state.role ? config.labels.roleName(state.role) : config.labels.role,
        config.labels.role,
      )
      if (state.role === null) role.dataset['empty'] = ''
      role.addEventListener('click', () => {
        const block = codeStartingAt(view.state, view.posAtDOM(corner))
        if (block?.listing)
          config.pickRole(view, block.contentFrom, block.listing.layout?.role ?? null, role)
      })
      corner.append(role)
    }
    const language = button(
      'cm-code-language cm-code-lang',
      state.name || config.labels.language,
      config.labels.language,
    )
    if (state.lang === '') language.dataset['empty'] = ''
    language.addEventListener('click', () => {
      const block = codeStartingAt(view.state, view.posAtDOM(corner))
      if (block) config.pickLanguage(view, block.contentFrom, block.lang, language)
    })
    corner.append(language)
    return corner
  }

  override ignoreEvent(): boolean {
    return true
  }
}
