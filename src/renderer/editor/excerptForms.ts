import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { EditorState, Prec, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { Decoration, drawSelection, EditorView, keymap, placeholder } from '@codemirror/view'
import {
  correctWording,
  pageOf,
  partsToCorrect,
  placeFrom,
  takeIn,
  tidy,
  typedOff,
  typeOff,
  withPlace,
} from '@core/excerpts/edit'
import { marksOf, shownRuns } from '@core/excerpts/read'
import type { ExcerptContext, ExcerptPassage } from '@core/excerpts/read'
import { colorOf, HAND, passageSource } from '@core/excerpts/write'
import type { TextChange } from '@core/typst/edit'
import type { LibraryMark } from '@core/zotero/library'
import { el } from './dom'
import { excerptField, formPassage } from './excerptState'
import type { ExcerptForm, ExcerptTools, PageMark, ShownPage } from './excerptState'
import { icon } from './icons'
import type { IconName } from './icons'
import { cspNonceExtension } from './theme'

/** What the forms of an excerpt tell its editor. */
export interface FormHost {
  view: EditorView
  tools: ExcerptTools
  /** Writes what was typed and closes the form. */
  finish: () => void
  /** Closes the form and leaves the text as it was. */
  cancel: () => void
}

export function button(label: string, act: () => void, className = ''): HTMLButtonElement {
  const made = el('button', `k-button k-button-sm ${className}`.trim(), label)
  made.type = 'button'
  made.addEventListener('click', act)
  return made
}

export function iconButton(name: IconName, label: string, act: () => void): HTMLButtonElement {
  const made = el('button', 'k-icon-button k-icon-button-sm')
  made.type = 'button'
  made.title = label
  made.setAttribute('aria-label', label)
  made.append(icon(name, 16))
  // A press leaves the focus in the text, or in the field that is open.
  made.addEventListener('mousedown', (event) => event.preventDefault())
  made.addEventListener('click', act)
  return made
}

/* ---- words to be typed ---- */

interface FieldPart {
  text: string
  color: string | null
}

/**
 * The words of a source in a field, set like the text. Its marks stay on their words while those
 * are changed; what is typed at the end of a mark belongs to it. A line is a paragraph.
 */
class WordsField {
  readonly view: EditorView
  private readonly first: string[]
  private readonly bounds: StateField<number[]>

  constructor(
    host: HTMLElement,
    parts: readonly FieldPart[],
    options: {
      label: string
      hint?: string
      language: string
      /** What Enter does; a new paragraph is Shift and Enter then. */
      onEnter?: () => void
      finish: () => void
      cancel: () => void
      onChange?: () => void
    },
  ) {
    this.first = parts.map((part) => part.text.replace(/\n+/g, '\n'))
    let length = 0
    const starts = this.first.map((text) => (length += text.length) - text.length)
    const bounds = StateField.define<number[]>({
      create: () => starts,
      update: (value, { docChanged, changes }) =>
        docChanged ? value.map((at, i) => (i === 0 ? 0 : changes.mapPos(at, 1))) : value,
      provide: (field) =>
        EditorView.decorations.compute([field], (state) => {
          const at = state.field(field)
          return Decoration.set(
            parts.flatMap(({ color }, i) => {
              const [from, to] = [at[i]!, at[i + 1] ?? state.doc.length]
              if (from === to || (parts.length === 1 && color === null)) return []
              const look = color
                ? { class: 'cm-passage-mark', attributes: { style: `--flag: ${color}` } }
                : { class: 'cm-passage-around' }
              return [Decoration.mark(look).range(from, to)]
            }),
          )
        }),
    })
    this.bounds = bounds
    const done = (act: () => void) => (): boolean => {
      act()
      return true
    }
    const keys: Extension = Prec.highest(
      keymap.of([
        { key: 'Escape', run: done(options.cancel) },
        { key: 'Mod-Enter', run: done(options.finish) },
        ...(options.onEnter ? [{ key: 'Enter', run: done(options.onEnter) }] : []),
      ]),
    )
    this.view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: this.first.join(''),
        extensions: [
          keys,
          bounds,
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          keymap.of([...defaultKeymap, ...historyKeymap]),
          // Words out of a PDF break where its lines do.
          EditorView.clipboardInputFilter.of((text) => tidy(text).replace(/\n+/g, '\n')),
          EditorView.contentAttributes.of({
            'aria-label': options.label,
            lang: options.language,
            spellcheck: 'false',
            autocorrect: 'off',
            autocapitalize: 'off',
          }),
          options.hint ? placeholder(options.hint) : [],
          EditorView.updateListener.of(({ docChanged }) => {
            if (docChanged) options.onChange?.()
          }),
          ...cspNonceExtension(),
        ],
      }),
    })
  }

  /** The words of each part, as an excerpt keeps them; null for one that is as it was. */
  texts(): (string | null)[] {
    const { state } = this.view
    const at = state.field(this.bounds)
    return this.first.map((text, i) => {
      const now = state.sliceDoc(at[i], at[i + 1] ?? state.doc.length)
      return now === text ? null : tidy(now.replace(/\n+/g, '\n\n'))
    })
  }

  get text(): string {
    return tidy(this.view.state.doc.toString().replace(/\n+/g, '\n\n')).trim()
  }

  focus(): void {
    const { view } = this
    view.dispatch({ selection: { anchor: view.state.doc.length } })
    view.focus()
  }
}

