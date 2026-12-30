import { history, redo, redoDepth, standardKeymap, undo, undoDepth } from '@codemirror/commands'
import {
  EditorSelection,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from '@codemirror/state'
import type { Range } from '@codemirror/state'
import { Decoration, EditorView, keymap, WidgetType } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import {
  gapsIn,
  idleSpaces,
  isLine,
  isWorkEnd,
  plainText,
  seekAt,
  typedInPlace,
  withKind,
  withoutWork,
  withWork,
  worksIn,
} from '@core/cite/line'
import type { LineEdit, LineWork, Seek } from '@core/cite/line'
import { kindOfWord, kindWord } from '@core/cite/locator'
import type { LocatorKind } from '@core/cite/locator'
import { el } from '../../editor/dom'
import { icon } from '../../editor/icons'
import { cspNonceExtension } from '../../editor/theme'

/**
 * The line a citation is composed in (`core/cite/line.ts`), as a small editor of its own: words are
 * text, and every work is a chip in it with its name, the kind of its place, and the place.
 *
 * - Words, chips and the spaces between them stand a space apart, and every space can be pressed:
 *   something can be written before, between and behind the works anywhere.
 * - A press on the name of a work chooses the work: a number typed then is its place, a letter
 *   looks for another work to take its place, Backspace takes it out.
 * - The place is a line to fill in. The kind stands before it once there is a place, or while the
 *   caret is in it; a press on it (or the arrow down) opens the kinds.
 * - Whatever is typed in the place stays there, until Tab, an arrow or a semicolon leads out of it.
 */

/** What the line asks about a work, by its sign. */
export interface LineNames {
  /** The work's name as the line shows it, and whether the bibliography has it. */
  name(sign: string): { text: string; found: boolean; key: string }
  /** A passage: its place has no kind, and is written as it is typed. */
  plain(sign: string): boolean
  checked(sign: string): boolean
  /** The citation is a part of the sentence: "Arendt (1958, S. 7)". */
  inSentence(): boolean
  language(): string
}

export interface CiteLineOptions extends LineNames {
  labels: {
    line: string
    place: string
    kind: string
    /** In the empty line of a new citation. */
    first: string
    /** In the place of a work that is being replaced. */
    other: string
  }
  /** Whether a query finds any work, and whether somebody is called so. */
  finds(query: string): boolean
  named(word: string): boolean
  /** Something of the line changed: its text, the caret, or what is drawn. */
  changed(text: boolean): void
  enter(): void
  escape(): void
  /** The arrows up and down, in the list of works. */
  step(by: 1 | -1): void
  kinds(work: LineWork, anchor: HTMLElement): void
  /** Undo and redo where the line has nothing of its own to undo. */
  undo(redo: boolean): void
  /** A character typed in the empty place of a work; true where it was not for the line. */
  goesOn(typed: string): boolean
}

/** A work that is being replaced: what is typed stands in its place until another one is taken. */
interface Replaced {
  sign: string
  place: string
  from: number
}

const replaceEffect = StateEffect.define<Replaced | null>()
const redrawEffect = StateEffect.define<null>()
const replacedField = StateField.define<Replaced | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(replaceEffect)) return effect.value
    return value && tr.docChanged ? { ...value, from: tr.changes.mapPos(value.from, -1) } : value
  },
})

/** Something was just typed where the caret is. Walking through the words looks for nothing. */
const typedField = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) =>
    tr.docChanged
      ? tr.isUserEvent('input') || tr.isUserEvent('delete')
      : tr.selection
        ? false
        : value,
})

/** The work the caret is at: chosen as a whole, or with the caret in its place. */
export interface Meant {
  work: LineWork
  whole: boolean
}

/** So much of a chip at each end still belongs to the space beside it, so a space is easily hit. */
const EDGE = 5

class Piece extends WidgetType {
  constructor(
    private readonly key: string,
    private readonly make: () => HTMLElement,
  ) {
    super()
  }
  override eq(other: Piece): boolean {
    return other.key === this.key
  }
  override toDOM(): HTMLElement {
    return this.make()
  }
  override ignoreEvent(): boolean {
    return false
  }
}

