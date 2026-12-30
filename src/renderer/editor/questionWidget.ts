import { WidgetType } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import { el } from './dom'
import { icon } from './icons'
import type { IconName } from './icons'
import { openQuestion } from './questionState'
import type { QuestionConfig, QuestionSign } from './questionState'

/** The sign of a question. All are as wide as each other, so no word moves when an answer comes. */
export const QUESTION_ICONS = {
  busy: 'bookmark-question',
  near: 'bookmark',
  idle: 'bookmark-question',
  found: 'bookmark',
  several: 'bookmarks',
  unsure: 'bookmark',
  none: 'bookmark-off',
} as const satisfies Record<QuestionSign, IconName>

/**
 * A question to the literature in the text: a pill as quiet as a comment's, of which only the sign
 * changes when it was answered. It is atomic; a press opens its card.
 */
export class QuestionWidget extends WidgetType {
  constructor(
    private readonly question: string,
    private readonly sign: QuestionSign,
    private readonly labels: QuestionConfig['labels'],
    private readonly flags: { open: boolean; selected: boolean },
  ) {
    super()
  }

  override eq(other: QuestionWidget): boolean {
    return (
      other.question === this.question &&
      other.sign === this.sign &&
      other.labels === this.labels &&
      other.flags.open === this.flags.open &&
      other.flags.selected === this.flags.selected
    )
  }

  override toDOM(view: EditorView): HTMLElement {
    const pill = el('span', 'cm-question')
    pill.append(el('span', 'words'))
    pill.setAttribute('role', 'button')
    pill.addEventListener('mousedown', (event) => event.preventDefault())
    pill.addEventListener('click', () => openQuestion(view, view.posAtDOM(pill)))
    this.draw(pill)
    return pill
  }

  /** The pill stays the same element when its answer comes, so its sign can say so. */
  override updateDOM(pill: HTMLElement): boolean {
    if (!pill.classList.contains('cm-question')) return false
    const came = pill.dataset['sign'] === 'busy' && this.sign !== 'busy'
    this.draw(pill)
    pill.classList.toggle('came', came)
    return true
  }

  private draw(pill: HTMLElement): void {
    const { signs, question, empty } = this.labels
    const said = signs[this.sign]
    if (pill.dataset['sign'] !== this.sign) {
      pill.querySelector('svg')?.remove()
      pill.prepend(icon(QUESTION_ICONS[this.sign], 16))
      pill.dataset['sign'] = this.sign
    }
    pill.querySelector('.words')!.textContent = this.question || empty
    pill.title = said
    pill.setAttribute('aria-label', question(this.question || empty, said))
    pill.classList.toggle('open', this.flags.open)
    pill.classList.toggle('selected', this.flags.selected)
  }

  override ignoreEvent(): boolean {
    return true
  }
}