/* ---- the page ---- */

/**
 * The page of the PDF a passage is on, under its words, with the marks where Zotero has them: those
 * of the passage strongest, the others of the excerpt fainter, and a line under those that are not
 * in it. The pages beside it can be turned to.
 */
class PageCard {
  readonly dom = el('div', 'cm-page-card')
  private readonly frame = el('div', 'cm-page-frame')
  private readonly name = el('span', 'cm-page-name')
  private readonly back: HTMLButtonElement
  private readonly on: HTMLButtonElement
  private readonly whole: HTMLButtonElement
  private readonly absent: HTMLElement | null
  private readonly own: ReadonlySet<string>
  private step = 0
  private asked = 0

  constructor(
    private readonly host: FormHost,
    private readonly passage: Pick<ExcerptPassage, 'place'>,
    private readonly marks: readonly LibraryMark[],
    onClose: (() => void) | null,
  ) {
    const { labels, show } = host.tools
    this.own = new Set(marks.map((mark) => mark.key))
    this.frame.tabIndex = 0
    this.frame.setAttribute('role', 'group')
    this.back = iconButton('chevron-left', labels.pageBefore, () => void this.turn(-1))
    this.on = iconButton('chevron-right', labels.pageAfter, () => void this.turn(1))
    this.whole = button(labels.wholePage, () => this.enlarge())
    const row = el('div', 'cm-page-row')
    row.append(this.back, this.name, this.on, el('span', 'cm-page-space'), this.whole)
    row.append(button(labels.show, () => show(marks[0]!)))
    if (onClose) row.append(iconButton('x', labels.closePage, onClose))
    this.dom.append(this.frame, row)
    // Beside words that are being put right there is nothing else to do, nor where it is only read.
    this.absent =
      onClose && host.tools.take ? this.dom.appendChild(el('div', 'cm-page-absent')) : null
    for (const one of row.querySelectorAll('button'))
      one.addEventListener('mousedown', (event) => event.preventDefault())
    void this.turn(0)
  }

  private enlarge(): void {
    const { labels } = this.host.tools
    const whole = this.frame.classList.toggle('whole')
    this.whole.textContent = whole ? labels.onlyPlace : labels.wholePage
    this.scroll()
    this.host.view.requestMeasure()
  }

  private shown: ShownPage | null = null
  private scroll(): void {
    const { frame, shown } = this
    const own = shown?.marks.filter((mark) => this.own.has(mark.key)) ?? []
    const from = Math.min(1, ...own.flatMap((mark) => mark.boxes.map((box) => box.y)))
    // The place with a few lines over it.
    const place = from * frame.scrollHeight - frame.clientHeight / 4
    frame.scrollTop = own.length > 0 ? Math.max(0, place) : 0
  }

