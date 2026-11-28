import { redo, undo } from '@codemirror/commands'
import { WidgetType } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import { balanced } from '@core/typst/args'
import { addCaption, removeCaption, setCaption, setLanguage } from '@core/typst/code'
import type { CodeBlock } from '@core/typst/code'
import { CAPTION, paintCaption } from './caption'
import { blockEndingAt, codeField, codeStartingAt } from './codeState'
import type { CodeConfig } from './codeState'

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
export function focusCaption(view: EditorView, contentFrom: number): void {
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
    private readonly text: string,
    private readonly source: string,
    /** "Listing 3:" for a listing; the word alone for a block without a caption, which has no number. */
    private readonly label: string,
    private readonly config: CodeConfig,
    private readonly readOnly: boolean,
  ) {
    super()
  }

  override eq(other: CodeCaption): boolean {
    return (
      other.text === this.text &&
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
      text.textContent = this.text
      row.append(text)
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
      // Brackets that do not match would swallow the text after the listing: they are not written.
      if (!balanced(input.value)) {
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
      if (document.activeElement !== input)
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
      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'z') {
        // One undo history: the sheet's, not the field's own.
        event.preventDefault()
        if (event.shiftKey) redo(view)
        else undo(view)
      } else if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        redo(view)
      } else if (event.key === 'Enter' || event.key === 'Escape') {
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
    row.append(input)
    return row
  }

  /** What is being typed stays; the field follows the sheet otherwise (undo, an outside change). */
  override updateDOM(dom: HTMLElement): boolean {
    paintCaption(dom, this.label, this.empty)
    const text = dom.querySelector<HTMLElement>('.cm-code-caption-text')
    const input = dom.querySelector<HTMLInputElement>('.cm-code-caption-input')
    if (this.readOnly !== (input === null)) return false
    if (text) text.textContent = this.text
    if (input) {
      input.placeholder = this.config.labels.captionPlaceholder
      if (document.activeElement !== input && input.value !== this.source) {
        input.value = this.source
        input.removeAttribute('aria-invalid')
      }
    }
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

/** Opens the list of languages of the block the caret is in. False if its button is not shown. */
export function openLanguages(view: EditorView): boolean {
  const button = view.dom.querySelector<HTMLElement>('.cm-code-language')
  button?.click()
  return button !== null
}

/**
 * The language of a code block, in the top corner of its box while the caret is in it: its name, or "Sprache" for a
 * block without one. A click shows the languages.
 */
export class CodeLanguageButton extends WidgetType {
  constructor(
    private readonly lang: string,
    private readonly name: string,
    private readonly config: CodeConfig,
  ) {
    super()
  }

  override eq(other: CodeLanguageButton): boolean {
    return other.lang === this.lang && other.name === this.name && other.config === this.config
  }

  override toDOM(view: EditorView): HTMLElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'cm-code-language'
    button.textContent = this.name || this.config.labels.language
    button.setAttribute('aria-label', this.config.labels.language)
    button.setAttribute('aria-haspopup', 'menu')
    if (this.lang === '') button.dataset['empty'] = ''
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', () => {
      const block = codeStartingAt(view.state, view.posAtDOM(button))
      if (block) this.config.pickLanguage(view, block.contentFrom, block.lang, button)
    })
    return button
  }

  override ignoreEvent(): boolean {
    return true
  }
}
