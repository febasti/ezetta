import { isolateHistory } from '@codemirror/commands'
import type { EditorState, Extension } from '@codemirror/state'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { answerChange, askSource, sameQuestion } from '@core/questions/ask'
import type { Answered, Ask } from '@core/questions/ask'
import { saidIn } from '@core/questions/check'
import { agreedFirst, groupAnswers } from '@core/questions/merge'
import { kindWord } from '@core/cite/locator'
import { missingSource } from '@core/typst/citations'
import { QUESTION_MAX } from '@shared/questions'
import type { QuestionEntry, QuestionFind, QuestionPassage, QuestionPlace } from '@shared/questions'
import { el } from '../../editor/dom'
import { icon } from '../../editor/icons'
import type { IconName } from '../../editor/icons'
import { lineCard, onRelease, pointerPressed } from '../../editor/lineCard'
import type { LineCard } from '../../editor/lineCard'
import { showSourceFacet } from '../../editor/markup'
import { keepTab } from '../../editor/popover'
import {
  activeQuestion,
  activeQuestionField,
  closeQuestion,
  questionConfig,
  questionField,
} from '../../editor/questionState'
import { sourceText } from '../../editor/source'
import { i18n } from '../../i18n/i18n.svelte'
import { notify } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { fits } from '../passages/fits.svelte'
import { passages } from '../passages/passages.svelte'
import { questions } from '../questions/questions.svelte'
import { project } from '../sidebar/project.svelte'

/** So many rows of a list are shown at first; one more is shown rather than counted. */
const ROWS = 4
/** So many of the nearest passages are shown at first. */
const PASSAGES = 3

/**
 * The card of a question to the literature, under its line: the question, which can be changed, one
 * line for what is known of its answer, and the passages nearest to it, which are there to be read
 * long before a model has read them. The answer takes the place of that line, with each work that
 * gives it. When it is certain the passages fold away, unless the writer is reading them: then they
 * stay where they are on the screen, and the works are behind a button. What the second look
 * doubted is behind one too. Where the works differ nothing is chosen beforehand.
 */
class QuestionCard implements LineCard {
  readonly dom = el('div', 'cm-card cm-ask')
  private readonly field = el('input', 'cm-ask-field')
  private readonly body = el('div', 'cm-ask-body')
  /** The words that will stand in the text. */
  private readonly words = el('input', 'cm-ask-words')
  private put: HTMLButtonElement | null = null
  /** What the arrow keys lead through, and the finds among them. */
  private rows: HTMLButtonElement[] = []
  private findRows = new Map<QuestionFind, HTMLButtonElement>()
  private chosen: QuestionFind | null = null
  private unsureShown = false
  private worksShown = false
  /** The passages are being read: nothing may fold or move by itself. */
  private touched = false
  private passagesShown = false
  private allPassages = false
  /** The passage that is shown whole, by its place among them. */
  private opened = -1
  /** The lists that are shown whole, by their heads. */
  private whole = new Set<string>()
  /** What the card shows, so it is drawn anew only when that is another one. */
  private drawn: { entry: QuestionEntry | null; status: string } | null = null
  private destroyed = false
  /** The opening this card is for: another question may be open by the time this one is left. */
  private readonly opening: object | undefined

  constructor(
    private readonly view: EditorView,
    private readonly resized: () => void,
  ) {
    this.opening = view.state.field(activeQuestionField)?.opening
    const { dom, field, words } = this
    dom.tabIndex = -1
    dom.setAttribute('role', 'dialog')
    dom.setAttribute('aria-label', i18n.t('question.card'))
    const setUp = (input: HTMLInputElement, label: string): void => {
      input.type = 'text'
      input.spellcheck = false
      input.autocomplete = 'off'
      input.setAttribute('aria-label', label)
    }
    setUp(field, i18n.t('question.field'))
    field.placeholder = i18n.t('question.placeholder')
    field.maxLength = QUESTION_MAX
    field.value = this.ask()?.question ?? ''
    setUp(words, i18n.t('question.answer'))
    words.dataset['key'] = 'words'
    const head = el('div', 'cm-ask-head')
    head.append(
      field,
      this.iconButton('refresh', i18n.t('question.again'), () => this.again()),
      this.iconButton('trash', i18n.t('question.remove'), () => this.write('')),
    )
    dom.append(head, this.body)
    this.listen()
    this.draw()
  }