  /** The marks of the page over its picture. */
  private drawMarks(sheet: HTMLElement, marks: readonly PageMark[]): void {
    const excerpt = this.host.view.state.field(excerptField)
    const inIt = new Set(excerpt?.passages.flatMap(marksOf))
    const out = new Set(excerpt?.out.flatMap(marksOf))
    const missing = marks.filter((mark) => !inIt.has(mark.key)).map((mark) => mark.key)
    for (const { key, color, picture, boxes } of marks) {
      const look = this.own.has(key) ? ' own' : inIt.has(key) ? '' : ' absent'
      for (const { x, y, width, height } of boxes) {
        const box = sheet.appendChild(el('div', `cm-page-mark${picture ? ' area' : ''}${look}`))
        box.style.setProperty('--flag', color)
        box.style.left = `${x * 100}%`
        box.style.top = `${y * 100}%`
        box.style.width = `${width * 100}%`
        box.style.height = `${height * 100}%`
      }
    }
    const { labels, take } = this.host.tools
    if (!this.absent || !take) return
    this.absent.replaceChildren()
    if (missing.length === 0) return
    const again = missing.every((key) => out.has(key))
    const bring = button(again ? labels.bringBack : labels.take, () => {
      bring.disabled = true
      void take(this.host.view, missing).finally(() => (bring.disabled = false))
    })
    bring.addEventListener('mousedown', (event) => event.preventDefault())
    this.absent.append(el('span', '', labels.absentHere(missing.length)), bring)
  }

  private async turn(by: number): Promise<void> {
    const { labels, page } = this.host.tools
    const step = this.step + by
    const asked = (this.asked += 1)
    if (!this.shown) this.frame.replaceChildren(el('p', 'cm-page-note', labels.pageLoading))
    const shown = await page(
      this.marks.map((mark) => mark.key),
      step,
    )
    if (asked !== this.asked) return
    if (!shown) {
      if (!this.shown) {
        this.frame.replaceChildren(el('p', 'cm-page-note', labels.noPage))
        for (const one of [this.back, this.on, this.whole]) one.disabled = true
      }
      return
    }
    this.step = step
    this.shown = shown
    const name =
      step === 0 && this.passage.place !== null
        ? this.passage.place
        : labels.pdfPage(shown.index + 1)
    this.name.textContent = name
    this.back.disabled = shown.index === 0
    this.on.disabled = shown.index >= shown.total - 1
    const sheet = el('div', 'cm-page-sheet')
    sheet.style.aspectRatio = `${shown.width} / ${shown.height}`
    const image = sheet.appendChild(el('img', ''))
    image.src = shown.url
    image.alt = name
    this.drawMarks(sheet, shown.marks)
    this.frame.setAttribute('aria-label', name)
    this.frame.replaceChildren(sheet)
    this.scroll()
  }
}

/** A form at a passage that shows its page and nothing to type. */
export function pageForm(
  host: FormHost,
  passage: ExcerptPassage,
  marks: readonly LibraryMark[],
): ExcerptForm {
  const card = new PageCard(host, passage, marks, host.cancel)
  return { kind: 'page', dom: card.dom, changes: () => [], focus: () => {}, destroy: () => {} }
}

/* ---- the forms ---- */

const formBox = (label: string): HTMLElement => {
  const dom = el('div', 'cm-excerpt-form')
  dom.setAttribute('role', 'group')
  dom.setAttribute('aria-label', label)
  return dom
}

