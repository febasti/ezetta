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
import type { QuestionEntry, QuestionFind, QuestionPlace } from '@shared/questions'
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

/** A row of the card: a place that answers the question, or one that is only near to it. */
type Shown = QuestionPlace & Partial<Pick<QuestionFind, 'answer'>>

/** So many rows of a list are shown at first; one more is shown rather than counted. */
const ROWS = 4

/**
 * The card of a question to the literature, under its line: the question, which can be changed, the
 * answer as it will stand in the text, and each work that gives it with its sentence and page. What
 * the second look doubted is behind a button of its own, unless there is nothing else; then the
 * nearest places are shown too. Where the works differ nothing is chosen beforehand.
 */
class QuestionCard implements LineCard {
  readonly dom = el('div', 'cm-card cm-ask')
  private readonly field = el('input', 'cm-ask-field')
  private readonly body = el('div', 'cm-ask-body')
  /** The words that will stand in the text. */
  private readonly words = el('input', 'cm-ask-words')
  private put: HTMLButtonElement | null = null
  private rows: { find: Shown; dom: HTMLButtonElement }[] = []
  private chosen: Shown | null = null
  private unsureShown = false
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
      else this.rows[0]?.dom.focus()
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
      } else if (event.key === 'ArrowDown' && !this.rows.some((row) => row.dom === event.target)) {
        event.preventDefault()
        this.rows[0]?.dom.focus()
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
    view.contentDOM.addEventListener('click', this.pressed, true)
    keepTab(dom)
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
    const { chosen } = this
    const ask = this.ask()
    if (!chosen || !ask) return
    const work = this.keyOf(chosen)
    const answer: Answered = {
      words: withWords ? this.words.value : null,
      work,
      place: chosen.page === null ? null : this.pageOf(chosen),
    }
    const change = answerChange(sourceText(this.view.state), ask, answer)
    if (!change) return
    this.write(change.insert)
    if (work === null) notify('info', i18n.t('question.uncited'), 7000)
    else if (chosen.page === null)
      notify('info', i18n.t('fits.noPage', { count: chosen.count }), 7000)
  }

  private again(): void {
    if (this.commit()) return
    const question = this.ask()?.question
    if (question) void questions.again(question)
  }

  /** The key the project's literature has the work under now; it may have been taken out since. */
  private keyOf({ key }: Shown): string | null {
    return key !== null && bibliography.lookup(key) ? key : null
  }

  private pageOf({ page, count }: Shown): string {
    if (page === null) return i18n.t('finds.pdfPage', { count })
    return `${kindWord('page', project.snapshot?.language ?? i18n.locale)} ${page}`
  }

  private placeOf(find: Shown): string {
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
    if (this.drawn?.entry === entry && this.drawn.status === questions.status) return
    this.drawn = { entry, status: questions.status }
    const finds = entry?.answer?.finds ?? []
    const groups = agreedFirst(groupAnswers(finds.filter(({ sure }) => sure)))
    this.chosen = groups.length === 1 ? groups[0]![0]! : null
    this.unsureShown = false
    this.whole.clear()
    this.words.value = this.chosen?.answer ?? ''
    this.drawBody()
  }

  private drawBody(): void {
    const { body } = this
    const held = body.contains(document.activeElement)
    const entry = this.drawn?.entry ?? null
    const finds = entry?.answer?.finds ?? []
    const groups = agreedFirst(groupAnswers(finds.filter(({ sure }) => sure)))
    const unsure = finds.filter(({ sure }) => !sure)
    this.rows = []
    this.put = null
    const parts: HTMLElement[] = []
    const near: readonly Shown[] = groups.length === 0 ? (entry?.answer?.near ?? []) : []
    if (finds.length === 0) {
      parts.push(this.chosen ? this.answerLine(this.chosen) : this.nothing(entry))
    } else {
      const several = groups.length > 1
      const said = groups.length === 0 ? 'question.onlyUnsure' : 'question.differ'
      parts.push(this.chosen ? this.answerLine(this.chosen) : el('p', 'cm-ask-say', i18n.t(said)))
      if (groups.length > 0) {
        const works = new Set(groups.flat().map(({ item }) => item)).size
        const head = i18n.t(several ? 'question.several' : 'question.same', { count: works })
        parts.push(this.list(head, groups.flat(), several))
      }
      if (groups.length === 0) parts.push(this.list(i18n.t('question.unsureHint'), unsure, true))
      else if (unsure.length > 0) parts.push(...this.unsure(unsure))
    }
    if (near.length > 0) parts.push(this.list(i18n.t('question.near'), near, false))
    body.replaceChildren(...parts)
    if (held) (this.rowOf(this.chosen) ?? this.dom).focus({ preventScroll: true })
    this.resized()
  }

  private rowOf(find: Shown | null): HTMLButtonElement | undefined {
    return this.rows.find((row) => row.find === find)?.dom
  }

  /** What will stand in the text, and what can be done with it. */
  private answerLine(find: Shown): HTMLElement {
    const line = el('div', 'cm-ask-answer')
    const known = this.keyOf(find) !== null
    const answers = find.answer !== undefined
    if (answers) line.append(this.words)
    if (known) {
      const { name, year } = fits.nameOf(find)
      const place = find.page === null ? '' : `, ${this.pageOf(find)}`
      line.append(el('span', 'cm-ask-cite', `${name}${year ? ` ${year}` : ''}${place}`))
    } else line.append(el('span', 'cm-ask-note', i18n.t('fits.unknown')))
    const tools = el('span', 'cm-ask-tools')
    tools.append(this.button(i18n.t('fits.read'), 'plain', () => void fits.read(find)))
    const cite = known
      ? this.button(i18n.t('question.citeOnly'), 'plain', () => this.insert(false))
      : null
    if (cite) tools.append(cite)
    this.put = cite
    if (answers) {
      this.put = this.button(i18n.t('question.insert'), 'primary', () => this.insert(true))
      tools.append(this.put)
    }
    line.append(tools)
    return line
  }

  private list(head: string, finds: readonly Shown[], byAnswer: boolean): HTMLElement {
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
          this.rowOf(finds[ROWS]!)?.focus({ preventScroll: true })
        }),
      )
    return list
  }

  /** What the second look doubted: closed to begin with, and called what it is. */
  private unsure(finds: readonly QuestionFind[]): HTMLElement[] {
    const toggle = this.button(i18n.t('question.unsure', { count: finds.length }), 'plain', () => {
      this.unsureShown = !this.unsureShown
      this.drawBody()
      this.body.querySelector<HTMLElement>('.cm-ask-unsure')?.focus({ preventScroll: true })
    })
    toggle.classList.add('cm-ask-unsure')
    toggle.setAttribute('aria-expanded', String(this.unsureShown))
    toggle.append(icon(this.unsureShown ? 'chevron-up' : 'chevron-down', 16))
    if (!this.unsureShown) return [toggle]
    return [toggle, this.list(i18n.t('question.unsureHint'), finds, true)]
  }

  /** A work with the sentence that says it. `byAnswer`: its answer comes first, where they differ. */
  private row(find: Shown, byAnswer: boolean): HTMLElement {
    const row = el('button', 'cm-ask-row')
    row.type = 'button'
    row.setAttribute('aria-pressed', String(find === this.chosen))
    row.title = find.title
    const who = el('span', 'who')
    if (byAnswer) who.append(el('b', '', find.answer ?? ''), el('small', '', this.placeOf(find)))
    else {
      const { name, year } = fits.nameOf(find)
      who.append(
        el('b', '', `${name}${year ? ` ${year}` : ''}`),
        el('small', '', this.pageOf(find)),
      )
    }
    const said = el('q', '')
    let at = 0
    for (const { from, to } of saidIn(find.answer ?? '', find.sentence)) {
      said.append(find.sentence.slice(at, from), el('mark', '', find.sentence.slice(from, to)))
      at = to
    }
    said.append(find.sentence.slice(at))
    row.append(who, said)
    row.addEventListener('mousedown', (event) => event.preventDefault())
    row.addEventListener('click', () => this.choose(find))
    row.addEventListener('keydown', (event) => {
      const { rows } = this
      const here = rows.findIndex((one) => one.dom === row)
      if (event.key === 'Enter' && find === this.chosen) {
        event.preventDefault()
        this.insert(find.answer !== undefined)
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : rows.length - 1
        rows[(here + step) % rows.length]!.dom.focus()
      }
    })
    this.rows.push({ find, dom: row })
    return row
  }

  private choose(find: Shown): void {
    // Words the writer changed stay when only the work is another one.
    if (this.chosen?.answer !== find.answer) this.words.value = find.answer ?? ''
    this.chosen = find
    this.drawBody()
    this.rowOf(find)?.focus({ preventScroll: true })
  }

  /** No answer: why, and what can be done. */
  private nothing(entry: QuestionEntry | null): HTMLElement {
    const box = el('div', 'cm-ask-none')
    const say = (text: string, quiet = false): void =>
      box.append(el('p', quiet ? 'quiet' : '', text))
    if (questions.status !== 'ready') {
      say(i18n.t(questions.status === 'off' ? 'question.off' : 'question.noModel'))
      return box
    }
    if (!entry) {
      // Without words there is nothing to look for yet.
      say(i18n.t(this.ask()?.question ? 'question.sign.busy' : 'question.hint'), true)
      return box
    }
    if (entry.state === 'waiting') say(`${i18n.t('question.sign.busy')} …`, true)
    else if (entry.state !== 'done') say(i18n.t(`question.${entry.state}`))
    else {
      say(i18n.t('question.none'))
      const scans = passages.status?.scans.length ?? 0
      const looked = i18n.t('fits.searched', { count: entry.answer?.searched ?? 0 })
      say(scans > 0 ? `${looked} ${i18n.t('fits.scans', { count: scans })}` : looked, true)
      box.append(this.button(i18n.t('question.needed'), '', () => this.write(missingSource())))
    }
    return box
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
