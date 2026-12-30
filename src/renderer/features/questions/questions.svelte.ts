import { untrack } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { sameQuestion } from '@core/questions/ask'
import { outcomeOf } from '@core/questions/merge'
import { QUESTION_MAX } from '@shared/questions'
import type { QuestionEntry, QuestionsStatus } from '@shared/questions'
import type { QuestionConfig, QuestionSign } from '../../editor/questionState'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'

/** How long a question that is written as source has to stay as it is before it is looked for. */
const SETTLED_MS = 1500

/**
 * What is known of the questions in the text. The main process looks for the answers and keeps
 * them; this asks for those of the sheet that is open, and shows them.
 */
class QuestionsStore {
  status = $state<QuestionsStatus>('off')
  private readonly entries = new SvelteMap<string, QuestionEntry>()
  /** The questions that are in sight, by what shows them. */
  private readonly asked = new Map<'sheet' | 'read', readonly string[]>()
  /** Which project is open; told, since the project's own module leads to the editor and so here. */
  private current: () => number = () => 0
  /** The project the entries are of. */
  private opened = -1
  private timer: ReturnType<typeof setTimeout> | undefined
  /** A new one for each change of an entry. */
  version = $state(0)

  /** Questions are looked for; without the model only the passages nearest to them. */
  readonly ready = $derived(this.status !== 'off')

  init(current: () => number): void {
    this.current = current
    window.api.on.questions.changed((entry) => this.take([entry]))
    void this.refresh()
  }

  /** The passages were switched, or a model was put in its place: what can be answered changes. */
  async refresh(): Promise<void> {
    const status = await call(window.api.questions.status({}))
    if (status) this.turned(status)
  }

  async setOn(on: boolean): Promise<void> {
    const status = await call(window.api.questions.setOn({ on }))
    if (status) this.turned(status)
  }

  private turned(status: QuestionsStatus): void {
    this.status = status
    this.forget()
    if (status !== 'off') void this.look()
  }

  private forget(): void {
    this.entries.clear()
    this.version += 1
  }

  private take(entries: readonly QuestionEntry[]): void {
    for (const entry of entries) this.entries.set(entry.question, entry)
    if (entries.length > 0) this.version += 1
  }

  entryOf(question: string): QuestionEntry | null {
    return this.entries.get(sameQuestion(question)) ?? null
  }

  sign = (question: string): QuestionSign => {
    const entry = this.entryOf(question)
    if (entry?.state === 'waiting') return 'busy'
    if (!entry?.answer) return 'idle'
    // Passages alone are no answer, and none was looked for in vain.
    return entry.state === 'done' ? outcomeOf(entry.answer.finds) : 'near'
  }

  /** The questions the open sheet has now, or what is read. `typed`: as source, letter by letter. */
  seen(where: 'sheet' | 'read', questions: readonly string[], typed = false): void {
    this.asked.set(where, questions)
    clearTimeout(this.timer)
    // Called while the editor is drawn: what is read here is no reason to draw it again.
    const known = untrack(
      () => this.opened === this.current() && questions.every((one) => this.entryOf(one)),
    )
    if (known) return
    this.timer = setTimeout(() => void this.look(), typed ? SETTLED_MS : 0)
  }

  private async look(): Promise<void> {
    const opened = this.current()
    if (this.opened !== opened) {
      this.opened = opened
      this.forget()
    }
    const wanted = [...this.asked.values()]
      .flat()
      .filter((one) => sameQuestion(one) !== '' && one.length <= QUESTION_MAX && !this.entryOf(one))
    if (!this.ready || wanted.length === 0) return
    const entries = await call(window.api.questions.look({ questions: wanted }))
    // An answer that came meanwhile is newer than what this says.
    if (entries && this.current() === opened)
      this.take(entries.filter(({ question }) => !this.entries.has(question)))
  }

  async again(question: string): Promise<void> {
    const entries = await call(window.api.questions.again({ question }))
    if (entries) this.take(entries)
  }
}

export const questions = new QuestionsStore()

/** How the questions are drawn: in the sheet, and in what only shows sheets. */
export function questionSettings(): Omit<QuestionConfig, 'onOpen'> {
  const sign = (name: QuestionSign): string => i18n.t(`question.sign.${name}`)
  return {
    sign: questions.sign,
    labels: {
      signs: {
        busy: sign('busy'),
        near: sign('near'),
        idle: sign('idle'),
        found: sign('found'),
        several: sign('several'),
        unsure: sign('unsure'),
        none: sign('none'),
      },
      question: (question, state) => i18n.t('question.label', { question, state }),
      empty: i18n.t('question.blank'),
    },
  }
}