/** The wording of a passage as it is shown, to be put right, with its page under it. */
export function wordingForm(
  host: FormHost,
  passage: ExcerptPassage,
  context: ExcerptContext,
  marks: readonly LibraryMark[],
): ExcerptForm {
  const { labels, language } = host.tools
  const shown = new Set(
    shownRuns(passage, context).flatMap((run) => ('part' in run ? [run.part] : [])),
  )
  const { from, to } = partsToCorrect(passage, (part) => shown.has(part))
  const parts = passage.parts.slice(from, to)
  // The space at both ends belongs to what stands around, and is not shown.
  const before = /^\s*/.exec(parts[0]!.text)![0]
  const after = /\s*$/.exec(parts.at(-1)!.text)![0]
  const cut = (text: string, i: number): string => {
    const end = i === parts.length - 1 ? text.length - after.length : text.length
    return text.slice(i === 0 ? before.length : 0, Math.max(end, i === 0 ? before.length : 0))
  }
  const dom = formBox(labels.correct)
  const words = dom.appendChild(el('div', 'cm-excerpt-field'))
  const buttons = el('div', 'cm-form-buttons')
  const done = button(labels.done, host.finish, 'k-button-primary')
  const field = new WordsField(
    words,
    parts.map(({ text, mark }, i) => ({
      text: cut(text, i),
      color: mark && colorOf(mark.color),
    })),
    {
      label: labels.wording,
      language,
      onEnter: () => {
        if (!done.disabled) host.finish()
      },
      finish: () => {
        if (!done.disabled) host.finish()
      },
      cancel: host.cancel,
      onChange: () => (done.disabled = field.text === ''),
    },
  )
  buttons.append(done, button(labels.cancel, host.cancel))
  dom.append(buttons)
  if (marks.length > 0) dom.append(new PageCard(host, passage, marks, null).dom)
  return {
    kind: 'wording',
    dom,
    changes(state) {
      const now = formPassage(state)
      const texts = field.texts()
      if (!now || texts.every((text) => text === null)) return []
      if (now.parts.length !== passage.parts.length) return null
      return correctWording(
        state.doc.toString(),
        now,
        from,
        texts.map((text, i) => {
          if (text === null) return parts[i]!.text
          return (i === 0 ? before : '') + text + (i === parts.length - 1 ? after : '')
        }),
      )
    },
    focus: () => field.focus(),
    destroy: () => field.view.destroy(),
  }
}

/** What is to be read on a picture, typed off it under the picture itself. */
export function typedForm(host: FormHost, passage: ExcerptPassage): ExcerptForm {
  const { labels, language } = host.tools
  const dom = formBox(labels.typeOff)
  const words = dom.appendChild(el('div', 'cm-excerpt-field'))
  const found = typedOff(passage)!
  const color = found.words?.mark ?? found.picture.mark
  const field = new WordsField(
    words,
    [{ text: found.words?.text ?? '', color: color && colorOf(color.color) }],
    {
      label: labels.wording,
      hint: labels.pictureHint,
      language,
      onEnter: host.finish,
      finish: host.finish,
      cancel: host.cancel,
    },
  )
  const buttons = dom.appendChild(el('div', 'cm-form-buttons'))
  buttons.append(
    button(labels.done, host.finish, 'k-button-primary'),
    button(labels.cancel, host.cancel),
  )
  return {
    kind: 'typed',
    dom,
    changes(state) {
      const now = formPassage(state)
      return now ? typeOff(state.doc.toString(), now, field.text) : []
    },
    focus: () => field.focus(),
    destroy: () => field.view.destroy(),
  }
}

const textField = (label: string, hint = label): HTMLInputElement => {
  const field = el('input', 'k-field')
  field.type = 'text'
  field.placeholder = hint
  field.setAttribute('aria-label', label)
  field.autocomplete = 'off'
  field.spellcheck = false
  return field
}

/**
 * A passage the writer types in, for a book on the shelf: its page and its words. With a passage
 * that was typed in before, both can be changed.
 */
