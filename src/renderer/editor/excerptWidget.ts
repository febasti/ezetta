import { EditorView, WidgetType } from '@codemirror/view'
import type { Piece } from '@core/bib/reference'
import { placeInPart } from '@core/excerpts/read'
import type { ExcerptContext, PassageRun } from '@core/excerpts/read'
import { colorOf } from '@core/excerpts/write'
import type { TextMatch } from '@core/search/search'
import { choose, layoutOf } from './excerptState'
import type { ExcerptConfig } from './excerptState'

/** A stretch of a passage that looks the same: its colour, whether it stands around, a match. */
interface Words {
  text: string
  color: string | null
  around: boolean
  match: 'match' | 'current' | null
}
type Shown = Words | 'gap'

/** The runs of a passage, cut where a match of the search begins and ends. */
export function wordsOf(
  doc: string,
  runs: readonly PassageRun[],
  matches: readonly TextMatch[],
  current: TextMatch | undefined,
): Shown[] {
  return runs.flatMap((run): Shown[] => {
    if ('gap' in run) return ['gap']
    const { text, part, skip, around } = run
    const color = run.color === null ? null : colorOf(run.color)
    const out: Shown[] = []
    let at = 0
    const add = (to: number, match: Words['match']): void => {
      if (to > at) out.push({ text: text.slice(at, to), color, around, match })
      at = Math.max(at, to)
    }
    for (const match of matches) {
      if (match.from >= part.to || match.to <= part.from) continue
      const place = (pos: number): number =>
        Math.min(text.length, Math.max(0, placeInPart(doc, part, pos) - skip))
      add(place(match.from), null)
      add(place(match.to), match === current ? 'current' : 'match')
    }
    add(text.length, null)
    return out
  })
}

const el = (tag: string, className: string, text = ''): HTMLElement => {
  const element = document.createElement(tag)
  element.className = className
  element.textContent = text
  return element
}

interface PassageLook {
  words: readonly Shown[]
  place: string | null
  label: string
  chosen: boolean
  readOnly: boolean
}

/** The place as it stands beside a passage: a page is its number alone. */
const besideText = (place: string): string => place.replace(/^(S|pp?)\.\s*/, '')

/**
 * A passage: the marked words on their colour, what stands around them quieter, a rule at its left
 * and the page beside that. A press chooses it, as the arrow keys do. Space around it is padding:
 * CodeMirror leaves margins out of a block's height.
 */
export class PassageWidget extends WidgetType {
  constructor(private readonly look: PassageLook) {
    super()
  }

  override eq(other: PassageWidget): boolean {
    return JSON.stringify(other.look) === JSON.stringify(this.look)
  }

  override toDOM(view: EditorView): HTMLElement {
    const { words, place, label, chosen, readOnly } = this.look
    const root = el('div', chosen ? 'cm-passage chosen' : 'cm-passage')
    root.setAttribute('role', 'group')
    root.setAttribute('aria-label', label)
    const body = root.appendChild(el('div', 'cm-passage-body'))
    if (place !== null) {
      const page = body.appendChild(el('span', 'cm-passage-page', besideText(place)))
      page.setAttribute('aria-hidden', 'true')
    }
    let paragraph = body.appendChild(el('p', ''))
    for (const run of words) {
      if (run === 'gap') {
        paragraph.append(el('span', 'cm-passage-around', ' […] '))
        continue
      }
      run.text.split('\n\n').forEach((text, i) => {
        if (i > 0) paragraph = body.appendChild(el('p', ''))
        if (text === '') return
        const span = el('span', '', text)
        if (run.around || run.color === null) span.classList.add('cm-passage-around')
        if (run.color !== null) {
          span.classList.add('cm-passage-mark')
          span.style.setProperty('--flag', run.color)
        }
        if (run.match) span.classList.add('cm-search-match')
        if (run.match === 'current') span.classList.add('cm-search-current')
        paragraph.append(span)
      })
    }
    if (!readOnly)
      root.addEventListener('mousedown', (event) => {
        if (event.button !== 0) return
        event.preventDefault()
        // It may have moved since this element was made, so ask where it is now.
        const at = view.posAtDOM(root)
        const block = layoutOf(view.state)?.blocks.find(
          (one) => one.coverFrom <= at && at <= one.coverTo,
        )
        if (block) choose(view, block)
        view.focus()
      })
    return root
  }

  override get estimatedHeight(): number {
    let length = 0
    for (const run of this.look.words) length += run === 'gap' ? 5 : run.text.length
    return 16 + Math.ceil(length / 78) * 29
  }

  override ignoreEvent(): boolean {
    return true
  }
}

interface HeadLook {
  title: string
  reference: readonly Piece[]
  /** Null while there is no passage to show more or less of. */
  context: ExcerptContext | null
  config: ExcerptConfig
}

const CONTEXTS: readonly ExcerptContext[] = ['marks', 'sentence', 'paragraph']

/** What stands over an excerpt: its work, and how much of the passages is shown. */
export class ExcerptHead extends WidgetType {
  constructor(private readonly look: HeadLook) {
    super()
  }

  override eq({ look }: ExcerptHead): boolean {
    const { title, reference, context, config } = this.look
    return (
      look.title === title &&
      look.context === context &&
      look.config.labels.context === config.labels.context &&
      JSON.stringify(look.reference) === JSON.stringify(reference)
    )
  }