const lineTheme = EditorView.theme({
  '&': { backgroundColor: 'transparent', color: 'var(--color-label)' },
  '&.cm-focused': { outline: 'none' },
  // Over the sheet's and a note's own, which reach in here too.
  '&.cm-editor .cm-scroller': {
    fontFamily: 'var(--font-writing)',
    fontSize: 'inherit',
    lineHeight: 'inherit',
    maxHeight: 'none',
    overflow: 'visible',
  },
  '&.cm-editor .cm-content': {
    maxWidth: 'none',
    minWidth: '0',
    margin: '0',
    padding: '0',
    caretColor: 'var(--color-label)',
  },
  '&.cm-editor .cm-line': { padding: '0' },
})

export class CiteLine {
  readonly view: EditorView

  constructor(
    parent: HTMLElement,
    private readonly options: CiteLineOptions,
  ) {
    const decorations = StateField.define<{ inner: DecorationSet; outer: DecorationSet }>({
      create: (state) => this.draw(state),
      update: (value, tr) =>
        tr.docChanged || tr.selection || tr.effects.length > 0 ? this.draw(tr.state) : value,
      provide: (field) => [
        EditorView.decorations.from(field, (drawn) => drawn.inner),
        EditorView.outerDecorations.from(field, (drawn) => drawn.outer),
      ],
    })
    this.view = new EditorView({
      parent,
      state: EditorState.create({
        extensions: [
          replacedField,
          typedField,
          decorations,
          EditorView.atomicRanges.of((view) => this.atomic(view.state)),
          history(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            'aria-label': options.labels.line,
            'aria-multiline': 'false',
            spellcheck: 'false',
          }),
          EditorState.transactionFilter.of((tr) => {
            if (!tr.docChanged) return tr
            const text = tr.newDoc.toString()
            if (!isLine(text)) return []
            // Room with no word in it is the line's own to draw.
            const idle = idleSpaces(text)
            return idle.length > 0 ? [tr, { changes: idle, sequential: true }] : tr
          }),
          EditorView.inputHandler.of((_view, from, to, text) => this.type(from, to, text)),
          EditorView.domEventHandlers({
            keydown: (event) => this.typeOver(event),
            paste: (event) => {
              const text = event.clipboardData?.getData('text/plain')
              event.preventDefault()
              if (text) this.insert(plainText(text))
              return true
            },
            copy: (event) => this.copy(event),
            cut: (event) => this.copy(event),
            mousemove: (event) => {
              const chip = (event.target as HTMLElement).closest('.cm-cite-work')
              this.view.dom.classList.toggle('at-edge', chip !== null && atEdge(chip, event) !== 0)
            },
          }),
          keymap.of(this.keys()),
          keymap.of(standardKeymap),
          lineTheme,
          ...cspNonceExtension(),
          EditorView.updateListener.of((update) => {
            if (
              update.docChanged ||
              update.selectionSet ||
              update.transactions.some((tr) => tr.effects.length > 0)
            )
              options.changed(update.docChanged)
          }),
        ],
      }),
    })
    // Before the editor's own: a press decides between the work, its kind, its place and a space.
    parent.addEventListener('mousedown', (event) => this.press(event), true)
  }

  // --- what the line says

  text(state = this.view.state): string {
    return state.doc.toString()
  }
  works(state = this.view.state): LineWork[] {
    return worksIn(this.text(state), (sign) => this.options.plain(sign))
  }
  replaced(state = this.view.state): Replaced | null {
    return state.field(replacedField)
  }
  meant(state = this.view.state): Meant | null {
    const { from, to, empty } = state.selection.main
    for (const work of this.works(state)) {
      if (!empty && from === work.from && to === work.to) return { work, whole: true }
      if (from > work.from && to < work.to) return { work, whole: false }
    }
    return null
  }
  /** What is looked for at the caret; null where nothing is. */
  seek(state = this.view.state): Seek | null {
    const { head, empty } = state.selection.main
    const replaced = this.replaced(state)
    if (!empty || (!replaced && !state.field(typedField))) return null
    return seekAt(this.text(state), head, {
      finds: (query) => this.options.finds(query),
      named: (word) => this.options.named(word),
      ...(replaced ? { from: replaced.from } : {}),
    })
  }

  // --- changing it

  /** Another line in its place (an undo in the sheet): the caret stays where it can. */
  set(text: string, choose?: number): void {
    const { view } = this
    const at = Math.min(view.state.selection.main.head, text.length)
    const work = choose === undefined ? undefined : worksIn(text)[choose]
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: work ? { anchor: work.from, head: work.to } : { anchor: at },
      effects: replaceEffect.of(null),
    })
  }
  /** The caret in the place of the work `index`, before the line has the focus. */
  intoPlace(index: number): void {
    const work = this.works()[index]
    if (work) this.view.dispatch({ selection: EditorSelection.single(work.number, work.to - 1) })
  }
  /** Looks for a work, as if the words were typed behind an @. */
  search(query: string): void {
    const insert = `@${plainText(query)}`
    this.apply({ from: 0, to: this.text().length, insert, caret: insert.length })
  }
  redraw(): void {
    this.view.dispatch({ effects: redrawEffect.of(null) })
  }
  focus(): void {
    this.view.focus()
  }
  destroy(): void {
    this.view.destroy()
  }

  private apply(edit: LineEdit, userEvent = 'input'): void {
    this.view.dispatch({
      changes: { from: edit.from, to: edit.to, insert: edit.insert },
      selection: { anchor: edit.caret },
      userEvent,
    })
  }
  private insert(text: string): void {
    const { from, to } = this.view.state.selection.main
    const meant = this.meant()
    if (meant?.whole) this.caret(this.behind(meant.work))
    const at = meant?.whole ? this.view.state.selection.main : { from, to }
    this.apply(
      { from: at.from, to: at.to, insert: text, caret: at.from + text.length },
      'input.paste',
    )
  }
  caret(at: number): void {
    this.view.focus()
    this.view.dispatch({ selection: { anchor: at } })
  }
  pick(work: LineWork): void {
    this.view.focus()
    this.view.dispatch({ selection: { anchor: work.from, head: work.to } })
  }
  /** Into the place of a work, over what stands there. */
  private place(work: LineWork): void {
    this.view.focus()
    this.view.dispatch({ selection: EditorSelection.single(work.number, work.to - 1) })
  }

  /**
   * Takes a work: in the place of the words that looked for it, or of the work that is being
   * replaced, whose place stays. The caret is then in its place.
   */
  take(sign: string): void {
    const replaced = this.replaced()
    const { head } = this.view.state.selection.main
    const found = this.seek() ?? { from: replaced?.from ?? head, to: head }
    const edit = withWork(
      { from: replaced?.from ?? found.from, to: found.to },
      sign,
      replaced?.place ?? '',
    )
    this.view.dispatch({
      changes: { from: edit.from, to: edit.to, insert: edit.insert },
      selection: replaced
        ? { anchor: edit.from, head: edit.from + edit.insert.length }
        : { anchor: edit.caret },
      effects: replaceEffect.of(null),
      userEvent: 'input',
    })
    this.view.focus()
  }
  /** Leaves out what was typed to look for a work that is in the line already, and chooses that one. */
  lead(sign: string): void {
    const found = this.seek()
    if (found) this.view.dispatch({ changes: { from: found.from, to: found.to } })
    const work = this.works().find((other) => other.sign === sign)
    if (work) this.pick(work)
  }
  takeOut(work: LineWork): void {
    const works = this.works()
    const at = works.findIndex((other) => other.from === work.from)
    this.apply(withoutWork(this.text(), work), 'delete')
    const left = this.works()
    if (left.length > 0) this.pick(left[Math.min(at, left.length - 1)]!)
  }
  setKind(work: LineWork, kind: LocatorKind): void {
    this.apply(withKind(work, kind, this.options.language()))
    this.view.focus()
  }
  /** Another place for a work, which is chosen then. */
  setPlace({ sign, from, to }: LineWork, place: string): void {
    this.view.dispatch({
      changes: { from: from + 1, to: to - 1, insert: plainText(place) },
      userEvent: 'input',
    })
    const work = this.works().find((other) => other.sign === sign)
    if (work) this.pick(work)
  }
  /** The work that was being replaced is back, with another place if one was typed; true when there was one. */
  giveBack(place?: string): boolean {
    const replaced = this.replaced()
    if (!replaced) return false
    const { insert, caret } = withWork(
      { from: replaced.from, to: 0 },
      replaced.sign,
      place ?? replaced.place,
    )
    this.view.dispatch({
      changes: { from: replaced.from, to: this.view.state.selection.main.head, insert },
      selection:
        place === undefined
          ? { anchor: replaced.from, head: replaced.from + insert.length }
          : { anchor: caret },
      effects: replaceEffect.of(null),
      userEvent: 'input',
    })
    return true
  }

  /** Where the caret goes when it leaves a work to the right: right behind it. */
  private behind(work: LineWork): number {
    return work.to
  }

  // --- typing

  /** A key while a work is chosen: a number is its place, a letter looks for another work. */
  private typeOver(event: KeyboardEvent): boolean {
    const meant = this.meant()
    if (!meant?.whole || event.key.length !== 1 || event.metaKey || event.isComposing) return false
    // With AltGr signs are typed; with Ctrl alone it is a shortcut.
    if (event.ctrlKey && !event.altKey) return false
    event.preventDefault()
    const { work } = meant
    const { key } = event
    if (key === ' ' || key === ';') this.caret(this.behind(work))
    else if (/[\d§]/.test(key)) {
      const passage = this.options.plain(work.sign)
      const word =
        passage || key === '§'
          ? ''
          : `${
              work.kind
                ? this.text()
                    .slice(work.from + 1, work.number)
                    .trim()
                : kindWord('page', this.options.language())
            } `
      const insert = word + key
      this.apply(
        {
          from: work.from + 1,
          to: work.to - 1,
          insert,
          caret: work.from + 1 + insert.length,
        },
        'input.type',
      )
    } else
      this.view.dispatch({
        changes: { from: work.from, to: work.to, insert: key },
        selection: { anchor: work.from + 1 },
        effects: replaceEffect.of({ sign: work.sign, place: work.place, from: work.from }),
        userEvent: 'input.type',
      })
    return true
  }

  private type(from: number, to: number, typed: string): boolean {
    const text = plainText(typed)
    const line = this.text()
    const put = (edit: LineEdit): true => {
      this.apply(edit, 'input.type')
      return true
    }
    const over = (insert: string): true => put({ from, to, insert, caret: from + insert.length })
    if (text !== typed) return text === '' ? true : over(text)
    const meant = this.meant()
    if (meant?.whole) {
      // What is put in as one (an accent, a word of an input method) instead of one key.
      this.caret(this.behind(meant.work))
      return put({
        from: this.behind(meant.work),
        to: this.behind(meant.work),
        insert: text,
        caret: this.behind(meant.work) + text.length,
      })
    }
    const replaced = this.replaced()
    if (replaced) {
      // "kap 3" typed over a work that is chosen is its place, and looks for no other work.
      const kind = /^\d/.test(text) ? kindOfWord(line.slice(replaced.from, from)) : null
      if (!kind || this.options.plain(replaced.sign)) return false
      this.giveBack(`${kindWord(kind, this.options.language())} ${text}`)
      return true
    }
    if (meant) {
      const { work } = meant
      if (work.place === '' && this.options.goesOn(typed)) return true
      // Out of the place: to the words behind the work, or to the next one.
      if (text === ';' || (text === ' ' && work.place === '')) {
        this.caret(this.behind(work))
        return true
      }
      if (this.options.plain(work.sign)) return false
      const edit = typedInPlace(line, work, text, { from, to }, this.options.language())
      return edit ? put(edit) : false
    }
    const before = line[from - 1]
    const next = line[to]
    if (text === ' ') {
      // Never two spaces: the caret steps over the one that is there.
      if (from === to && next === ' ') {
        this.caret(from + 1)
        return true
      }
      if (before === ' ') return true
    }
    // A semicolon parts words of one work from those of the next. Right behind a work it parts
    // nothing, and the next thing typed is the next work's anyway.
    if (text === ';' && (this.works().length === 0 || gapsIn(line).some((gap) => gap.at === from)))
      return true
    if (text === ';') return over('; ')
    // Typed right before a word, it keeps its distance from it.
    const word = /^[\p{L}\p{N}]$/u
    if (
      from === to &&
      word.test(text) &&
      word.test(next ?? '') &&
      !(before !== undefined && word.test(before)) &&
      (before === undefined || before === ' ' || isWorkEnd(before))
    )
      return put({ from, to, insert: `${text} `, caret: from + 1 })
    return false
  }

  private copy(event: ClipboardEvent): boolean {
    const { from, to } = this.view.state.selection.main
    if (from === to) return false
    // As it reads: a chip outside of the line is its words.
    const works = this.works()
    let out = ''
    for (let at = from; at < to;) {
      const work = works.find((other) => other.from === at)
      if (work) {
        out += `${/\s$|^$/.test(out) ? '' : ' '}${this.options.name(work.sign).text}${work.place ? `, ${work.place}` : ''}`
        at = work.to
      } else out += this.text()[at++]
    }
    event.clipboardData?.setData('text/plain', plainText(out))
    event.preventDefault()
    if (event.type === 'cut') this.view.dispatch(this.view.state.replaceSelection(''))
    return true
  }

  // --- keys

  private keys(): {
    key: string
    run: () => boolean
    shift?: () => boolean
    preventDefault?: true
  }[] {
    const { options } = this
    const at = (): { head: number; empty: boolean } => this.view.state.selection.main
    const done = (action: () => void) => (): boolean => {
      action()
      return true
    }
    const undoIn = (again: boolean) => (): boolean => {
      const { state, dispatch } = this.view
      const own = again ? redoDepth(state) : undoDepth(state)
      // Until the first work is in, the words are only here; from then on the sheet has them.
      if (this.works().length === 0 && own > 0)
        (again ? redo : undo)({ state, dispatch: (tr) => dispatch(tr) })
      else options.undo(again)
      return true
    }
    return [
      { key: 'Enter', run: done(() => options.enter()) },
      { key: 'Escape', run: done(() => void (this.giveBack() || options.escape())) },
      { key: 'Mod-z', run: undoIn(false), shift: undoIn(true), preventDefault: true },
      { key: 'Mod-y', run: undoIn(true), preventDefault: true },
      {
        key: 'Tab',
        run: () => {
          const meant = this.meant()
          const next = meant ? null : this.works().find((work) => work.from >= at().head)
          if (meant) this.caret(this.behind(meant.work))
          else if (next) this.place(next)
          return Boolean(meant ?? next)
        },
        shift: () => {
          const meant = this.meant()
          const last = meant ? null : this.works().findLast((work) => work.to <= at().head)
          if (meant) this.caret(meant.work.from)
          else if (last) this.place(last)
          return Boolean(meant ?? last)
        },
      },
      {
        key: 'ArrowDown',
        run: () => {
          const meant = this.meant()
          if (meant && !options.plain(meant.work.sign)) this.openKinds(meant.work)
          else options.step(1)
          return true
        },
      },
      { key: 'ArrowUp', run: done(() => options.step(-1)) },
      {
        key: 'ArrowLeft',
        run: () => {
          const meant = this.meant()
          const { head, empty } = at()
          if (meant?.whole) this.caret(meant.work.from)
          else if (meant && empty && head <= meant.work.number) this.pick(meant.work)
          else return false
          return true
        },
      },
      {
        key: 'ArrowRight',
        run: () => {
          const meant = this.meant()
          const { head, empty } = at()
          if (meant?.whole) this.caret(meant.work.number)
          else if (meant && empty && head === meant.work.to - 1) this.caret(this.behind(meant.work))
          else {
            const next = empty && !meant && this.works().find((work) => work.from === head)
            if (!next) return false
            this.pick(next)
          }
          return true
        },
      },
      { key: 'Home', run: done(() => this.caret(0)) },
      { key: 'End', run: done(() => this.caret(this.text().length)) },
      {
        key: 'Mod-a',
        run: done(() => this.view.dispatch({ selection: { anchor: 0, head: this.text().length } })),
      },
      { key: 'Delete', run: () => this.erase(1) },
      { key: 'Backspace', run: () => this.erase(-1) },
    ]
  }

  private openKinds(work: LineWork): void {
    const index = this.works().findIndex((other) => other.from === work.from)
    const chip = this.view.dom.querySelectorAll<HTMLElement>('.cm-cite-work')[index]
    if (chip) this.options.kinds(work, chip.querySelector<HTMLElement>('.cm-cite-kind') ?? chip)
  }

  /** Backspace and Delete at the edges of things; false where they take a character. */
  private erase(way: 1 | -1): boolean {
    const meant = this.meant()
    const { head, empty } = this.view.state.selection.main
    if (meant?.whole) {
      this.takeOut(meant.work)
      return true
    }
    if (!empty) return false
    const replaced = this.replaced()
    if (way < 0 && replaced && head === replaced.from) return this.giveBack()
    if (meant) {
      const { work } = meant
      if (way > 0) return head === work.to - 1
      if (head === work.from + 1) {
        this.pick(work)
        return true
      }
      // With the number goes the word before it: "S." alone is no place.
      if (work.kind !== null && head <= work.number) {
        this.apply(
          { from: work.from + 1, to: work.number, insert: '', caret: work.from + 1 },
          'delete',
        )
        return true
      }
      return false
    }
    const beside = this.works().find((work) => (way < 0 ? work.to === head : work.from === head))
    if (!beside) return false
    this.pick(beside)
    return true
  }

  // --- the pointer

  private workAt(target: Element): LineWork | undefined {
    const chip = target.closest('.cm-cite-work')
    const index = chip ? [...this.view.dom.querySelectorAll('.cm-cite-work')].indexOf(chip) : -1
    return index < 0 ? undefined : this.works()[index]
  }

  private press(event: MouseEvent): void {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    const { view } = this
    const take = (): void => {
      event.preventDefault()
      event.stopPropagation()
    }
    const work = target.closest('.cm-cite-gap') ? undefined : this.workAt(target)
    if (work) {
      take()
      const chip = target.closest('.cm-cite-work')!
      const edge = atEdge(chip, event)
      const same = this.meant()?.work.from === work.from
      if (edge !== 0) this.caret(edge < 0 ? work.from : this.behind(work))
      else if (target.closest('.cm-cite-kind')) {
        view.focus()
        this.openKinds(work)
      } else if (target.closest('.cm-cite-place, .cm-cite-blank')) {
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
        const empty = work.number >= work.to - 1
        if (!empty && (event.detail > 1 || !same)) this.place(work)
        else this.caret(Math.min(Math.max(pos, work.number), work.to - 1))
      } else this.pick(work)
      return
    }
    // On words the caret goes where the press was; beside them into the nearest space.
    const over = document.caretRangeFromPoint(event.clientX, event.clientY)
    const node = over?.startContainer
    if (
      view.contentDOM.contains(target) &&
      !target.closest('.cm-cite-gap') &&
      node?.nodeType === Node.TEXT_NODE &&
      view.contentDOM.contains(node) &&
      Math.abs(over!.getBoundingClientRect().left - event.clientX) < 14
    )
      return
    take()
    this.caret(this.nearest(event.clientX, event.clientY))
  }

  /** The place beside the works, or the end of the words, that is nearest to a point. */
  private nearest(x: number, y: number): number {
    const { view } = this
    const line = this.text()
    const works = this.works()
    let best = line.length
    let far = Infinity
    const consider = (
      pos: number,
      box: { left: number; right: number; top: number; bottom: number } | null,
    ): void => {
      if (!box) return
      const off = 4 * Math.max(0, box.top - y, y - box.bottom)
      const distance = Math.abs(x - (box.left + box.right) / 2) + off
      if (distance < far) [far, best] = [distance, pos]
    }
    for (const gap of view.dom.querySelectorAll<HTMLElement>('.cm-cite-gap'))
      consider(Number(gap.dataset.at), gap.getBoundingClientRect())
    for (let i = 0; i <= works.length; i += 1) {
      const from = works[i - 1]?.to ?? 0
      const to = works[i]?.from ?? line.length
      if (line.slice(from, to).trim() === '') continue
      consider(from, view.coordsAtPos(from, 1))
      consider(to, view.coordsAtPos(to, -1))
    }
    return best
  }

  // --- drawing

  private atomic(state: EditorState): DecorationSet {
    const builder = new RangeSetBuilder<Decoration>()
    for (const work of this.works(state)) {
      builder.add(work.from, work.number, Decoration.mark({}))
      builder.add(work.to - 1, work.to, Decoration.mark({}))
    }
    return builder.finish()
  }

  private draw(state: EditorState): { inner: DecorationSet; outer: DecorationSet } {
    const { options } = this
    const line = this.text(state)
    const works = this.works(state)
    const selection = state.selection.main
    const meant = this.meant(state)
    const replaced = this.replaced(state)
    const inner: Range<Decoration>[] = []
    const outer: Range<Decoration>[] = []
    const widget = (at: number, side: number, key: string, make: () => HTMLElement): void => {
      inner.push(Decoration.widget({ widget: new Piece(key, make), side }).range(at))
    }
    const instead = (from: number, to: number, key: string, make: () => HTMLElement): void => {
      inner.push(Decoration.replace({ widget: new Piece(key, make) }).range(from, to))
    }
    const sentence = options.inSentence()

    for (const work of works) {
      const name = options.name(work.sign)
      const plain = options.plain(work.sign)
      const mine = meant?.work.from === work.from
      const inside = mine && !meant.whole
      const placed = work.place !== '' || inside
      const state_ = mine ? (meant.whole ? ' chosen' : ' inside') : ''
      outer.push(
        Decoration.mark({
          class: `cm-cite-work${state_}${options.checked(work.sign) ? ' check' : ''}${name.found ? '' : ' missing'}`,
          attributes: { role: 'group', 'aria-label': name.text },
          inclusiveStart: true,
          inclusiveEnd: false,
        }).range(work.from, work.to),
      )
      const parted = `${name.text}${placed && !plain ? ',' : ''}`
      instead(work.from, work.from + 1, `name:${parted}`, () => el('span', 'cm-cite-name', parted))

      // The kind: as it is written, or the page's word before a bare number; none before words.
      const written = line.slice(work.from + 1, work.number).trim()
      const number = line.slice(work.number, work.to - 1)
      const label =
        written !== ''
          ? written
          : number === '' || /^\d/.test(number)
            ? kindWord('page', options.language())
            : ''
      const kind = (): HTMLElement => {
        const button = el('span', 'cm-cite-kind', label)
        button.title = options.labels.kind
        button.append(icon('chevron-down', 11))
        return button
      }
      if (!plain && placed) {
        if (work.number > work.from + 1) instead(work.from + 1, work.number, `kind:${label}`, kind)
        else widget(work.from + 1, -1, `kind:${label}`, kind)
      }
      if (number !== '')
        inner.push(
          Decoration.mark({ class: 'cm-cite-place', inclusive: true }).range(
            work.number,
            work.to - 1,
          ),
        )
      else {
        const on = inside && selection.empty
        widget(work.number, 1, `blank:${on}:${placed}`, () => {
          const blank = el('span', `cm-cite-blank${on ? ' on' : ''}${placed ? '' : ' alone'}`)
          blank.title = options.labels.place
          return blank
        })
      }
      if (sentence) widget(work.to - 1, 2, 'close', () => el('span', 'cm-cite-close', ')'))
      instead(work.to - 1, work.to, 'end', () => el('span'))
    }

    for (const gap of gapsIn(line)) {
      const on = selection.empty && selection.head === gap.at
      widget(gap.at, gap.where === 'last' ? 1 : -1, `gap:${gap.at}:${gap.where}:${on}`, () => {
        const space = el('span', `cm-cite-gap ${gap.where}${on ? ' on' : ''}`)
        space.dataset.at = String(gap.at)
        return space
      })
    }
    // A word and a work are a space apart, whether it is typed or not.
    works.forEach((work, i) => {
      const before = line[work.from - 1]
      if (before !== undefined && before !== ' ' && !isWorkEnd(before))
        outer.push(Decoration.mark({ class: 'cm-cite-apart' }).range(work.from - 1, work.from))
      const next = line[work.to]
      if (next !== undefined && next !== ' ' && works[i + 1]?.from !== work.to)
        widget(work.to, -1, 'space', () => el('span', 'cm-cite-space', ' '))
      // Few words stay on the line of their work, and the room behind a work on that work's line.
      const start = works[i - 1]?.to ?? 0
      const words = line.slice(start, work.from)
      const lead =
        words.trim() === ''
          ? i > 0
            ? works[i - 1]!.from
            : work.from
          : words.length <= 28
            ? work.from - words.trimStart().length
            : work.from - /\S+\s*$/.exec(words)![0].length
      if (lead < work.from)
        outer.push(
          Decoration.mark({ class: 'cm-cite-held', inclusive: true }).range(lead, work.from),
        )
    })

    const seek = this.seek(state)
    if (seek && seek.to > seek.from && seek.query !== '')
      inner.push(Decoration.mark({ class: 'cm-cite-seek' }).range(seek.from, seek.to))
    const ghost = (text: string): void =>
      widget(selection.head, 1, `ghost:${text}`, () => el('span', 'cm-cite-ghost', text))
    if (line === '') ghost(options.labels.first)
    else if (replaced && selection.empty) {
      const typed = line.slice(replaced.from, selection.head)
      const rest =
        (typed === '' ? options.labels.other : '') + (replaced.place ? `, ${replaced.place}` : '')
      if (rest !== '') ghost(rest)
    }
    return { inner: Decoration.set(inner, true), outer: Decoration.set(outer, true) }
  }
}

/** -1 and 1 for a press on the left or right edge of a chip, 0 for one on the chip itself. */
function atEdge(chip: Element, event: MouseEvent): -1 | 0 | 1 {
  const box = chip.getBoundingClientRect()
  return event.clientX - box.left < EDGE ? -1 : box.right - event.clientX < EDGE ? 1 : 0
}