export function handForm(
  host: FormHost,
  work: string,
  passage: ExcerptPassage | null,
  pageFirst: boolean,
): ExcerptForm {
  const { labels, language } = host.tools
  const dom = formBox(passage ? labels.correct : labels.byHandTitle)
  dom.classList.add('cm-hand-form')
  const page = dom.appendChild(textField(labels.page))
  page.classList.add('cm-hand-page')
  const first = passage?.place ? pageOf(passage.place) : ''
  page.value = first
  const words = dom.appendChild(el('div', 'cm-excerpt-field'))
  const take = button(passage ? labels.done : labels.take, host.finish, 'k-button-primary')
  const finish = (): void => {
    if (!take.disabled) host.finish()
  }
  const check = (): void => {
    take.disabled = field.text === ''
  }
  const text = passage?.parts.map((part) => part.text).join('') ?? ''
  const field = new WordsField(words, [{ text, color: null }], {
    label: labels.wording,
    hint: labels.wordingHint,
    language,
    finish,
    cancel: host.cancel,
    onChange: check,
  })
  check()
  page.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') host.cancel()
    else if (event.key === 'Enter') {
      if (passage || event.metaKey || event.ctrlKey) finish()
      else field.focus()
    } else return
    event.preventDefault()
    event.stopPropagation()
  })
  const buttons = dom.appendChild(el('div', 'cm-form-buttons'))
  buttons.append(take, button(labels.cancel, host.cancel))
  return {
    kind: 'hand',
    dom,
    changes(state) {
      const words = field.text
      const place = page.value.trim() === first ? undefined : placeFrom(page.value, language)
      const doc = state.doc.toString()
      if (passage) {
        const now = formPassage(state)
        if (!now || words === '') return null
        const same = field.texts()[0] === null
        return [
          ...(place === undefined ? [] : withPlace(now, place)),
          ...(same
            ? []
            : (correctWording(
                doc,
                now,
                0,
                now.parts.map((_, i) => (i === 0 ? words : '')),
              ) ?? [])),
        ]
      }
      const excerpt = state.field(excerptField)
      if (!excerpt) return null
      if (words === '') return []
      const mark = { color: HAND, keys: [] }
      const parts = [{ text: words, mark }]
      const block = { place: place ?? null, keys: [] }
      return takeIn(doc, excerpt, [{ ...block, source: passageSource(work, { ...block, parts }) }])
    },
    focus: () => (passage && !pageFirst ? field.focus() : page.focus()),
    destroy: () => field.view.destroy(),
  }
}

/** Asks which number is printed on the page of a passage: for its whole file, or for it alone. */
export function placeForm(
  host: FormHost,
  passage: ExcerptPassage,
  /** The mark whose page is not known, and which page of the PDF it is on. */
  asked: { mark: LibraryMark; count: number } | null,
  answer: (printed: number) => void,
  /** The citation goes without a page, where that is an answer. */
  without?: () => void,
): ExcerptForm {
  const { labels, language } = host.tools
  const question = asked ? labels.askPage(asked.count) : labels.setPage
  const dom = formBox(question)
  dom.classList.add('cm-place-form')
  dom.append(el('p', '', question))
  const row = dom.appendChild(el('div', 'cm-form-buttons'))
  const field = row.appendChild(textField(asked ? labels.printed : labels.page))
  const printed = (): number | null =>
    /^[1-9]\d{0,4}$/.test(field.value.trim()) ? Number(field.value) : null
  const isGood = (): boolean => (asked ? printed() !== null : field.value.trim() !== '')
  const act = (): void => {
    if (!isGood()) return
    if (asked) answer(printed()!)
    else host.finish()
  }
  const take = button(labels.takePage, act, 'k-button-primary')
  take.disabled = true
  field.addEventListener('input', () => (take.disabled = !isGood()))
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') act()
    else if (event.key === 'Escape') host.cancel()
    else return
    event.preventDefault()
    event.stopPropagation()
  })
  row.append(take)
  if (without) row.append(button(labels.withoutPage, without))
  row.append(button(labels.cancel, host.cancel))
  if (asked) dom.append(el('p', 'cm-form-aside', labels.forAll))
  const isAnswer = asked === null
  return {
    kind: 'place',
    dom,
    changes(state): TextChange[] {
      const now = formPassage(state)
      const place = isAnswer ? placeFrom(field.value, language) : null
      return now && place !== null ? withPlace(now, place) : []
    },
    focus: () => field.focus(),
    destroy: () => {},
  }
}