  override toDOM(): HTMLElement {
    const { title, reference, context, config } = this.look
    const root = el('div', 'cm-excerpt-head')
    const heading = root.appendChild(el('div', 'cm-excerpt-title', title))
    heading.setAttribute('role', 'heading')
    heading.setAttribute('aria-level', '1')
    if (reference.length > 0) {
      const line = root.appendChild(el('div', 'cm-excerpt-reference'))
      for (const { text, italic } of reference) line.append(el(italic ? 'em' : 'span', '', text))
    }
    const { setContext, labels } = config
    if (context === null || !setContext) return root
    const group = root.appendChild(el('div', 'k-segmented k-segmented-sm'))
    group.setAttribute('role', 'radiogroup')
    group.setAttribute('aria-label', labels.context)
    const buttons = CONTEXTS.map((one) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = labels.contexts[one]
      button.setAttribute('role', 'radio')
      button.addEventListener('mousedown', (event) => event.preventDefault())
      button.addEventListener('click', () => pick(one))
      return group.appendChild(button)
    })
    const mark = (chosen: ExcerptContext): void =>
      buttons.forEach((button, i) => {
        button.setAttribute('aria-checked', String(CONTEXTS[i] === chosen))
        button.tabIndex = CONTEXTS[i] === chosen ? 0 : -1
      })
    const pick = (one: ExcerptContext): void => {
      mark(one)
      setContext(one)
    }
    group.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
      if (step === undefined) return
      event.preventDefault()
      const at = buttons.findIndex((button) => button.tabIndex === 0)
      const next = CONTEXTS[(at + step + CONTEXTS.length) % CONTEXTS.length]!
      pick(next)
      buttons[CONTEXTS.indexOf(next)]!.focus()
    })
    mark(context)
    return root
  }

  /** The buttons stay the same ones when another is pressed, so the focus stays where it is. */
  override updateDOM(dom: HTMLElement, _view: EditorView, from: WidgetType): boolean {
    if (!(from instanceof ExcerptHead)) return false
    const { context } = this.look
    if (context === null || !new ExcerptHead({ ...from.look, context }).eq(this)) return false
    const buttons = dom.querySelectorAll<HTMLElement>('[role="radio"]')
    if (buttons.length === 0) return false
    buttons.forEach((button, i) => {
      button.setAttribute('aria-checked', String(CONTEXTS[i] === context))
      button.tabIndex = CONTEXTS[i] === context ? 0 : -1
    })
    return true
  }

  override get estimatedHeight(): number {
    return 130
  }

  override ignoreEvent(): boolean {
    return true
  }
}

const GUTTER = '(var(--sp-32) * 2 + var(--sp-12))'

/** The look of an excerpt, from design tokens only. */
export const excerptTheme = EditorView.theme({
  // The pages stand left of the rule, in a margin of their own.
  '&.cm-excerpt .cm-content': { paddingLeft: `calc${GUTTER}` },
  // A chosen passage shows by its rule: no caret beside it.
  '&.cm-at-passage .cm-cursorLayer': { display: 'none' },
  '.cm-excerpt-head': { padding: '0 0 var(--sp-12)' },
  '.cm-excerpt-title': {
    fontSize: '1.55em',
    fontWeight: '600',
    lineHeight: '1.3',
    textWrap: 'balance',
  },
  '.cm-excerpt-reference': {
    padding: 'var(--sp-4) 0 var(--sp-12)',
    color: 'var(--color-label-secondary)',
    font: 'var(--type-body)',
  },
  '.cm-passage': { padding: 'var(--sp-8) 0 var(--sp-4)', cursor: 'default' },
  '.cm-passage-body': { position: 'relative' },
  '.cm-passage-body::before': {
    content: '""',
    position: 'absolute',
    top: 'var(--sp-4)',
    bottom: 'var(--sp-4)',
    left: 'calc(-1 * var(--sp-12) - 1px)',
    width: '2px',
    backgroundColor: 'var(--color-separator)',
  },
  '.cm-passage.chosen .cm-passage-body::before': { backgroundColor: 'var(--color-accent)' },
  '.cm-passage p': { margin: '0' },
  '.cm-passage p + p': { paddingTop: 'var(--paragraph-gap-writing)' },
  '.cm-passage-page': {
    position: 'absolute',
    left: `calc(-1 * ${GUTTER})`,
    width: `calc(${GUTTER} - var(--sp-24))`,
    color: 'var(--color-label-secondary)',
    font: 'var(--type-body)',
    fontVariantNumeric: 'tabular-nums',
    // On the line of the first words.
    lineHeight: 'calc(var(--text-writing) * var(--line-writing))',
    textAlign: 'right',
  },
  '.cm-passage.chosen .cm-passage-page': { color: 'var(--color-accent)' },
  '.cm-passage-around': { color: 'var(--color-label-secondary)' },
  '.cm-passage-mark': {
    padding: '0.1em 0',
    backgroundColor: 'color-mix(in srgb, var(--flag) var(--flag-strength), var(--color-window))',
    boxDecorationBreak: 'clone',
  },
  '.cm-passage-mark.cm-search-match': { backgroundColor: 'var(--color-selection)' },
  // The line for a note says so under the pointer and at the caret, and is empty otherwise.
  '.cm-line.cm-note-slot': { position: 'relative' },
  '.cm-line.cm-note-slot::before': {
    // One line, cut where the column is narrower.
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    content: 'attr(data-hint)',
    position: 'absolute',
    color: 'var(--color-label-tertiary)',
    opacity: '0',
    pointerEvents: 'none',
  },
  '.cm-line.cm-note-intro::before, .cm-line.cm-note-slot:hover::before, .cm-line.cm-note-slot.cm-note-here::before':
    { opacity: '1' },
})