  private ask(): Ask | undefined {
    return activeQuestion(this.view.state)
  }

  private listen(): void {
    const { dom, field, words, view } = this
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return
      event.preventDefault()
      if (this.commit()) return
      if (this.put) this.put.focus()
      else this.rows[0]?.focus()
    })
    words.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return
      event.preventDefault()
      this.insert(true)
    })
    dom.addEventListener('keydown', (event) => {
      if (!event.defaultPrevented && event.key === 'Escape') {
        event.preventDefault()
        this.leave()
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        this.step(event)
      }
      // Nothing typed here is for the text under it.
      event.stopPropagation()
    })
    dom.addEventListener('mousedown', (event) => event.stopPropagation())
    dom.addEventListener('focusout', (event) => {
      const next = event.relatedTarget as Node | null
      if (next && dom.contains(next)) return
      const done = (): void => {
        if (this.destroyed || !this.isOpen()) return
        if (!dom.contains(document.activeElement)) this.close()
      }
      // A press in the text: the lines come back together when it is done.
      queueMicrotask(() => (pointerPressed() ? onRelease(done) : done()))
    })
    // Whoever moves over the passages while the answer is looked for is reading them.
    const reads = (event: Event): void => {
      if (event.target instanceof Element && event.target.closest('.cm-ask-near')) this.reading()
    }
    dom.addEventListener('pointermove', reads)
    dom.addEventListener('wheel', reads, { passive: true })
    view.contentDOM.addEventListener('click', this.pressed, true)
    keepTab(dom)
  }

  private reading(): void {
    if (this.drawn?.entry?.state === 'waiting') this.touched = true
  }

  /** The arrow keys go from row to row, round the ends; from anywhere else down to the first. */
  private step(event: KeyboardEvent): void {
    const { rows } = this
    const here = rows.findIndex((row) => row === event.target)
    if (rows.length === 0 || (here < 0 && event.key === 'ArrowUp')) return
    event.preventDefault()
    const by = event.key === 'ArrowDown' ? 1 : rows.length - 1
    const next = rows[here < 0 ? 0 : (here + by) % rows.length]!
    if (next.closest('.cm-ask-near')) this.reading()
    next.focus()
  }

  steady(): boolean {
    return this.touched
  }

  private isOpen(): boolean {
    return this.view.state.field(activeQuestionField)?.opening === this.opening
  }

  /** A press on another question, before that one opens: this one is left as it would be else. */
  private readonly pressed = (event: MouseEvent): void => {
    const pill = event.target instanceof Element ? event.target.closest('.cm-question') : null
    if (pill && !pill.classList.contains('open') && this.isOpen()) this.close()
  }

  /** Writes the question as it was changed, which asks it anew. False when it is as it was. */
  private commit(): boolean {
    const ask = this.ask()
    const question = this.field.value.replace(/\s+/g, ' ').trim()
    if (!ask || question === ask.question || question === '') return false
    this.view.dispatch({
      changes: { from: ask.from, to: ask.to, insert: askSource(question) },
      userEvent: 'input',
      annotations: isolateHistory.of('full'),
    })
    return true
  }

  /** Closed: a change of the question is kept, and one without words is none. */
  private close(): void {
    this.commit()
    const ask = this.ask()
    const { view } = this
    closeQuestion(view)
    if (ask?.question === '') view.dispatch({ changes: this.takenOut(ask), userEvent: 'delete' })
  }

  /** With a key: the writing goes on behind the question. */
  private leave(): void {
    const { view } = this
    this.commit()
    const ask = this.ask()
    if (ask) view.dispatch({ selection: { anchor: ask.to }, scrollIntoView: true })
    this.close()
    view.focus()
  }

  private takenOut({ from, to }: Ask): { from: number; to: number } {
    const doc = sourceText(this.view.state)
    // Between two spaces one of them goes too.
    const both = doc[from - 1] === ' ' && /^(?:[\s.,;:!?)]|$)/.test(doc.slice(to, to + 1))
    return { from: both ? from - 1 : from, to }
  }

  /** Puts something in the place of the question; nothing takes it out. */
  private write(insert: string): void {
    const { view } = this
    const ask = this.ask()
    if (!ask) return
    const change = insert ? { from: ask.from, to: ask.to, insert } : this.takenOut(ask)
    closeQuestion(view)
    view.dispatch({
      changes: change,
      selection: { anchor: change.from + insert.length },
      scrollIntoView: true,
      userEvent: insert ? 'input' : 'delete',
      annotations: isolateHistory.of('full'),
    })
    view.focus()
  }

  private insert(withWords: boolean): void {
    if (this.chosen) this.putIn(this.chosen, withWords ? this.words.value : null)
  }

  /** Puts words and the place they are from into the text; the place alone without words. */
  private putIn(place: QuestionPlace, words: string | null): void {
    const ask = this.ask()
    if (!ask) return
    const work = this.keyOf(place)
    const answer: Answered = {
      words,
      work,
      place: place.page === null ? null : this.pageOf(place),
    }
    const change = answerChange(sourceText(this.view.state), ask, answer)
    if (!change) return
    this.write(change.insert)
    if (work === null) notify('info', i18n.t('question.uncited'), 7000)
    else if (place.page === null)
      notify('info', i18n.t('fits.noPage', { count: place.count }), 7000)
  }

  private again(): void {
    if (this.commit()) return
    const question = this.ask()?.question
    if (question) void questions.again(question)
  }

  /** The key the project's literature has the work under now; it may have been taken out since. */
  private keyOf({ key }: QuestionPlace): string | null {
    return key !== null && bibliography.lookup(key) ? key : null
  }

  private pageOf({ page, count }: QuestionPlace): string {
    if (page === null) return i18n.t('finds.pdfPage', { count })
    return `${kindWord('page', project.snapshot?.language ?? i18n.locale)} ${page}`
  }

  private placeOf(find: QuestionPlace): string {
    const { name, year } = fits.nameOf(find)
    return `${name}${year ? ` ${year}` : ''}, ${this.pageOf(find)}`
  }

  focus(): void {
    // Where the works differ no row is marked: the arrow keys lead into the list.
    const first = this.field.value === '' ? this.field : (this.put ?? this.dom)
    first.focus({ preventScroll: true })
  }

  update(update: ViewUpdate): void {
    const before = activeQuestion(update.startState)?.question
    const now = this.ask()?.question
    // Changed from outside: an undo, for one.
    if (now !== undefined && now !== before && document.activeElement !== this.field)
      this.field.value = now
    if (
      now !== before ||
      update.startState.facet(questionConfig) !== update.state.facet(questionConfig)
    )
      this.draw()
  }

  destroy(): void {
    this.destroyed = true
    this.view.contentDOM.removeEventListener('click', this.pressed, true)
    this.dom.remove()
  }

  // --- drawing

  private draw(): void {
    const question = this.ask()?.question ?? ''
    const entry = sameQuestion(question) === '' ? null : questions.entryOf(question)
    const { drawn } = this
    if (drawn?.entry === entry && drawn?.status === questions.status) return
    this.drawn = { entry, status: questions.status }
    // The answer to what is being read about; anything else begins anew.
    const goesOn = drawn?.entry?.state === 'waiting' && drawn.entry.question === entry?.question
    if (!goesOn) {
      this.touched = false
      this.allPassages = false
      this.opened = -1
    }
    const { certain } = this.found()
    this.chosen = certain.length === 1 ? certain[0]![0]! : null
    this.unsureShown = false
    this.worksShown = false
    this.passagesShown = this.touched || certain.length === 0
    this.whole.clear()
    this.words.value = this.chosen?.answer ?? ''
    this.drawBody(this.touched)
  }

  /** What was found, by how certain it is. */
  private found(): { certain: QuestionFind[][]; unsure: QuestionFind[] } {
    const finds = this.drawn?.entry?.answer?.finds ?? []
    return {
      certain: agreedFirst(groupAnswers(finds.filter(({ sure }) => sure))),
      unsure: finds.filter(({ sure }) => !sure),
    }
  }

  /** `hold`: the passages stay where they are on the screen, whatever is put in over them. */
  private drawBody(hold = false): void {
    const { body, view, chosen } = this
    const active = document.activeElement
    const held = body.contains(active) ? ((active as HTMLElement).dataset['key'] ?? '') : null
    const near = (): HTMLElement | null => body.querySelector('.cm-ask-near')
    const before = hold ? near()?.getBoundingClientRect().top : undefined
    const entry = this.drawn?.entry ?? null
    const { certain, unsure } = this.found()
    const passages = questions.status === 'off' ? [] : (entry?.answer?.near ?? [])
    this.rows = []
    this.findRows.clear()
    this.put = null

    const parts: HTMLElement[] = []
    const works = new Set(certain.flat().map(({ item }) => item)).size
    // While the passages are read the works wait behind a button, and what is doubted with them.
    const aside = this.touched && certain.length > 0
    const toggles: HTMLElement[] = []
    if (aside)
      toggles.push(
        this.toggle(i18n.t('question.works', { count: works }), 'works', this.worksShown, () => {
          this.worksShown = !this.worksShown
        }),
      )
    else if (certain.length === 0 && unsure.length > 0) toggles.push(this.unsureToggle(unsure))
    parts.push(chosen ? this.answerLine(chosen, toggles) : this.line(entry, toggles))
    if (certain.length > 0 && (!aside || this.worksShown)) {
      const several = certain.length > 1
      const head = i18n.t(several ? 'question.several' : 'question.same', { count: works })
      parts.push(this.list(head, certain.flat(), several))
      if (unsure.length > 0) {
        const toggle = this.unsureToggle(unsure)
        toggle.classList.add('cm-ask-unsure')
        parts.push(toggle)
      }
    }
    if (this.unsureShown) parts.push(this.list(i18n.t('question.unsureHint'), unsure, true))
    if (passages.length > 0) {
      const folds = certain.length > 0 && !this.touched
      if (folds) {
        const fold = this.toggle(
          i18n.t('question.nearAll', { count: passages.length }),
          'fold',
          this.passagesShown,
          () => (this.passagesShown = !this.passagesShown),
        )
        fold.classList.add('cm-ask-fold')
        parts.push(fold)
      }
      if (this.passagesShown) parts.push(this.passages(passages, certain.flat(), !folds))
    }
    body.replaceChildren(...parts)

    const after = before === undefined ? undefined : near()?.getBoundingClientRect().top
    if (before !== undefined && after !== undefined) view.scrollDOM.scrollTop += after - before
    if (held !== null) {
      const same = held && body.querySelector<HTMLElement>(`[data-key="${held}"]`)
      const next = same || (chosen && this.findRows.get(chosen)) || this.dom
      next.focus({ preventScroll: true })
    }
    this.resized()
  }

  /** What will stand in the text, and what can be done with it. */
  private answerLine(find: QuestionFind, toggles: readonly HTMLElement[]): HTMLElement {
    const line = el('div', 'cm-ask-answer')
    const known = this.keyOf(find) !== null
    line.append(this.words)
    if (known) {
      const { name, year } = fits.nameOf(find)
      const place = find.page === null ? '' : `, ${this.pageOf(find)}`
      line.append(el('span', 'cm-ask-cite', `${name}${year ? ` ${year}` : ''}${place}`))
    } else line.append(el('span', 'cm-ask-note', i18n.t('fits.unknown')))
    const tools = el('span', 'cm-ask-tools')
    tools.append(
      ...toggles,
      this.button(i18n.t('fits.read'), 'plain', () => void fits.read(find)),
    )
    if (known)
      tools.append(this.button(i18n.t('question.citeOnly'), 'plain', () => this.insert(false)))
    this.put = this.button(i18n.t('question.insert'), 'primary', () => this.insert(true))
    tools.append(this.put)
    line.append(tools)
    return line
  }

  private list(head: string, finds: readonly QuestionFind[], byAnswer: boolean): HTMLElement {
    const list = el('div', 'cm-ask-list')
    list.setAttribute('role', 'group')
    list.setAttribute('aria-label', head)
    const all = finds.length <= ROWS + 1 || this.whole.has(head)
    const shown = all ? finds : finds.slice(0, ROWS)
    list.append(el('div', 'cm-ask-count', head), ...shown.map((find) => this.row(find, byAnswer)))
    if (!all)
      list.append(
        this.button(i18n.t('question.all', { count: finds.length }), 'plain', () => {
          this.whole.add(head)
          this.drawBody()
          this.findRows.get(finds[ROWS]!)?.focus({ preventScroll: true })
        }),
      )
    return list
  }

  /** What the second look doubted: closed to begin with, and called what it is. */
  private unsureToggle({ length: count }: readonly QuestionFind[]): HTMLElement {
    return this.toggle(i18n.t('question.unsure', { count }), 'unsure', this.unsureShown, () => {
      this.unsureShown = !this.unsureShown
    })
  }

  private toggle(text: string, key: string, open: boolean, turn: () => void): HTMLElement {
    const button = this.button(text, 'plain', () => {
      turn()
      this.drawBody()
    })
    button.dataset['key'] = key
    button.setAttribute('aria-expanded', String(open))
    button.append(icon(open ? 'chevron-up' : 'chevron-down', 16))
    return button
  }

  /** What is nearest to the question, the nearest first, to be read and cited without an answer. */
  private passages(
    all: readonly QuestionPassage[],
    certain: readonly QuestionFind[],
    named: boolean,
  ): HTMLElement {
    const list = el('div', 'cm-ask-list cm-ask-near')
    list.setAttribute('role', 'group')
    list.setAttribute('aria-label', i18n.t('question.near'))
    if (named) list.append(el('div', 'cm-ask-count', i18n.t('question.near')))
    const shown = this.allPassages ? all : all.slice(0, PASSAGES)
    for (const [i, one] of shown.entries()) {
      const said = certain.some(({ file, sentence }) => {
        return file === one.file && one.text.includes(sentence)
      })
      list.append(this.passage(one, i, said))
    }
    if (shown.length < all.length)
      list.append(
        this.button(i18n.t('question.more', { count: all.length - PASSAGES }), 'plain', () => {
          this.reading()
          this.allPassages = true
          this.drawBody()
          this.rows
            .find((row) => row.dataset['key'] === `passage ${PASSAGES}`)
            ?.focus({ preventScroll: true })
        }),
      )
    return list
  }

  /** A passage: the sentences of it that are nearest, or all of it, which can then be copied. */
  private passage(one: QuestionPassage, i: number, said: boolean): HTMLElement {
    const open = this.opened === i
    const box = el('div', `cm-ask-passage${open ? ' open' : ''}`)
    const row = el('button', 'cm-ask-row')
    row.type = 'button'
    row.dataset['key'] = `passage ${i}`
    row.title = one.title
    row.setAttribute('aria-expanded', String(open))
    const { name, year } = fits.nameOf(one)
    const who = el('span', 'who')
    who.append(el('b', '', `${name}${year ? ` ${year}` : ''}`), el('small', '', this.pageOf(one)))
    if (said) {
      const mark = el('small', 'said')
      mark.append(icon('bookmark', 14), i18n.t('question.inAnswer'))
      who.append(mark)
    }
    row.append(who)
    row.addEventListener('mousedown', (event) => event.preventDefault())
    row.addEventListener('click', () => {
      this.reading()
      this.opened = open ? -1 : i
      this.drawBody()
      const now = this.body.querySelector<HTMLElement>(`[data-key="passage ${i}"]`)
      now?.focus({ preventScroll: true })
      if (!open) now?.closest('.cm-ask-passage')?.scrollIntoView({ block: 'nearest' })
    })
    this.rows.push(row)
    box.append(row)
    const text = el('q', '')
    const { text: all, from, to } = one
    if (!open) {
      const cut = [from > 0 ? '… ' : '', to < all.trimEnd().length ? ' …' : '']
      text.append(`${cut[0]}${all.slice(from, to)}${cut[1]}`)
      row.append(text)
      return box
    }
    text.append(all.slice(0, from), el('b', '', all.slice(from, to)), all.slice(to))
    const tools = el('div', 'cm-ask-tools')
    tools.append(this.button(i18n.t('fits.read'), 'plain', () => void fits.read(one)))
    if (this.keyOf(one) !== null)
      tools.append(this.button(i18n.t('question.cite'), '', () => this.putIn(one, null)))
    else tools.append(el('span', 'cm-ask-note', i18n.t('fits.unknown')))
    box.append(text, tools)
    return box
  }

  /** A work with the sentence that says it. `byAnswer`: its answer comes first, where they differ. */
  private row(find: QuestionFind, byAnswer: boolean): HTMLElement {
    const row = el('button', 'cm-ask-row')
    row.type = 'button'
    row.setAttribute('aria-pressed', String(find === this.chosen))
    row.title = find.title
    const who = el('span', 'who')
    if (byAnswer) who.append(el('b', '', find.answer), el('small', '', this.placeOf(find)))
    else {
      const { name, year } = fits.nameOf(find)
      who.append(
        el('b', '', `${name}${year ? ` ${year}` : ''}`),
        el('small', '', this.pageOf(find)),
      )
    }
    const said = el('q', '')
    let at = 0
    for (const { from, to } of saidIn(find.answer, find.sentence)) {
      said.append(find.sentence.slice(at, from), el('mark', '', find.sentence.slice(from, to)))
      at = to
    }
    said.append(find.sentence.slice(at))
    row.append(who, said)
    row.addEventListener('mousedown', (event) => event.preventDefault())
    row.addEventListener('click', () => this.choose(find))
    row.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || find !== this.chosen) return
      event.preventDefault()
      this.insert(true)
    })
    this.rows.push(row)
    this.findRows.set(find, row)
    return row
  }

  private choose(find: QuestionFind): void {
    // Words the writer changed stay when only the work is another one.
    if (this.chosen?.answer !== find.answer) this.words.value = find.answer
    this.chosen = find
    this.drawBody()
    this.findRows.get(find)?.focus({ preventScroll: true })
  }

  /** The line where the answer will stand: what is known of it, and what can be done. */
  private line(entry: QuestionEntry | null, toggles: readonly HTMLElement[]): HTMLElement {
    const line = el('div', 'cm-ask-answer')
    const say = (text: string, quiet = false): void =>
      line.append(el('p', quiet ? 'quiet' : '', text))
    const tools = el('span', 'cm-ask-tools')
    if (questions.status === 'off') say(i18n.t('question.off'))
    // Without words there is nothing to look for yet.
    else if (!entry)
      say(i18n.t(this.ask()?.question ? 'question.sign.busy' : 'question.hint'), true)
    else if (entry.state === 'waiting') {
      line.append(icon('bookmark-question', 16))
      line.classList.add('busy')
      say(i18n.t('question.reading'), true)
    } else if (entry.state === 'near') {
      if (entry.answer) line.classList.add('bare')
      else say(`${i18n.t('question.sign.busy')} …`, true)
    } else if (entry.state !== 'done') say(i18n.t(`question.${entry.state}`))
    else if (toggles.length > 0) {
      say(i18n.t(this.found().certain.length > 0 ? 'question.differ' : 'question.onlyUnsure'))
      tools.append(...toggles)
    } else if (this.found().certain.length > 0) say(i18n.t('question.differ'))
    else {
      say(i18n.t('question.none'))
      const scans = passages.status?.scans.length ?? 0
      const looked = i18n.t('fits.searched', { count: entry.answer?.searched ?? 0 })
      say(scans > 0 ? `${looked} ${i18n.t('fits.scans', { count: scans })}` : looked, true)
      tools.append(this.button(i18n.t('question.needed'), '', () => this.write(missingSource())))
    }
    if (tools.childElementCount > 0) line.append(tools)
    return line
  }

  private button(
    text: string,
    variant: '' | 'plain' | 'primary',
    run: () => void,
  ): HTMLButtonElement {
    const button = el('button', `k-button k-button-sm${variant ? ` k-button-${variant}` : ''}`)
    button.type = 'button'
    button.append(text)
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', run)
    return button
  }

  private iconButton(name: IconName, label: string, run: () => void): HTMLButtonElement {
    const button = el('button', 'k-icon-button k-icon-button-sm')
    button.type = 'button'
    button.title = label
    button.setAttribute('aria-label', label)
    button.append(icon(name, 16))
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', run)
    return button
  }
}

function roomFor(state: EditorState): { of: object; at: number; slot: boolean } | null {
  const active = state.field(activeQuestionField)
  const ask = activeQuestion(state)
  // With the source shown the question is text as any other.
  if (!active || !ask || state.facet(showSourceFacet)) return null
  return { of: active.opening, at: ask.to, slot: false }
}

/** The questions of the sheet, and the card of the one that is open. */
export const questionCard: Extension = [
  questionField,
  activeQuestionField,
  lineCard({
    open: roomFor,
    create: (view, resized) => new QuestionCard(view, resized),
    anchor: '.cm-question.open',
  }),
]
